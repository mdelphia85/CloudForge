# Phase 1 first slice — authorization and audit

Approval pending. Proposed branch `feature/cloudforge-enterprise-foundation-phase-1`
from an owner-approved candidate SHA. Proposed implementation base is
`df24a557dddb55f72a6f8dda69298c34eb3b4c45`. The reviewed source traceability
uses `b2b49d2ef71c9a692b8cb853500d15147c6de22a`. Proposed pilot is US industrial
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
| `migrations/035_enterprise_authorization_audit.sql` | Add tenant-scoped roles, membership bindings, policy rules, scope references, policy revision and audit correlation fields. Enforce composite tenant FKs, deny-by-default RLS, append-only audit privileges and indexed policy lookups. |
| `src/server/authorization.ts` | Resolve active membership and approved grants, match action/resource/record scope, apply explicit deny, expose field read/write projections and emit decision identifiers. |
| `src/server/enterprise-audit.ts`, `src/server/enterprise-field-policy.ts` | Provide typed audit payloads, safe event outcomes, field projections and atomic mutation with audit. |
| `src/server/auth.ts`, `src/server/tenant-context.ts`, `src/server/db.ts` | Reuse current session and transaction handling. Bind policy context to authenticated membership and tenant. Avoid request-supplied scope authority. |
| `src/app/api/organizations/enterprise-policy/route.ts` | Read and manage tenant policies with explicit administrative grants, revision checks, secure validation and audit. |
| `src/app/api/organizations/enterprise-policy/audit/route.ts` | Return allowlisted, cursor-paginated audit metadata to authorized tenant auditors. Future exports require their own permission. |
| `src/app/organization/members/page.tsx`, proposed `src/components/enterprise-policy-admin.tsx` | Add policy administration to the existing surface only after backend protection is verified. Expose permission explanations without identifying restricted records. |
| `src/app/api/health/ready/route.ts`, `deploy/onprem/migrate.mjs` | Update required migration checks and enforce protected-table grants after the on-premises role provisioning pass. Verify both fresh and recovery databases. |
| `tests/integration/enterprise-policy-schema.test.ts`, `tests/integration/enterprise-authorization.test.ts`, `tests/integration/enterprise-field-audit.test.ts`, `tests/browser/role-modules.mjs` | Add the acceptance cases below and preserve existing operational regression coverage. |

The commercial engineering checkpoint has 34 migrations. Migrations 028–034 add
customer relationships, controlled maintenance, quote revisions, portal access,
scoped quote-to-service conversion, immutable maintenance evidence and versioned
customer agreements. Enterprise migration 035 is provisional.
Confirm the current sequence and exact candidate before coding.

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

## Proposed implementation increments

Use `feature/cloudforge-enterprise-foundation-phase-1` from the owner-approved,
exact-SHA candidate. Each increment must leave the legacy application
and offline deployment smoke tests passing.

| Increment | Deliverable | Acceptance before continuing |
| --- | --- | --- |
| 1. Additive policy schema | Provisional migration 035 adds `enterprise_roles`, `enterprise_role_bindings`, `enterprise_policy_rules` and `enterprise_policy_revisions`. Bindings reference the existing tenant membership and a role from the same tenant. Use composite foreign keys and FORCE RLS. | Restricted-role tests prove cross-tenant binding and policy writes are rejected. Existing membership writes and the legacy app pass against the new schema. |
| 2. Authorization evaluator | Add `src/server/authorization.ts`. Resolve published revision and membership on the current tenant transaction. Reuse database and session helpers. Implement action, resource, record, department, location and field checks. | Two-tenant fixtures verify defaults, deny precedence, invalid scope and revocation while a session is open. |
| 3. Audit writer and field boundaries | Add `src/server/enterprise-audit.ts` with a typed event envelope. Protect append-only events using grants and existing constraints. Integrate explicit read projections and atomic write rejection with one bounded pilot resource. | Seed restricted sentinel values and confirm they are absent from unauthorized API, export, jobs, notifications, cache and audit output. Restore the database and repeat permit and deny checks. |
| 4. Administrative API and UI | Add policy read/write routes and member UI on the existing organization administration surface. Add audit list endpoint with pagination. Keep enterprise routes disabled until schema and role checks pass. | Verify a delegated admin can manage approved scopes, cannot self-escalate, and cannot overwrite a concurrent revision. Run authenticated browser and offline installation checks. |

### API and consistency rules

GET policy results are tenant-scoped and return a revision. Writes require
the expected revision and return HTTP 409 on mismatch. Unauthorized fields
in an otherwise valid write return HTTP 403 and leave the row unchanged.
Missing tenant resources and resources hidden from the caller return HTTP 404.
Policy mutations, revision changes and their success events share one
transaction. Any protected write with a concurrent revocation verifies its
policy revision again at the write boundary. If revision or membership
validation cannot complete, deny the enterprise action.

Deny wins when any applicable rule denies the requested action or field.
An explicit grant must match tenant, module, resource and all applicable
scope predicates. No match denies. Read projections omit denied fields.
Cache keys include tenant, membership and published revision. Resolve the
current active membership and revision from PostgreSQL before cache reuse.
A revoked membership cannot become active through tenant switching. The
user can switch to an organization where membership is still active.

### Data and audit threat review

Use distinct grants for employee, applicant, identity document, compensation,
payroll, benefits, medical, interview, performance, disciplinary, emergency
contact and confidential corporate records. Department and location grants
require matching trusted persisted scope. Protect sensitive fields in
separate tables when the same restricted database role otherwise sees more
columns than the approved resource boundary. The runtime role is not the
table owner and receives only necessary SELECT and INSERT on protected audit
tables, with REVOKE on UPDATE, DELETE, TRUNCATE and schema changes.
Administrative policy bypass, cross-tenant references, stale revisions,
indirect disclosures through reporting and AI, and secrets in audit data are
mandatory negative test scenarios.

Use event names `policy.published`, `membership.revoked`,
`record.sensitive_read`, `record.changed`, `export.requested`,
`export.delivered`, `approval.resolved` and `recovery.completed`.
Record correlation, outcome and changed field names only where approved.
Never include underlying protected values. Recheck active access before
delivering queued exports. Apply the same rule to search, cached results,
notifications and subsequent AI retrieval.

### Connected and disconnected acceptance

Use the same code and PostgreSQL policy state offline. An authorized local
administrator can publish and revoke policy without external identity or
audit services. Keep existing license entitlement checks. Export an
encrypted backup, restore in a fresh isolated installation, and verify
policy revision, audit grants and revocation persist after restart.
Verify that the previous application binary tolerates the additive schema
before enabling enterprise writes. Snapshot recovery requires a write
freeze and reconciliation of post-snapshot activity.

#### Restricted-role provisioning and restore gate

The verified candidate's `deploy/onprem/migrate.mjs` grants SELECT, INSERT,
UPDATE, and DELETE on public tables before applying exceptions for password
recovery. A migration-only audit REVOKE could be overwritten when the
deployment script runs again. Increment 3 must add the enterprise
exceptions to the provisioning step in the same transaction as its
broad grants. Keep FORCE RLS and enforce append-only behavior with
database mutation guards as a second layer. A deployment that cannot
enforce the grants must fail its readiness check.

Use the application's restricted database role to run the gate after a
fresh install, a repeated provisioning run and encrypted restore. In each
environment, verify `has_table_privilege` denies UPDATE, DELETE and
TRUNCATE on the protected audit table. Check that an allowed insert and
tenant-scoped read succeed, that a different tenant cannot read the
event, and that an attempted mutation leaves the row and revision intact.
Extend the existing candidate upgrade/rollback and air-gap fixtures for
these assertions. The recovery and authorization dependencies are
CF-1.10-11, CF-7-14, CF-7-15, CF-7-22, and CF-1.10-14.

Traditional estimate remains **4–7 engineer-weeks** for the four
increments and regression. AI-assisted effort has no measured baseline.
Estimate it after the first approved increment using actual review and
rework time. Authorization scopes, retention and custody decisions, and
independent review timing remain external dependencies.

### Schema and administrative bootstrap contract

Use UUID primary keys on policy roles, rules and bindings, and a unique
`(organization_id, id)` constraint on tenant-owned referenced records.
Use a single row per organization in `enterprise_policy_revisions` and
lock that row while publishing a revision. Index bindings by tenant and
membership, and rules by tenant, role, resource and action. Rule action
and effect are checked enumerations. Nullable scope predicates mean no
additional restriction for that dimension and are only writable by a
delegator authorized for the complete affected scope. The first migration
does not grant protected data access to existing roles.

Reserve department and location as scope dimensions. The first slice tests
their evaluator against synthetic, tenant-scoped records. Production
bindings for either dimension require a registered resource with trusted
persisted ownership. Reject writes to unsupported scope dimensions and
deny reads when the resource cannot supply a required scope value. The
corporate records in CF-3.1-03 and CF-3.1-04 can then adopt the contract
without making the entire corporate module a policy schema prerequisite.

Propose a one-time, audited, enterprise policy administrator binding for
an owner-approved active tenant administrator. Use the existing owner
authorization and recovery boundary. Require a narrow delegation scope,
record the actor and approved target membership, and reject repeats.
The same procedure must run locally for an air-gapped tenant. Rehearse
recovery with two authorized local operators and encrypted backup custody.
After initialization, policy administration uses only explicit delegated
enterprise grants and current tenant membership.

The policy write endpoint accepts one change set with an expected
revision. Validate full IDs, resource and action enums, field names and
scope ownership before publishing. Return the new revision and a
correlation ID. The audit list endpoint exposes only bounded metadata
under tenant-scoped authorization and is ordered by timestamp and event
ID. Existing pages and endpoints keep their current authorization
semantics until explicitly onboarded to the new policy.

### Release branch integration

Create the implementation branch only after confirming the latest green
commercial candidate and obtaining approval for the exact base. Use the
candidate as the base for backend increments. After separate branding
approval, integrate the already-verified branding changes on the foundation
branch and rerun unit, integration, browser and offline smoke tests there.
Keep both draft release PRs separate from enterprise application work.

### Traditional estimate by increment

| Increment | Estimate | Review condition |
| --- | --- | --- |
| Additive schema and baseline roles | 1–1.5 weeks | Review policy scopes, migrations and composite tenant constraints. |
| Evaluator and revocation checks | 1–2 weeks | Test conflict handling and membership changes against restricted connections. |
| Field policy and append-only audit | 1–2 weeks | Verify projections, denied writes, minimized audit and restored grants. |
| Administration and offline acceptance | 1–1.5 weeks | Check delegated admin, revision conflicts, offline and existing role regressions. |

Total remains 4–7 engineer-weeks. Domain adoption and qualified privacy,
payroll or employment reviews are outside this estimate. The full first-slice
dependency review remains open. See [traceability evidence](enterprise-expansion-requirements-matrix.md).

### Dependency closure of the declared scope

[The dependency graph](enterprise-foundation-dependencies.csv) enumerates
62 foundation nodes and 103 later consumer acceptance contracts. Direct
and transitive prerequisites have been calculated and checked against the
matrix. Existing session and role boundaries anchor the graph. Migration
035 remains provisional after the commercial schema through migration 034.

The evaluator defines the authorization contract before data consumers are
enabled. Reports, exports, indexed search, and AI retrieval are consumers
of policy, not providers of authority. Existing scheduled maintenance
is a reference for worker acceptance. Future workers must reauthorize
at execution and delivery after membership, field grant, or policy
revision changes. Document export, retention, and provider features can
be implemented later under separate approval.

Increment 3 defines expected safe error codes and required audit outcomes
for denied fields, stale revisions, and rollback. Increment 4 publishes
the local policy API contract and validates accessibility, regression and
recovery across the supported deployment profiles. Generic API versioning,
webhooks, business connectors and event delivery remain consumers. Their
current industrial analogues do not share authority with the policy API.

The graph has no unresolved internal references or cycles. Completion
of its declared scope does not establish coverage of all 585 source
requirements. Review HR and recruiting domains for any remaining
cross-workstream prerequisites before authorizing their adoption.
The four-increment foundation estimate remains 4–7 engineer-weeks.
Consumer implementation and independent reviews are outside that
estimate.

## Verified base and branch separation

The prior verified reference `d01166e612f4acf6577d7202027af9df4327c352` passed all
five jobs in [candidate CI 46632446947](https://github.com/mdelphia85/CloudForge/actions/runs/46632446947).
The same signed OpenSSL packaging fix passed on the separate branding SHA
`03aa9af5a81b85b786e216f7fa6df926d6494be9` in
[branding CI 46632467495](https://github.com/mdelphia85/CloudForge/actions/runs/46632467495).
The PostgreSQL 18.7 HTTP comparison still refers to its original runtime SHA
`7f6dc36d7d0a677fbea53ccbdb1d5efc77f4cfbb`.
The proposed foundation branch starts from the verified candidate if approved.
Branding integration can use a non-destructive merge or cherry-pick in an
isolated integration branch after owner approval and a fresh regression run.

### Proposed implementation file and request boundaries

These are proposed paths for the approved branch. Existing release candidate
files continue to use their current authentication and tenant boundaries.

| Increment | Affected files and new paths | Automated acceptance and rollback boundary |
| --- | --- | --- |
| 1 | Add `migrations/035_enterprise_authorization_audit.sql` after checking that migration 034 remains the current head. Extend the database migration fixture in `tests/integration/candidate-upgrade-rollback.test.ts`. Add `tests/integration/enterprise-policy-schema.test.ts`. | Verify existing memberships and licenses survive migration. Use the restricted role for same- and cross-tenant constraints. An older binary may continue running before enterprise writes are enabled. Restore the pre-migration snapshot only after freezing writes and reconciling subsequent activity. |
| 2 | Add `src/server/authorization.ts` and `tests/integration/enterprise-authorization.test.ts`. Reuse `src/server/auth.ts`, `src/server/tenant-context.ts`, and `src/server/db.ts`. | Resolve the current membership and published revision in one tenant transaction. Lock the revision row in shared mode for a protected write. Publication takes an exclusive update lock on that same row. Cover both commit orders in integration tests. Disable the new route surface to roll back before altering existing roles or legacy endpoints. |
| 3 | Add `src/server/enterprise-audit.ts`, `src/server/enterprise-field-policy.ts`, and `tests/integration/enterprise-field-audit.test.ts`. Use `tests/integration/audit-constraints.test.ts` and the encrypted restore fixture as baselines. | Test omitted fields, atomic rejection of denied writes, redacted append-only events, restricted-role UPDATE and DELETE denial, and restored audit privileges. Preserve enterprise audit records even if the pilot write surface is disabled. |
| 4 | Add `src/app/api/organizations/enterprise-policy/route.ts`, `src/app/api/organizations/enterprise-policy/audit/route.ts`, and `src/components/enterprise-policy-admin.tsx`. Integrate with `src/app/organization/members/page.tsx` behind the pilot gate. Reuse `tests/browser/role-modules.mjs` and `tests/onprem/fresh-airgap-install.mjs`. | Test current and stale revision submissions, forbidden delegation, offline publication, restart persistence, and safe display of denied decisions. Disable the administration entry point and freeze publication during rollback. Keep the published revision and audit history for reconciliation. |

The proposed policy API exposes GET for the visible policy and PATCH for an
atomic change set. PATCH accepts `expectedRevision` and `changes` containing
typed role, rule, or binding operations. A successful publish returns the
new `revision` and `correlationId`. HTTP 409 returns a stable conflict code.
The client reloads the newest policy before the operator resubmits. It must
keep unsaved edits in memory and display the conflict without retrying the
write automatically. The audit GET returns bounded events with an opaque
cursor and never includes protected record values.

Existing organization member management can revoke a membership without an
enterprise policy edit. The evaluator must query the current membership on
every protected transaction, even when the published revision is unchanged.
Where writes hold membership locks, obtain membership before revision to keep
lock ordering consistent. Test user removal racing with a protected mutation.
A mutation authorized first may complete while revocation waits. Once
revocation commits, subsequent mutations must be denied.

The [tracked owner specification](enterprise-expansion-owner-specification.md)
and source extract reconcile all 585 requirement statements. The declared
165-node graph covers the first-slice requirements reviewed so far and
selected downstream acceptance. Closure of the declared graph does not
resolve every remaining cross-workstream dependency. Approve only after
those dependencies and delegated authority boundaries are resolved.

Current recommended base `df24a557dddb55f72a6f8dda69298c34eb3b4c45`
passed all five jobs in [candidate CI 47406680162](https://github.com/mdelphia85/CloudForge/actions/runs/47406680162).
Commercial migration 034 adds agreements and their customer-scoped coverage.
The restricted role and encrypted restore checks exercise those relationships.
Enterprise consumers must keep CRM terms and portal access separately authorized.
The separate endurance run verified the earlier `ebcfe5f` runtime.
Owner approval remains pending.

Create the foundation branch from the owner-approved commercial candidate.
Once branding is approved, integrate its reviewed asset and UI changes onto the
foundation branch. Recheck shared authentication and organization surfaces, then
run the branded viewport and role regressions against that combined commit.

### Password recovery integration boundary

The commercial candidate's migration 025 adds verified recovery addresses,
hashed expiring credentials, and a bounded request budget. The password
replacement transaction advances the account session epoch and deletes
existing sessions while preserving MFA. A future enterprise evaluator
must validate both current membership and the session epoch before
accepting a cached decision. Password replacement itself grants no policy
role or membership.

The disconnected fixture uses an audited database-owner approval and a
private relay. Keep recovery enrollment and relay secrets outside tenant
administration. An approval, password replacement, or membership change
must never produce enterprise policy grants. Add regression coverage for
concurrent policy evaluation and password replacement, revoked membership
after recovery, and preservation of audit append-only constraints after
backup restoration.

## Release evidence consumed after foundation implementation

The release verification graph now separates future vulnerability and
dependency scans, regression, migration, restore, deployment profile
qualification and written authorization from the authorization evaluator.
These seven contracts consume the implemented policy and deployment
artifacts. Their closure is required for an enterprise release. They do
not require HR or recruiting to be built as prerequisites to schema 035.
Phase 6 consumers have explicit persisted data ownership and acceptance
conditions in the requirements matrix.

### Industrial workspaces and the policy boundary

The commercial candidate adds standalone SOP control and per-equipment
Remote Diagnostics in migrations 026 and 027. Preserve the published SOP
revision and acknowledgement IDs as the training integration contract.
An authenticated user ID can attest to a procedure before an enterprise
employee identity exists. The consumer must map employment and approval
scope to that user and revision, and must evaluate the current tenant and
field policy before returning training or employee details.

Diagnostic authority is a separate short-lived customer-scoped grant. An
enterprise role cannot extend its equipment scope, bypass TOTP, restore
revoked access, or confer gateway command authority. Check tenant
membership, policy revision, asset scope, customer opt-in and grant expiry
when an enterprise consumer reads diagnostic records. AI retrieval may
read only currently eligible source revisions. No HR, recruiting, general
reporting, or AI deployment work is required to establish the evaluator.

For migration 035, add restore assertions against the existing SOP
attachment digest and independent approval record, acknowledgement, and
revoked diagnostic decision and audit. The restored enterprise evaluator
must preserve those negative access outcomes. Include an approved customer
agreement and a pending revision covering an existing asset. Restoration must
preserve the approved snapshot, draft and audit while continuing to deny the
customer portal and unrelated tenants. Delegated scope, remaining
cross-workstream prerequisites and owner approval remain open.

### First-slice release evidence

Increment 4 owns the route, method, form, control, independent approval,
responsive reflow, accessibility, performance comparison, runbook, scope,
release defect and limitations checks traced by the original Phase 8 IDs.
Automated scanning, migration rehearsal, restore verification and supported
deployment checks now belong to that same increment. The foundation graph
promotes these existing acceptance prerequisites and retains broader HR,
recruitment, report and AI delivery outside the four increments. Cross-cutting
privacy and departmental authority require the owner-approved data and
role matrices. All checks for proposed functionality are specifications.

## Current-release consumer contracts

The commercial candidate through migration 030 is an integration checkpoint.
Confirm the final qualified candidate, approved policy boundaries and actual
migration head before starting the first enterprise implementation branch.

| Commercial consumer | Authoritative records | Foundation integration and executable exit |
| --- | --- | --- |
| Customers and quotations | Tenant/customer scoped customer relations, contact data, opportunity owner, immutable quotation revisions and linked projects | Map role and customer scope before loading the account. Deny a different customer, redact restricted contact and quote fields, and repeat denial in search, export and restore. Quote history and active decisions preserve their original actor IDs. [Exact CRM source](https://github.com/mdelphia85/CloudForge/blob/5239fc228035a9fc82784e4e2826b942219a6f11/src/server/customers.ts) |
| Controlled maintenance | Equipment, work-order assignment, schedule window, actor, verification and alarm evidence | Preserve existing occupied windows and role checks. Authorize changes against the active membership and delegated scope. When the future workforce connector is approved, an expired qualification must deny reassignment with unchanged order and audit history. [Exact maintenance source](https://github.com/mdelphia85/CloudForge/blob/5239fc228035a9fc82784e4e2826b942219a6f11/src/server/phase4/maintenance.ts) |
| Voice intake and AI retrieval | Reviewed maintenance description, work-request key and source audit; no raw audio in this implementation | Resolve user, tenant, equipment and permitted source fields before provider processing. Assert text fallback when the local language pack is unavailable, one work order on replay, and no records or external calls for denied inputs. |
| Customer-facing portal and exports | Proposed customer-to-membership scopes and allowlisted field projections | Require explicit customer scope in addition to tenant/role checks. Keep internal costs, terms and notes outside customer projections. Reauthorize pending exports on execution and download. Validate membership revocation and protected restore using two customers in one tenant and an unrelated tenant. |

The four newly enriched consumer contracts (CF-1.8-11, CF-1.8-12,
CF-6-06 and CF-6-09) add acceptance criteria and dependencies. The graph
still contains 62 reviewed foundation prerequisites. Its validation only
closes the declared relationships. Full dependency closure and the approval
package remain incomplete. The 4–7 engineer-week estimate remains provisional.

### Customer portal qualification checkpoint

Commercial migration 031 creates a distinct customer account kind and a
customer/tenant/membership grant. Current customer policies remain tied to
the existing tenant context and authenticator. Internal role scope is never
inherited from a customer login. Explicit publication remains necessary for
new projects, maintenance, documents, reports and exports. The existing
workforce policy increments must keep this customer boundary ahead of field
permissions so that changes in staff roles cannot broaden customer access.
Regression acceptance includes invitation reuse, MFA recovery mode, two
customers in one tenant, a second tenant, and record and account revocation.
[Exact commercial source](https://github.com/mdelphia85/CloudForge/tree/a1f648ab9ea06640b66e4ccb923766b5713fb1a5).

Commercial migration 032 binds accepted quotes to service jobs through the
existing customer equipment relationship. The workforce policy acceptance
fixture must preserve current administrator, entitlement and customer-scope
checks during policy revision and restore. A scoped employee with CRM
read access and without the Field Service entitlement must receive no
linked service record ID. A portal session must remain restricted to its
own submitted service requests, even when staff create an additional job
for the same customer. The commercial two-tenant integration fixture covers
the current entitlement and operational lifecycle. [Quote and service source](https://github.com/mdelphia85/CloudForge/tree/8503355f48bf48206f998e869f25995381aec2f1).

### Work-order evidence and data lifecycle

Commercial migration 033 stores immutable maintenance evidence linked to both tenant and work order. The foundation policy must preserve assigned-technician access, deny cross-tenant files, distinguish export from download, and keep record retention separate from backup pruning. Restore acceptance must preserve binary digests, actor and scope, and post-restore access controls without reenabling revoked accounts. Later corporate and workforce approvals require document- and jurisdiction-specific retention and legal holds. [Commercial source](https://github.com/mdelphia85/CloudForge/tree/deceb0f00ef9c4ec0315900926b0f3093d34c8f1)
