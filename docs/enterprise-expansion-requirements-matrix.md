# CloudForge enterprise traceability

The [machine-readable matrix](enterprise-expansion-requirements-matrix.csv)
contains 585 unique rows retaining the original eight-phase numbering.
The supplied eight-phase specification remains authoritative. Many row
descriptions are abbreviated and the new design fields are workstream
proposals. They require reconciliation with the full source text,
item-specific evidence and sizing before the affected slices start.

The preliminary classification totals remain 21 verified, 98 partial,
437 missing, 19 planned, three requiring improvement and seven blocked.
The zero implemented-but-unverified count is a property of the preliminary
classification, not proof that every existing feature was exhaustively tested.
The completed core operational checks use the audited candidate only.

The [sequence](enterprise-expansion-implementation-plan.md),
[testing plan](enterprise-expansion-testing-plan.md) and
[foundation design](enterprise-foundation-phase-1-design.md) specify
delivery and acceptance. No enterprise implementation changes are included.

## Structural validation and completeness

Run `python scripts/validate-enterprise-matrix.py` from the repository.
The independent ID register was copied from the retained preliminary matrix
at `/workspace/shared/cloudforge-enterprise-review/requirements-matrix.csv`.
It detects dropped or duplicate IDs and validates the current matrix against
that baseline. It does not prove that the preliminary extraction captured
every sentence of the owner-supplied specification. Compare against the
owner's complete specification before approving traceability.

The validator reports 585 structural rows, 35 source-reconciled and fully
enriched rows. The wording in
`enterprise-foundation-source-extract.csv` is transcribed from the
owner-supplied eight-phase specification in the conversation. This extract
covers the reviewed rows only. The retained preliminary IDs and
classifications remain intact. Full specification reconciliation and
the wider first-slice dependency review remain open.

The [source extract](enterprise-foundation-source-extract.csv) lists all 35
reconciled requirement IDs. The subset covers role and session reuse,
field and tenant policies, employee and applicant domain boundaries, audit,
backup, MFA, encryption, retention, secure storage and disconnected deployment prerequisites, and the acceptance
checks for tenant, role and field permissions. The medical and compensation
rows define policy contracts now and leave HR integration for a later phase.
None of the proposed implementation is authorized.

The [foundation dependency graph](enterprise-foundation-dependencies.csv)
adds direct and transitive prerequisites for the reviewed subset. The
validator rejects forward dependencies, mismatched transitive sets,
missing graph rows and cycles. A deliberately introduced cycle and
matrix mismatch both triggered validation failure. Eight rows are
acceptance contracts for later consumers and do not authorize feature work.

## Source reconciliation and downstream acceptance

The retained extract now includes the exact requirement wording for all
23 original Phase 6 lines, 25 Phase 7 lines and 29 Phase 8 lines. The source
is the owner-provided “CloudForge — Competitive Improvement and Enterprise
Expansion” message preceding the consolidated assignment. The source
extract has 94 reconciled rows after deduplicating earlier excerpts.
Earlier phases still lack a complete tracked transcription. This does not
make 585 a fixed contractual total.

The Phase 6 review records the integration boundary, named ownership gap,
and a testable acceptance condition for all 23 cross-module requirements.
These are downstream contracts. No HR, recruiting or workforce modules
were implemented. Seven release verification requirements now have
substantive evidence boundaries, code references, acceptance criteria
and declared direct and transitive dependencies. The graph contains 42
enriched rows, of which the seven new release contracts are downstream
acceptance requirements. Full foundation closure remains incomplete.
