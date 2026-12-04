# CloudForge enterprise traceability

The [tracked owner specification](enterprise-expansion-owner-specification.md)
is a transcription of the conversation message “CloudForge — Competitive
Improvement and Enterprise Expansion,” supplied November 29, 2026 Eastern
(November 30 UTC). The Markdown list formatting is normalized. The
[statement extract](enterprise-foundation-source-extract.csv) and
[machine-readable matrix](enterprise-expansion-requirements-matrix.csv)
retain the original requirement wording and phase order. The 585 IDs cover
all eight phases, including the three unnumbered Phase 1.3 performance
targets. Mandatory development rules, the initial deliverable and the
final objective remain in the specification as project-wide instructions.
The preliminary IDs were retained after reconciliation.

| Specification phase | IDs |
| --- | ---: |
| 1. Core competitive improvements | 151 |
| 2. Human resources management | 138 |
| 3. Business administration | 39 |
| 4. Recruitment and applicant tracking | 147 |
| 5. Employee onboarding and offboarding | 33 |
| 6. Cross-module integration | 23 |
| 7. Compliance, privacy and security | 25 |
| 8. Commercial readiness verification | 29 |

The current classification totals are 22 implemented and verified, zero
implemented but unverified, three requiring improvement, 109 partially
implemented, 431 missing, 13 planned and seven blocked. The
status of a proposed solution requires its own executable evidence.

## Validation and substantive review

Run `python3 scripts/validate-enterprise-matrix.py` from the repository.
The validator compares the tracked specification, the statement extract,
the requirement register and the current matrix. It checks phase order,
IDs, wording, code and test paths, accepted classification values and
in-scope dependency relationships. The 585 statements are source-reconciled.

Run `python3 scripts/validate-enterprise-matrix.py --check-git-evidence`
from a checkout with the historical commits to verify source and test paths
at their cited revisions. This review checked all 165 enriched rows and
232 distinct exact Git references. Twenty-five planning references now
identify their separate planning revision across 21 affected rows. The
corrected review reports zero evidence errors and leaves the original
specification and audit classifications in place.

The [foundation graph](enterprise-foundation-dependencies.csv) has 165
fully enriched rows, including 62 first-slice requirements and 103 later
consumer or acceptance contracts. These rows have specific repository
evidence, measurable acceptance conditions, estimates, and checked direct
and transitive dependencies. The 420 incomplete rows include 17 partial
Phase 6 reviews with individual ownership and acceptance notes. The
validator found zero structural errors or cycles in the declared graph.
Do not use graph validation as evidence that the product features exist.

Every reporting and analytics statement in subsection 1.5 now has an
individual acceptance contract. Proposed reports separate approved contract
terms from actual service performance, preserve the versions of metric
definitions and apply permissions to every source, download and scheduled
delivery. Existing source citations describe the reference behavior only.

The enriched first-slice rows now include secure API identity and explicit
connected/disconnected deployment, local revocation, signed module
entitlements, migration validation, recovery and readiness checks.
The first-slice acceptance scope includes the local API contract,
policy error and recovery behavior, scoped accessibility, and regression
coverage for all four increments. The integration architecture section
includes separate contracts for gateway and general connectors, API
versioning, outbound webhooks, delivery status, retry and reconciliation,
and authoritative shared data.
Every requirement in the original deployment/security subsection and the
original compliance/privacy/security phase now has requirement-specific
traceability. Single sign-on, jurisdiction rules, employment safeguards and
payroll validation retain their existing missing or blocked classifications.
Downstream rows include legal holds, consent, AI audit provenance, incident
response, privacy assessment, physical OT network acceptance, corporate
entity/location/department ownership, candidate identity and review,
customer-controlled diagnostics, offboarding and cross-module permission checks. These
contracts give the future user-facing work explicit prerequisites. The
program still needs full dependency reconciliation and evidence review.
The [implementation sequence](enterprise-expansion-implementation-plan.md),
[testing plan](enterprise-expansion-testing-plan.md) and
[foundation design](enterprise-foundation-phase-1-design.md) describe
proposed work awaiting approval.

The industrial workspaces update uses `286735add94ac4427d5b3213955656c8956106a2` as the exact source for
PLC monitoring, SOP revision and acknowledgement, and scoped diagnostics
evidence. Current role and site acceptance boundaries remain in the row
assessments. [Hosted candidate checks](https://github.com/mdelphia85/CloudForge/actions/runs/46988638112).

The performance and reliability subsection now has requirement-specific
coverage for all 19 original statements. Query and index analysis, cache
safety, pagination, lazy loading, worker reports, monitoring and the
performance objectives each have measurable acceptance and dependency
references. The exact candidate and earlier endurance artifacts describe
separate tested environments. The measured 200-client emergency fixture
still exceeds the provisional latency objective. [Final candidate CI](https://github.com/mdelphia85/CloudForge/actions/runs/46991968333).

All 15 Customer Onboarding and Migration statements now have specific acceptance, security, dependency and evidence records. The full subsection review covers resumable company and department setup, approved templates, spreadsheet staging, mapping, validation, duplicate handling, previews, error reporting, recovery and configuration export. Proposed acceptance tests remain unexecuted until the corresponding enterprise capabilities are approved and implemented.
