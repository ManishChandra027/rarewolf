import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";

import Order from "../src/models/order.model.js";
import { orderEvents } from "../src/services/orderEmail.service.js";
import Product from "../src/models/product.model.js";
import {
  cancelUserOrder,
  createRazorpayPaymentForOrder,
  expireStaleRazorpayOrders,
  handleRazorpayWebhook,
  verifyRazorpayPaymentForOrder,
} from "../src/services/order.service.js";

const restore = (t, object, key, value) => {
  const original = object[key];
  object[key] = value;
  t.after(() => { object[key] = original; });
};

const setCredentials = (t) => {
  const original = {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
  };
  process.env.RAZORPAY_KEY_ID = "rzp_test_example";
  process.env.RAZORPAY_KEY_SECRET = "test-secret";
  t.after(() => {
    if (original.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = original.keyId;
    if (original.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = original.keySecret;
  });
};

test("stale Razorpay order with no payment attempts expires and restores stock", async (t) => {
  const notify = t.mock.fn();
  orderEvents.on("transition", notify);
  t.after(() => orderEvents.off("transition", notify));
  setCredentials(t);
  const order = {
    _id: "order-expired",
    razorpayOrderId: "order_gateway_expired",
    paymentMethod: "razorpay",
    paymentStatus: "pending",
    status: "payment_pending",
    items: [{ product: "product-a", quantity: 2 }],
  };
  let stock = 1;
  restore(t, Order.db, "transaction", async (work) => work({}));
  restore(t, Order, "updateOne", async () => ({ matchedCount: 1 }));
  restore(t, Order, "find", () => ({
    sort() { return this; },
    limit() { return this; },
    lean: async () => [order],
  }));
  restore(t, Order, "findOneAndUpdate", async (_filter, update) => {
    Object.assign(order, update.$set);
    return order;
  });
  restore(t, Product, "updateOne", async (_filter, update) => {
    stock += update.$inc.stock;
    return { matchedCount: 1 };
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ items: [] }) });
  t.after(() => { globalThis.fetch = originalFetch; });

  await expireStaleRazorpayOrders(Date.now());
  assert.equal(order.status, "cancelled");
  assert.equal(notify.mock.callCount(), 0);
  assert.equal(stock, 3);
});

test("captured payment webhook atomically places a pending order", async (t) => {
  const order = {
    _id: "order-paid",
    razorpayOrderId: "order_gateway_paid",
    totalAmount: 125,
    paymentStatus: "pending",
    status: "payment_pending",
  };
  restore(t, Order, "findOne", async () => order);
  restore(t, Order, "findOneAndUpdate", async (_filter, update) => {
    Object.assign(order, update.$set);
    return order;
  });

  await handleRazorpayWebhook({
    event: "payment.captured",
    payload: { payment: { entity: {
      id: "pay_captured",
      order_id: "order_gateway_paid",
      amount: 12500,
      currency: "INR",
      status: "captured",
    } } },
  });
  assert.equal(order.status, "placed");
  assert.equal(order.paymentStatus, "paid");
  assert.equal(order.razorpayPaymentId, "pay_captured");
});

test("captured payment arriving after expiry is refunded idempotently", async (t) => {
  setCredentials(t);
  const order = {
    _id: "order-late",
    razorpayOrderId: "order_gateway_late",
    totalAmount: 125,
    paymentStatus: "pending",
    status: "cancelled",
  };
  restore(t, Order, "findOne", async () => order);
  restore(t, Order, "findOneAndUpdate", async () => null);
  restore(t, Order, "findById", async () => order);
  restore(t, Order, "updateOne", async (_filter, update) => {
    Object.assign(order, update.$set);
    return { matchedCount: 1 };
  });
  const originalFetch = globalThis.fetch;
  let refundRequest;
  globalThis.fetch = async (_url, options) => {
    refundRequest = options;
    return {
      ok: true,
      json: async () => ({ id: "rfnd_test", payment_id: "pay_late", status: "processed" }),
    };
  };
  t.after(() => { globalThis.fetch = originalFetch; });

  await handleRazorpayWebhook({
    event: "payment.captured",
    payload: { payment: { entity: {
      id: "pay_late",
      order_id: "order_gateway_late",
      amount: 12500,
      currency: "INR",
      status: "captured",
    } } },
  });
  assert.equal(order.paymentStatus, "refunded");
  assert.match(refundRequest.headers["X-Refund-Idempotency"], /^rw_order-late_pay_late$/);
});

const payment = {
  id: "pay_test", order_id: "order_test", currency: "INR", amount: 12500, status: "captured",
};
const captureEvent = { event: "payment.captured", payload: { payment: { entity: payment } } };

function fixture(t) {
  setCredentials(t);
  const order = {
    _id: "local", user: "owner", createdAt: new Date(), totalAmount: 125,
    paymentMethod: "razorpay", razorpayOrderId: payment.order_id,
    status: "payment_pending", paymentStatus: "pending",
    items: [{ product: "sku", quantity: 2 }],
  };
  const state = { order, stock: 0, attempts: { items: [] }, calls: 0, refunds: 0 };
  const matches = (filter) => Object.entries(filter).every(([key, value]) => {
    if (key === "$or") return value.some(matches);
    return value?.$in ? value.$in.includes(order[key]) : (order[key] ?? null) === value;
  });
  const update = (filter, change) => {
    if (!matches(filter)) return null;
    if (change.$push?.statusHistory) (order.statusHistory ??= []).push(change.$push.statusHistory);
    return Object.assign(order, change.$set);
  };
  restore(t, Order, "findOne", async (filter) => matches(filter) ? { ...order } : null);
  restore(t, Order, "findById", async () => ({ ...order }));
  restore(t, Order, "findOneAndUpdate", async (filter, change) => update(filter, change));
  restore(t, Order, "updateOne", async (filter, change) => ({ matchedCount: Number(!!update(filter, change)) }));
  restore(t, Order, "find", () => ({
    sort() { return this; }, limit() { return this; }, lean: async () => [{ ...order }],
  }));
  const session = {};
  restore(t, Order.db, "transaction", async (work) => work(session));
  restore(t, Product, "updateOne", async (filter, change, options) => {
    assert.equal(filter._id, "sku");
    assert.equal(options.session, session);
    state.stock += change.$inc.stock;
    return { matchedCount: 1 };
  });
  restore(t, globalThis, "fetch", async (url) => {
    state.calls++;
    let body;
    if (url.endsWith("/refund")) {
      state.refunds++;
      if (state.timeout) throw new Error("timeout");
      body = { id: "rfnd_test", payment_id: payment.id, status: state.refundStatus || "processed" };
    } else if (url.endsWith("/refunds/rfnd_test")) {
      body = { id: "rfnd_test", payment_id: payment.id, status: "processed" };
    } else if (url.endsWith("/payments/pay_test")) body = payment;
    else if (url.endsWith("/orders/order_test/payments")) body = state.attempts;
    else throw new Error("Unexpected gateway request");
    return { ok: true, json: async () => body };
  });
  return state;
}

const cancel = () => cancelUserOrder("owner", "local");
const retry = () => createRazorpayPaymentForOrder("owner", "local");
const verify = () => verifyRazorpayPaymentForOrder("owner", "local", {
  razorpay_order_id: payment.order_id,
  razorpay_payment_id: payment.id,
  razorpay_signature: createHmac("sha256", "test-secret").update("order_test|pay_test").digest("hex"),
});

test("dismissal and failed attempts allow immediate retry on the same gateway order or cancellation", async (t) => {
  const events = [];
  const notify = (order) => events.push(order.status);
  orderEvents.on("transition", notify);
  t.after(() => orderEvents.off("transition", notify));
  const state = fixture(t);
  assert.equal((await retry()).payment.id, payment.order_id);
  state.attempts.items.push({ ...payment, status: "failed" });
  const retries = await Promise.all([retry(), retry()]);
  assert.ok(retries.every((result) => result.payment.id === payment.order_id));
  assert.equal(state.order.status, "payment_pending");
  await cancel();
  assert.equal(state.order.paymentStatus, "unpaid");
  assert.equal(state.order.statusHistory[0].actor, "customer");
  assert.deepEqual(events, ["cancelled"]);
  assert.equal(state.order.statusHistory[0].timestamp, state.order.cancelledAt);
  await assert.rejects(retry(), { statusCode: 409 });
  assert.equal(state.stock, 2);
});

test("other users cannot cancel or retry and never reach Razorpay", async (t) => {
  const state = fixture(t);
  await assert.rejects(cancelUserOrder("other", "local"), { statusCode: 404 });
  await assert.rejects(createRazorpayPaymentForOrder("other", "local"), { statusCode: 409 });
  assert.equal(state.calls, 0);
  assert.equal(state.stock, 0);
});

test("processing, authorization, incomplete and mismatched gateway responses fail closed", async (t) => {
  const state = fixture(t);
  for (const response of [
    ...["created", "authorized", "processing"].map((status) => ({ items: [{ ...payment, status }] })),
    {}, { items: [], count: 1 }, { items: [{ ...payment, amount: 1 }] },
  ]) {
    state.attempts = response;
    await assert.rejects(cancel(), (error) => [409, 502].includes(error.statusCode));
    await assert.rejects(retry(), (error) => [409, 502].includes(error.statusCode));
  }
  assert.equal(state.order.status, "payment_pending");
  assert.equal(state.stock, 0);
});

test("captured payment wins reconciliation and paid cancellation stays blocked", async (t) => {
  const events = [];
  const notify = (order) => events.push(order.status);
  orderEvents.on("transition", notify);
  t.after(() => orderEvents.off("transition", notify));
  const state = fixture(t);
  state.attempts.items = [payment];
  await assert.rejects(cancel(), { statusCode: 409 });
  await assert.rejects(cancel(), { statusCode: 409 });
  await Promise.all([verify(), handleRazorpayWebhook(captureEvent)]);
  assert.equal(state.order.paymentStatus, "paid");
  assert.deepEqual(state.order.statusHistory.map((entry) => entry.status), ["placed"]);
  assert.deepEqual(events, ["placed"]);
  assert.equal(state.order.statusHistory[0].actor, "system");
  assert.equal(state.stock, 0);
  assert.equal(state.refunds, 0);
});

test("expired retry closes an unpaid order even before the scheduler runs", async (t) => {
  const state = fixture(t);
  state.order.createdAt = new Date(0);
  await assert.rejects(retry(), { statusCode: 409 });
  assert.equal(state.order.status, "cancelled");
  assert.equal(state.order.statusHistory[0].actor, "system");
  assert.equal(state.order.statusHistory[0].reason, "Payment window expired");
  assert.equal(state.stock, 2);
});

test("two cancellations racing expiry release stock once; late callbacks refund once", async (t) => {
  const state = fixture(t);
  state.order.createdAt = new Date(0);
  await Promise.allSettled([cancel(), cancel(), expireStaleRazorpayOrders()]);
  assert.equal(state.stock, 2);
  assert.equal(state.order.status, "cancelled");
  await Promise.all([
    handleRazorpayWebhook(captureEvent), handleRazorpayWebhook(captureEvent),
    assert.rejects(verify(), { statusCode: 409 }),
  ]);
  await handleRazorpayWebhook(captureEvent);
  assert.equal(state.refunds, 1);
  assert.equal(state.order.paymentStatus, "refunded");
  assert.equal(state.stock, 2);
});

test("verification and duplicate captures racing cancellation never both place and restock", async (t) => {
  const state = fixture(t);
  const results = await Promise.allSettled([verify(), handleRazorpayWebhook(captureEvent), cancel()]);
  assert.equal(results[1].status, "fulfilled");
  if (state.order.status === "placed") {
    assert.equal(state.order.paymentStatus, "paid");
    assert.equal(state.stock, 0);
    assert.equal(state.refunds, 0);
  } else {
    assert.equal(state.order.paymentStatus, "refunded");
    assert.equal(state.stock, 2);
    assert.equal(state.refunds, 1);
  }
});

test("maintenance discovers a missed late capture and polls an accepted refund without posting twice", async (t) => {
  const state = fixture(t);
  await cancel();
  state.refundStatus = "pending";
  state.attempts.items = [payment];
  await expireStaleRazorpayOrders(Date.now() + 31 * 60000);
  assert.equal(state.order.paymentStatus, "refund_pending");
  assert.equal(state.order.razorpayRefundId, "rfnd_test");
  await expireStaleRazorpayOrders(Date.now() + 40 * 60000);
  assert.equal(state.order.paymentStatus, "refunded");
  assert.equal(state.refunds, 1);
  assert.equal(state.stock, 2);
});

test("duplicate and out-of-order refund notifications cannot regress a completed refund", async (t) => {
  const state = fixture(t);
  await cancel();
  state.refundStatus = "pending";
  await handleRazorpayWebhook(captureEvent);
  const notify = (event) => handleRazorpayWebhook({
    event, payload: { refund: { entity: { id: "rfnd_test", payment_id: payment.id } } },
  });
  await notify("refund.failed");
  assert.equal(state.order.paymentStatus, "refund_failed");
  await notify("refund.processed");
  await notify("refund.processed");
  await notify("refund.failed");
  assert.equal(state.order.paymentStatus, "refunded");
  assert.equal(state.refunds, 1);
});

test("expiry leaves authorization reserved, then retry discovers capture without a new checkout", async (t) => {
  const state = fixture(t);
  state.order.createdAt = new Date(0);
  state.attempts.items = [{ ...payment, status: "authorized" }];
  await expireStaleRazorpayOrders();
  assert.equal(state.order.status, "payment_pending");
  state.attempts.items = [payment];
  const response = await retry();
  assert.equal(response.alreadyPaid, true);
  assert.equal(response.payment, null);
  assert.equal(state.stock, 0);
});

test("maintenance resumes a timed-out refund", async (t) => {
  const state = fixture(t);
  await cancel();
  state.timeout = true;
  await assert.rejects(handleRazorpayWebhook(captureEvent), { statusCode: 502 });
  assert.equal(state.order.paymentStatus, "refund_pending");
  state.timeout = false;
  state.attempts.items = [payment];
  await expireStaleRazorpayOrders(Date.now() + 600000);
  assert.equal(state.order.paymentStatus, "refunded");
  assert.equal(state.stock, 2);
});
