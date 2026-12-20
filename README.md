# RareWolf

RareWolf is a web store where customers can browse products, pay online or on delivery, and track an order from checkout to delivery. Store staff use the admin dashboard to manage the catalogue, monitor stock and update orders.

## About the project

An order can change even after a customer closes the payment window. A bank may confirm a payment later, a product may sell out, or the customer may edit their saved address. RareWolf checks payment status with Razorpay and keeps a snapshot of each order. A receipt shows the price paid at checkout, while **Buy Again** uses today's price and available stock.

[Version 2.0.0](CHANGELOG.md) adds order tracking, downloadable receipts, reordering and opt-in order emails.

## Features

- Register, verify an email address, recover a password and manage saved addresses.
- Search the catalogue, filter by category or price, sort by rating and save products to a wishlist.
- Check out with Cash on Delivery (COD) or Razorpay. Retry or cancel an eligible unpaid order.
- Follow fulfillment on a timeline, download a PDF receipt and add items from a delivered or cancelled order to an existing cart.
- Opt in to order confirmation, delivery and cancellation emails.
- Manage products, categories and inventory, inspect customer orders and advance fulfillment from the admin dashboard.

## Screenshots

The two views show the same sample order, **#B1038CED**, using synthetic data in the local app.

![RareWolf admin dashboard with recent orders, low stock and the store-wide email setting](docs/images/admin-dashboard.png)

[Customer view of the shipped order, tracking timeline and receipt download](docs/images/order-tracking.png)

## Tech stack

| Part | Tools and purpose |
| --- | --- |
| Client | React 19 and React Router render the storefront and admin pages. Redux Toolkit manages account and cart state. Vite builds the app with Tailwind CSS 4 and locally bundled Inter fonts. |
| API | Node.js and Express 5 handle HTTP requests. Joi validates inputs before controllers call the relevant service. |
| Data | Mongoose models store products, customers, carts, inventory reservations and order snapshots in MongoDB. |
| Authentication | bcrypt hashes passwords. HTTP-only cookies carry access and refresh tokens. The API checks the stored refresh token and verifies admin roles on the server. |
| Integrations | Razorpay handles online payments, Cloudinary hosts catalogue images, Nodemailer sends mail over SMTP and PDFKit generates receipts on demand. |
| Testing | Node's test runner covers server behavior. A separate Chrome suite uses Playwright to check confirmation dialogs against the built client. |

## Architecture

```mermaid
flowchart LR
    Browser[React storefront and admin] -->|/api/v1| API[Express API]
    API --> DB[(MongoDB)]
    API -->|Product images| Media[Cloudinary]
    API -->|Checkout and reconciliation| Gateway[Razorpay]
    Gateway -->|Signed webhooks| API
    API -->|Account and order emails| Mail[SMTP]
    API -->|Private PDF receipts| Browser
```

The client sends product IDs and quantities. At checkout the API checks the address owner, product and category availability, current prices and stock. It saves the delivery address and item prices with the order. [Architecture notes](architecher.md)

### Order lifecycle

**Placed → Processing → Shipped → Delivered**

COD orders start at Placed with payment pending. Staff should mark an order delivered only after collecting cash, since that action also records payment. Cancelling a placed COD order restores stock. The dashboard updates one order at a time. The bulk API applies the same rules to each order and reports individual results.

Online orders reserve stock while payment is pending. Closing Razorpay Checkout leaves the order open. Before retry or cancellation, the server checks the gateway for a capture or an unresolved attempt. A verified capture places the order.

Every minute, a maintenance task checks for unpaid orders past the 30-minute deadline. Unresolved payments stay pending. When expiry is confirmed, the server cancels the order and releases stock. A late capture on a closed order triggers an idempotent refund request.

### Order notifications

New customers start with order emails off. The customer, store and server settings must all allow delivery. Only confirmed orders, successful delivery and explicit cancellation trigger notifications. Automatic expiry stays silent. Verification codes and password recovery work independently of these settings.

## Project structure

```text
client/src/       Storefront, account pages, admin dashboard and shared components
client/test/      Browser checks for confirmation dialogs
server/src/       Express routes, middleware, services and Mongoose models
server/scripts/   Sample catalogue import and admin promotion
server/test/      API, payment, inventory and order regression tests
docs/images/      Screenshots from the local app
```

## Getting started

Use Node.js 24 LTS, npm, a dedicated MongoDB database, an SMTP test inbox and a development Cloudinary account. Razorpay credentials are optional for COD checkout.

### 1. Install dependencies

Run both commands from the repository root.

```sh
npm --prefix server ci
npm --prefix client ci
```

### 2. Configure the app

Create local configuration files on first setup. These commands preserve existing files.

```powershell
# PowerShell
if (-not (Test-Path server/.env)) { Copy-Item server/.env.example server/.env }
if (-not (Test-Path client/.env)) { Copy-Item client/.env.example client/.env }
```

```sh
# Bash or Zsh
test -f server/.env || cp server/.env.example server/.env
test -f client/.env || cp client/.env.example client/.env
```

Fill in the [server settings](server/.env.example) using the [environment reference](#environment-variables). Run this command twice for independent access and refresh secrets. Keep both outputs private.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 3. Start the API and storefront

From the repository root, run each command in a separate terminal.

```sh
npm --prefix server run dev
npm --prefix client run dev
```

Open [localhost:5173](http://localhost:5173). Vite forwards `/api` to port 8000. The [health endpoint](http://localhost:8000/api/v1/health) returns HTTP 200 when MongoDB is connected.

### 4. Try the store and admin dashboard

For sample data, run `npm --prefix server run seed:catalog` only against a disposable development database. Register an account and verify its email. To promote it, confirm the target database and replace the example address with the verified account's email.

```sh
npm --prefix server run promote:admin -- admin@example.com --confirm
```

Sign in again and open [the admin dashboard](http://localhost:5173/admin). To try the order timeline, place a COD order with a customer account, advance it in the admin dashboard and reopen the customer's order details.

## Environment variables

Keep credentials in `server/.env` or the server process environment. Only the public API base URL belongs in [client/.env](client/.env.example).

| Settings | Configuration |
| --- | --- |
| `MONGO_URL` | Include the database name. Use a dedicated local database. The example disables retryable writes for standalone MongoDB. |
| `NODE_ENV`, `PORT`, `CLIENT_URL`, `CORS_ORIGIN` | Development uses API port 8000 and frontend origin http://localhost:5173. Use exact comma-separated allowed origins. CLIENT_URL builds email links. |
| `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` | Generate independent random secrets of at least 32 characters. Set ACCESS_TOKEN_EXPIRES_IN and REFRESH_TOKEN_EXPIRES_IN, e.g. 15m and 7d. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Required mail configuration. Use a verified sender. Use true for implicit TLS. ORDER_EMAILS_ENABLED=false disables order mail globally. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Required server-side upload settings. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Leave empty for COD only. In development use a Test Mode key pair. Only development test keys allow omitting the webhook secret. |
| `TRUST_PROXY_HOPS` | Leave unset for direct access. Set only behind a known number of trusted proxies with direct API access blocked. |
| `VITE_API_BASE_URL` | [Client setting](client/.env.example), defaults to /api/v1. Vite proxies /api to localhost:8000. |

### Razorpay Test Mode

Use a Test Mode key pair with `NODE_ENV=development`. Register a reachable HTTPS endpoint ending in `/api/v1/webhooks/razorpay` for `payment.captured`, `refund.processed` and `refund.failed`. Set its signing secret separately from the API secret. Verify callback, webhook and order state before enabling live payments.

## Upgrading from V1

Back up MongoDB and rehearse on a copy. Explicitly include the intended database in MONGO_URL. Check existing unique email, sparse phone, catalogue slug, default-address, cart and wishlist constraints. Allow Mongoose to create the declared indexes or provision them before accepting traffic, including the partial order stock-state index and the payment scheduling index. Rate-limit buckets also require index creation. Do not drop indexes or reseed existing data.

Older accounts without a preference retain enabled order mail. Older orders can lack timeline entries. Preserve original snapshots and timestamps. No historical payment backfill runs. Replica sets support transactional online checkout and stock restoration. Standalone deployments use per-product holds and recovery, so interrupted writes can require maintenance before stock converges. Prefer a replica set for deployment.

## API reference

The [API reference](API.md) lists request fields, authentication requirements and webhook events. Version 2.0.0 keeps the `/api/v1` prefix. Protected routes accept an access cookie or bearer token. Customer order and receipt routes check ownership.

## Testing

```powershell
npm --prefix server test
npm --prefix client run lint
npm --prefix client run build
node --test client/test/confirm-dialog.test.mjs
```

The last command uses the built client, mocked API responses, installed Chrome and an externally available Playwright module (set NODE_PATH to its node_modules directory if needed). There is no client npm test script. Server tests use Node's test runner with controlled database and gateway substitutes. Use a separate disposable database for integration checks.

## Deployment

Serve `client/dist` with SPA history fallback and forward `/api/*` to Express on the same origin. Use NODE_ENV=production, HTTPS origins, secure secrets and `npm --prefix server start`. Check API health, cookies and webhooks from the public origin.

## Known limitations

- Product ratings support display and sorting. Customers cannot submit reviews. Bulk status updates are available through the API only.
- Paid online orders have no self-service cancellation or general refund workflow. Check failed late-payment refunds in Razorpay.
- The server claims each order notification once before contacting SMTP. A failed attempt can leave an email unsent. There is no automatic retry.
- Local tests use simulated payment and mail responses. Live payments, production webhooks, inbox delivery, Cloudinary credentials and production data migration require separate checks.
- Browser checks cover Chrome. Other browsers and a deployed V2 environment remain unverified.

## Future improvements

Possible next steps include a reproducible container setup, automated release checks and broader browser coverage.
