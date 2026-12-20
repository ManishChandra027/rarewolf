import ApiResponse from "../utils/ApiResponse.js";
import asyncHandler from "../utils/asyncHandler.js";
import * as adminOverviewService from "../services/adminOverview.service.js";
import { getOrderEmailSettings, setOrderEmailSettings } from "../services/orderEmail.service.js";

const getDashboard = asyncHandler(async (_req, res) => {
    const [dashboard, orderEmails] = await Promise.all([
        adminOverviewService.getAdminDashboard(), getOrderEmailSettings(),
    ]);
    dashboard.orderEmails = orderEmails;
    return res.status(200).json(new ApiResponse(200, dashboard, "Admin dashboard fetched successfully."));
});

export const updateOrderEmails = asyncHandler(async (req, res) => {
    const orderEmails = await setOrderEmailSettings(req.validated.body.enabled);
    res.json(new ApiResponse(200, { orderEmails }, "Order email settings saved."));
});

const listCustomers = asyncHandler(async (req, res) => {
    const result = await adminOverviewService.listAdminCustomers(req.validated.query);
    return res.status(200).json(new ApiResponse(200, result, "Customers fetched successfully."));
});

const listCustomerOrders = asyncHandler(async (req, res) => {
    const result = await adminOverviewService.listCustomerOrders(
        req.validated.params.customerId,
        req.validated.query,
    );
    return res.status(200).json(new ApiResponse(200, result, "Customer orders fetched successfully."));
});

export { getDashboard, listCustomerOrders, listCustomers };
