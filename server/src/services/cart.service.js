import Cart from "../models/cart.model.js";
import Category from "../models/category.model.js";
import Product from "../models/product.model.js";
import ApiError from "../utils/ApiError.js";

const getCurrentCart = async (userId) => {
    const cart = await Cart.findOne({ user: userId }).populate({
        path: "items.product",
        select: "name slug price mrp rating images stock isActive",
    });

    return cart;
};

const populateCartProducts = async (cart) => {
    await cart.populate({
        path: "items.product",
        select: "name slug price mrp rating images stock isActive",
    });
    return cart;
};

const getAvailableProduct = async (productId) => {
    const product = await Product.findOne({ _id: productId }).select("stock category isActive");

    if (!product) {
        throw new ApiError(404, "Product no longer exists.");
    }
    if (product.isActive === false) throw new ApiError(404, "Product is inactive.");

    const category = await Category.findOne({
        _id: product.category,
        isActive: true,
    }).select("_id");

    if (!category) {
        throw new ApiError(404, "Product category is unavailable.");
    }

    return product;
};

const validateQuantity = (product, quantity) => {
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 99) {
        throw new ApiError(409, "Cart limit is 99 units per product.");
    }
    if (quantity > product.stock) {
        throw new ApiError(409, product.stock > 0
            ? `Only ${product.stock} in stock, including units already in your cart.`
            : "Out of stock.");
    }
};

const mergeItem = (items, product, quantity) => {
    const existing = items.find((item) => item.product.equals(product._id));
    const total = (existing?.quantity ?? 0) + quantity;
    validateQuantity(product, total);
    if (existing) existing.quantity = total;
    else items.push({ product: product._id, quantity });
};

const addCartItem = async (userId, productId, quantity) => {
    const product = await getAvailableProduct(productId);
    validateQuantity(product, quantity);

    let cart = await Cart.findOne({ user: userId });
    let createdNewCart = false;

    if (!cart) {
        try {
            cart = await Cart.create({
                user: userId,
                items: [{ product: product._id, quantity }],
            });
            createdNewCart = true;
        } catch (error) {
            if (error.code !== 11000) throw error;
            cart = await Cart.findOne({ user: userId });
        }
    }

    if (!cart) {
        throw new ApiError(500, "Unable to create the shopping cart.");
    }

    if (!createdNewCart) {
        mergeItem(cart.items, product, quantity);
        await cart.save();
    }

    return populateCartProducts(cart);
};

const updateCartItem = async (userId, productId, quantity) => {
    const cart = await Cart.findOne({ user: userId });
    if (!cart) throw new ApiError(404, "Cart item not found.");

    const item = cart.items.find((cartItem) =>
        cartItem.product.equals(productId)
    );
    if (!item) throw new ApiError(404, "Cart item not found.");

    const product = await getAvailableProduct(productId);
    validateQuantity(product, quantity);

    item.quantity = quantity;
    await cart.save();
    return populateCartProducts(cart);
};

const removeCartItem = async (userId, productId) => {
    const cart = await Cart.findOne({ user: userId });
    if (!cart) throw new ApiError(404, "Cart item not found.");

    const initialLength = cart.items.length;
    cart.items = cart.items.filter(
        (item) => !item.product.equals(productId)
    );
    if (cart.items.length === initialLength) {
        throw new ApiError(404, "Cart item not found.");
    }

    await cart.save();
    return populateCartProducts(cart);
};

const addOrderItemsToCart = async (userId, order) => {
    const cart = await Cart.findOne({ user: userId }).lean();
    const conflict = new ApiError(409, "Cart recently updated. Check your cart before trying again.");
    if (cart?.lastReorder?.order?.equals(order._id) && Date.now() - cart.lastReorder.at < 3000) {
        throw conflict;
    }

    const items = cart?.items.map((item) => ({ ...item })) ?? [];
    const requested = new Map();
    const skipped = [];
    for (const { product, name, quantity } of order.items) {
        if (!product) {
            skipped.push({ name, quantity, reason: "Product no longer exists." });
            continue;
        }
        const key = product.toString();
        const previous = requested.get(key);
        if (previous) previous.quantity += quantity;
        else requested.set(key, { product, name, quantity });
    }

    let added = 0;
    for (const { product, name, quantity } of requested.values()) {
        try {
            mergeItem(items, await getAvailableProduct(product), quantity);
            added++;
        } catch (error) {
            if (!(error instanceof ApiError) || ![404, 409].includes(error.statusCode)) throw error;
            skipped.push({ name, quantity, reason: error.message });
        }
    }
    if (!added) return { added, skipped };

    // Save the entire merge once. A concurrent cart change must not be overwritten.
    const changes = { items, lastReorder: { order: order._id, at: new Date() } };
    let saved;
    try {
        saved = cart
            ? await Cart.findOneAndUpdate(
                { _id: cart._id, user: userId, updatedAt: cart.updatedAt, items: cart.items },
                { $set: changes, $inc: { __v: 1 } },
                { returnDocument: "after", runValidators: true },
            )
            : await Cart.create({ user: userId, ...changes });
    } catch (error) {
        if (error.code === 11000) throw conflict;
        throw error;
    }
    if (!saved) throw conflict;
    return { added, skipped, cart: await populateCartProducts(saved) };
};

export { addCartItem, addOrderItemsToCart, getCurrentCart, removeCartItem, updateCartItem };
