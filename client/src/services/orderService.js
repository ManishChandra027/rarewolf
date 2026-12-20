import api from "../lib/axios.js";
import { apiHandler } from "../lib/apiHandler.js";

export const createOrder = (addressId, paymentMethod = "cod") =>
  apiHandler(() => api.post("/orders", { addressId, paymentMethod }));

export const createRazorpayPayment = (orderId) =>
  apiHandler(() => api.post(`/orders/${orderId}/razorpay`));

export const verifyRazorpayPayment = (orderId, paymentDetails) =>
  apiHandler(() =>
    api.post(`/orders/${orderId}/razorpay/verify`, paymentDetails),
  );

export const getOrders = () => apiHandler(() => api.get("/orders"));

export const reorder = (orderId) =>
  apiHandler(() => api.post(`/orders/${orderId}/reorder`));

export const getOrder = (orderId) =>
  apiHandler(() => api.get(`/orders/${orderId}`));

export const downloadReceipt = async (orderId, filename) => {
  const { data } = await api.get(`/orders/${orderId}/receipt`, {
    responseType: "blob",
  });
  if (data.type !== "application/pdf" || !data.size) {
    throw new Error("Invalid receipt");
  }
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Allow browsers time to start reading the download.
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
};

export const cancelOrder = (orderId) =>
  apiHandler(() => api.post(`/orders/${orderId}/cancel`));
