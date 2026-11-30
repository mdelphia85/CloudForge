# Enterprise security and compliance review

Proposed pilot is US manufacturing and industrial operations. Confirm
jurisdiction, workforce classifications, data residency, vendor contracts
and deployment model before customer-specific implementation.

The [foundation design](enterprise-foundation-phase-1-design.md) defines
restricted information classes, tenant and field boundaries, audit payloads,
and authorization tests. Payroll provider selection and reconciliation
require accounting review. Employment and privacy advisers must approve
jurisdiction policies, leave, retention, legal holds, consent, accessibility
and data rights. Require approved human decisions for hiring and rejection.

Review encryption at rest and in transit, site-controlled key recovery,
least-privilege grants, export delivery, incident response, supply chain,
and customer data ownership. Keep protected information out of operational
telemetry and product diagnostics. Assess AI providers, retrieval scope,
model auditability, access controls, prohibited applicant scoring and
human review before enabling AI. Keep existing OT network separation and
offline deployment support. Independent penetration and OT/IT review,
physical recovery and customer acceptance remain open.

## Review checkpoints

Before the first pilot deployment, record the owner of each sensitive data
class, authorized recipients, retention period, legal hold behavior, offline
key custody and incident escalation. Separate privileges for policy
administration, audit review and protected export. A role that can edit
policy may only delegate grants within its authorized scope.

Qualify every downstream surface for disclosure, including error payloads,
database access, exports, recovery media and any future AI integration.
Use synthetic sentinels to test absence as well as explicit denial.
Independent reviewers should examine enforcement at the restricted
database role and verify that restore preserves audit protections.
