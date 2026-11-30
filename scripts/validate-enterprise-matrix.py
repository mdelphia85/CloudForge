#!/usr/bin/env python3
"""Validate the enterprise matrix against the retained preliminary ID register."""

import argparse
from collections import Counter
import csv
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
CLASSIFICATIONS = (
    "IMPLEMENTED AND VERIFIED", "IMPLEMENTED BUT UNVERIFIED", "REQUIRES IMPROVEMENT",
    "PARTIALLY IMPLEMENTED", "MISSING", "PLANNED", "BLOCKED",
)
FIELDS = (
    "ID", "Specification phase", "Requirement", "Classification", "Audited implementation SHA",
    "Models", "Endpoints", "Routes", "Automated tests", "Evidence / assessment boundary",
    "Required development", "Dependencies", "Security", "Acceptance criteria", "Estimated effort",
    "Recommended stage", "Business objective", "Existing source files", "Missing functionality",
    "Required database changes", "Required backend changes", "Required frontend changes",
    "Proposed verification method", "External dependencies", "Owner approval requirements",
    "Traceability review",
)
ID = re.compile(r"CF-\d+(?:\.\d+)?-\d+")
BASE_DEPENDENCY = re.compile(r"Stage [1-7] prerequisites in gap analysis")
PATH = re.compile(r"(?:src|tests|scripts|migrations|deploy|docs|\.github)/[\w./-]+")
TEST_FILE = re.compile(r"[\w.-]+\.(?:test|spec)\.[cm]?[jt]sx?")


def validate(matrix, register):
    errors = []
    expected_ids = register.read_text().splitlines()
    expected = set(expected_ids)
    if len(expected_ids) != 585 or len(expected) != 585 or any(not ID.fullmatch(i) for i in expected):
        errors.append("The preliminary requirement register must contain 585 unique valid IDs.")

    with matrix.open(newline="") as stream:
        reader = csv.DictReader(stream)
        columns = reader.fieldnames or []
        missing = set(FIELDS) - set(columns)
        if missing:
            errors.append("Missing required columns: " + ", ".join(sorted(missing)))
        if len(columns) != len(set(columns)):
            errors.append("Duplicate column names.")
        rows = list(reader)

    ids = Counter(row.get("ID") for row in rows)
    counts = Counter(row.get("Classification") for row in rows)
    tests = {path.name for path in (ROOT / "tests").rglob("*") if path.is_file()}
    duplicates = sorted(str(i) for i, count in ids.items() if count > 1)
    for label, values in (
        ("Duplicate IDs", duplicates),
        ("Missing IDs", sorted(expected - ids.keys())),
        ("Unexpected IDs", sorted(str(i) for i in ids.keys() - expected)),
    ):
        if values:
            errors.append(f"{label}: {', '.join(values)}")

    for number, row in enumerate(rows, 2):
        name = row.get("ID") or f"row {number}"
        blank = [field for field in FIELDS if not (row.get(field) or "").strip()]
        if blank or None in row:
            errors.append(f"{name}: omitted fields or extra CSV values: {blank}")
        if row.get("Classification") not in CLASSIFICATIONS:
            errors.append(f"{name}: invalid classification")
        phase = row.get("Specification phase")
        valid_id = ID.fullmatch(name)
        if not valid_id or phase != name.split("-")[1].split(".")[0] or phase not in set("12345678"):
            errors.append(f"{name}: invalid specification phase")
        if row.get("Recommended stage") not in set("1234567"):
            errors.append(f"{name}: invalid implementation stage")
        if (row.get("Acceptance criteria") or "").strip() in {"", "—", "NOT APPLICABLE", "NOT YET VERIFIED"}:
            errors.append(f"{name}: missing acceptance criteria")
        dependency = row.get("Dependencies") or ""
        references = set(ID.findall(dependency))
        if references - expected:
            errors.append(f"{name}: unknown requirement dependencies: {sorted(references - expected)}")
        if not (references or BASE_DEPENDENCY.fullmatch(dependency) or
                dependency == "Active organization membership, restricted PostgreSQL role, tenant-scoped transaction, additive policy schema and approved scope definitions."):
            errors.append(f"{name}: dependency is not a documented prerequisite")
        for field in ("Existing source files", "Automated tests"):
            for path in PATH.findall(row.get(field) or ""):
                if not (ROOT / path).exists():
                    errors.append(f"{name}: missing existing path {path}")
        for test in TEST_FILE.findall(row.get("Automated tests") or ""):
            if test not in tests:
                errors.append(f"{name}: missing test file {test}")

    if sum(counts[value] for value in CLASSIFICATIONS) != len(expected_ids):
        errors.append("Approved classification totals do not reconcile with the register.")
    reviewed = sum(row.get("Traceability review") == "Fully enriched" for row in rows)
    return errors, counts, len(rows), reviewed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", type=Path, default=DOCS / "enterprise-expansion-requirements-matrix.csv")
    parser.add_argument("--register", type=Path, default=DOCS / "enterprise-expansion-requirement-ids.txt")
    args = parser.parse_args()
    errors, counts, length, reviewed = validate(args.matrix, args.register)
    for error in errors:
        print(error)
    print(f"{length} rows, {len(errors)} structural errors")
    print(f"{reviewed} fully enriched, {length - reviewed} incomplete")
    for value in CLASSIFICATIONS:
        print(f"{value}: {counts[value]}")
    return bool(errors)


if __name__ == "__main__":
    raise SystemExit(main())
