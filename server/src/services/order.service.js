import { Address } from "../models/address.model.js";
import { standalone } from "../db/index.js";
import { addOrderItemsToCart } from "./cart.service.js";
import { orderEvents } from "./orderEmail.service.js";
import Cart from "../models/cart.model.js";
import Category from "../models/category.model.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { logServiceError } from "../utils/logger.js";
import ApiError from "../utils/ApiError.js";
import {
    captureRazorpayPayment,
    createRazorpayOrder,
    getRazorpayKeyId,
    getRazorpayOrderPayments,
    getRazorpayPayment,
    getRazorpayRefund,
    refundRazorpayPayment,
    verifyRazorpaySignature,
} from "./razorpay.service.js";

const PAYMENT_PENDING_TTL_MS = 30 * 60 * 1000;
const publishedOrder = { stockState: { $nin: ["building", "discarding"] } };

const toMoney = (amount) => Math.round((amount + Number.EPSILON) * 100) / 100;

const reserveStock = async (product, quantity, session, holdId) => {
    const updated = await Product.findOneAndUpdate(
        {
            _id: product._id,
            isActive: true,
            price: product.price,
            stock: { $gte: quantity },
            ...(holdId && { stockHolds: { $ne: holdId } }),
        },
        { $inc: { stock: -quantity }, ...(holdId && { $addToSet: { stockHolds: holdId } }) },
        { returnDocument: "after", session }
    );
    if (!updated) {
        throw new ApiError(
            409,
            `${product.name} is no longer available in the requested quantity or price.`
        );
    }
};

// Standalone MongoDB cannot commit several documents together. Each product
// records its hold in the same atomic write that changes the available stock.
const finishStock = async (order) => {
    const id = order._id;
    if (order.stockState === "building") {
        // Claim the draft before releasing anything, so a slow checkout
        // cannot publish it while maintenance is restoring its stock.
        const draft = await Order.findOneAndUpdate(
            { _id: id, stockState: "building" },
            { $set: { stockState: "discarding" } },
            { returnDocument: "after" },
        );
        if (!draft) return;
        order = draft;
    }
    const legacy = order.stockState === "legacy_release";
    const paid = order.paymentStatus === "paid" && order.status !== "cancelled";
    for (const item of order.items) {
        const result = await Product.updateOne(
            { _id: item.product, ...(legacy ? { legacyReleases: { $ne: id } } : { stockHolds: id }) },
            {
                ...(legacy ? { $addToSet: { legacyReleases: id } } : { $pull: { stockHolds: id } }),
                ...(!paid && { $inc: { stock: item.quantity } }),
            },
        );
        if (!result.matchedCount && !await Product.exists({ _id: item.product })) {
            throw new ApiError(409, "Reserved product could not be found.");
        }
    }
    const filter = { _id: id, stockState: order.stockState };
    if (order.stockState === "discarding") await Order.deleteOne(filter);
    else await Order.updateOne(filter, { $unset: { stockState: 1 } });
};

const saveStandaloneCheckout = async (draft, payment, cart, cartFilter) => {
    draft.stockState = "building";
    await draft.save();
    try {
        for (const item of cart.items) {
            await reserveStock(item.product, item.quantity, undefined, draft._id);
        }
        if (!await Cart.findOneAndDelete(cartFilter)) {
            throw new ApiError(409, "Your cart changed during checkout. Review it and try again.");
        }
    } catch (error) {
        await finishStock(draft);
        throw error;
    }
    // Never undo inventory on an ambiguous final write. Maintenance recovers
    // abandoned drafts, while a successfully published order keeps its holds.
    const saved = await Order.findOneAndUpdate(
        { _id: draft._id, stockState: "building" },
        { $set: { stockState: "held", razorpayOrderId: payment.id } },
        { returnDocument: "after" },
    );
    if (!saved) throw new ApiError(409, "Checkout expired. Please check your orders.");
    return { order: saved, payment };
};

const restoreReservations = async (reservations) => {
    const restored = [];
    try {
        for (const reservation of reservations) {
            await Product.updateOne(
                { _id: reservation.productId },
                { $inc: { stock: reservation.quantity } }
            );
            restored.push(reservation);
        }
    } catch (error) {
        for (const reservation of restored.reverse()) {
            await Product.updateOne(
                { _id: reservation.productId },
                { $inc: { stock: -reservation.quantity } }
            );
        }
        throw error;
    }
};

const createOrderFromCartWithPayment = async (userId, addressId, paymentMethod) => {
    const [cart, address] = await Promise.all([
        Cart.findOne({ user: userId }).populate({
            path: "items.product",
            select: "name slug price images stock isActive category",
        }),
        Address.findOne({ _id: addressId, user: userId }),
    ]);

    if (!address)
        throw new ApiError(404, "Choose one of your saved delivery addresses.");
    if (!cart?.items?.length) throw new ApiError(400, "Your cart is empty.");

    const orderItems = [];
    const reservations = [];
    let order;
    let subtotal = 0;

    try {
        for (const cartItem of cart.items) {
            const product = cartItem.product;
            if (!product || !product.isActive) {
                throw new ApiError(
                    409,
                    "A product in your cart is no longer available. Remove it and try again."
                );
            }

            const categoryIsActive = await Category.exists({
                _id: product.category,
                isActive: true,
            });

            if (!categoryIsActive) {
                throw new ApiError(
                    409,
                    `${product.name} is no longer available.`
                );
            }

            if (paymentMethod === "cod") {
                await reserveStock(product, cartItem.quantity);
                reservations.push({ productId: product._id, quantity: cartItem.quantity });
            }

            const unitPrice = toMoney(product.price);
            const lineTotal = toMoney(unitPrice * cartItem.quantity);
            subtotal = toMoney(subtotal + lineTotal);
            orderItems.push({
                product: product._id,
                name: product.name,
                slug: product.slug,
                image: product.images?.[0]?.url || "",
                quantity: cartItem.quantity,
                unitPrice,
                lineTotal,
            });
        }

        const deliveryAddress = {
            fullName: address.fullName,
            phone: address.phone,
            addressLine1: address.addressLine1,
            city: address.city,
            state: address.state,
            pinCode: address.pinCode,
            country: address.country,
        };

        const status = paymentMethod === "razorpay" ? "payment_pending" : "placed";
        const data = {
            user: userId,
            items: orderItems,
            deliveryAddress,
            subtotal,
            shippingAmount: 0,
            totalAmount: subtotal,
            paymentMethod,
            paymentStatus: "pending",
            status,
            statusHistory: [{ status, timestamp: new Date(), actor: "customer", actorId: userId }],
        };

        const cartFilter = {
            _id: cart._id,
            user: userId,
            updatedAt: cart.updatedAt,
            items: cart.items.map((item) => ({
                product: item.product._id,
                quantity: item.quantity,
            })),
        };
        if (paymentMethod === "razorpay") {
            // Never call the gateway inside a transaction that MongoDB may retry.
            const draft = new Order(data);
            const payment = await createRazorpayOrder(draft);
            if (standalone) return await saveStandaloneCheckout(draft, payment, cart, cartFilter);
            const saved = await Order.db.transaction(async (session) => {
                if (!await Cart.findOneAndDelete(cartFilter, { session })) {
                    throw new ApiError(409, "Your cart changed during checkout. Review it and try again.");
                }
                for (const item of cart.items) {
                    await reserveStock(item.product, item.quantity, session);
                }
                return new Order({ ...data, _id: draft._id, razorpayOrderId: payment.id }).save({ session });
            });
            return { order: saved, payment };
        }

        order = await Order.create(data);
        const deletedCart = await Cart.findOneAndDelete(cartFilter);
        if (!deletedCart) {
            await Order.deleteOne({ _id: order._id, user: userId });
            order = null;
            throw new ApiError(
                409,
                "Your cart changed during checkout. Review it and place your order again."
            );
        }

        return { order, payment: null };
    } catch (error) {
        if (order) await Order.deleteOne({ _id: order._id, user: userId });
        if (reservations.length) await restoreReservations(reservations);
        throw error;
    }
};

const createOrderFromCart = async (userId, addressId) => {
    const { order } = await createOrderFromCartWithPayment(userId, addressId, "cod");
    orderEvents.emit("transition", order);
    return order;
};

const createRazorpayOrderFromCart = async (userId, addressId) => {
    const result = await createOrderFromCartWithPayment(userId, addressId, "razorpay");
    return { ...result, keyId: getRazorpayKeyId() };
};

const pendingFilter = (order) => ({
    _id: order._id,
    user: order.user,
    paymentMethod: "razorpay",
    razorpayOrderId: order.razorpayOrderId,
    paymentStatus: "pending",
    status: "payment_pending",
});

const cancelAndRestore = async (filter, event, changes = {}, held = false) => {
    const notify = event.actor === "customer" || event.actor === "admin";
    const useHolds = standalone || held;
    const close = async (session) => {
        const closed = await Order.findOneAndUpdate(
            filter,
            {
                $set: {
                    ...changes,
                    status: "cancelled",
                    cancelledAt: event.timestamp,
                    ...(useHolds && { stockState: held ? "releasing" : "legacy_release" }),
                },
                $push: { statusHistory: { ...event, status: "cancelled" } },
            },
            { returnDocument: "after", session, runValidators: true },
        );
        if (!closed) return null;
        if (useHolds) {
            // Standalone cancellation is already committed; stock recovery can resume separately.
            if (notify) orderEvents.emit("transition", closed);
            await finishStock(closed);
            return closed;
        }
        for (const item of closed.items) {
            const result = await Product.updateOne(
                { _id: item.product }, { $inc: { stock: item.quantity } }, { session },
            );
            if (!result.matchedCount) throw new ApiError(409, "Could not restore reserved inventory.");
        }
        return closed;
    };
    if (useHolds) return close();
    const closed = await Order.db.transaction(close);
    if (closed && notify) orderEvents.emit("transition", closed);
    return closed;
};

const matchesPayment = (order, payment) =>
    payment?.id && payment.order_id === order.razorpayOrderId &&
    payment.amount === Math.round(order.totalAmount * 100) && payment.currency === "INR";

const fetchAttempts = async (order) => {
    if (!order.razorpayOrderId) throw new ApiError(409, "Payment setup is incomplete. Contact support.");
    const result = await getRazorpayOrderPayments(order.razorpayOrderId);
    if (!Array.isArray(result?.items) ||
        (result.count != null && result.count !== result.items.length) ||
        result.items.some((item) => !matchesPayment(order, item))) {
        throw new ApiError(502, "Could not confirm the payment status. Please try again later.");
    }
    return result.items;
};

// A dismissal is not a payment outcome. Only a complete gateway response can
// authorize opening checkout again or returning the reservation.
const reconcilePending = async (order, action, now) => {
    const attempts = await fetchAttempts(order);
    const captured = attempts.filter((item) => item.status === "captured");
    if (captured.length) {
        for (const payment of captured) await handleCapturedRazorpayPayment(payment, order);
        const latest = await Order.findById(order._id);
        if (latest?.paymentStatus === "paid" && action !== "cancel") return latest;
        throw new ApiError(409, "Order changed or payment was received. Paid orders require a refund.");
    }
    if (attempts.some((item) => !["failed", "refunded"].includes(item.status))) {
        if (action === "expire") return;
        throw new ApiError(409, "Payment is still being processed. Please check again shortly.");
    }

    const refunded = attempts.find((item) => item.status === "refunded");
    const checkedAt = now ?? Date.now();
    const expired = new Date(order.createdAt).getTime() + PAYMENT_PENDING_TTL_MS <= checkedAt;
    if (action !== "retry" || expired || refunded) {
        const event = action === "cancel"
            ? { actor: "customer", actorId: order.user, reason: "Cancelled by customer" }
            : { actor: "system", reason: refunded ? "Payment refunded" : "Payment window expired" };
        const closed = await cancelAndRestore(pendingFilter(order), { ...event, timestamp: new Date() }, {
            paymentStatus: refunded ? "refunded" : "unpaid",
            razorpayPaymentId: refunded?.id ?? null,
            nextPaymentCheck: refunded ? null : new Date(checkedAt + PAYMENT_PENDING_TTL_MS),
        }, order.stockState === "held");
        if (!closed) throw new ApiError(409, "Order changed while payment was being checked.");
        if (action === "retry") throw new ApiError(409, "Payment has closed. Please place a new order.");
        return closed;
    }

    // Recheck after the network call in case cancellation or a webhook won.
    const current = await Order.findOne(pendingFilter(order));
    if (!current) throw new ApiError(409, "Order changed while payment was being checked.");
    return current;
};

const createRazorpayPaymentForOrder = async (userId, orderId) => {
    const order = await Order.findOne({
        _id: orderId, user: userId, paymentMethod: "razorpay",
        paymentStatus: "pending", status: "payment_pending",
    });
    if (!order) throw new ApiError(409, "This order is not awaiting an online payment.");
    const current = await reconcilePending(order, "retry");
    const alreadyPaid = current.paymentStatus === "paid";
    return {
        order: current,
        alreadyPaid,
        keyId: getRazorpayKeyId(),
        payment: alreadyPaid ? null : {
            id: current.razorpayOrderId,
            amount: Math.round(current.totalAmount * 100),
            currency: "INR",
        },
    };
};

const verifyRazorpayPaymentForOrder = async (userId, orderId, details) => {
    const order = await Order.findOne({ _id: orderId, user: userId });
    if (!order || order.paymentMethod !== "razorpay") {
        throw new ApiError(404, "Online payment order not found.");
    }

    if (
        details.razorpay_order_id !== order.razorpayOrderId ||
        !verifyRazorpaySignature(
            details.razorpay_order_id,
            details.razorpay_payment_id,
            details.razorpay_signature,
        )
    ) {
        throw new ApiError(400, "Razorpay payment verification failed.");
    }

    if (order.paymentStatus === "paid" && order.razorpayPaymentId === details.razorpay_payment_id) {
        return order;
    }
    const expectedAmount = Math.round(order.totalAmount * 100);
    let payment = await getRazorpayPayment(details.razorpay_payment_id);
    if (!matchesPayment(order, payment) || payment.id !== details.razorpay_payment_id) {
        throw new ApiError(400, "The Razorpay payment details do not match this order.");
    }
    if (payment.status === "authorized" && order.status === "payment_pending") {
        payment = await captureRazorpayPayment(payment.id, expectedAmount);
    }
    if (!matchesPayment(order, payment) || payment.id !== details.razorpay_payment_id ||
        payment.status !== "captured") {
        throw new ApiError(409, "Payment has not been confirmed yet. Check your order again shortly.");
    }
    const paid = await handleCapturedRazorpayPayment(payment, order);
    if (!paid) throw new ApiError(409, "Order already closed. The additional payment requires a refund.");
    return paid;
};

const refundLateRazorpayCapture = async (order, payment) => {
    const idempotencyKey = `rw_${order._id}_${payment.id}`;
    const refund = order.razorpayRefundId
        ? await getRazorpayRefund(order.razorpayRefundId)
        : await refundRazorpayPayment(payment.id, payment.amount, idempotencyKey);
    if (refund?.payment_id !== payment.id || (refund.amount != null && refund.amount !== payment.amount) ||
        !["pending", "processed", "failed"].includes(refund.status)) {
        throw new ApiError(502, "Razorpay returned an invalid refund response.");
    }
    const status = { processed: "refunded", failed: "refund_failed", pending: "refund_pending" };
    await Order.updateOne(
        { _id: order._id, status: "cancelled", razorpayPaymentId: payment.id, paymentStatus: "refund_pending" },
        { $set: {
            paymentStatus: status[refund.status],
            razorpayRefundId: refund.id,
            ...(refund.status !== "pending" && { nextPaymentCheck: null }),
        } },
    );
};

const handleCapturedRazorpayPayment = async (payment, knownOrder) => {
    if (!payment?.id || !payment.order_id || payment.status !== "captured") return;
    const order = knownOrder ?? await Order.findOne({ razorpayOrderId: payment.order_id, paymentMethod: "razorpay" });
    if (!order) return;
    if (!matchesPayment(order, payment)) {
        throw new ApiError(400, "Razorpay payment does not match its order.");
    }
    if (order.status === "payment_pending") {
        const paid = await Order.findOneAndUpdate(
            pendingFilter(order),
            {
                $set: { status: "placed", paymentStatus: "paid", razorpayPaymentId: payment.id, nextPaymentCheck: null },
                $push: { statusHistory: { status: "placed", timestamp: new Date(), actor: "system" } },
            },
            { returnDocument: "after", runValidators: true },
        );
        if (paid) {
            orderEvents.emit("transition", paid);
            if (paid.stockState === "held") {
                await finishStock(paid).catch((error) => logServiceError("stock.cleanup_failed", error));
            }
            return paid;
        }
    }

    const latest = await Order.findById(order._id);
    if (latest?.paymentStatus === "paid" && latest.razorpayPaymentId === payment.id) return latest;
    if (latest?.status === "cancelled") {
        // Claim once, including legacy cancelled orders marked pending. Maintenance
        // resumes a timed-out refund with the same Razorpay idempotency key.
        const claim = await Order.updateOne(
            { _id: order._id, status: "cancelled", paymentStatus: { $in: ["pending", "unpaid"] } },
            { $set: {
                paymentStatus: "refund_pending", razorpayPaymentId: payment.id,
                nextPaymentCheck: new Date(Date.now() + 5 * 60_000),
            } },
        );
        if (claim.matchedCount) {
            await refundLateRazorpayCapture(order, payment);
            return;
        }
        const current = await Order.findById(order._id);
        if (current?.razorpayPaymentId === payment.id) return;
    } else if (latest?.paymentStatus !== "paid") {
        throw new ApiError(409, "Order changed during payment reconciliation.");
    }
    // A different capture must never replace the original payment.
    await refundRazorpayPayment(payment.id, payment.amount, `rw_${order._id}_${payment.id}`);
};

const handleRazorpayWebhook = async (event) => {
    if (event?.event === "payment.captured") {
        await handleCapturedRazorpayPayment(event.payload?.payment?.entity);
        return;
    }
    if (event?.event === "refund.processed" || event?.event === "refund.failed") {
        const refund = event.payload?.refund?.entity;
        if (!refund?.payment_id) return;
        await Order.updateOne(
            {
                razorpayPaymentId: refund.payment_id,
                status: "cancelled",
                $or: [{ razorpayRefundId: null }, { razorpayRefundId: refund.id }],
                paymentStatus: event.event === "refund.processed"
                    ? { $in: ["refund_pending", "refund_failed"] }
                    : "refund_pending",
            },
            { $set: {
                paymentStatus: event.event === "refund.processed" ? "refunded" : "refund_failed",
                nextPaymentCheck: null, razorpayRefundId: refund.id,
            } },
        );
    }
};

const checkClosedOrder = async (order, now) => {
    if (order.paymentStatus === "refund_pending" && order.razorpayRefundId) {
        return refundLateRazorpayCapture(order, {
            id: order.razorpayPaymentId, amount: Math.round(order.totalAmount * 100),
        });
    }
    const attempts = await fetchAttempts(order);
    const payment = attempts.find((item) => order.razorpayPaymentId
        ? item.id === order.razorpayPaymentId
        : ["captured", "refunded"].includes(item.status));
    const filter = { _id: order._id, status: "cancelled", paymentStatus: order.paymentStatus };
    if (payment?.status === "refunded") {
        await Order.updateOne(filter, { $set: {
            paymentStatus: "refunded", razorpayPaymentId: payment.id, nextPaymentCheck: null,
        } });
    } else if (payment?.status === "captured") {
        if (order.paymentStatus === "refund_pending") {
            await refundLateRazorpayCapture(order, payment);
        } else {
            await handleCapturedRazorpayPayment(payment, order);
        }
    } else if (order.paymentStatus === "unpaid" &&
        attempts.every((item) => item.status === "failed")) {
        // One follow-up after the checkout window, then one the next day.
        const lastCheck = new Date(order.cancelledAt).getTime() + 24 * 60 * 60_000;
        await Order.updateOne(filter, { $set: {
            nextPaymentCheck: now < lastCheck ? new Date(lastCheck) : null,
        } });
    }
};

let expirationRunInProgress = false;
const expireStaleRazorpayOrders = async (now = Date.now()) => {
    if (expirationRunInProgress) return;
    expirationRunInProgress = true;
    try {
        const cutoff = new Date(now - PAYMENT_PENDING_TTL_MS);
        if (Order.db.readyState === 1) {
            const unfinished = await Order.find({ $or: [
                { stockState: "building", createdAt: { $lte: cutoff } },
                { stockState: { $in: ["discarding", "releasing", "legacy_release"] } },
                { stockState: "held", paymentStatus: "paid" },
            ] }).limit(25).lean();
            for (const order of unfinished) {
                await finishStock(order).catch((error) => logServiceError("stock.recovery_failed", error));
            }
        }
        const orders = await Order.find({
            paymentMethod: "razorpay",
            $or: [
                { status: "payment_pending", paymentStatus: "pending", ...publishedOrder, createdAt: { $lte: cutoff },
                    $or: [{ nextPaymentCheck: null }, { nextPaymentCheck: { $lte: new Date(now) } }] },
                { status: "cancelled", paymentStatus: { $in: ["unpaid", "refund_pending"] },
                    nextPaymentCheck: { $lte: new Date(now) } },
                { status: "cancelled", paymentStatus: "refund_pending", nextPaymentCheck: null },
            ],
        }).sort({ nextPaymentCheck: 1, createdAt: 1 }).limit(25).lean();

        for (const order of orders) {
            try {
                // Defer this row so a gateway outage or processing attempt cannot starve the batch.
                const claim = await Order.updateOne(
                    { _id: order._id, status: order.status, paymentStatus: order.paymentStatus,
                        nextPaymentCheck: order.nextPaymentCheck ?? null },
                    { $set: { nextPaymentCheck: new Date(now + 5 * 60_000) } },
                );
                if (!claim.matchedCount) continue;
                if (order.status === "cancelled") await checkClosedOrder(order, now);
                else await reconcilePending(order, "expire", now);
            } catch (error) {
                logServiceError("razorpay.reconciliation_failed", error);
            }
        }
    } finally {
        expirationRunInProgress = false;
    }
};

const getUserOrders = async (userId) =>
    Order.find({ user: userId, ...publishedOrder }).sort({ createdAt: -1 }).limit(100).lean();

const getUserOrder = async (userId, orderId) => {
    const order = await Order.findOne({ _id: orderId, user: userId, ...publishedOrder }).lean();
    if (!order) throw new ApiError(404, "Order not found.");
    if (order.status === "payment_pending") {
        order.paymentDeadlinePassed = Date.now() >= order.createdAt.getTime() + PAYMENT_PENDING_TTL_MS;
    }
    return order;
};

const reorder = async (userId, orderId) => {
    if (!userId) throw new ApiError(401, "Authentication required.");
    const order = await getUserOrder(userId, orderId);
    // Expired Razorpay orders are stored as cancelled.
    if (!["delivered", "cancelled"].includes(order.status)) {
        throw new ApiError(409, "Only delivered or cancelled orders can be added again.");
    }
    return addOrderItemsToCart(userId, order);
};

const cancelPlacedOrder = async ({ orderId, userId, adminId, reason }) => {
    const order = await cancelAndRestore({
        _id: orderId,
        ...(userId && { user: userId }),
        status: "placed",
        $or: [{ paymentMethod: "cod" }, { paymentStatus: { $ne: "paid" } }],
    }, {
        actor: userId ? "customer" : "admin",
        actorId: userId ?? adminId,
        timestamp: new Date(),
        reason: userId ? "Cancelled by customer" : reason,
    });
    if (!order) {
        const existingFilter = { _id: orderId };
        if (userId) existingFilter.user = userId;
        const existing = await Order.findOne(existingFilter).select("status paymentMethod paymentStatus");
        if (!existing) throw new ApiError(404, "Order not found.");
        if (existing.paymentMethod === "razorpay" && existing.status === "payment_pending") {
            throw new ApiError(
                409,
                "Payment is still active for this order. Complete or resolve the Razorpay payment before cancelling."
            );
        }
        throw new ApiError(409, "This order can no longer be cancelled. Paid Razorpay orders require a refund.");
    }

    return order;
};

const cancelUserOrder = async (userId, orderId) => {
    if (!userId) throw new ApiError(401, "Authentication required.");
    const order = await Order.findOne({ _id: orderId, user: userId });
    if (!order) throw new ApiError(404, "Order not found.");
    if (order.paymentMethod === "razorpay") {
        if (order.status !== "payment_pending" || order.paymentStatus !== "pending") {
            throw new ApiError(409, "This order cannot be cancelled. Paid orders require a refund.");
        }
        return reconcilePending(order, "cancel");
    }
    return cancelPlacedOrder({ userId, orderId });
};

const cancelAdminOrder = async (orderId, adminId, reason) => cancelPlacedOrder({ orderId, adminId, reason });

export {
    reorder,
    cancelAdminOrder,
    cancelUserOrder,
    createRazorpayOrderFromCart,
    createRazorpayPaymentForOrder,
    createOrderFromCart,
    expireStaleRazorpayOrders,
    handleRazorpayWebhook,
    getUserOrder,
    getUserOrders,
    verifyRazorpayPaymentForOrder,
};
