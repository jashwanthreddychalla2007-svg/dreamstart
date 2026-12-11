# Data inventory and retention decisions

This is a proposed processing inventory for the commercial system. Contracts, retention periods, processor regions and the age strategy require owner review before personal data collection.

| Data | Purpose and recipients | Access | Retention and disposal |
|---|---|---|---|
| Verified contact and auth identity | Sign-in and service communications through identity and messaging processors | Subject and authorized recovery staff | Remove on verified deletion after resolving dependencies. Revoke sessions. |
| Campus and approved point | Serviceability and handover | Assigned operations staff and active rider | Drop rider access at handover. Remove obsolete saved points. |
| Cart and appearance | Resume shopping across sessions | Subject only | Clear locally on request. Delete server preferences with the account. |
| Order lines, amount, payment reference | Fulfillment, reconciliation and statutory records | Assigned seller projections and scoped finance | Separate tax evidence from identifiable fulfillment details. Accountant sets statutory period. |
| Support and attachments | Resolve complaint and demonstrate disposition | Assigned support/grievance officer | Purge files after reviewed complaint/legal hold period. |
| Push tokens and consent | Transactional updates and optional promotions | Notification service | Revoke on logout/deletion. Record withdrawal and stop future marketing. |
| Security events | Incident detection and mandated reporting | Security lead | Minimize attributes, enforce approved Indian log retention and restrict exports. |

Deletion starts from a verified in-app or web request. Explain consequences, check open orders/refunds and identify statutory holds. Revoke all sessions, detach identity from retained records, erase files and push tokens, request processor deletion and confirm only after outstanding jobs finish. Maintain a minimal deletion register separate from backups. Restore into isolation, replay the register, then verify erasure before serving traffic. Review backup expiry and processor contracts before publishing a deletion timeline.

Birth dates, government IDs, precise customer coordinates, card credentials and advertising identifiers are outside the pilot design. Legal review must resolve consent or restrictions for under-18 customers. Marketing and analytics require distinct optional choices.
