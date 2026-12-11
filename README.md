# NIGHTBITE

NIGHTBITE is a local-first commercial pilot foundation for a campus pantry and canteen marketplace. The current checkpoint includes a Next.js customer storefront and PWA shell, a Nest-compatible API with an embedded PostgreSQL engine for local development, SQL migrations with RLS policies, an Expo Android entry point, typed API contracts, generated food campaign artwork, and launch documentation.

## Local run

Run pnpm install, then pnpm --filter @nightbite/api build, pnpm --filter @nightbite/web build, node apps/api/dist/server.js, and pnpm --filter @nightbite/web start.

The local API seeds a synthetic test campus. The proposed BH13 location remains closed until written permission is recorded. Configure Supabase and a verified payment processor through .env.example before enabling authenticated production flows.

## Verification

Run pnpm --filter @nightbite/mobile typecheck, pnpm --filter @nightbite/api build, node --test tests/integration/*.test.mjs tests/unit/*.test.mjs, and pnpm --filter @nightbite/web build.

See docs/PROJECT_STATUS.md for the current checkpoint and release blockers.

## Render preview

This repository includes a Render Blueprint in `render.yaml` for a hosted preview: a Next.js web service, an API service, and PostgreSQL in Singapore. The API runs only in explicit `preview` mode, applies migrations, and seeds clearly synthetic campus and product data. Its production acceptance-review guard remains active for every other mode.

1. In Render, choose **New → Blueprint** and connect this GitHub repository.
2. Review the three resources in `render.yaml`, then create them. Both web services use Render's free preview plan.
3. Open the `nightbite-web` `onrender.com` URL after the deploy becomes healthy.

The preview is for evaluation only. Render's free web services can sleep, and its free PostgreSQL expires after 30 days and has no backups. Do not use this configuration for real orders or customer data. For a commercial launch, select durable paid infrastructure and complete the release gates in `docs/PROJECT_STATUS.md` first.

The web service connects to the API through its public Render URL because Free web services cannot receive private-network traffic. Render's Free API may sleep after inactivity; the proxy allows up to 70 seconds for it to wake before showing a retry message.

Supabase sign-in and Razorpay checkout are not enabled by this Blueprint. Add approved Supabase project settings and Razorpay **test-mode** credentials in the Render service environment before exercising those integrations. Never add secrets to `render.yaml` or commit them.
