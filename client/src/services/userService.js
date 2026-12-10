import api from "../lib/axios.js";
import { apiHandler } from "../lib/apiHandler";

export const getCurrentUser = () => apiHandler(() => api.get("/users/me"));

export const updateAccountDetails = (accountData) =>
  apiHandler(() => api.patch("/users/me", accountData));
