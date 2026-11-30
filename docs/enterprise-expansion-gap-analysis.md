# CloudForge enterprise expansion baseline

Audited candidate `f9cdc6a4b57e0731b366f795101f37b5566b0d02`. PR #24
remains open and in draft. Its five CI logs confirm checkout of that SHA,
53 unit tests, 187 PostgreSQL integration tests and six gateway tests.
The on-premises job records administrator, operator and viewer browser
checks and zero Trivy findings for each of the three scanned images.
[Candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/46353266359)

Coverage against the governing master specification is **BLOCKED** until
the complete document is available. The inline requirements provide the
scope for the preliminary assessment below. This assessment supplies
module-level evidence and workstream sequencing. Individual requirements
traceability and a full competitor comparison are incomplete.

| Scope | Classification | Repository evidence and remaining work |
| --- | --- | --- |
| Inventory and replenishment | IMPLEMENTED AND VERIFIED | Inventory workflows, movements and reorder tests in `tests/integration` and role checks in `tests/browser/role-modules.mjs`. |
| Purchasing, projects, production and field service | IMPLEMENTED AND VERIFIED | Exercised operational workflows in `tests/integration/phase3-workflows.test.ts` and the role browser suite. Exhaustive lifecycle and error-state coverage remains open. |
| Engineering document control and industrial connectivity | IMPLEMENTED AND VERIFIED | Engineering upload and approval, gateway protocol and alarm tests exercise the existing PLC/HMI repository and read-only monitoring. Physical equipment acceptance remains open. |
| Enterprise document management and reporting | PARTIALLY IMPLEMENTED | Engineering revisions, access controls and reliability reports provide a foundation. Enterprise retention, signatures, broad exports and scheduled report delivery need dedicated requirements and tests. |
| Identity and recovery | PARTIALLY IMPLEMENTED | MFA, invitations, tenant sessions and database role controls have integration evidence. SSO, field-level privacy and customer-held key recovery have separate requirements. |
| HR, payroll integration and recruitment | MISSING | Operational users and organization memberships exist. Workforce, applicant, compensation and payroll lifecycles need distinct models and scoped permissions. |
| Onboarding and offboarding | PARTIALLY IMPLEMENTED | Customer organization setup and member invitations exist. Employee conversion, task ownership, provisioning and revocation workflows require employee lifecycle models. |
| Assistive AI | PLANNED | `docs/architecture.md` describes assistive AI as a future layer. An approved scope, source attribution, human review, tenant controls and evaluation criteria are prerequisites. |

## Proposed implementation order for owner review

| Stage | Proposed feature branch | Dependencies and acceptance |
| --- | --- | --- |
| Security and workflow foundations | `feature/enterprise-foundations` | Preserve existing role and tenant contracts. Establish scoped policy, audit events, scheduled jobs, exports and retries. Verify cross-tenant reads and writes and document operational recovery. |
| Corporate records and workforce core | `feature/enterprise-workforce-core` | Add legal entities, departments, positions and employee identities linked to accounts. Add restricted employee data, effective-dated assignments and document approval. Verify transfers, manager scope and data history. |
| Time, leave, qualifications and payroll interfaces | `feature/enterprise-workforce-operations` | Reuse employee and position IDs. Add time, accrual and training ledgers, plus versioned export and provider reconciliation. Require jurisdiction, accounting and payroll review before accepting outcomes. |
| Recruitment | `feature/enterprise-recruitment` | Add requisitions, applicant consent, applications, stage events and offers. Verify candidate self-service, retention, accessible interviews and human approval. |
| Onboarding, offboarding and operational links | `feature/enterprise-employee-lifecycle` | Convert an accepted candidate once. Reuse asset and employee IDs, verify provisioning and revocation, reconcile qualifications with work assignments, and trace all changes. |
| Enterprise analytics and assisted workflows | `feature/enterprise-analytics-assistance` | Use approved reporting and document access boundaries. Verify exports, scheduled jobs and source citations. Require human approval of consequential employment decisions. |

Implementation estimates require the complete specification, supported
jurisdictions, pilot workflows and integration choices. Enterprise feature
implementation remains at the owner approval gate.
