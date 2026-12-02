# CloudForge enterprise expansion — owner review

**Audited baseline** `f9cdc6a4b57e0731b366f795101f37b5566b0d02`, draft PR #24. Evidence is the source at that SHA and execution logs from CI run 46353266359. Its five jobs passed, with 53 unit, 187 PostgreSQL integration and six gateway tests. Existing commercial acceptance remains open. The official-branding changes are isolated in a separate worktree and are outside this enterprise baseline.

## Existing product and models

| Domain | Existing model and relationship | Current boundary |
|---|---|---|
| Tenant and identity | Organizations link users through memberships. Sessions bind organization context. Invitations, MFA recovery codes, license grants and audit events have their own lifecycle. | Operational roles and tenant RLS are tested. Employee identities, delegated HR roles, field-level restrictions and SSO require new design. |
| Inventory and purchasing | Items link stock, movements and reservations. Purchase orders link suppliers, lines and receipts. Projects can reference purchasing and costs. | Shared operational records and replay protections exist. Tenant-wide onboarding imports and cross-module reporting are partial. |
| Projects and production | Projects link tasks, milestones, resources and costs. Production jobs link work centers, shifts, downtime, events and assignments. | Production shifts and assignments are partial evidence for workforce scheduling, with employee availability and approved time ledgers still needed. |
| Engineering and documents | Assets and projects link engineering documents, immutable revisions, BOMs, changes and approvals. Field service links approved program installs. | Engineering security, revisions and approvals are reusable. Corporate document retention, e-signing and employee acknowledgment require separate controls. |
| Maintenance and monitoring | Assets link work orders, plans, checklists, costs and telemetry. Gateway identities connect to allowed tags and signed batches. | Maintenance scheduling and equipment telemetry exist. Employee qualifications, broad job operations and managed remote diagnostics need new boundaries. |
| Reports and AI | Operational rollups, dashboards and reliability analytics exist. | Historical equipment reporting has evidence. Generic report building, export, scheduled delivery and permission-aware retrieval need development. Assistive AI appears in architecture plans. |

Browser entry points are `/`, `/join`, `/operations`, `/operations/phase3`, `/operations/equipment`, `/organization/members` and `/platform`. API evidence lives under `src/app/api`. Database definitions and guards are in `migrations`. Representative tests include `commercial-two-tenant-e2e.test.ts`, `phase3-workflows.test.ts`, `phase4-workflows.test.ts`, `engineering-direct-uploads.test.ts`, `mfa-security.test.ts` and `tests/browser/role-modules.mjs`. [Candidate source](https://github.com/mdelphia85/CloudForge/tree/f9cdc6a4b57e0731b366f795101f37b5566b0d02) · [CI logs](https://github.com/mdelphia85/CloudForge/actions/runs/46353266359)

## Dependency-aware sequence

Estimates are initial **engineer-weeks**, including routine verification. They exclude vendor procurement and legal or customer acceptance. Re-estimate after choosing pilot jurisdictions, integration vendors and scope. Preserve the existing Next.js, PostgreSQL and deployment model. Each slice should be independently deployable behind an approved entitlement.

| Sequence and branch | Database, backend and frontend work | Dependencies, acceptance and estimate |
|---|---|---|
| 1 · `feature/enterprise-foundations` | Add scoped permission policy, job and delivery records, versioned integration contracts and audited import/export jobs. Extend admin UI for onboarding, help, jobs and permissions. Preserve existing routes and licensing enforcement. | Approve anonymized workloads and role matrix. Verify retry, tenant isolation, field restrictions, imports and restores. **8–14 weeks**. |
| 2 · `feature/enterprise-corporate-records` | Add legal entities, locations, departments, generic document lifecycle and assignment records. Extend approvals, reminders and authorized sharing. Introduce corporate admin views using existing document controls where suitable. | Stage 1. Require tenant and field denial tests, document retention and signature-verification fixtures. **6–11 weeks**. |
| 3 · `feature/enterprise-workforce` | Add employee identities distinct from login accounts, effective-dated employment and position assignments, qualifications, time and leave ledgers, compensation controls and provider reconciliation. Add scoped employee and manager portals. | Stages 1–2. Approve jurisdiction rules and payroll boundary. Verify effective dates, corrections, accruals, restricted access and exports. **20–36 weeks**. |
| 4 · `feature/enterprise-recruitment` | Add requisitions, published jobs, applicants, applications, stage events, interviews, scorecards, offers and consent. Add careers, candidate and recruiter surfaces. | Stages 1–3 identity and position interfaces. Verify equal access, accessible alternatives, isolation, public abuse controls, closure and deletion. **16–28 weeks**. |
| 5 · `feature/enterprise-lifecycle` | Add candidate conversion, onboarding/offboarding tasks, policy acknowledgments and provisioning reconciliation. Connect operations to workforce availability and qualifications through shared IDs. | Stages 2–4. Verify idempotent conversion, revocation, asset return, recovery from provider failure and permission-aware reports. **8–14 weeks**. |
| 6 · `feature/enterprise-reporting-assistance` | Add versioned report definitions, async generation, scoped export storage and delivery. Introduce assistive AI only after source attribution, spend controls and human approvals. | Stage 1 for non-AI reporting, all relevant data domains for expanded reports. Verify no authorization bypass, resource limits, citations and retention. **10–18 weeks**. |
| 7 · `feature/enterprise-acceptance` | Extend browser, integration, migration, workload and disaster-recovery suites across all new surfaces. Produce separately verified bundles and acceptance evidence. | All launched features. Include accessible journeys, role and field matrix, tenant isolation, performance, backup, rollback, privacy and owner sign-off. **6–12 weeks**. |

Total indicative engineering effort **74–133 engineer-weeks**. Parallel work after foundations can reduce elapsed time.

## Integration and security decisions

- Use established payroll and benefit providers. Reconcile exports and provider acknowledgments through tenant-scoped immutable batches. Payroll rules and filing remain subject to accounting and legal review.
- Evaluate identity and provisioning, e-signatures, calendars and virtual meetings, job boards, background screening, notification delivery and support providers only after owner selection. Define offline behavior, fault recovery and data-transfer boundaries for every connector.
- Use a single authoritative employee identifier, retain applicant identity separately and allow controlled conversion. Keep compensation, medical information, applicant records and identity documents under distinct policies. Review encryption, retention, consent, legal holds, deletion, incident response and access audit.
- Require qualified review of employment, payroll, privacy, accessibility and AI obligations in the intended jurisdictions. Retain human approval for consequential decisions. Validate evidence attribution, candidate correction, model and policy versioning, and forbidden ranking or scoring behavior.
- Protect industrial networks and customer data ownership. Keep remote diagnostics and elevated access subject to site controls. Preserve existing gateway and offline operation.
- Major risks are overextending jurisdiction scope, duplicating identity records, expanding support burden through connectors, exposing sensitive fields through reports or search, and producing unrepeatable migrations. Use tenant-scoped contracts, additive migrations where feasible and rehearsed rollback.

## Competitive evaluation and approval gate

The named peer set spans configurable CRM and ERP, HCM and workforce operations, and specialized recruiting. Benchmark comparable journeys such as onboarding from a spreadsheet, configuring an approval, viewing total implementation cost, reconciling payroll, and applying or receiving an update as a candidate. Record vendor editions, required add-ons and source dates. Vendor-specific shortcomings and comparative performance remain unverified in this assessment.

Owner decisions are initial industries and jurisdictions, commercial packaging, pilot users, approved provider choices, policy and retention boundaries, performance workloads and the first implementation slice. Enterprise changes remain pending approval. The individual requirements audit is a separate deliverable and remains incomplete.

## Companion deliverables and confidence

The preliminary CSV contains **585 rows** keyed by phase and checklist order,
including three performance objectives. It retains the canonical requirement wording and records the evidence
level for each row. Relevant links in a row identify starting points
for review. They do not imply that adjacent functionality was individually
executed. Before implementation, review the row mapping against the supplied
text, attach requirement-specific evidence and size the owner-selected slices.

The competitive benchmark document records official product sources for all
16 peers. Matched demonstrations, quote validation and competitive claims
remain open. The testing plan applies to every approved slice.

## Traceability verification boundary

The ID register and validation script reconcile 585 source statements.
A total of 120 rows have substantive evidence and acceptance criteria.
Another 465 remain incomplete, including 20 targeted partial reviews.
The declared graph checks 62 first-slice prerequisites and 58 downstream
contracts. The candidate at `286735add94ac4427d5b3213955656c8956106a2`
adds PLC monitoring, SOP Builder with cited assistance, and customer-controlled
Remote Diagnostics. The CSV records where those existing workflows satisfy a
portion of the enterprise requirements. The 74–133 engineer-week estimate
remains provisional. [Exact candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/46988638112).
