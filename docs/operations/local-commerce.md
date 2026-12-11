# Local commerce verification

## Local preview

Use synthetic records only. Install with `pnpm install`, run `pnpm build`, then start the API with `pnpm api` and the storefront with `pnpm web`. With no `DATABASE_URL`, the API creates the isolated local database, installs migrations and seeds the clearly labeled synthetic campus. It listens on loopback and runs the reservation-expiry loop itself.

Run `pnpm test` for the integration and theme checks. Run `pnpm --filter @nightbite/mobile typecheck` for the Expo source check. The Android emulator defaults to `http://10.0.2.2:4100`; set `EXPO_PUBLIC_API_ORIGIN` to the development host. Local guest mode accepts only loopback and the Android emulator bridge.

## Payment provider setup

Use test credentials only. Configure `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and the browser origin. The server creates the provider order from its own database total. Register the `payment.captured` webhook at `/api/v1/payments/webhook`; preserve the raw request body and forward `x-razorpay-signature` and `x-razorpay-event-id`. Never put the key secret or webhook secret in a browser or mobile build.

If provider order creation times out, the order is marked for reconciliation. Do not retry by creating another provider order. A captured payment is fulfilled only after signature or webhook validation, provider status confirmation, amount/currency/order matching, and active stock-hold validation. Late or mismatched captures enter payment review. Finance staff can request refunds, require approval from a different finance identity, and safely retry ambiguous requests with the same provider idempotency key. Complete sandbox refund and out-of-order webhook exercises before a pilot; partner settlement accounting is not implemented.

To enable anonymous sessions behind a reviewed HTTPS deployment, explicitly set `GUEST_CHECKOUT_ENABLED=true`. Guest cookies are HTTP-only, SameSite strict and secure outside local mode. Keep production closed until identity, merchant, operating and legal gates are completed.

## Remaining client gap

The Android client can reserve a synthetic order and follow state but cannot launch a native Razorpay checkout. Do not treat its reserve button as a completed purchase. Add and verify the provider's Android SDK or a one-time HTTPS checkout handoff before enabling Android payment in a pilot.
