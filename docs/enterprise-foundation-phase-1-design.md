# Phase 1 first slice — authorization and audit

Approval pending. Proposed branch `feature/enterprise-authorization-audit`
from an owner-approved candidate SHA. Audited
`f9cdc6a4b57e0731b366f795101f37b5566b0d02`. Proposed pilot is US industrial
operations. Pilot scope, roles, jurisdiction and data classes require approval.

## Current enforcement and reusable boundaries

`src/server/auth.ts` derives the principal from the hashed session, current
active membership and expiration, and exposes the existing role checks.
`src/server/tenant-context.ts` sets request-local tenant context and
applies entitlements and MFA. `src/server/db.ts` applies tenant context in
transactions. Migration 016 defines operational row policies. Migration
018 establishes explicit membership and invitations. Migration 022 forces
audit-table row security. Platform owners, bootstrap, gateway identities
and authenticated memberships have distinct trust boundaries. Reuse these
boundaries. Enterprise policy adds scoped decisions to the existing server
principal and tenant-scoped transaction.

## Proposed changes by file

| File | Change |
| --- | --- |
| `migrations/025_enterprise_authorization_audit.sql` | Add tenant-scoped roles, membership bindings, policy rules, scope references, policy revision and audit correlation fields. Enforce composite tenant FKs, deny-by-default RLS, append-only audit privileges and indexed policy lookups. |
| `src/server/authorization.ts` | Resolve active membership and approved grants, match action/resource/record scope, apply explicit deny, expose field read/write projections and emit decision identifiers. |
| `src/server/audit.ts` | Provide typed, allowlisted audit payloads, correlation IDs, safe outcomes and an atomic mutation/event API. |
| `src/server/auth.ts`, `src/server/tenant-context.ts`, `src/server/db.ts` | Reuse current session and transaction handling. Bind policy context to authenticated membership and tenant. Avoid request-supplied scope authority. |
| `src/app/api/organizations/policies/route.ts`, `src/app/api/organizations/policies/[id]/route.ts` | Read and manage tenant policies with explicit administrative grants, revision checks, secure validation and audit. |
| `src/app/api/organizations/audit/route.ts` | Return allowlisted, cursor-paginated audit metadata to authorized tenant auditors. Audit exports through the same policy as reads and a separate export grant. |
| `src/app/organization/members/page.tsx`, proposed `src/components/organization-policy-panel.tsx` | Add policy administration to the existing surface only after backend protection is verified. Expose permission explanations without identifying restricted records. |
| `src/app/api/health/ready/route.ts`, `deploy/onprem/migrate.mjs` | Update required migration checks and verify restricted-role grants using both fresh and recovery databases. |
| `tests/integration/enterprise-authorization.test.ts`, `tests/integration/enterprise-audit.test.ts`, `tests/browser/role-modules.mjs` | Add the acceptance cases below and preserve existing operational regression coverage. |

The candidate has 24 migrations. Confirm the next migration number and
route names against the approved base before coding.

## Decision and data model

Evaluate tenant and entitlement first, then action and resource, then
record and department/location scopes, then allowed fields. Permissions
cover read, create, change, delete, approve, export and administer. A
matching denial overrides grants. Absent policy denies new enterprise
actions. Preserve existing operational role behavior during rollout.
Use resource-specific immutable row attributes and scoped membership
references. An enterprise administrator cannot grant privileges beyond
their delegated authority. Use independent review for privilege changes
that create self-approval or control-plane access.

Return explicit field projections in responses. Reject unauthorized write
fields before persistence rather than silently applying a partial update.
Apply the same projections to search, reports, exports, job inputs and
results, notifications, caches and future AI retrieval. Reauthorize queued
work at execution and delivery. Cache only by tenant, membership and
policy revision, and invalidate on role or scope changes.

Separate employee directory data from employment, compensation, payroll,
benefits, medical and accommodation data, applicant details, interview
assessments, performance, discipline, identity documents, emergency contacts
and corporate records. Use explicit domain grants and storage boundaries.
Use field-level projection and separate tables for sensitive classes where
the boundary calls for distinct privileges. Require retention, key custody
and disclosure decisions before storing real pilot records.

## Audit record

Capture actor or system identity, tenant, action, resource type and ID,
server-generated timestamp, decision context and revision, request
correlation, outcome and approved change metadata. Capture permission
changes, approvals, sensitive reads where required, exports and recovery
actions. Denied operations must emit a bounded event without leaking
restricted record values. Successful mutations and audit events commit
atomically. Ordinary accounts and the application role cannot update or
delete protected events. Exclude secrets, credentials, recovery codes,
unneeded personal information and raw request payloads. Distinguish
platform and tenant audit access and test both.

## Migration and rollback

1. Record the exact baseline and take a verified encrypted backup. Rehearse
   on a restored copy and clean on-premises volumes using restricted roles.
2. Append the schema and policies without changing existing role meanings.
   Backfill only validated scoped references. Test schema locks and index
   build times on realistic table sizes before scheduling cutover.
3. Gate enterprise endpoints until migration, restricted credentials and
   policy revision checks pass. Compare legacy decisions on existing known
   operations and verify fresh deployment and tenant-scoped restore.
4. On rollout failure, disable the new feature and roll application binaries
   back only if the retained additive schema is compatible. Preserve new
   audit evidence. Use the verified pre-migration snapshot when needed and
   reconcile post-backup writes before any promotion. Rehearse interruption,
   unexpected grants, retry and restore with a restricted role.

## Executable acceptance

- Integration positive and negative matrix for every action, scope and field
  across two tenants, plus invalid or contradictory policy input.
- Direct PostgreSQL tests under the restricted app role for tenant reads,
  writes, cross-tenant FKs and attempted audit alteration and deletion.
- Authorization change during a session, concurrent revision updates, tenant
  switch, lost membership and revoke-then-retry jobs and exports.
- Seed unique restricted sentinels and assert absence from responses, search,
  reports, exports, audit metadata, errors, logs and notifications.
- Verify policy and audit mutations, denial outcomes, atomicity on rollback,
  recovery operations and traceable request IDs.
- Run all existing operational tests, CI browser roles, offline installation,
  fresh and repeat migrations, interrupted migration and encrypted restore.
  Recheck grants and record counts after recovery.

Estimate **4–7 engineer-weeks** within the foundation program, subject to
policy-design review and pilot choices. Release requires exact-SHA CI,
approved scopes, independent security review where applicable, a rehearsed
rollback and explicit owner authorization before feature implementation.

## Proposed rollout checks

| Check | Existing code to reuse | Evidence required |
| --- | --- | --- |
| Session and tenant switch | `src/server/auth.ts` reads `organization_memberships` against the active session. `src/server/db.ts` applies transaction-local `cloudforge.organization_id`. | Switch between two seeded organizations, then revoke the active membership. Verify the next API request uses the new tenant or denies access and pooled connections retain no tenant scope. |
| Field read and update | `src/server/tenant-context.ts` establishes the request context. Reuse the protected route conventions and add explicit response and write projections at the enterprise resource boundary. | Check API responses for restricted sentinels and verify a mixed permitted/denied write leaves the entire record unchanged. |
| Audit preservation | `audit_events` and the forced RLS policies in `migrations/022_tenant_audit_visibility.sql`. Use `tests/integration/audit-constraints.test.ts` as the existing constraint fixture. | Verify the restricted role can append the authorized event but cannot mutate or remove it. Restore a verified encrypted backup and repeat both tenant and append-only assertions. |
| Offline policy administration | Existing app, migration image, and preloaded-air-gap fixture. Keep authorization evaluation and audit writes within the local app and PostgreSQL. | With outbound networking disabled, install from preloaded images, apply the migration, grant and revoke a role, and verify the resulting audit events and policy decisions after restart. |
