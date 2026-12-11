# Android Permission Audit

**Evidence:** Expo `app.json` declares only `android.permission.INTERNET`. `expo config` printed the same permission before the CLI failed while attempting a protected telemetry-state write. No generated/merged Android manifest was available.

| Permission | Declared in source | Purpose | Decision |
|---|---|---|---|
| INTERNET | Yes | API and hosted checkout network access | Expected; verify TLS-only production origin and merged manifest |
| Location, contacts, SMS, call logs, microphone, broad storage, notifications | Not declared in inspected `app.json` | No use found in inspected source | Do not add unless a documented feature requires it; inspect merged manifest and SDKs |

No device permission prompt/revoke tests ran. This source review is not proof of the final APK/AAB permission set.
