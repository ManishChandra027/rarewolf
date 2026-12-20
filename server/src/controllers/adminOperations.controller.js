import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";
import * as adminOperationsService from "../services/adminOperations.service.js";

const listLowStockProducts = asyncHandler(async (req, res) => {
    const result = await adminOperationsService.listLowStockProducts(req.validated.query);
    return res.status(200).json(new ApiResponse(200, result, "Low-stock products fetched successfully."));
});

const adjustProductStock = asyncHandler(async (req, res) => {
    const product = await adminOperationsService.adjustProductStock(
        req.validated.params.productId,
        req.validated.body.adjustment,
    );
    return res.status(200).json(new ApiResponse(200, { product }, "Product stock adjusted successfully."));
});

const listOrders = asyncHandler(async (req, res) => {
    const result = await adminOperationsService.listAdminOrders(req.validated.query);
    return res.status(200).json(new ApiResponse(200, result, "Admin orders fetched successfully."));
});

const getOrder = asyncHandler(async (req, res) => {
    const order = await adminOperationsService.getAdminOrder(req.validated.params.orderId);
    return res.status(200).json(new ApiResponse(200, { order }, "Admin order fetched successfully."));
});

export const updateOrderStatuses = asyncHandler(async (req, res) => {
    const { orderIds, status, reason } = req.validated.body;
    const results = [];
    for (const orderId of orderIds) {
        try {
            const order = await adminOperationsService.updateAdminOrderStatus(orderId, status, req.user._id, reason);
            results.push({ orderId, updated: true, status: order.status });
        } catch (error) {
            if (![404, 409].includes(error.statusCode)) throw error;
            results.push({ orderId, updated: false, message: error.message });
        }
    }
    res.json(new ApiResponse(200, { results }, "Order status requests processed."));
});

const updateOrderStatus = asyncHandler(async (req, res) => {
    const order = await adminOperationsService.updateAdminOrderStatus(
        req.validated.params.orderId,
        req.validated.body.status,
        req.user._id,
        req.validated.body.reason,
    );
    return res.status(200).json(new ApiResponse(200, { order }, "Order status updated successfully."));
});

export { adjustProductStock, getOrder, listLowStockProducts, listOrders, updateOrderStatus };
