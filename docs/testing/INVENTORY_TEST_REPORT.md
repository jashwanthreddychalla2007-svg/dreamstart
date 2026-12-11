# Inventory Test Report

**Passed in synthetic tests:** batch-level FEFO allocation across expiring lots, quantity/minimum checks, duplicate capture consuming stock once, reservation expiry releasing holds once, and late capture entering review. Staff source includes dated batch receipt, reconciliation, quarantine, and immediate publish/block controls with reason/audit records.

**Not run:** two-connection final-unit contention, multi-zone stock races, concurrent adjustments, expired/quarantined product attack requests beyond implemented tests, wastage/recall drill, movement-ledger reconciliation, provider failure plus reservation retry, and physical receiving workflow. There is no staging PostgreSQL target.

**Status:** serial synthetic invariants PASS; no-concurrency-oversell claim is NOT established. Add a real PostgreSQL contention test before pilot.
