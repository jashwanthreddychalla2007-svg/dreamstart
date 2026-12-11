# Known Limitations

As of 11 December 2026, based on source review and the test evidence in this directory:

- Render config is a Free synthetic preview, not commercial production; web instances spin down, Free Postgres expires after 30 days, is limited to 1 GB, and does not support backups. Free web services cannot receive private-network traffic. See [Render Free docs](https://render.com/docs/free).
- Supabase/Auth and Razorpay credentials were unavailable locally; their hosted environment settings were not inspected as part of this audit.
- Account deletion/export/correction are request records, not completed data workflows. No retention cleanup or processor deletion is implemented.
- Android has Expo source only, lacks payment handoff, and has no native release artifact/device evidence.
- Rider assignment/OTP/handover, end-to-end order delivery/cancellation, notifications, partner payouts/settlements/ledger, admin provisioning, seller onboarding/menu CRUD, attachment handling, and emergency operations are incomplete or absent.
- Concurrency, actual Postgres, restore, browser compatibility, responsive visuals, WCAG, runtime performance, and load tests remain open.
- Dependency advisory status is unknown because npm registry DNS failed. No Gitleaks/Semgrep/ZAP scan ran.
- Production website headers were tested at config level and in the build; an HTTP smoke request to the local server timed out, so deployed header delivery needs independent staging verification. CSP remains unconfigured.
- No legal, tax, FSSAI, university, merchant, privacy, Play Console, or operational approvals are verified by this technical audit.
