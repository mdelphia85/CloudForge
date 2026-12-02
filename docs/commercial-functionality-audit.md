# Commercial functionality audit

Inventory source is `d3431a66ea8ebe9b2cfc203fb104cd2082588960`.
The follow-up signature management change alters on-premises tooling and
CI without changing the application route tree.

The [matrix](commercial-functionality-matrix.csv) enumerates seven page
modules, 77 handler files, the exported methods, and gateway source
interfaces. Session, role, table and test annotations are source-derived
review aids. Rows with test references are partial. A suite reference
and its baseline run do not prove method-level coverage. Rows with no
direct evidence remain unverified. No row is closed as fully verified.

Baseline [CI](https://github.com/mdelphia85/CloudForge/actions/runs/46437103778)
covers persistent operations and admin, operator and viewer browser smoke
checks. The matching tests in the matrix are entry points for pairing
allowed and denied operations with assertions on database state. Fields
marked for review require method-specific inspection of delegated
authorization, license rules, frontend navigation and table boundaries.

The existing invitation and MFA tests exercise supported recovery paths.
Self-service password reset has no dedicated page or endpoint in this
inventory. Complete operational lifecycle verification remains open.

## Method-level evidence reconciliation

The source inventory still has 77 handler files and 108 exported HTTP
methods, with no missing or stale method entries. Seven page modules and eight
gateway interfaces remain in the matrix. The initial unverified API-method
entries lacked method-specific indexing. Bootstrap, logout, auth status,
health, readiness, user listing and creation now cite the actual fixture
entry points. Maintenance options and plan updates, Phase 3 options, and
production resource listings have new PostgreSQL checks under the real
restricted role and two licensed organizations.

The API matrix now has evidence for all 108 methods at partial depth.
All 77 handlers remain partially verified. No handler or method has complete
role, lifecycle, and exception evidence. Gateway process and page
qualification are tracked separately from the API method counts.

## Password recovery inventory

Migration 025 and the recovery page add two API handler files and two
HTTP methods. The current source-to-matrix check matches 79 handlers,
110 methods, and eight page modules. The eight gateway interfaces are
unchanged. Both new methods have fixture evidence and remain partially
qualified. Production relay configuration, customer identity-proofing,
and remaining account lifecycle criteria still require qualification.
