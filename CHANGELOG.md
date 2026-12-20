# RareWolf releases

## v2.0.0

- Reconcile Razorpay attempts before retry, cancellation and expiry. Recover stock on standalone MongoDB and track late-payment refunds.
- Track fulfillment in customer and admin views. Validate forward transitions and individual results for bulk API updates. Record COD payment on delivery.
- Download private order receipts and reorder available items at current prices.
- Control confirmation, delivery and cancellation emails at server, store and customer level. New customers opt in.
- Improve mobile navigation, cart spacing, hero images and product details. Add shared confirmation dialogs, local Inter typography and OTP resend cooldowns.
- Update dependencies and honor explicitly configured proxy hops for client IP rate limits.

### Upgrade notes

Review [database preparation and configuration](README.md#upgrading-from-v1) before rollout. The HTTP API remains under `/api/v1`. Live payments, production webhooks, external mail delivery and deployment require environment-specific checks.

## v1.0.0

Initial storefront, account, checkout and admin release.
