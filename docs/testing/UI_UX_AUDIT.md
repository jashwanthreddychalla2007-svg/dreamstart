# UI/UX Audit

**Scope:** static review of web and Expo source on 11 December 2026, informed by the existing [global commerce benchmark](../research/global-commerce-benchmark.md). No visual screenshots or assistive-technology session are included in this report.

## What is implemented

- NIGHTBITE wordmark, dark charcoal/orange/gold palette, bundled food imagery, product categories, location selector, cart counts, order summary, account and support links.
- Customer-facing copy identifies the BH13 location as awaiting approval and labels test orders/reservations. Product detail renders seller and disclosure fields.
- Web has a skip link, named search/location controls, button labels for product quantity actions, and a responsive bottom navigation component. Expo uses semantic header roles on major screens.
- Midnight and modern design tokens are centralized. Two token contrast tests pass for selected text/action combinations.

## Findings and improvements

1. Preserve the pilot/preview labels and synthetic disclosure until actual university and seller approval is recorded. Do not replace them with production claims.
2. The interface has customer routes, but the commercial support/fulfillment promises are not backed by completed delivery, notification, settlement, or deletion workflows. Keep these paths visibly described as requests/test reservations until those services exist.
3. Run a screen-by-screen visual review after a stable staging environment exists: image cropping, empty/loading/error states, keyboard/focus, long product names, larger text, checkout, staff tables, and both themes.
4. Verify all visible controls with keyboard and touch; automated contrast checks do not establish usability or WCAG conformance.
5. The existing benchmark uses public storefronts and publisher-authored app listings; authenticated checkout, hands-on competitor tasks, student interviews, and funnel data were not verified. This review makes no comparative usability or conversion claim.

**Status:** source review complete; visual review and usability testing not run. See `RESPONSIVE_TEST_REPORT.md`, `THEME_TEST_REPORT.md`, and `ACCESSIBILITY_REPORT.md`.
