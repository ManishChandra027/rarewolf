# RareWolf architecture

RareWolf is an e-commerce application with a React storefront and admin dashboard, an Express API, and MongoDB persistence.

| Layer | Responsibility |
| --- | --- |
| `client/` | React Router handles storefront, account, and admin navigation. Redux tracks account and cart state. Tailwind CSS styles the UI. |
| `server/src/routes/` | Express routes apply authentication, authorization, and request validation before invoking controllers. |
| `server/src/controllers/` and `server/src/services/` | Controllers return HTTP responses. Services implement catalogue, cart, order, inventory, and payment operations. |
| `server/src/models/` | Mongoose models persist users, catalogue data, addresses, carts, wishlists, and orders in MongoDB. |

## Request flow

In development, Vite forwards `/api` to Express. In production, a reverse proxy can serve the built frontend and forward `/api` on the same origin. The API exposes `/api/v1/health` to report whether MongoDB is connected. Protected routes use JWT authentication, and admin routes check the account role on the server.

## Checkout and integrations

- Cash on Delivery places an order from the customer’s cart. Razorpay checkout uses a server-created gateway order and server-side payment verification.
- The API checks pending online orders for expiry. Signed Razorpay webhooks reconcile captures and refund events.
- Cloudinary stores catalogue images. SMTP handles account security and opt-in order updates. PDFKit renders receipts from stored snapshots without a document service.

Use the [root README](README.md) for setup and the [API reference](API.md) for endpoints. Keep credentials in local environment files or deployment secrets. Use [the server environment template](server/.env.example) for variable names.
