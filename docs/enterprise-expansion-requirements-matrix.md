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

The validator reports 585 structural rows, 13 source-reconciled and fully
enriched rows. The wording in
`enterprise-foundation-source-extract.csv` is transcribed from the
owner-supplied eight-phase specification in the conversation. This extract
covers the reviewed rows only. The retained preliminary IDs and
classifications remain intact. Full specification reconciliation and
the wider first-slice dependency review remain open.

The reviewed IDs are CF-1.10-05, CF-1.10-06, CF-1.10-10, CF-1.10-11,
CF-1.10-12, CF-7-01, CF-7-04, CF-7-05, CF-7-08, CF-7-09, CF-7-14,
CF-7-15 and CF-7-22. The medical and
compensation rows define the policy contract now and leave HR integration
for a later phase. None of the proposed implementation is authorized yet.
