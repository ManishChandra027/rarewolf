import { Schema, model } from "mongoose";

const orderItemSchema = new Schema(
    {
        product: { type: Schema.Types.ObjectId, ref: "Product", default: null },
        name: { type: String, required: true, trim: true },
        slug: { type: String, required: true, trim: true },
        image: { type: String, default: "" },
        quantity: { type: Number, required: true, min: 1 },
        unitPrice: { type: Number, required: true, min: 0 },
        lineTotal: { type: Number, required: true, min: 0 },
    },
    { _id: false }
);

const deliveryAddressSchema = new Schema(
    {
        fullName: { type: String, required: true, trim: true },
        phone: { type: String, required: true, trim: true },
        addressLine1: { type: String, required: true, trim: true },
        city: { type: String, required: true, trim: true },
        state: { type: String, required: true, trim: true },
        pinCode: { type: String, required: true, trim: true },
        country: { type: String, required: true, trim: true },
    },
    { _id: false }
);

const statuses = ["payment_pending", "placed", "processing", "shipped", "delivered", "cancelled"];
const historyEntry = new Schema({
    status: { type: String, enum: statuses, required: true },
    timestamp: { type: Date, required: true },
    actor: { type: String, enum: ["customer", "admin", "system"], required: true },
    actorId: { type: Schema.Types.ObjectId, ref: "User", select: false },
    reason: { type: String, trim: true, maxlength: 200 },
}, { _id: false });

const orderSchema = new Schema(
    {
        user: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
        items: { type: [orderItemSchema], required: true, validate: (items) => items.length > 0 },
        deliveryAddress: { type: deliveryAddressSchema, required: true },
        subtotal: { type: Number, required: true, min: 0 },
        shippingAmount: { type: Number, required: true, min: 0, default: 0 },
        totalAmount: { type: Number, required: true, min: 0 },
        paymentMethod: { type: String, enum: ["cod", "razorpay"], required: true, default: "cod" },
        paymentStatus: { type: String, enum: ["pending", "unpaid", "paid", "refund_pending", "refund_failed", "refunded"], default: "pending" },
        nextPaymentCheck: { type: Date, default: null },
        stockState: { type: String, enum: ["building", "discarding", "held", "releasing", "legacy_release"] },
        razorpayOrderId: { type: String, default: null },
        razorpayPaymentId: { type: String, default: null },
        razorpayRefundId: { type: String, default: null },
        status: {
            type: String,
            enum: statuses,
            default: "placed",
            index: true,
        },
        cancelledAt: { type: Date, default: null },
        statusHistory: { type: [historyEntry], default: [] },
        emailAttempts: {
            type: [{ type: String, enum: ["placed", "shipped", "delivered", "cancelled"] }],
            select: false,
            default: undefined,
        },
    },
    { timestamps: true }
);

orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ stockState: 1, createdAt: 1 }, { partialFilterExpression: { stockState: { $exists: true } } });
orderSchema.index({ paymentMethod: 1, status: 1, nextPaymentCheck: 1, createdAt: 1 });

const Order = model("Order", orderSchema);

export default Order;
