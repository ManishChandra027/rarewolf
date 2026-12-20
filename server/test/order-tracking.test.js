import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import Order from "../src/models/order.model.js";
import User from "../src/models/user.model.js";
import adminRoutes from "../src/routes/admin.routes.js";
import orderRoutes from "../src/routes/order.routes.js";
import errorHandler from "../src/middleware/error.middleware.js";
import { updateAdminOrderStatus } from "../src/services/adminOperations.service.js";
import { orderEvents } from "../src/services/orderEmail.service.js";

const orderId = "1234567890abcdef12345678";

function fixture(t) {
    const order = {
        _id: orderId, user: "owner", status: "placed", paymentMethod: "cod", paymentStatus: "pending",
    };
    t.mock.method(Order, "exists", async () => true);
    t.mock.method(Order, "findOne", (filter) => ({
        lean: async () => filter._id === orderId && filter.user === order.user ? {
            ...order,
            statusHistory: order.statusHistory?.map(({ status, actor, timestamp }) => ({ status, actor, timestamp })),
        } : null,
    }));
    t.mock.method(Order, "findOneAndUpdate", async (filter, update) => {
        if (!filter.status.$in.includes(order.status)) return null;
        if (!filter.$or.some((rule) => Object.entries(rule).every(([key, value]) => order[key] === value))) return null;
        Object.assign(order, update.$set);
        (order.statusHistory ??= []).push(update.$push.statusHistory);
        return order;
    });
    return order;
}

test("COD progression is atomic, forward only, and does not backfill legacy timestamps", async (t) => {
    const events = [];
    const notify = (order) => events.push([order.status, order.paymentStatus]);
    orderEvents.on("transition", notify);
    t.after(() => orderEvents.off("transition", notify));
    const order = fixture(t);
    const advance = (status) => updateAdminOrderStatus(orderId, status, "admin");
    await assert.rejects(advance("shipped"), { statusCode: 409 });
    const attempts = await Promise.allSettled([advance("processing"), advance("processing")]);
    assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
    await advance("shipped");
    assert.equal(order.paymentStatus, "pending");
    await assert.rejects(advance("processing"), { statusCode: 409 });
    await advance("delivered");
    for (const target of ["delivered", "processing", "shipped"]) {
        await assert.rejects(advance(target), { statusCode: 409 });
    }
    assert.equal(order.paymentStatus, "paid");
    assert.deepEqual(events, [["delivered", "paid"]]);
    assert.deepEqual(order.statusHistory.map((entry) => entry.status), ["processing", "shipped", "delivered"]);
    for (const entry of order.statusHistory) {
        assert.ok(entry.timestamp instanceof Date);
        assert.equal(entry.actor, "admin");
        assert.equal(entry.actorId, "admin");
    }
});

test("online fulfillment requires a capture and cannot reopen cancelled orders", async (t) => {
    const order = fixture(t);
    order.paymentMethod = "razorpay";
    for (const status of ["payment_pending", "placed", "cancelled"]) {
        order.status = status;
        await assert.rejects(updateAdminOrderStatus(orderId, "processing", "admin"), { statusCode: 409 });
    }
    order.paymentStatus = "paid";
    await assert.rejects(updateAdminOrderStatus(orderId, "processing", "admin"), { statusCode: 409 });
    order.status = "placed";
    await updateAdminOrderStatus(orderId, "processing", "admin");
    assert.equal(order.statusHistory.length, 1);
});

test("only admins can advance status; only owners can read the saved customer timeline", async (t) => {
    const order = fixture(t);
    const previous = process.env.ACCESS_TOKEN_SECRET;
    process.env.ACCESS_TOKEN_SECRET = "tracking-test-only";
    t.after(() => {
        if (previous === undefined) delete process.env.ACCESS_TOKEN_SECRET;
        else process.env.ACCESS_TOKEN_SECRET = previous;
    });
    t.mock.method(User, "findById", async (_id) => ({ _id, role: _id === "staff" ? "admin" : "user" }));
    const app = express();
    app.use(express.json());
    app.use("/admin", adminRoutes);
    app.use("/orders", orderRoutes);
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = (_id) => ({
        "Content-Type": "application/json",
        ...(_id && { Authorization: `Bearer ${jwt.sign({ _id }, process.env.ACCESS_TOKEN_SECRET)}` }),
    });
    const patch = (id, extra) => fetch(`${base}/admin/orders/${orderId}/status`, {
        method: "PATCH", headers: headers(id), body: JSON.stringify({ status: "processing", ...extra }),
    });
    const get = (id) => fetch(`${base}/orders/${orderId}`, { headers: headers(id) });
    assert.equal((await patch(null)).status, 401);
    assert.equal((await patch("owner")).status, 403);
    assert.equal((await get("other")).status, 404);
    for (const invalid of [{ timestamp: new Date() }, { actorId: "other" }, { statusHistory: [] },
        { reason: "not cancelling" }, { status: "cancelled", reason: "x".repeat(201) }]) {
        assert.equal((await patch("staff", invalid)).status, 400);
    }
    assert.equal(order.statusHistory, undefined);
    const updated = (await (await patch("staff")).json()).data.order;
    assert.equal(updated.status, "processing");
    assert.equal(order.statusHistory[0].actorId, "staff");
    const customer = (await (await get("owner")).json()).data.order;
    assert.equal(customer.status, updated.status);
    assert.equal(customer.statusHistory[0].timestamp, updated.statusHistory[0].timestamp);
    assert.equal(customer.statusHistory[0].actorId, undefined);
    assert.equal((await patch("staff")).status, 409);
    assert.equal(order.statusHistory.length, 1);

    const events = [];
    const notify = (updated) => events.push([updated.status, updated.paymentStatus]);
    orderEvents.on("transition", notify);
    t.after(() => orderEvents.off("transition", notify));
    const bulk = (id, status, orderIds = [orderId]) => fetch(`${base}/admin/orders/status`, {
        method: "PATCH", headers: headers(id), body: JSON.stringify({ orderIds, status }),
    });
    assert.equal((await bulk("owner", "shipped")).status, 403);
    assert.equal((await bulk("staff", "shipped", [orderId, orderId])).status, 400);
    assert.equal((await bulk("staff", "shipped")).status, 200);
    assert.deepEqual(events, []);
    for (const updated of [true, false]) {
        const response = await bulk("staff", "delivered");
        assert.equal((await response.json()).data.results[0].updated, updated);
    }
    assert.deepEqual(events, [["delivered", "paid"]]);
    assert.equal((await (await get("owner")).json()).data.order.paymentStatus, "paid");
});
