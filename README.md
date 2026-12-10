# RareWolf v1.0.0

RareWolf is an e-commerce storefront with a React, Vite and Tailwind CSS frontend and an Express API backed by MongoDB. It includes product browsing, wishlists, carts, delivery addresses, Cash on Delivery, Razorpay checkout, and an admin dashboard for catalogue, inventory and order management.

## Run locally

Use Node.js 22.12 or newer, npm, a reachable MongoDB instance, and SMTP and Cloudinary settings. Copy the sample environment files from the repository root, then fill in the server settings.

```powershell
Copy-Item server/.env.example server/.env
Copy-Item client/.env.example client/.env
npm --prefix server ci
npm --prefix client ci
```

Start the API and frontend in separate terminals from the project root.

```powershell
npm --prefix server run dev
npm --prefix client run dev
```

Open [the storefront](http://localhost:5173). Vite proxies `/api` to port 8000 by default. Check [API health](http://localhost:8000/api/v1/health) after MongoDB connects.

Leave Razorpay settings unset for Cash on Delivery. To test online checkout locally, use Razorpay Test Mode keys with `NODE_ENV=development`. Production online checkout also requires a configured signing secret and webhook.

## Verify and build

```powershell
npm --prefix server test
npm --prefix client run build
```

Publish `client/dist` with SPA history fallback and forward `/api/*` to the server. Start the production API with `npm --prefix server start`.

## Documentation

- [API reference](API.md)
