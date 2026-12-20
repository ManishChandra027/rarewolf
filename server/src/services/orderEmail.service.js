import { EventEmitter } from "node:events";
import Order from "../models/order.model.js";
import User from "../models/user.model.js";
import OrderEmailSettings from "../models/orderEmailSettings.model.js";
import sendEmail from "../utils/sendEmail.js";
import { logServiceError } from "../utils/logger.js";
import { orderEmail } from "../utils/orderEmail.js";

export const orderEvents = new EventEmitter();

const settingsId = "store";
const serverEnabled = () => (process.env.ORDER_EMAILS_ENABLED ?? "true").toLowerCase() === "true";

export async function getOrderEmailSettings() {
    const settings = await OrderEmailSettings.findById(settingsId).lean();
    return { enabled: settings?.enabled ?? true, serverEnabled: serverEnabled() };
}

export async function setOrderEmailSettings(enabled) {
    await OrderEmailSettings.updateOne({ _id: settingsId }, { $set: { enabled } }, { upsert: true });
    return { enabled, serverEnabled: serverEnabled() };
}

// Run only after successful writes. SMTP acceptance can be ambiguous, so
// claim each one-way transition once, even across multiple server processes.
export async function sendOrderNotification(order) {
    if (!serverEnabled()) return;
    const event = order.status;
    if (!["placed", "delivered", "cancelled"].includes(event)) return;
    if (event === "cancelled") {
        const last = order.statusHistory?.at(-1);
        if (last?.status !== "cancelled" || !["customer", "admin"].includes(last.actor)) return;
    }
    if (event !== "cancelled" && order.paymentMethod === "razorpay" && order.paymentStatus !== "paid") return;
    try {
        const claim = await Order.updateOne(
            { _id: order._id, user: order.user, emailAttempts: { $ne: event } },
            { $addToSet: { emailAttempts: event } },
            { timestamps: false },
        );
        if (!claim.modifiedCount) return;
        const [settings, customer] = await Promise.all([
            getOrderEmailSettings(),
            User.findById(order.user).select("email orderEmailsEnabled").lean(),
        ]);
        if (!settings.enabled || customer?.orderEmailsEnabled === false) return;
        if (!customer?.email) throw new Error("Missing recipient");
        await sendEmail({ to: customer.email, ...orderEmail(order) });
    } catch (error) {
        logServiceError(`order.email_${event}_failed`, error);
    }
}
