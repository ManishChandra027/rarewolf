import asyncHandler from "../utils/asyncHandler.js";
import ApiResponse from "../utils/ApiResponse.js";
import ApiError from "../utils/ApiError.js";
import * as orderService from "../services/order.service.js";
import { generateReceipt, receiptFilename } from "../services/receipt.service.js";
import { verifyRazorpayWebhookSignature } from "../services/razorpay.service.js";

const createOrder = asyncHandler(async (req, res) => {
    if (req.body.paymentMethod === "razorpay") {
        const result = await orderService.createRazorpayOrderFromCart(
            req.user._id,
            req.body.addressId
        );
        return res.status(201).json(
            new ApiResponse(201, result, "Continue to Razorpay to complete your payment.")
        );
    }

    const order = await orderService.createOrderFromCart(req.user._id, req.body.addressId);
    return res.status(201).json(new ApiResponse(201, { order }, "Order placed successfully."));
});

const createRazorpayPayment = asyncHandler(async (req, res) => {
    const result = await orderService.createRazorpayPaymentForOrder(
        req.user._id,
        req.params.orderId
    );
    res.status(201).json(new ApiResponse(201, result, "Razorpay payment is ready."));
});

const verifyRazorpayPayment = asyncHandler(async (req, res) => {
    const order = await orderService.verifyRazorpayPaymentForOrder(
        req.user._id,
        req.params.orderId,
        req.body
    );
    res.status(200).json(new ApiResponse(200, { order }, "Payment verified successfully."));
});

const razorpayWebhook = asyncHandler(async (req, res) => {
    if (!process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) {
        throw new ApiError(503, "Razorpay webhook is not configured.");
    }
    const signature = req.get("X-Razorpay-Signature");
    if (!verifyRazorpayWebhookSignature(req.body, signature)) {
        throw new ApiError(400, "Razorpay webhook signature verification failed.");
    }
    let event;
    try {
        event = JSON.parse(req.body.toString("utf8"));
    } catch {
        throw new ApiError(400, "Razorpay webhook payload is invalid.");
    }
    await orderService.handleRazorpayWebhook(event);
    res.status(200).json({ received: true });
});

const getMyOrders = asyncHandler(async (req, res) => {
    const orders = await orderService.getUserOrders(req.user._id);
    res.status(200).json(new ApiResponse(200, { orders }, "Orders fetched successfully."));
});

const getMyOrder = asyncHandler(async (req, res) => {
    const order = await orderService.getUserOrder(req.user._id, req.params.orderId);
    order.receiptFilename = receiptFilename(order);
    res.status(200).json(new ApiResponse(200, { order }, "Order fetched successfully."));
});

const downloadReceipt = asyncHandler(async (req, res) => {
    const order = await orderService.getUserOrder(req.user._id, req.params.orderId);
    const { filename, pdf } = await generateReceipt(order);
    res.set("Cache-Control", "private, no-store").attachment(filename).send(pdf);
});

const reorder = asyncHandler(async (req, res) => {
    const result = await orderService.reorder(req.user._id, req.params.orderId);
    res.json(new ApiResponse(200, result, result.added ? "Cart updated." : "No products added."));
});

const cancelMyOrder = asyncHandler(async (req, res) => {
    const order = await orderService.cancelUserOrder(req.user._id, req.params.orderId);
    res.status(200).json(new ApiResponse(200, { order }, "Order cancelled successfully."));
});

export {
    downloadReceipt,
    reorder,
    cancelMyOrder,
    createOrder,
    createRazorpayPayment,
    getMyOrder,
    getMyOrders,
    razorpayWebhook,
    verifyRazorpayPayment,
};
