# RareWolf v2.0.0 HTTP API

The application release retains the `/api/v1` route prefix.

Local base URL is `http://localhost:8000/api/v1`. The tables use paths relative to this base. Send JSON with `Content-Type: application/json` unless an endpoint accepts files. Parameters such as `:productId` are MongoDB object IDs unless noted.

Most successful responses contain `success`, `statusCode`, `message`, and `data`. Health and webhook responses use their own shapes. Handle HTTP status codes and read the response `message` when available. Common statuses are 400 for invalid input, 401 for missing or invalid authentication, 403 for insufficient permissions, 404 for missing resources, 409 for conflicts and 429 for rate limits.

Protected routes accept an HTTP-only `accessToken` cookie or an `Authorization: Bearer <accessToken>` header. Use browser credentials for cookie-based requests. Refresh accepts the `refreshToken` cookie or a JSON `refreshToken`. Admin routes require an authenticated admin account.

## Health and public catalogue

| Method | Path | Input or result |
| --- | --- | --- |
| GET | `/health` | Returns 200 while MongoDB is connected and 503 otherwise. |
| GET | `/categories` | List active categories. |
| GET | `/categories/:slug` | Fetch an active category by slug. |
| GET | `/products` | Filter by `search`, category slug, `minPrice`, `maxPrice`, and `sort`. Supports `page` and `limit`. |
| GET | `/products/:slug` | Fetch an active product by slug. |

## Authentication and profile

| Method | Path | Input or result |
| --- | --- | --- |
| POST | `/auth/register` | Register with `fullName`, `email`, and `password`. |
| POST | `/auth/login` | Sign in with `identifier` and `password`. |
| POST | `/auth/logout` | End the authenticated session. |
| POST | `/auth/refresh-token` | Refresh the session using a valid refresh token. |
| PATCH | `/auth/change-password` | Send `currentPassword` and `updatedPassword` while signed in. |
| POST | `/auth/request-email-verification` | Request an OTP for the signed-in account. |
| POST | `/auth/verify-email` | Verify the signed-in account with `email` and `otp`. |
| POST | `/auth/forgot-password` | Start account recovery with `email`. |
| POST | `/auth/verify-reset-otp` | Verify the reset code with `email` and `otp`. |
| POST | `/auth/reset-password` | Use the verified reset session and send `newPassword`. |
| GET | `/users/me` | Read the current profile and default address. |
| PATCH | `/users/me` | Update the profile, including `fullName`. |

## Customer shopping

All routes in this section require a signed-in customer.

| Method | Path | Input or result |
| --- | --- | --- |
| GET | `/addresses` | List saved delivery addresses and the default address. |
| POST | `/addresses` | Send `fullName`, `phone`, `addressLine1`, `city`, `state`, and `pinCode`. Optional fields include `country` and `isDefault`. |
| PATCH | `/addresses/:addressId` | Update fields on a saved address. |
| DELETE | `/addresses/:addressId` | Remove a saved address. |
| GET | `/cart` | Read the current cart. |
| POST | `/cart/items` | Add a `productId` with optional `quantity` (default 1). |
| PATCH | `/cart/items/:productId` | Set `quantity` between 1 and 99. |
| DELETE | `/cart/items/:productId` | Remove an item from the cart. |
| GET | `/wishlist` | Read saved products. |
| POST | `/wishlist/items` | Save a `productId`. |
| DELETE | `/wishlist/items/:productId` | Remove a saved product. |
| GET | `/orders` | List the current customer’s orders. |
| POST | `/orders` | Check out the cart with `addressId` and optional `paymentMethod` (`cod` by default or `razorpay`). |
| GET | `/orders/:orderId` | Read the customer's order. `receiptFilename` is null when no receipt is available. |
| GET | `/orders/:orderId/receipt` | Download a private A4 PDF from the order snapshot. Confirmed COD and paid or refund-related Razorpay orders qualify, including cancellations. Returns 404 for another owner's order and 409 for ineligible orders. |
| POST | `/orders/:orderId/cancel` | Cancel an eligible order. |
| POST | `/orders/:orderId/reorder` | Merge a delivered or cancelled order (including expired orders) into the owner's cart. Returns `added` (distinct products), `skipped` (name, quantity, reason), and the updated `cart` when changed. No checkout or reservation. |
| POST | `/orders/:orderId/razorpay` | Retrieve checkout details or reconcile payment for an existing pending order. |
| POST | `/orders/:orderId/razorpay/verify` | Verify checkout using `razorpay_order_id`, `razorpay_payment_id`, and `razorpay_signature`. |

## Razorpay integration

Online checkout detects the MongoDB deployment at startup. Replica sets and sharded clusters use transactions. Standalone MongoDB uses per-product stock holds and the maintenance job resumes interrupted releases. Use a replica set in production for atomic multi-document updates.

Closing Checkout leaves the order in `payment_pending`. Retry and cancellation check the original gateway order first. Unresolved attempts return 409 and gateway errors return 502 without releasing stock. A verified capture places the order. Paid orders cannot be cancelled through these endpoints. Refund reconciliation covers late captures on closed orders. After 30 minutes unpaid orders close as `cancelled` / `unpaid` following reconciliation. Cancellation and expiry both restore reserved stock. Configure all three webhook events below for late captures and refund updates. Investigate `refund_failed` orders in the Razorpay dashboard.

For online checkout, pass the server-returned `data.keyId` and gateway order details in `data.payment` to Razorpay Checkout. The server supplies the amount in paise. After Checkout returns a successful callback, submit the three Razorpay fields to the verification endpoint. Use the server’s order status for confirmation.

| Method | Path | Input or result |
| --- | --- | --- |
| POST | `/webhooks/razorpay` | Accept signed raw JSON with `X-Razorpay-Signature`. Handles `payment.captured`, `refund.processed`, and `refund.failed`. |

## Admin

| Method | Path | Input or result |
| --- | --- | --- |
| GET | `/admin/me` | Read the current admin profile. |
| GET | `/admin/dashboard` | Read dashboard totals. |
| GET | `/admin/products` | List products with search, category, status, and pagination. |
| POST | `/admin/products` | Create a product. Use multipart `images` for up to five files. |
| GET | `/admin/products/:productId` | Read a product. |
| PATCH | `/admin/products/:productId` | Edit product details and optionally upload multipart `images`. |
| DELETE | `/admin/products/:productId` | Deactivate a product. |
| PATCH | `/admin/products/:productId/stock` | Apply a signed nonzero integer `adjustment` to stock. |
| GET | `/admin/inventory/low-stock` | List low-stock products by `threshold` (default 5) and pagination. |
| GET | `/admin/categories` | List categories with search, status, and pagination. |
| POST | `/admin/categories` | Create a category with `name`, `slug`, and a multipart `image`. |
| GET | `/admin/categories/:categoryId` | Read a category. |
| PATCH | `/admin/categories/:categoryId` | Edit a category or replace its multipart `image`. |
| DELETE | `/admin/categories/:categoryId` | Deactivate a category. |
| GET | `/admin/customers` | List customers with search and pagination. |
| GET | `/admin/customers/:customerId/orders` | List one customer’s orders with pagination. |
| GET | `/admin/orders` | List orders with status and pagination. |
| GET | `/admin/orders/:orderId` | Read an order. |
| PATCH | `/admin/settings/order-emails` | Admin only. Save `{ "enabled": false }` or true. Read `orderEmails.enabled` and `orderEmails.serverEnabled` from the admin dashboard. |
| PATCH | `/admin/orders/:orderId/status` | Send `status` for the next fulfillment stage or permitted cancellation. Only cancellations accept an optional customer-visible `reason` (200 characters maximum). |
| PATCH | `/admin/orders/status` | Same admin-only rules with `orderIds` (1–50 unique IDs). Each order is processed independently. Check `data.results` for each ID's `updated` flag and status or rejection message. |

Order emails are limited to confirmation (successful COD checkout or verified Razorpay capture), delivery, and customer or admin cancellation. Individual and bulk changes use the same transition logic. Processing, shipping, pending or failed payment, automatic expiry and refund updates are silent. Cancellation includes the payment or refund status at cancellation time. Each event is claimed once before SMTP submission. Failed attempts are logged without automatic retries.

Fulfillment advances from placed to processing, shipped and delivered. Online payment must be paid before fulfillment. Marking a COD order delivered also records it as paid. Direct admin cancellation is limited to eligible placed orders. Each successful transition appends a server-timestamped entry to `statusHistory`. Older orders may have incomplete history. Customer tracking uses the existing order details endpoint.

Order mail requires all three switches to be on. Set `ORDER_EMAILS_ENABLED=false` in the server environment and restart to disable it globally. Admin dashboard changes and personal preferences apply to subsequent notifications without restarting. The environment and admin switches default to on. New customers start with order emails off and can opt in using `PATCH /users/me` with `{ "orderEmailsEnabled": true }`. Existing preferences are preserved. Disabling order email never disables account security emails.

See the [request schemas](server/src/validations) for field constraints and the [root README](README.md) for local environment setup.
