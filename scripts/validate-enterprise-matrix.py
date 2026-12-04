#!/usr/bin/env python3
"""Validate the enterprise matrix against the retained preliminary ID register."""

import argparse
from collections import Counter
import csv
from functools import lru_cache
from pathlib import Path
import re
import subprocess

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
PATH = re.compile(r"(?<![\w./-])(?:src|tests|scripts|migrations|deploy|docs|\.github|gateway)/[\w./-]+")
TEST_FILE = re.compile(r"[\w.-]+\.(?:test|spec)\.[cm]?[jt]sx?")
GIT_PATH = re.compile(r"(?<![\w./-])(?:src|tests|scripts|migrations|deploy|docs|\.github|gateway)/[\w./\[\]-]+")
BLOB_LINK = re.compile(r"https://github\.com/mdelphia85/CloudForge/blob/([a-f0-9]{7,40})/([\w./\[\]-]+)")


@lru_cache(maxsize=None)
def paths_at(sha):
    if not re.fullmatch(r"[a-f0-9]{7,40}", sha):
        return None
    snapshot = subprocess.run(
        ["git", "ls-tree", "-r", "-t", "--name-only", sha], cwd=ROOT,
        check=False, capture_output=True, text=True,
    )
    return set(snapshot.stdout.splitlines()) if snapshot.returncode == 0 else None


def read_owner_specification(path):
    requirements = {}
    indexes = Counter()
    group = None
    performance_targets = False
    for line in path.read_text().splitlines():
        phase = re.fullmatch(r"## PHASE ([1-8]) — .+", line)
        subsection = re.fullmatch(r"### ([1-5]\.\d+) .+", line)
        if phase or subsection:
            group = (phase or subsection).group(1)
            performance_targets = False
        elif line.startswith("## "):
            group = None
        elif group == "1.3" and line == "Performance targets under defined representative workloads:":
            performance_targets = True
        elif group and (line.startswith("* [ ] ") or (performance_targets and line.startswith("* "))):
            indexes[group] += 1
            key = f"CF-{group}-{indexes[group]:02}"
            requirements[key] = line.removeprefix("* [ ] ") if line.startswith("* [ ] ") else line[2:]
    return requirements


def validate_dependencies(path, matrix):
    errors = []
    with path.open(newline="") as stream:
        entries = list(csv.DictReader(stream))
    graph = {row["ID"]: row for row in entries}
    enriched = {row["ID"] for row in matrix if row.get("Traceability review") == "Fully enriched"}
    matrix_edges = {row["ID"]: set(ID.findall(row.get("Dependencies") or "")) for row in matrix}
    if len(entries) != len(graph):
        errors.append("Duplicate dependency IDs")
    if set(graph) != enriched:
        errors.append("Enriched rows and dependency graph IDs must match")
    direct = {key: set(filter(None, row["Direct prerequisites"].split(";")))
              for key, row in graph.items()}
    order = {"1": 1, "2": 2, "3": 3, "4": 4, "Later": 5}
    for key, row in graph.items():
        stage = order.get(row["Increment"])
        expected_scope = "Consumer acceptance contract" if stage == 5 else "Foundation"
        if not stage or row["Scope"] != expected_scope or not row["External approval"].strip():
            errors.append(f"{key}: invalid dependency scope, increment or approval")
        if direct[key] != matrix_edges.get(key):
            errors.append(f"{key}: direct prerequisites disagree with the matrix")
        for dep in direct[key]:
            if dep not in graph:
                errors.append(f"{key}: unresolved dependency {dep}")
            elif stage and order.get(graph[dep]["Increment"], 6) > stage:
                errors.append(f"{key}: requires later-increment dependency {dep}")

    def walk(key, parents):
        if key in parents:
            raise ValueError("circular dependency: " + " -> ".join((*parents, key)))
        if key not in direct:
            return set()
        traversed = set()
        for dep in direct[key]:
            traversed.add(dep)
            traversed.update(walk(dep, (*parents, key)))
        return traversed

    for key, row in graph.items():
        try:
            reached = walk(key, ()) - direct[key]
        except ValueError as error:
            errors.append(str(error))
            continue
        expected = set(filter(None, row["Transitive prerequisites"].split(";")))
        if reached != expected:
            errors.append(f"{key}: recorded transitive prerequisites differ from graph")
    return errors, len(graph)


def validate(matrix, register, dependency_file):
    errors = []
    expected_ids = register.read_text().splitlines()
    expected = set(expected_ids)
    if not expected or len(expected_ids) != len(expected) or any(not ID.fullmatch(i) for i in expected):
        errors.append("The requirement register must contain unique valid IDs.")

    with matrix.open(newline="") as stream:
        reader = csv.DictReader(stream)
        columns = reader.fieldnames or []
        missing = set(FIELDS) - set(columns)
        if missing:
            errors.append("Missing required columns: " + ", ".join(sorted(missing)))
        if len(columns) != len(set(columns)):
            errors.append("Duplicate column names.")
        rows = list(reader)

    with (DOCS / "enterprise-foundation-source-extract.csv").open(newline="") as stream:
        source_rows = list(csv.DictReader(stream))
    original = {row["ID"]: row["Original wording"] for row in source_rows}
    owner_requirements = read_owner_specification(DOCS / "enterprise-expansion-owner-specification.md")
    if len(source_rows) != len(original):
        errors.append("The owner source extract repeats requirement IDs.")
    if set(owner_requirements) != expected:
        errors.append("The owner specification and requirement register cover different IDs.")
    if original != owner_requirements:
        errors.append("The owner source extract differs from the tracked specification.")
    reviewed = 0
    reconciled = 0
    partial = 0
    ids = Counter(row.get("ID") for row in rows)
    counts = Counter(row.get("Classification") for row in rows)
    tests = {
        path.name
        for directory in (ROOT / "tests", ROOT / "gateway/test")
        for path in directory.rglob("*") if path.is_file()
    }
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
        source_matches = name in original and row.get("Requirement") == original[name]
        reconciled += source_matches
        if not source_matches:
            errors.append(f"{name}: requirement wording differs from the owner specification")
        review = row.get("Traceability review") or ""
        if review == "Fully enriched":
            evidence_fields = ("Existing source files", "Models", "Endpoints", "Routes",
                               "Automated tests", "Acceptance criteria", "Estimated effort",
                               "Evidence / assessment boundary", "Proposed verification method")
            evidence = [row.get(field) or "" for field in evidence_fields]
            if (not source_matches or not all(len(item.strip()) > 10 and
                    not item.startswith("NOT YET VERIFIED") for item in evidence) or
                    "Exercise this requirement end to end" in evidence[5]):
                errors.append(f"{name}: fully enriched row has missing substantive evidence")
            else:
                reviewed += 1
        elif review.startswith("Targeted"):
            partial += 1
        dependency = row.get("Dependencies") or ""
        references = set(ID.findall(dependency))
        if references - expected:
            errors.append(f"{name}: unknown requirement dependencies: {sorted(references - expected)}")
        if not (references or BASE_DEPENDENCY.fullmatch(dependency) or
                dependency == "Active organization membership, restricted PostgreSQL role, tenant-scoped transaction, additive policy schema and approved scope definitions."):
            errors.append(f"{name}: dependency is not a documented prerequisite")
        for field in ("Existing source files", "Automated tests"):
            for path in PATH.findall(BLOB_LINK.sub("", row.get(field) or "")):
                if not (ROOT / path).exists() and path not in (paths_at(row["Audited implementation SHA"]) or set()):
                    errors.append(f"{name}: missing existing path {path}")
        for test in TEST_FILE.findall(row.get("Automated tests") or ""):
            if test not in tests:
                errors.append(f"{name}: missing test file {test}")

    if sum(counts[value] for value in CLASSIFICATIONS) != len(expected_ids):
        errors.append("Approved classification totals do not reconcile with the register.")
    graph_errors, graph_size = validate_dependencies(dependency_file, rows)
    return errors + graph_errors, counts, len(rows), reviewed, reconciled, partial, graph_size


def audit_exact_evidence(matrix):
    """Check actual source and test files at the commits the enriched rows cite."""
    with matrix.open(newline="") as stream:
        rows = [row for row in csv.DictReader(stream) if row.get("Traceability review") == "Fully enriched"]
    errors = []
    references = set()
    for row in rows:
        sha = row["Audited implementation SHA"]
        if paths_at(sha) is None:
            errors.append(f"{row['ID']}: audited revision {sha} is unavailable in this checkout")
            continue
        direct = {(sha, name.rstrip(".")) for field in ("Existing source files", "Automated tests")
                  for name in GIT_PATH.findall(BLOB_LINK.sub("", row[field]))}
        links = {(commit, path.rstrip(".")) for field in ("Existing source files", "Automated tests", "Evidence / assessment boundary")
                 for commit, path in BLOB_LINK.findall(row[field])}
        for commit, path in sorted(direct | links):
            references.add((commit, path))
            if path not in (paths_at(commit) or set()):
                errors.append(f"{row['ID']}: {path} is unavailable at {commit}")
    return errors, len(rows), len(references)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--matrix", type=Path, default=DOCS / "enterprise-expansion-requirements-matrix.csv")
    parser.add_argument("--register", type=Path, default=DOCS / "enterprise-expansion-requirement-ids.txt")
    parser.add_argument("--dependencies", type=Path, default=DOCS / "enterprise-foundation-dependencies.csv")
    parser.add_argument("--check-git-evidence", action="store_true",
                        help="Verify enriched source and test references against local historical Git objects.")
    args = parser.parse_args()
    errors, counts, length, reviewed, reconciled, partial, graph_size = validate(args.matrix, args.register, args.dependencies)
    for error in errors:
        print(error)
    print(f"{length} rows, {len(errors)} structural errors")
    print(f"{graph_size} declared dependency rows checked")
    print(f"{reconciled} source-reconciled, {reviewed} fully enriched, {partial} partially enriched")
    print(f"{length - reviewed} incomplete, 0 authorized for implementation")
    print(f"{reviewed} enriched rows await foundation approval; {counts['BLOCKED']} classified BLOCKED")
    for value in CLASSIFICATIONS:
        print(f"{value}: {counts[value]}")
    evidence_errors = []
    if args.check_git_evidence:
        evidence_errors, row_count, references = audit_exact_evidence(args.matrix)
        for error in evidence_errors:
            print(error)
        print(f"{row_count} enriched rows, {references} distinct exact Git references, {len(evidence_errors)} evidence errors")
    return bool(errors or evidence_errors)


if __name__ == "__main__":
    raise SystemExit(main())
