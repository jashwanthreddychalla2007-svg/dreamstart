# SDK Data Collection Audit

Direct mobile dependencies include Expo, Expo Router, Expo SecureStore, React Native, safe-area context, screens, and the shared API client. Web dependencies include Next.js/React, Lucide icons, locally bundled fonts, shared tokens/client, plus runtime calls to Supabase Auth and Razorpay Checkout when configured. No analytics or advertising SDK is declared in the inspected manifests.

**Limit:** no Android artifact was produced, no transitive SDK inventory/advisory scan completed, and no runtime network capture or vendor data-processing terms were reviewed. Expo CLI telemetry failure occurred during developer-tool config inspection and is not evidence about telemetry in the built app.

**Status:** incomplete. Re-run against the resolved lockfile and final AAB; obtain each provider's current data-use/retention terms and use them to complete Play Data safety disclosures.
