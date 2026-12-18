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

## Standalone health and invitation qualification follow-up

On a production standalone build of the follow-up working tree on
`ebcfe5f5d85d5b2cab68815b1d9ef8acdf731d2f`, the public liveness endpoint
returned only status, service, the configured deployment label and a current
timestamp. Anonymous and cookie-bearing requests were consistent. Liveness
and HEAD returned 200 with PostgreSQL unavailable, readiness returned 503,
both endpoints returned no-store and POST to liveness returned 405. The
local fixture covered default and configured deployment labels. Hosted
reverse-proxy regression now asserts both cache directives.

This qualifies one of the 79 handler files and one of the 110 methods at
isolated production HTTP scope for the pending follow-up. The other 78
handler files and 109 methods remain partial. Readiness keeps its partial
classification with the new regression for all 25 migration-journal entries.

The PostgreSQL 18.7 invitation regression verifies expiry, reissue, revoked
token denial, duplicate conflict behavior, scoped listing, and two concurrent
redemptions resulting in one membership and one acceptance audit event.
Invitation handlers stay partial pending full role, licensing and browser
coverage. The advanced qualification workspace retains procedure and logs.

### Offline licensing lifecycle

The guarded PostgreSQL fixture verifies allowed and denied reads and installs
for an explicit platform owner, ordinary administrator, operator, viewer and
anonymous caller. It checks organization binding, invalid signatures, grace
and expiry, seat and module enforcement, concurrent renewal replay and
auditing. In a separate simulated audit-write interruption, installation
returned a safe error, retained the previous license, and committed one
license and audit event after the failure was removed and installation retried.

Chromium against the production standalone build exercised the installed
license panel and real file control. The route rejected a non-owner, the
form refused an incomplete envelope, and a valid signed file installed.
Duplicate input kept the existing license, renewal changed the displayed
module list, and the older valid file was rejected. After reload the
renewal was still displayed. PostgreSQL contained exactly two licenses and
their two installation events. Candidate CI separately verified persistence
after application restart and authenticated restore in isolated Compose.

At this scope, the isolated licensing lifecycle and both of its HTTP methods
are qualified. Together with public liveness, the follow-up has 2 of 79
handler files and 3 of 110 methods qualified in isolation. The remaining
77 handler files and 107 methods are partial. Retain exact follow-up CI,
physical offline acceptance, and customer signing-key custody separately.

### Inventory lifecycle

The Chromium fixture reproduced a multi-bin selection defect. Clicking
the secondary bin opened the primary bin for the same SKU. The drawer now
uses the selected SKU, location and bin, with a native keyboard-focusable
control on each stock row. Movement history remains intentionally per SKU.

A guarded PostgreSQL 18.7 browser fixture selected the secondary bin by
keyboard and checked the prefilled location and bin for receipt, issue,
transfer and cycle count. All four operations passed. The balances
reconciled independently as 2, 3 and 2 units, with seven units total.
Enabling Auto Reorder opened one internal purchase request for four units.
Manual recheck produced zero duplicates and disabling retained the request.
The browser verified the location filter, SKU or bin search and read-only
viewer controls. Existing role, multi-tenant restricted-role, movement
ledger, concurrent replay and aborted-transaction fixtures provide the
corresponding backend and persistence evidence.

This qualifies the seven supported inventory HTTP methods across three
handler files in isolation. Combined with licensing and liveness, the
follow-up has 5 of 79 handler files and 10 of 110 HTTP methods qualified.
Inventory and offline licensing are the two qualified supported business
lifecycles. The remaining 74 handlers and 100 methods remain partial.
Exact follow-up hosted checks remain open. The route and page source
reconciliation counted eight pages, including the recovery page, and
eight gateway interfaces.

### Suppliers and purchase orders

Chromium verified supplier and order creation, status transitions, receiving,
cancellation confirmation, and persisted display after reload. The fixture
let the database commit a receipt before dropping its browser response.
Before the fix, the unchanged retry returned 201 again, creating two
receipts for four units. The corrected form retained its key while the
attempt remained unresolved. Retry returned the prior result with HTTP 200.
One two-unit receipt, one stock increment and one project-cost entry
persisted. This behavior applies to unchanged retries in the same open
workspace. The API also retains its durable replay checks.

Twenty targeted PostgreSQL tests passed across purchasing, manufacturing
integration and two licensed tenants. An induced audit-write failure left
the prior order status and stock intact. Scoped lists exposed only the
current tenant's supplier and order. Foreign supplier and receipt-line
references caused no partial writes. The tests covered role restrictions,
invalid supplier data, duplicate supplier keys, overage and cancellation.

This qualifies the supported supplier and purchase-order lifecycle, including
four handler files and six HTTP methods. Cross-module legacy purchase requests,
reservations and related reports retain their separate coverage. The follow-up
totals are nine qualified handlers and 16 qualified methods, with 70 handlers
and 94 methods partial. The exact pushed candidate requires its own CI.

### Assigned maintenance work

A viewer with an active assignment received the order from the maintenance
API while the page hid every work-order picker. The picker now follows
the API's scoped result. Plan and work-order creation remain restricted
to operations roles. The browser fixture verified that the assigned
viewer could open, start and complete the order, and that an attempt
to complete a pending required checklist returned a visible error.
The unassigned order stayed hidden and an administrator closed the
completed order with the expected audit history.

The same Chromium fixture measured requests after initial page load.
In an 1,800 ms idle interval the old effect requested authentication,
equipment and work orders once more each. The corrected page issued
none of those requests over the same interval. Initial device and order
lists still loaded, and changing the reliability window still refreshes
dashboard data. This is browser request evidence. The separate hosted
endurance workload measures production HTTP directly.

The supported assigned-work-order path has isolated evidence. Remaining
maintenance plan, part/cost and report combinations retain their partial
status. The verified API counts remain nine handlers and 16 methods
across public liveness, offline licensing, inventory and the supported
supplier/purchase-order lifecycle.

The follow-up standalone production build also passed Chromium scenarios
for inventory, purchasing, and assigned-order maintenance. A production
browser exercised the maintenance calendar, generated one due order and
zero duplicates, paused and reactivated the plan, issued two parts,
returned one, added labor and closed the reconciled order. PostgreSQL
retained four stock units, two part events and three cost entries. The
page displayed 15.00 in net cost. Full role and field coverage for the
remaining maintenance methods is still open.

### Modular licensing across operations workspaces

An isolated signed license granting only Inventory and Projects made the
operations workspace hide a persisted project when an Engineering request
returned `MODULE_NOT_LICENSED`. Both workspaces now start with the operations
overview and fetch only the modules granted by the verified license. The
overview adds an entitlement header while retaining its existing JSON body.
Each API route continues to enforce its own authenticated entitlement.

Chromium verified project visibility and available tabs in both workspaces,
then verified a Projects-only renewal and an Inventory-only renewal. In the
last state the record was absent from the workspace and the direct Projects
API returned 403. The project remained persisted. The two-tenant PostgreSQL
suite passed 15 tests, including independent entitlement headers and no
header disclosure to unsigned callers. This advances workspace and entitlement
coverage. Full project and reporting lifecycle qualification remain open.

### Responsive operations and equipment layouts

Full-page Chromium screenshots from the branding integration exposed
horizontal overflow that the earlier logo and control checks missed. At a
320 px viewport the Phase 3 and equipment captures were 822 px and 818 px
wide. Their grid panels were expanding to fit their tables. The panel fix
allows each column to shrink and keeps wide tables scrollable inside the
panel.

The standalone candidate build and disposable PostgreSQL 18.7 fixture
verified this viewer workflow with persisted supplier, purchase order,
equipment and assigned work-order data. Both page scroll widths equaled
the viewport at 320, 375, 390, 768, 1024, 1440 and 1920 px. The Phase 3
table retained its horizontal scroll at 320 px. The hosted browser suite
now measures the whole document after the relevant fixture data loads.

## Emergency owner scope

[Issue #26](https://github.com/mdelphia85/CloudForge/issues/26) establishes PLC Live Monitoring, SOP Builder and Remote Diagnostics as commercial release requirements. Existing equipment telemetry was reused and given explicit navigation, source-aware refresh and a custom tag workflow. The two new workspaces add seven handler files. The source-to-matrix inventory now matches 86 handler files and 121 exported HTTP methods, including the new telemetry mutation on an existing handler. Eight gateway interfaces are unchanged. Emergency rows remain partial until their role, failure, restore and external qualification evidence is assessed. Earlier isolated qualifications retain their existing scope. See [original-product-traceability.md](original-product-traceability.md) and [emergency-industrial-workspaces.md](emergency-industrial-workspaces.md).

## Customer records, quotes and controlled maintenance

The customer workspace adds two handler files and four HTTP methods. The
source inventory now contains 88 handler files, 125 HTTP methods, 12
application pages and eight gateway interfaces. The prior nine qualified
handler files, 16 qualified methods and three isolated module lifecycles
retain their established evidence. The 79 other handler files and 109
other methods have partial qualification. The customer and maintenance
changes include new verified workflows. Broader module scope, role,
interruption, recovery and external acceptance remain open.

The new commercial HTTP fixtures use two separately licensed synthetic
organizations and a restricted PostgreSQL role. They assert both response
and persisted state for customer creation, contacts, facilities, activity,
opportunity conversion, optimistic revision conflicts, archival, licensed
navigation, scoped project and equipment associations, exact quote pricing
and replay-safe quote-to-project conversion.

The controlled maintenance fixture submits duplicate requests, verifies
schedule conflict detection and rejects cross-tenant assignment. It moves a
request through review, approval, scheduling, assigned technician execution,
completion, verification by an independent administrator, and closure. A
second fixture produces a real persisted simulator alarm and verifies one
linked maintenance request when two operators submit it concurrently.

The legacy migration fixture compares historical project and equipment
records field by field and checks that the additive customer references
remain null. The OPC UA gateway fixture confines both server and user
certificate stores to its temporary test directory.

Browser proof is based on the standalone production app and a disposable
PostgreSQL 18.7 database. The test creates CRM records and a quote, records a
customer decision, converts the quote to a project, then completes a work
order with separate technician and administrator sessions. PostgreSQL
assertions confirm the relation, quote total, work-order state and independent
verification. Evidence applies to isolated synthetic workflows. See PR #24
for exact-head CI and the commercial handoff for local evidence.

## Scoped customer portal

The Customer Portal adds one handler file, two HTTP methods and one page.
The updated inventory is 89 handler files, 127 methods, 13 pages and eight
gateway interfaces. The prior nine fully qualified handler files, 16 HTTP
methods and three isolated module lifecycles retain their original scope.
Portal role, browser and persistence evidence advances the functionality
matrix. Approved portal document, project and report publication, broader
customer service lifecycles and production acceptance remain open.

The portal uses the existing invitation, password, MFA and session flows.
Commercial integration tests verify invitation scope, MFA, staff-route
denial, replay prevention, service request reconciliation, cross-customer
and cross-tenant denial, recovery-mode restrictions, and session revocation.
The customer app can serve approved customer data without sharing internal
CRM contacts, pricing, or operational files.

The existing customer detail mutation also converts an accepted quote into
a scoped Field Service job. Migration 032 adds the foreign keys without
changing the handler inventory. The restricted-role integration fixture
checks one job after concurrent calls, entitlement revocation, denial
before customer acceptance, unrelated customers and tenants, audited
creation, and closure using the existing Field Service API.

## Maintenance work-order evidence

Two additional handler files and methods bring the inventory to 91 handlers and 129 methods, with 13 application pages and eight gateway interfaces. The prior nine fully qualified handlers, 16 methods and three isolated lifecycles retain their original scope.

The existing work-order screen supports upload and authenticated download of scanned evidence. The lifecycle fixture verifies assignment, two-tenant separation, concurrent replay, rejection of a conflicting upload, persisted bytes, audit history and a locked evidence set after submission. Hosted backup verification includes migration 033 and an attachment under the existing tenant/work-order relationship. Expanded production-equivalent file limits and customer-site recovery remain open.

## Customer contracts and warranties

Migration 034 and the agreements route add one handler and two HTTP methods to
the existing customer workspace. The inventory is 92 handlers, 131 methods,
13 pages and eight gateway interfaces. The original nine fully qualified
handlers, 16 methods and three isolated lifecycles retain their scope.

The restricted PostgreSQL fixture exercises authorization, same-tenant
customer and cross-tenant denial, portal exclusion, date and coverage
validation, revision history, approval and archival, stale-write rejection,
and preservation of the latest approved record during a pending revision.
The on-premises qualification uses the same restored agreement state in the
logical and encrypted recovery checks. Agreement documents, scheduled
notifications and customer-facing publication remain technically incomplete.

## Maintenance materials and purchasing

Migration 035 extends existing routes. The interface inventory remains at 92
handler files, 131 methods, 13 pages and eight gateway interfaces. Scoped
verification covers work-order reservation, requisition, purchase order
conversion, partial receipt, exact material issue and return, and unissued
stock release. The integration tests cover duplicate retries, rejection across
tenants and work orders, entitlement, over-receipt, excessive return, and
the inventory and cost ledger after closure. Full commercial qualification of
the surrounding inventory, maintenance and purchasing interfaces remains open.

The four changed purchasing methods are tracked as partially qualified for
the extended workflow. The earlier isolated supplier-to-purchase-order
lifecycle remains historical evidence. The current matrix has six qualified
handler files and 12 qualified HTTP methods. Eighty-six files and 119 methods
have partial evidence. All 13 pages are in the matrix, with partial browser
evidence for each. The current matrix carries two fully qualified isolated
module lifecycles while the extended purchasing lifecycle stays open.

### Purchase-order qualification reconciliation

Migration 035 altered four methods across three previously qualified handler
files (CFV-API-079 through CFV-API-082). It added a linked maintenance order
lifecycle, changed the receipt and cancellation transactions, and expanded
the purchase-order list and create contracts. The move from nine to six
qualified files, 16 to 12 methods, and three to two isolated lifecycles
follows from these changed acceptance criteria. The interface inventory and
earlier supplier and standalone purchasing evidence still apply to their
original scopes.

Local verification used the procurement changes based on
`1010842b3e0c440466211b0b70516837d71bb3ba`, standalone production Next.js,
Chromium and disposable PostgreSQL 18.7. The 35 focused PostgreSQL tests
verify viewer and cross-tenant denials, both entitlements, duplicate and
different-payload handling, stock range rejection, and rollback and retry
after an audit write failure. Chromium reloaded the workspace after dropping
a committed receipt response and submitted the same quantity in decimal
form. The replay returned HTTP 200. After the final delivery, the order and
requisition were received, with 8.000 units received, 9.000 units on hand,
two receipt rows and two movement rows. The cancellation also survived reload.
Logs are in `final-commercial/follow-up-qualification` in the shared evidence
directory. The browser retry covers reload in the same tab, and the API
replay checks use the original key. Full first-customer and interrupted
deployment qualification are pending.

The follow-up based on `67178fd35e8b11a4cfa8cd03620cb7787385f9da`
added server-side order search and paging. In local PostgreSQL 18.7 the
32 tests across the Phase 3 and commercial two-tenant suites passed.
The order list test traversed 204 records, including 202 orders with
identical timestamps, and retrieved an older order by number and status.
A cursor supplied from another organization returned an empty page.
Local Chromium exercised paging, search, confirmed cancellation and the
receipt replay and compared the results with persisted stock and receipt
records. Logs are in `final-commercial/follow-up-qualification`.

Supplier maintenance added one PUT handler, bringing the inventory to 93 API
handler files and 132 HTTP methods. The
new operation edits contact details and lead time and deactivates or
reactivates suppliers without removing their order history. PostgreSQL 18.7
fixtures exercised duplicate edits, audit rollback, role and entitlement
denials, and cross-tenant denial. The browser verified new-order
availability and historical order visibility after supplier edits.
This operation has partial qualification.

Agreement documents add two API handlers and two methods. The inventory now
contains 95 API handler files, 134 HTTP methods, 13 pages and eight gateway
interfaces. The document operations retain partial qualification while
broader agreement and production-equivalent workflows are outstanding.

Explicitly published agreement documents add one customer-portal handler
and HTTP method. The inventory is 96 handler files, 135 HTTP methods,
13 pages and eight gateway interfaces. PostgreSQL fixtures check specific
file selection, denied access to staff-only files, byte-identical download,
atomic replacement and denial when a file is withdrawn during scanning.
The new portal interface has partial qualification.

Migration 041 adds one preventive maintenance assistance handler. The
matrix now matches 97 API handler files, 136 HTTP methods, 13 application
pages and eight gateway interfaces. Six handler files, 12 methods and
two isolated module lifecycles retain their existing qualification.
The new route has controlled provider, PostgreSQL and browser evidence.
Live provider and complete CMMS qualification remain open.

The equipment maintenance cost report adds one handler and HTTP method.
The matrix now matches 98 handler files, 137 HTTP methods, 13 pages and
eight gateway interfaces. The new method has isolated PostgreSQL, browser
and restore evidence. Six handler files, 12 methods and two isolated module
lifecycles retain their existing qualification.

The purchase receipt method CFV-API-079 regained isolated qualification.
Chromium processed a maintenance requisition from request through linked
partial and final receipts. A separate PostgreSQL fixture terminated the
leased connection after stock, receipt, status and cost writes reached the
audit step. The application returned a controlled failure and rolled back
the transaction. A concurrent retry recorded one receipt. Existing fixtures
verify authentication, tenant and role restrictions, signed entitlements,
validation, cancellation boundaries, overage approval and restored stock.
The current isolated totals are seven qualified handler files, 13 methods
and two full module lifecycles. Complete purchasing and deployment
qualification remain open. See the current commercial release gates for
the verification environment and exact-run evidence.

The CRM deadline queue adds one handler and two HTTP methods. The matrix
covers 99 handler files, 139 HTTP methods, 13 application pages and eight
gateway interfaces. Seven handler files, 13 methods and two module
lifecycles retain their isolated qualification. The deadline workflow
has isolated PostgreSQL, Chromium and encrypted restore evidence.
Production-equivalent qualification remains open.

The Field Service worklog GET (CFV-API-090) qualifies in isolation.
The database fixture proved that reassignment waits for the current read,
the next unassigned request is denied, and a broken database connection
returns no partial worklog. Chromium checked the assigned technician's
controls and denial after reassignment. The restored worklog reconciled
with its accepted quote and customer service request. The audited
inventory remains 99 handler files, 139 methods, 13 pages and eight
gateway interfaces. Eight handler files, 14 methods and two complete
module lifecycles now have isolated qualification. Full Field Service
and production-equivalent qualification remain open.

Migration 045 adds GET and POST methods on a single customer portal quote
handler. The inventory is 100 handler files, 141 HTTP methods, 13
application pages and eight gateway interfaces. PostgreSQL fixtures,
standalone Chromium and a scoped encrypted restore exercise publication,
customer acceptance and the resulting Field Service conversion. Customer
portal module qualification remains open. The previously qualified eight
handlers, 14 methods and two isolated module lifecycles retain their
existing scope.

Migration 047 adds GET and POST on a single Field Service labor handler.
The inventory is 101 handler files, 143 methods, 13 pages and eight
gateway interfaces. The labor methods add isolated lifecycle evidence.
Eight handlers, 14 methods and two complete lifecycles retain isolated
qualification within their verified scope.

The current source inventory contains 102 API handler files, 145 HTTP
methods, 14 application pages and eight gateway interfaces. The matrix
matches every applicable method and page. The customer directory
actions extend the existing GET and POST handlers. PostgreSQL and
Chromium provide local import, export, contention, rollback,
authorization and keyboard evidence for those actions.

The portal service submission retains identifier CFV-PORTAL-002.
The agreement document download now uses CFV-PORTAL-005. The two
interfaces previously shared one identifier. This correction preserves
both rows and their evidence. No additional complete module lifecycle
qualification is inferred from these changes.
