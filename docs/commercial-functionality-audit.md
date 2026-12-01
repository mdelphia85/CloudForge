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
