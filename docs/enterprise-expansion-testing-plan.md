# CloudForge enterprise expansion acceptance plan

| Test layer | Required evidence |
| --- | --- |
| Source inventory | Map each approved requirement to affected page routes, endpoints, schema, permissions, integrations and test IDs. Record intentional exclusions. |
| Browser and accessibility | Exercise every supported role and lifecycle, with authorized and denied journeys, keyboard and screen-reader checks, mobile layouts, input and error states, exports and notifications. |
| Persistence and security | Verify tenant and field-level isolation, database constraints, idempotent replay, audit records, session and token scope, backup encryption and corrupted-input handling. |
| Integration and operational failure | Use isolated provider fixtures, verify signatures and scoped credentials, delayed acknowledgments, retry and duplicate handling, temporary outages, and data reconciliation. |
| Deployment and recovery | Verify cloud-compatible, on-premises and simulated offline packages. Run fresh migrations, seeded upgrades, interrupted migration and rollback, encrypted restore and site-specific collation. |
| Performance | Run authenticated two-tenant HTTP workloads across 1–200 clients where resources allow, with a 30-minute run and a separate soak. Record percentiles, errors, resource use and post-load recovery. Measure routine interactions, dashboard load and report contention. |
| Domain acceptance | Verify effective-dated employment, approvals, leave and payroll reconciliation, candidate decisions and accessible alternatives, onboarding, access revocation, retention and legal hold. |
| Release | Require exact-SHA CI logs, security evidence, documented limitations, applicable qualified reviews, pilot acceptance and written owner approval. Preserve verified industrial workflows and draft PR #24. |

## Foundation evidence required per increment

Use two synthetic tenants, each with active and revoked members, two
departments and two locations. Seed role bindings, a protected field marker,
a concurrent policy writer and an export queued before revocation. Record
the exact schema and candidate SHA. Verify each increment against the same
fixture across route-handler, restricted PostgreSQL and browser layers.

For rollback, restore an encrypted pre-increment snapshot into a clean
installation. Compare tenant counts, membership state, audit privileges,
retained document checksums and application login. Rehearse a failed
migration before enabling any enterprise writes.
