import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import jwt from "jsonwebtoken";
import PDFDocument from "pdfkit";
import Order from "../src/models/order.model.js";
import User from "../src/models/user.model.js";
import orderRoutes from "../src/routes/order.routes.js";
import errorHandler from "../src/middleware/error.middleware.js";
import { generateReceipt, receiptFilename } from "../src/services/receipt.service.js";

const snapshot = {
    _id: "abcdef12345678901234abcd",
    createdAt: new Date("2026-01-12T20:00:00Z"),
    status: "placed", paymentMethod: "cod", paymentStatus: "pending",
    deliveryAddress: {
        fullName: "Original Name", addressLine1: "Original Street",
        city: "Jalandhar", state: "Punjab", pinCode: "144001", country: "India",
    },
    items: [{
        name: "Original product", quantity: 2, unitPrice: 299.5, lineTotal: 599,
        product: { name: "Changed product", price: 800 },
    }],
    subtotal: 599, shippingAmount: 35, totalAmount: 614,
    razorpayPaymentId: "private-payment-id", razorpayOrderId: "private-gateway-id",
};

// Observe the text sent to the real PDF renderer without adding a PDF parser to the app.
const observeText = (t) => {
    const spy = t.mock.method(PDFDocument.prototype, "text");
    return () => spy.mock.calls.map((call) => call.arguments[0]);
};

test("COD receipt uses snapshots, stored totals, IST dates and INR without payment identifiers", async (t) => {
    const read = observeText(t);
    const { filename, pdf } = await generateReceipt(snapshot);
    assert.equal(filename, "rarewolf-order-RW-1234ABCD.pdf");
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    assert.match(pdf.toString("latin1"), /%%EOF\s*$/);
    const text = read();
    for (const field of [
        "Order Receipt", "Original Name", "Original product", "Cash on Delivery", "Payment pending",
        "₹299.50", "₹599.00", "₹35.00", "Discount", "-₹20.00", "₹614.00",
    ]) assert.ok(text.includes(field), field);
    assert.match(text.join(" "), /13 Jan 2026/);
    assert.match(text.join(" "), /Original Street/);
    assert.doesNotMatch(text.join(" "), /Paid|Changed product|800\.00|private-|GST/);
});

test("unconfirmed and unpaid Razorpay orders are not eligible", async () => {
    for (const status of ["payment_pending", "cancelled", "placed"]) {
        for (const paymentStatus of ["pending", "unpaid"]) {
            const order = { ...snapshot, paymentMethod: "razorpay", status, paymentStatus };
            assert.equal(receiptFilename(order), null);
            await assert.rejects(generateReceipt(order), { statusCode: 409 });
        }
    }
});

for (const [paymentStatus, label] of Object.entries({
    paid: "Paid", refunded: "Refunded", refund_failed: "Refund failed", refund_pending: "Refund pending",
})) {
    test(`Razorpay receipt accurately labels ${paymentStatus}`, async (t) => {
        const read = observeText(t);
        const cancelled = paymentStatus !== "paid";
        await generateReceipt({
            ...snapshot, paymentMethod: "razorpay", paymentStatus, totalAmount: 634,
            status: cancelled ? "cancelled" : "delivered",
            cancelledAt: cancelled ? new Date() : null,
        });
        assert.ok(read().includes(label));
        assert.ok(read().includes("Razorpay"));
        assert.equal(read().includes("Cancelled on"), cancelled);
        assert.equal(read().includes("Paid"), !cancelled);
        assert.ok(!read().includes("Discount"));
    });
}

test("long names paginate with repeated headings, all items and one total", async (t) => {
    const read = observeText(t);
    const items = Array.from({ length: 40 }, (_, i) => ({
        ...snapshot.items[0], name: `Product ${i} ${"long description ".repeat(8)}`.trim(),
    }));
    const { pdf } = await generateReceipt({
        ...snapshot, items, subtotal: 23960, totalAmount: 23995,
    });
    const pages = pdf.toString("latin1").match(/\/Type \/Page\b/g).length;
    assert.ok(pages > 1);
    assert.equal(read().filter((value) => value === "Unit price").length, pages);
    assert.equal(read().filter((value) => value === "Order total").length, 1);
    for (const item of items) assert.ok(read().includes(item.name));
});

test("receipt route requires authentication and ownership and sends private PDF attachments", async (t) => {
    const previous = process.env.ACCESS_TOKEN_SECRET;
    process.env.ACCESS_TOKEN_SECRET = "receipt-test-only";
    t.after(() => {
        if (previous === undefined) delete process.env.ACCESS_TOKEN_SECRET;
        else process.env.ACCESS_TOKEN_SECRET = previous;
    });
    t.mock.method(User, "findById", async (_id) => ({ _id }));
    const order = { ...snapshot, status: "cancelled", cancelledAt: new Date() };
    t.mock.method(Order, "findOne", (filter) => ({
        lean: async () => filter.user === "owner" && filter._id === order._id ? { ...order } : null,
    }));
    const app = express();
    app.use("/orders", orderRoutes);
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}/orders/${order._id}`;
    const headers = (_id) => ({
        Authorization: `Bearer ${jwt.sign({ _id }, process.env.ACCESS_TOKEN_SECRET)}`,
    });
    assert.equal((await fetch(url + "/receipt")).status, 401);
    assert.equal((await fetch(url + "/receipt", { headers: headers("other") })).status, 404);
    const auth = { headers: headers("owner") };
    const detail = await (await fetch(url, auth)).json();
    assert.equal(detail.data.order.receiptFilename, receiptFilename(order));
    const response = await fetch(url + "/receipt", auth);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/pdf");
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.match(response.headers.get("content-disposition"), /attachment.*RW-1234ABCD\.pdf/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
    order.paymentMethod = "razorpay";
    assert.equal((await fetch(url + "/receipt", auth)).status, 409);
});
