# Customers, quotes and controlled maintenance in CloudForge

## Customer records

Open Customers & CRM from the inventory workspace. A tenant administrator or
operator with the signed `crm` entitlement can search and manage records.
Tenant administrators can archive customer records and associate existing
equipment and projects. Viewers have no CRM access. Existing signed licenses
continue to validate and require renewal with the `crm` claim to enable this
module when licensing is enforced.

Customer codes are unique within an organization. Facilities, contacts,
opportunities, quotes and activity records use tenant- and customer-scoped
relationships. A customer can retain its history when archived. An account
can move from prospective to active when an opportunity is won. The account
and linked identifiers stay the same.

Administrators assign projects and equipment to the customer in the account
workspace. A customer facility association also requires the facility to
belong to that customer. Historic text labels are preserved with no automatic
matching. Customer communications can be recorded as activities. This
workflow sends no customer messages.

### Customer directory import and export

Tenant administrators with the CRM entitlement can open **Import and
export customers** in the customer directory. Choose a UTF-8 CSV and
select **Validate customer file**. Use `code` and `company_name` headers.
Optional headers are `legal_name`, `trading_name`, `classification`,
`industry`, `website`, `status` and `notes`. Blank status defaults to
prospective. Active, inactive and prospective are supported for import.
Use up to 50 records and 24 KiB per file. Double quotes can enclose fields
that contain commas, quotes or line breaks.

The validation shows how many records would be created and how many
already match. Select **Import validated customers** to confirm. The
server revalidates the batch before writing. A conflicting code rejects
the batch and preserves existing records. Resubmitting an identical
file creates each customer once. Assign ownership, facilities,
contacts, equipment and agreements from the customer workspace.

Choose search and status filters, then select **Export filtered
customers** to download up to 1,000 matching customer master records.
Archived records can be exported through the archived filter. Export
escapes spreadsheet formula prefixes and records an audit event.

Quotes preserve previous revisions, prices and line items. Each line is
rounded to the nearest currency hundredth after the line discount. The total
is the sum of those line amounts and is displayed with its currency code.
Revisions require independent internal approval. A tenant administrator can
record the customer's decision and supporting reference on a valid approved
quote. A decision reference records the offline or separately obtained
decision. Electronic signatures and delivery of quotes are still required
where the customer relies on those workflows. Conversion creates a single
project linked to the account. The Projects entitlement also applies.

## Controlled maintenance

Use Equipment and maintenance to submit a work request for existing equipment.
The underlying record remains in the existing maintenance system, with its
checklist, inventory parts, costs, audit and work history. The new workflow
supports review, approval, planning, scheduling, assignment, work execution,
waiting for parts, hold, completion, verification and closure. The scheduler
and existing orders retain their established lifecycle. The server rejects
unscheduled work starts and overlapping controlled appointments for the
same asset or technician. It checks tenant membership and administrative
authority when transitioning an order. Independent administrator verification
is required before closing controlled requests.

The description field accepts typed requests. Dictation requires a browser
that reports its language pack as available locally and supports the on-device
recognition flag. The browser asks for microphone permission only after
starting dictation. Finish or cancel the capture before creating the order.
Canceling discards the pending transcript and preserves the text already
in the form. The operator reviews the resulting text and submits the
request with the standard equipment, type and priority controls. A repeated
submission with the same request key returns the same work order. A reused
key with a different payload is rejected.

## Reserve and procure maintenance materials

Open an approved or scheduled work order in **Equipment and maintenance**.
An administrator or operator with Inventory and Equipment entitlements can
reserve a quantity from an existing warehouse and bin. A reservation holds
available stock for this specific work order. Stock on hand changes when the
technician records an issue or return. To free stock early, select **Release
reservation** beside the hold. Submitting or cancelling the work order releases
the unused quantity automatically. The issued quantity remains in the history.

When parts need to be ordered, select **Request purchase** on the work order.
In **Inventory & Purchasing**, select that request under **Purchase requisitions**,
then enter the supplier, order number and unit price. The order takes its item,
quantity and project from the requisition. Submit the order, mark it ordered,
and record each delivery against its line and receiving bin. The work order
shows the linked PO and its progress, including partial receipts. Once stock
arrives, reserve it to the work order before issuing it to a technician.

An order cancelled before receipt makes its requisition available for a new
order. An existing supplier order stays visible when the work order is
cancelled so that purchasing staff can reconcile it with the supplier. Each
receipt updates inventory once. A maintenance requisition's receipt records
the purchase in the purchasing ledger. The project maintenance ledger records
the material cost at issue and credits it on return, so the receipt and issue
do not charge the same project twice. Requesting purchase requires the Inventory
and Purchasing entitlements alongside Equipment. Creating or receiving a
purchase order requires Inventory and Purchasing.

In **Purchase orders and receiving**, enter all or part of the purchase-order
number and optionally select a status. Choose **Find purchase orders** to
apply the filters. **Previous** and **Next** move between matching orders,
newest first. Leave both filters blank to browse all orders.

On the **Suppliers** table, administrators and operators can edit contact
details and lead time. Clear **Available for new orders** to deactivate a
supplier. Previous purchase orders remain visible and can still be received.
Reopen the supplier and select the same option to reactivate it. If another
person saved changes first, refresh the list and reopen the supplier before
saving again.

If a delivery confirmation is interrupted, reload the same tab and check the
order's received quantity. An identical retry in that tab reuses its original
receipt reference. Before entering the delivery again in another browser or
tab, check the recorded receipt history to avoid double-counting it.

## Deployment and migration

Apply migrations through 035 with the supported migration runner. Take a
verified encrypted backup and preserve the compatible application artifact
before an upgrade. Migration 028 creates tenant-scoped customers and their
related records with forced row-level security, and adds customer references
to existing projects and equipment. Migration 029 extends existing maintenance
orders and status/audit constraints. Rows and scheduled processes from the
earlier application remain valid. Migration 030 adds tenant-scoped quote and
revision records, exact database-calculated prices and a scoped project
relationship.

An administrator in an active customer account can turn an accepted quote
into a Field Service job. Customers & CRM requires the Equipment and Field
Service entitlements and lists only serviceable equipment linked to that
account. The job starts open with the approved quote title and appears in
the existing Field Service workspace and customer history. The quote's
recorded acceptance remains unchanged. Replaying the same conversion for
the same equipment returns the original job. A different asset conflicts.
The server checks entitlements and locks the quote while saving the job,
scoped relationship and audit records in one transaction.

Migration 032 adds nullable service job and equipment references to the
quote. Composite foreign keys bind the quote, equipment and job to the
same tenant and customer. Existing quotes retain their original records.
Migration 035 links existing reservations and requisitions to tenant-scoped
work orders and purchase orders. Existing inventory and manual purchase
records survive the additive change.

## Contracts, service agreements and warranties

Open a customer in Customers & CRM and select **Load agreements** under
Contracts and warranties. Administrators and operators can record contracts,
service and maintenance agreements, and warranties. Each agreement has a code
unique within that customer, effective and expiry dates, an optional renewal
date, coverage terms and a separately labeled contractual response commitment.
Select existing facilities and assets to scope each revision. Equipment
coverage requires the signed Equipment entitlement when licensing is enforced.

Saving creates an immutable draft revision. An administrator who did not
draft the revision or attach its documents approves it. An existing
approved revision remains available while changes
await approval. Dates are interpreted in UTC. Administrators can archive the
agreement and retain its history. Concurrent writes require the version shown
to the user and one succeeds if they started with the same version. These are
internal records. Approval records a workforce decision and has no customer
communication side effects.

Migration 034 adds three tables with forced row-level security for agreements,
historical revisions and coverage. Composite foreign keys keep coverage on
facilities and equipment belonging to the same customer and tenant. Backup
and upgrade testing compares the approved revision, pending draft, coverage
and approval audit record together.

To share an approved revision with an active customer, a tenant administrator
selects **Share on customer portal**, writes a customer-facing summary and
selects **Publish agreement summary**. The portal shows that summary, the
agreement code and kind, the revision and its applicable dates. Internal terms,
the covered asset list and draft changes stay in the staff workspace. A new
approval leaves the earlier published revision visible until an administrator
replaces or withdraws it. Archiving withdraws the summary for subsequent
portal reads. Publication and withdrawal preserve an audit event.

Migration 036 links the customer-facing summary to its exact agreement
revision. Publication history is immutable and tenant-scoped. This workflow
records information sharing. Customer acceptance, renewal notifications
and cross-customer reporting remain open.

In the staff workspace, open the current unapproved revision and select
**Attach an agreement document**. Each revision supports up to 50 files
of 10 MiB each. An attachment remains associated with the revision on
which it was reviewed. To include a document in a later revision, attach
it to that draft before approval. Approval freezes the document list.
Administrators and operators with the CRM entitlement can download these
documents from the revision. A tenant administrator can also select
customer-facing documents from the approved revision in **Share on
customer portal**. Every document starts unselected. When replacing a
publication, select the documents that apply to that publication.

Migration 038 adds revision-bound documents with forced row-level security.
The application scans uploads and downloads with the configured internal
scanner, verifies the stored checksum before download and audits successful
uploads and downloads. If scanning is unavailable, retry after restoring
scanner service. An identical retry on the open draft returns the existing
file. If the agreement was revised or approved, reload and open the
appropriate revision.

Migration 039 records exactly which documents an administrator selected.
Portal downloads require the customer's current grant and verified
authenticator session. Downloads verify the document checksum, rescan the
file and confirm that the publication and grant are still active before
delivery. Replacement, withdrawal and archival close the earlier links.
Publication and successful download remain in the audit history.

## Rollback

To roll back a failed upgrade, stop application writes, restore a verified
pre-upgrade snapshot to the compatible database version and start the previous
artifact after validating its health and data. Preserve the failed environment
for authorized reconciliation. Business records added since the snapshot
require reconciliation before reopening service. Dropping the new schema in
place would discard customer and quote history.

See the [original scope register](original-product-traceability.md) for
release-blocking CRM, CMMS and voice requirements that remain open.

## Customer portal

For an active customer, a tenant administrator can create a one-time portal
invitation under Customer portal access. A dedicated email address is required.
The administrator gives the link to the intended recipient through the
customer's approved private channel. Acceptance uses the existing invitation,
password and membership workflow. The new account can sign in through the
normal CloudForge login page and is directed to `/portal`. It must enroll or
verify an authenticator before opening customer records. A recovery-code session
can replace the authenticator through the existing enrollment workflow.

Migration 031 marks these accounts permanently as customer identities. It
stores explicit grants bound to the customer, tenant and membership. The
default session guard for workforce APIs excludes these accounts. The portal
uses the same session records, tenant context, and database row policies.
Revoking an account, archiving its customer, or changing the customer to an
inactive status ends existing portal sessions.

Portal customers see a limited company summary, active facilities, allowed
equipment, explicitly shared agreement summaries and the status of service
requests they have submitted. Service
requests are persisted as existing field service jobs with a customer scope,
request key, payload hash and audit event. An identical retry returns the
same job. Customer service requests require the Equipment and Field Service
entitlements when module enforcement is enabled. Workforce pricing, quotes,
costs, notes, engineering files and unrelated customer records are excluded
from the portal. Additional publication and report workflows require their
own explicit grants and acceptance tests.
## Preventive maintenance draft assistance

Select equipment in Preventive maintenance plans, then choose **Find
published procedures**. Select a procedure for that equipment and enter
a draft goal. CloudForge sends the goal and the selected procedure steps
to the configured service. Review the linked source and suggested checks,
complete the schedule, and confirm review before creating the plan.

The plan records the exact approved source revision. If that revision is
archived or superseded, the schedule stops creating work orders. The
plan shows **Procedure review required**. Create a replacement plan
with the current published source and pause the earlier plan. Existing
work orders remain in maintenance history.

To enable the feature, configure the approved HTTPS endpoint in
`CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_URL` and inject
`CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_KEY` with secret management. On
Compose, pass the endpoint and `CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_KEY_FILE`
in a site override and mount the authorized secret at that path. The
provider contract returns step numbers in `stepNumbers`, for example
`{"stepNumbers":[1]}`. CloudForge allows 20 draft requests per user and
120 per organization per hour across SOP and maintenance assistance.
Manual checklists and scheduling work with the provider unconfigured.

Calendar plans remain available under the Equipment entitlement.
Creating or activating runtime and cycle plans also requires Telemetry.
If Telemetry expires or is removed, the scheduler skips those plans and
preserves their pending thresholds. The plan list shows **Telemetry
required**. Staff can pause those plans and resume them after the license
is restored. Existing work-order history remains available.

## Equipment maintenance costs

Select an asset in Equipment and maintenance and open **Equipment
maintenance costs**. Choose an inclusive range of up to 366 UTC days.
The report totals material, labor and other work-order costs as posted.
Material returns reduce the material and net totals. The existing ledger
has no currency field. Use these amounts with the currency conventions
under which your organization recorded them.

Administrators and operators with the Equipment entitlement can inspect
the latest 100 entries and export up to 10,000 entries for the same asset
and dates. The CSV includes ledger and work-order identifiers and each
posting time. CloudForge records the export in the organization audit.

## Agreement deadlines

Open **Customers & CRM** and check **Agreement deadlines**. The queue
shows unacknowledged renewal and expiration dates on approved agreement
revisions. Choose 7, 30, 60 or 90 days to look ahead. Overdue dates
also appear. Dates use UTC. Open the customer to review the agreement.

Acknowledging a reminder clears it for your account and records an audit
event. Other authorized staff can still see their reminders. A newly
approved revision has its own deadlines and acknowledgements. Draft and
archived agreements are excluded. Acknowledgement does not renew,
modify or publish an agreement. The queue works in disconnected
installations without email configuration.
