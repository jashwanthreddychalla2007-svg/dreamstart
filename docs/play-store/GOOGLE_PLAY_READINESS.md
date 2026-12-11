# Google Play Readiness

**Checked:** 11 December 2026 · **Decision:** NOT READY.

- Expo source resolves to SDK 58 and provisional package `com.nightbite.app`, version `0.1.0`; no native Android project, merged manifest, signed AAB, upload key, or artifact hash was produced.
- Google Play's official target policy requires new apps and updates to target Android 16/API 36 or higher from 31 August 2026. The final target API cannot be confirmed from this source-only config. [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878)
- Android's official 16 KB guidance says apps targeting Android 15/API 35+ on 64-bit devices must support 16 KB page sizes; release updates that lack support cannot be released from 1 February 2027. No native artifact exists to inspect/test. [16 KB page-size guidance](https://developer.android.com/guide/practices/page-sizes)
- For personal developer accounts created after 13 November 2023, Play requires a closed test with 12 testers continuously opted in for 14 days before applying for production access. Account type/date and Play Console access were unavailable. [Testing requirement](https://support.google.com/googleplay/android-developer/answer/14151465)
- Account deletion is not fulfilled, privacy/Data safety disclosures are unfinished, business identity/contacts are not verified, and store listing assets/reviewer access are not prepared.
- Verify current Android developer identity/package registration obligations and all current Console declarations with the account owner before submission. No policy approval is claimed.

Official policy links and required evidence are itemized in `STORE_SUBMISSION_CHECKLIST.md`.
