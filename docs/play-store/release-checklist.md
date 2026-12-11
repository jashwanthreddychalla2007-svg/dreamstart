# Google Play release evidence

Reviewed 11 December 2026. Package com.nightbite.app is provisional. Record developer identity, package ownership, authorized signatory and upload-key custodians before a release build.

- Inspect the merged manifest and each native SDK. Confirm 64-bit and 16 KB page-size support and current target level. At review, ordinary new phone apps require API 36 or higher. [Target API policy](https://support.google.com/googleplay/android-developer/answer/11926878)
- Build a signed AAB under approved key custody. Record version code, signing certificate fingerprint and SHA-256. Install via internal track. Exercise process death, TalkBack, denied notifications, offline recovery, payment cancellation and order tracking on representative devices. [Android quality](https://developer.android.com/quality)
- Match in-app account deletion and an accessible external deletion request path to the Data safety declaration. Review retention exceptions, SDK collection, data sharing and the declared audience. Publish verified contact and privacy pages only after authorization. [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111)
- Provide a 512-square icon, 1024 × 500 feature graphic, genuine device screenshots, accurate descriptions, content rating, ads declaration, restricted reviewer account and access instructions. Physical food checkout uses the merchant payment processor. Review any future digital benefits separately. [Policy center](https://play.google.com/about/developer-content-policy/)
- Determine the account type and creation date. For personal developer accounts created after 13 November 2023 the documented threshold is 12 testers continuously opted in for at least 14 days before applying for production access. Retain genuine feedback and remediation evidence. [Testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)

Release remains unapproved until the owner verifies Play Console account conditions, current policies, all operational gates and testing results.
