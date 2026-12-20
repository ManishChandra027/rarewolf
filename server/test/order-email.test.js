import assert from "node:assert/strict";
import test from "node:test";
import nodemailer from "nodemailer";
import Order from "../src/models/order.model.js";
import User from "../src/models/user.model.js";
import OrderEmailSettings from "../src/models/orderEmailSettings.model.js";
import { orderEmail } from "../src/utils/orderEmail.js";
import { sendOrderNotification } from "../src/services/orderEmail.service.js";

Object.assign(process.env, {
    CLIENT_URL: "https://shop.example.com",
    SMTP_HOST: "smtp.invalid", SMTP_PORT: "587", SMTP_FROM: "test@example.test",
    SMTP_USER: "test", SMTP_PASS: "test",
});

test("new customers opt in to order emails; existing preferences are preserved", () => {
    assert.equal(new User().orderEmailsEnabled, false);
    assert.equal(User.hydrate({}).orderEmailsEnabled, true);
    for (const enabled of [true, false]) {
        assert.equal(User.hydrate({ orderEmailsEnabled: enabled }).orderEmailsEnabled, enabled);
    }
});

const order = {
    _id: "abcdef12345678901234abcd", user: "owner", createdAt: new Date("2026-12-18T21:00:00Z"),
    status: "placed", paymentMethod: "cod", paymentStatus: "pending",
    razorpayPaymentId: "private-id",
    items: [
        { name: "Tea & <script>", quantity: 2, unitPrice: 99.5, lineTotal: 199, image: "/tea.png" },
        { name: "Oats", quantity: 1, unitPrice: 100, lineTotal: 100, image: "javascript:alert(1)" },
    ],
    subtotal: 299, shippingAmount: 30, totalAmount: 319,
    deliveryAddress: {
        fullName: "Asha Singh", addressLine1: '<img onerror="alert()">',
        city: "Delhi", state: "Delhi", pinCode: "110001", country: "India",
    },
};

test("confirmation uses snapshot prices, delivery, safe images, escaping and plain text", () => {
    const { html, text, subject } = orderEmail(order);
    assert.match(subject, /Order confirmed.*1234ABCD/);
    for (const content of [html, text]) {
        for (const expected of ["Hi Asha", "19 Dec 2026", "Qty 2 × ₹99.50", "₹199.00",
            "₹299.00", "-₹10.00", "₹30.00", "₹319.00", "Cash on Delivery", "Payment pending",
            "https://shop.example.com/orders/" + order._id]) {
            assert.ok(content.includes(expected), expected);
        }
        assert.doesNotMatch(content, /private-id|javascript:|\bPaid\b/);
    }
    assert.match(html, /Tea &amp; &lt;script&gt;/);
    assert.match(html, /&lt;img onerror=&quot;/);
    assert.match(html, /https:\/\/shop.example.com\/tea.png/);
    assert.doesNotMatch(html, /<script>|<img onerror/);
    assert.ok(text.includes("Tea & <script>"));
});

test("short status emails omit line items and escape the public cancellation reason", () => {
    for (const status of ["delivered", "cancelled"]) {
        const { subject, text, html } = orderEmail({
            ...order, status, paymentStatus: status === "delivered" ? "paid" : "pending",
            statusHistory: [{ status, reason: "<b>Unavailable</b>", actorId: "private-admin" }],
        });
        assert.ok(subject.includes(status));
        assert.doesNotMatch(html + text, /Oats|private-admin/);
        if (status === "cancelled") {
            assert.match(html, /&lt;b&gt;Unavailable/);
            assert.match(text, /No payment recorded/);
        } else {
            for (const content of [html, text]) {
                assert.match(content, /Cash on Delivery · Paid/);
                assert.doesNotMatch(content, /Payment pending/);
            }
        }
    }
});

test("order mail respects server, store and customer switches independently", async (t) => {
    const previous = process.env.ORDER_EMAILS_ENABLED;
    t.after(() => {
        if (previous === undefined) delete process.env.ORDER_EMAILS_ENABLED;
        else process.env.ORDER_EMAILS_ENABLED = previous;
    });
    let store = true, customer = true;
    const claim = t.mock.method(Order, "updateOne", async () => ({ modifiedCount: 1 }));
    t.mock.method(OrderEmailSettings, "findById", () => ({ lean: async () => ({ enabled: store }) }));
    t.mock.method(User, "findById", () => ({
        select: () => ({ lean: async () => ({ email: "test@example.test", orderEmailsEnabled: customer }) }),
    }));
    const smtp = t.mock.method(nodemailer, "createTransport", () => ({}));
    process.env.ORDER_EMAILS_ENABLED = "false";
    await sendOrderNotification(order);
    assert.equal(claim.mock.callCount(), 0);
    process.env.ORDER_EMAILS_ENABLED = "true";
    store = false;
    await sendOrderNotification(order);
    store = true;
    customer = false;
    await sendOrderNotification(order);
    assert.equal(smtp.mock.callCount(), 0);
});

test("payment gates, durable claims, recipient lookup and SMTP failure isolation", async (t) => {
    t.mock.method(OrderEmailSettings, "findById", () => ({ lean: async () => null }));
    const attempts = new Set();
    const sent = [];
    t.mock.method(Order, "updateOne", async (filter, update) => {
        const event = update.$addToSet.emailAttempts;
        assert.equal(filter.emailAttempts.$ne, event);
        assert.equal(filter.user, order.user);
        if (attempts.has(event)) return { modifiedCount: 0 };
        attempts.add(event);
        return { modifiedCount: 1 };
    });
    t.mock.method(User, "findById", () => ({
        select: () => ({ lean: async () => ({ email: "customer@example.test" }) }),
    }));
    t.mock.method(nodemailer, "createTransport", () => ({
        sendMail: async (message) => {
            sent.push(message);
            if (sent.length === 2) throw new Error("simulated SMTP outage");
        },
    }));
    const online = { ...order, paymentMethod: "razorpay" };
    await sendOrderNotification({ ...online, status: "payment_pending" });
    await sendOrderNotification(online);
    await sendOrderNotification({ ...online, paymentStatus: "unpaid" });
    assert.equal(attempts.size, 0);
    const captured = { ...online, paymentStatus: "paid" };
    await Promise.all([sendOrderNotification(captured), sendOrderNotification(captured)]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "customer@example.test");
    assert.match(sent[0].text, /Razorpay · Paid/);
    for (const status of ["processing", "shipped", "payment_pending"]) {
        await sendOrderNotification({ ...captured, status });
    }
    const cancelled = { ...online, status: "cancelled", paymentStatus: "refund_pending" };
    await sendOrderNotification({ ...cancelled, statusHistory: [{ status: "cancelled", actor: "system" }] });
    assert.equal(sent.length, 1);
    await sendOrderNotification({ ...captured, status: "delivered" });
    await sendOrderNotification({ ...captured, status: "delivered" });
    assert.equal(sent.length, 2);
    const manual = { ...cancelled, statusHistory: [{ status: "cancelled", actor: "admin" }] };
    await sendOrderNotification(manual);
    await sendOrderNotification({ ...manual, paymentStatus: "refunded" });
    assert.equal(sent.length, 3);
    assert.match(sent[2].text, /Refund pending/);
});
