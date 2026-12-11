# Backup, restore and incident response

Before each schema change, identify the target by host, database name and environment. Record the migration revision and approved recovery point. Take a managed encrypted snapshot or a PostgreSQL custom-format dump using a restricted backup identity. Store key access and backup access separately. Verify the archive table of contents and restore into a new isolated database.

During a drill, disable workers, payment calls, outbound mail and push. Compare schema revision and per-table counts, recompute order totals and compare outstanding holds to batch counters. Replay the independent erasure register and verify deleted users cannot sign in. Check owner-scoped reads with different subjects. Measure elapsed time and recovered transaction age. The business owner must approve measured RTO and RPO.

On paid-order divergence, keep the captured payment record, freeze dispatch for the affected order and reconcile against the provider using its order reference. On suspected compromise, revoke affected sessions and keys, preserve redacted audit evidence and notify the security lead. On a food recall, quarantine the lot, stop fulfillment, identify affected orders from batch allocations and route customer contact through support. Log incident timing and decisions. A verified restore and current reporting contacts are launch gates.
