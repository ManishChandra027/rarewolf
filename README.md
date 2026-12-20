# RareWolf v2.0.0

RareWolf is a MERN storefront and admin dashboard. Customers can browse and filter a catalogue, save products and addresses, manage a cart, pay on delivery or through Razorpay, and track purchases. Admins manage categories, products, stock, customers and fulfillment.

[Release notes](CHANGELOG.md) · [HTTP API](API.md) · [Architecture](architecher.md)

## How it works

```text
React 19 + Vite + Redux Toolkit + Tailwind CSS 4
           | /api/v1  (same-origin cookies)
Node.js + Express 5 + Joi
           |-- Mongoose -> MongoDB (accounts, catalogue, carts, orders)
           |-- Cloudinary (catalogue images)
           |-- Razorpay (checkout, signed webhooks, reconciliation)
           |-- Nodemailer -> SMTP (account and order emails)
           +-- PDFKit (private order receipts)
```

- **Accounts.** Sign-up and login set HTTP-only JWT cookies. The API checks the stored refresh token before issuing a new pair and loads account roles for admin access. Verification and password recovery use emailed codes.
- **Checkout.** The server validates the saved address, quantities, active products and categories, prices and available stock. It saves item and address snapshots. Cash on Delivery (COD) places the order immediately. Online checkout reserves stock while payment is pending.
- **Payments.** Dismissing Checkout leaves the order pending. Retry and cancellation first reconcile with Razorpay. Verified capture places the order. The minute-based maintenance task checks unpaid orders after 30 minutes. Unresolved attempts stay pending. Confirmed expiry releases stock and appears as cancelled. Late captures on closed orders use idempotent refund requests. Investigate failed refunds in Razorpay.
- **Fulfillment.** Placed → Processing → Shipped → Delivered. Mark COD delivered only after collecting cash, as this records payment. Placed COD orders can be cancelled and stock restored. Paid online orders have no self-service cancellation or general refund workflow. The admin UI updates one order at a time. The bulk API validates each order independently.
- **After checkout.** V2 adds a customer timeline, downloadable A4 receipts and Buy Again for delivered or cancelled orders. Reordering checks live prices and stock, preserves existing cart items and explains skipped lines. It never places an order.
- **Email.** New users opt in under account settings. Server and admin switches must also be on. Only confirmation, delivery and explicit cancellation send order notifications. Each event is claimed once before SMTP, so outages may cause missed mail. There is no automatic mail retry. Account security emails are independent.

## Start locally

Use Node.js 24 LTS with npm, MongoDB, a test SMTP inbox and a development Cloudinary account. From a fresh checkout in PowerShell run

```powershell
npm --prefix server ci
npm --prefix client ci
Copy-Item server/.env.example server/.env
Copy-Item client/.env.example client/.env
```

Fill in [server/.env.example](server/.env.example)'s settings in your private `server/.env`. Never put credentials in the frontend.

| Settings | Configuration |
| --- | --- |
| MONGO_URL | Include the database name. Use a dedicated local database. The example disables retryable writes for standalone MongoDB. |
| NODE_ENV, PORT, CLIENT_URL, CORS_ORIGIN | Development uses API port 8000 and frontend origin http://localhost:5173. Use exact comma-separated allowed origins. CLIENT_URL builds email links. |
| ACCESS_TOKEN_SECRET, REFRESH_TOKEN_SECRET | Generate independent random secrets of at least 32 characters. Set ACCESS_TOKEN_EXPIRES_IN and REFRESH_TOKEN_EXPIRES_IN, e.g. 15m and 7d. |
| SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM | Required mail configuration. Use a verified sender. Use true for implicit TLS. ORDER_EMAILS_ENABLED=false disables order mail globally. |
| CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET | Required server-side upload settings. |
| RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET | Leave empty for COD only. In development use a Test Mode key pair. Only development test keys allow omitting the webhook secret. |
| TRUST_PROXY_HOPS | Leave unset for direct access. Set only behind a known number of trusted proxies with direct API access blocked. |
| VITE_API_BASE_URL | [Client setting](client/.env.example), defaults to /api/v1. Vite proxies /api to localhost:8000. |

Run these in separate terminals

```powershell
npm --prefix server run dev
npm --prefix client run dev
```

Open the [storefront](http://localhost:5173) and [API health check](http://localhost:8000/api/v1/health). For optional demo data use `npm --prefix server run seed:catalog` **only on a disposable database**. Register and verify an account, check the target database, then run `npm --prefix server run promote:admin -- admin@example.com --confirm` with that account's email.

For payment testing use Razorpay Test Mode throughout. Register a reachable HTTPS endpoint ending in `/api/v1/webhooks/razorpay` for `payment.captured`, `refund.processed` and `refund.failed`. Set its signing secret separately from the API secret. Verify callback, webhook and order state before enabling live payments.

## Upgrading from V1

Back up MongoDB and rehearse on a copy. Explicitly include the intended database in MONGO_URL. Check existing unique email, sparse phone, catalogue slug, default-address, cart and wishlist constraints. Allow Mongoose to create the declared indexes or provision them before accepting traffic, including the partial order stock-state index and the payment scheduling index. Rate-limit buckets also require index creation. Do not drop indexes or reseed existing data.

Older accounts without a preference retain enabled order mail. Older orders can lack timeline entries. Preserve original snapshots and timestamps. No historical payment backfill runs. Replica sets support transactional online checkout and stock restoration. Standalone deployments use per-product holds and recovery, so interrupted writes can require maintenance before stock converges. Prefer a replica set for deployment.

## Verification and deployment

```powershell
npm --prefix server test
npm --prefix client run lint
npm --prefix client run build
node --test client/test/confirm-dialog.test.mjs
```

The last command uses the built client, mocked API responses, installed Chrome and an externally available Playwright module (set NODE_PATH to its node_modules directory if needed). There is no client npm test script. Server tests use Node's test runner with controlled database and gateway substitutes. Use a separate disposable database for integration checks.

Serve `client/dist` with SPA history fallback and forward `/api/*` to Express on the same origin. Use NODE_ENV=production, HTTPS origins, secure secrets and `npm --prefix server start`. Check API health, cookies and webhooks from the public origin.

## Scope and limitations

Catalogue ratings are stored values used for display and sorting. Customer-authored reviews and a bulk selection UI are outside this release. Local tests do not establish live Razorpay or refund behavior, production webhook routing, inbox delivery, Cloudinary credentials, cross-browser compatibility, production database migration or the deployed V2 build. Validate these separately before rollout.
