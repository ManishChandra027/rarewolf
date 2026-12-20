import assert from "node:assert/strict";
import test from "node:test";
import { Types } from "mongoose";
import Cart from "../src/models/cart.model.js";
import Category from "../src/models/category.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { reorder } from "../src/services/order.service.js";

function setup(t) {
    const id = () => new Types.ObjectId();
    const product = (name, overrides = {}) => ({
        _id: id(), name, isActive: true, category: id(), stock: 200, price: 399, ...overrides,
    });
    const book = product("Book");
    const tea = product("Tea");
    const extra = product("Extra");
    const products = [book, tea, extra];
    const line = (p, quantity) => ({ product: p._id, name: p.name, quantity, unitPrice: 99 });
    const order = { _id: id(), user: id(), createdAt: new Date(), status: "delivered", items: [line(book, 2), line(tea, 1)] };
    const state = { cart: null, writes: 0 };
    const populate = async function () {
        this.items = this.items.map((item) => ({
            ...item, product: products.find((p) => p._id.equals(item.product)),
        }));
    };
    const save = (data) => {
        state.writes++;
        state.cart = { ...data, _id: id(), updatedAt: new Date() };
        return { ...state.cart, populate };
    };
    t.mock.method(Order, "findOne", (filter) => ({
        lean: async () => order.user.equals(filter.user) && order._id.equals(filter._id) ? order : null,
    }));
    t.mock.method(Product, "findOne", ({ _id }) => ({
        select: async () => products.find((p) => p._id.equals(_id)),
    }));
    t.mock.method(Category, "findOne", ({ _id }) => ({ select: async () => _id }));
    t.mock.method(Cart, "findOne", () => ({ lean: async () => state.cart }));
    t.mock.method(Cart, "create", async (data) => {
        if (state.cart) throw Object.assign(new Error("Duplicate"), { code: 11000 });
        return save(data);
    });
    t.mock.method(Cart, "findOneAndUpdate", async (filter, update) => {
        if (filter.items !== state.cart.items) return null;
        return save(update.$set);
    });
    return { order, book, tea, extra, line, state, again: () => reorder(order.user, order._id) };
}

test("delivered order adds all products at live prices and leaves historical prices untouched", async (t) => {
    const { again, order, book } = setup(t);
    const { added, skipped, cart } = await again();
    assert.equal(added, 2);
    assert.deepEqual(skipped, []);
    assert.equal(cart.items[0].product.price, 399);
    assert.equal(order.items[0].unitPrice, 99);
    assert.equal(book.stock, 200);
});

test("cancelled and expired orders merge repeated products and preserve unrelated items", async (t) => {
    const { again, order, book, extra, state, line } = setup(t);
    order.status = "cancelled";
    order.paymentStatus = "unpaid";
    order.items.push(line(book, 3));
    state.cart = { items: [line(extra, 4), line(book, 1)] };
    const { cart, added } = await again();
    assert.equal(added, 2);
    assert.deepEqual(cart.items.map((i) => [i.product.name, i.quantity]), [
        ["Extra", 4], ["Book", 6], ["Tea", 1],
    ]);
});

test("partial reorder skips missing, inactive and sold-out products with individual reasons", async (t) => {
    const { again, order, tea, extra, line } = setup(t);
    tea.stock = 0;
    extra.isActive = false;
    order.items.push(line(extra, 1), line({ _id: new Types.ObjectId(), name: "Deleted" }, 2));
    const { added, skipped, cart } = await again();
    assert.equal(added, 1);
    assert.equal(cart.items.length, 1);
    assert.deepEqual(skipped.map((s) => s.name), ["Tea", "Extra", "Deleted"]);
    assert.match(skipped[0].reason, /out of stock/i);
    assert.match(skipped[1].reason, /inactive/i);
    assert.match(skipped[2].reason, /no longer exists/i);
});

test("combined stock and 99-unit limits reject whole quantities without a cart write", async (t) => {
    const { again, book, tea, state, line } = setup(t);
    book.stock = 3;
    state.cart = { items: [line(book, 2), line(tea, 99)] };
    const { added, skipped } = await again();
    assert.equal(added, 0);
    assert.match(skipped[0].reason, /stock/);
    assert.match(skipped[1].reason, /99/);
    assert.equal(state.writes, 0);
    assert.deepEqual(state.cart.items.map((i) => i.quantity), [2, 99]);
});

test("unauthenticated, non-owner and active-order requests cannot update the cart", async (t) => {
    const { order, again, state } = setup(t);
    await assert.rejects(reorder(null, order._id), { statusCode: 401 });
    await assert.rejects(reorder(new Types.ObjectId(), order._id), { statusCode: 404 });
    for (const status of ["payment_pending", "placed", "processing", "shipped"]) {
        order.status = status;
        await assert.rejects(again(), { statusCode: 409 });
    }
    assert.equal(state.writes, 0);
});

for (const existing of [true, false]) {
    test(`rapid duplicate submissions only merge once (existing cart: ${existing})`, async (t) => {
        const { again, state } = setup(t);
        if (existing) state.cart = { items: [] };
        const results = await Promise.allSettled([again(), again()]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        await assert.rejects(again(), { statusCode: 409 });
        assert.equal(state.writes, 1);
    });
}
