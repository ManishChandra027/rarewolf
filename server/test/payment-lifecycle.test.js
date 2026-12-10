import assert from "node:assert/strict";
import test from "node:test";

import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { expireStaleRazorpayOrders, handleRazorpayWebhook } from "../src/services/order.service.js";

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
