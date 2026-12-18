# Industrial workspaces and approval boundaries

The owner identified PLC Live Monitoring, SOP Builder, and Remote Diagnostics as commercial release requirements in [issue #26](https://github.com/mdelphia85/CloudForge/issues/26). Commercial verification, physical acceptance, and production authorization are tracked in [commercial-release-gates.md](commercial-release-gates.md).

## PLC Live Monitoring

Open **PLC Live Monitoring** from the application navigation. Select equipment and a telemetry source. The page polls every 15 seconds while equipment is selected and distinguishes simulator and gateway observations. Connection status, observation timestamps, quality, and ordering determine whether a recorded value is current. Existing equipment, alarms, downtime, production and maintenance history remain available through the equipment workspace.

The connection indicator distinguishes a recent gateway fault from a
disconnection. Open **Trend** to plot a numeric tag by observation time.
The chart uses good samples received in order. The recent-samples table
retains the observations excluded from that chart, with their quality and
ordering shown.

An administrator can add a number, boolean or text tag. Configure the same tag name and value type in the customer-managed gateway’s explicit OPC UA mapping. A new tag grants no gateway access until an administrator selects it during registration or explicitly allows the equipment’s current gateway in the tag form. Gateway ingestion continues to enforce the equipment and tag allowlist, signed batch identity, replay protection and input validation. The simulator emits only its six defined signals. It leaves custom signals without observations. See the [gateway runbook](gateway.md).

Physical commissioning requires a customer-approved OPC UA trust configuration, an isolated pilot, mapping review and confirmation that monitoring cannot control equipment. Use the registered gateway identity and read-only OPC UA permissions.

## SOP Builder

Open **SOP Builder**. Operators and administrators create a procedure, save a draft, order instructions, save checklist items and attach supporting files. A different administrator approves the submitted revision. Publication requires approval and an effective date that has arrived. Subsequent revisions preserve their history. Authorized viewers can retrieve, export and acknowledge issued revisions. Operators and administrators can compare revisions and view documented decisions.

Open **Published procedures** from a project, production job, engineering document, Field Service job or maintenance work order. In the equipment register, open **Equipment procedures**. These views show the effective published revision for the selected record. Work orders also include general procedures for their equipment. List, detail, attachment, export and acknowledgement requests recheck access to the originating record. If a linked revision has since been archived or superseded, reopen the current procedure list. Use SOP Builder for drafting and review.

In **Equipment procedures**, enter text from a procedure title or step.
A match within a step displays the exact text with its step number and
published revision. Operators and administrators can also find approved
equipment manuals by title or filename and download the cited revision.
To add a manual, choose **Upload Equipment Manual** in the engineering
library, select the equipment, then submit the new draft for approval.
The download rechecks authorization and file integrity. Search works
locally and covers manual titles and filenames. Open the cited manual to
read its full contents.

Viewers need a current assignment to open procedures linked to a
maintenance or Field Service job. Procedures linked only to equipment
use the same assignment rules as the equipment register. This rule also
applies when a viewer opens a saved procedure or attachment link.

Migration 026 adds `sop_procedures`, `sop_revisions`, `sop_attachments` and `sop_acknowledgements`. Tenant-scoped foreign keys protect linked records. Submitted content and stored attachments are immutable. Draft edits and workflow transitions require the current revision version. Files are scanned through the existing engineering file scanner, carry a digest, and are delivered as attachments. PostgreSQL holds revision and file bytes in one recovery boundary. Enable the commercial scanner configuration for controlled document handling.

An operator may ask the configured drafting provider to select verbatim steps from an authorized, published SOP. The interface sends the selected source steps and draft goal only when the user requests assistance. The service returns `{ "stepNumbers": [1] }` for an eligible step. CloudForge verifies returned references, displays the source revision, and makes the operator explicitly add excerpts. The returned text never replaces the approved source. The normal human review and publication workflow remains mandatory. Customers must authorize the provider and the data eligible for transfer. Configure `CLOUDFORGE_SOP_DRAFT_PROVIDER_URL` as an approved HTTPS endpoint and inject `CLOUDFORGE_SOP_DRAFT_PROVIDER_KEY` through secret management. Manual authoring and review work in disconnected installations.

## Remote Diagnostics

Open **Remote Diagnostics**. A customer administrator explicitly enables one asset. An enrolled technician signs in with a time-based authenticator, requests equipment-specific access for 5–60 minutes, and explains the purpose. A different customer administrator approves or rejects the request. Only the approved requester can open a read-only snapshot. It contains persisted source status, readings, alarms and notes, plus licensed maintenance, downtime, engineering revision metadata and service history where available. The workspace can export the scoped report. A customer administrator can revoke an individual session or disable the asset to revoke its requests. The API denies subsequent reads and the browser clears a denied snapshot on its next refresh. Fetch responses use private no-store caching.

Snapshots and exports recheck expiration after assembling the response.
If the session expires during that work, CloudForge denies the request and
rolls back the successful-read audit entry.

Migration 027 adds `diagnostic_settings`, `diagnostic_requests` and immutable `diagnostic_notes`. Session approval, access, export, notes, opt-in, rejection and revocation are audited. The elevation approval process records separate customer authorization with a scope note and expiry. The approved scope for this release candidate is unactioned at the gateway. Physical safety validation and explicit customer authorization are required before any industrial action could be enabled.

Migration 042 ties equipment opt-in and each access request to the
equipment's customer assignment and lifecycle. After an upgrade, an
ownership change, or retirement and reinstatement, an administrator must
enable diagnostics again. Technicians submit new requests for independent
approval. Earlier requests remain in the audit history. A new session
limits operational history to the new equipment scope after a change.

Customers with portal access and a verified authenticator can review
request scope, status and expiry for their equipment over the same
trusted HTTPS configuration. Open **Remote diagnostics requests** and
select **Refresh diagnostics requests** to see the current state.
Technicians and administrators use the staff workspace for approval,
notes and snapshots.

Configure the canonical HTTPS `APP_ORIGIN`. For a TLS-terminating reverse proxy, set `CLOUDFORGE_DIAGNOSTICS_TRUST_TLS_PROXY=true` only when the upstream application listener is private. Configure the proxy to replace `Host`, `X-Forwarded-Host` and `X-Forwarded-Proto` with verified external values on every request. Keep the application listener off the public network. Without the proxy setting, the route requires a direct HTTPS URL matching `APP_ORIGIN`. Test unauthenticated, unverified-MFA and unencrypted requests before customer use. Industrial communications remain on the customer-managed gateway path.

## Migration and recovery

Apply the migrations through the supported migrator and verify readiness, restricted-role grants and tenant isolation. Schedule a backup before upgrading. To recover, stop writes, restore a compatible encrypted backup in an isolated instance, and verify each tenant’s procedures, revision states, attachment digests, acknowledgements, diagnostic audit events, grants and gateway configuration before reopening. Use a corrective migration for a forward fix. Preserve customer-held gateway keys and replay state separately as described in the gateway runbook. Executed results and exact commits are tracked in the release evidence.
