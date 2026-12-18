import "server-only";
import type { PoolClient } from "pg";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { audit, requireUuid, shortText } from "@/server/operations";
import { requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { connectionStatus, telemetryFreshness } from "@/server/phase4/telemetry";
import { optionalText } from "@/server/phase4/shared";

type DiagnosticRequest = {
  id: string; asset_id: string; requester_id: string; scope: "read_only" | "elevated";
  status: "pending" | "approved" | "rejected" | "revoked";
  expires_at: Date | null; duration_minutes: number;
  asset_scope_revision: string | null;
};

export function diagnosticsUsesTrustedTransport(request: Request) {
  const origin = new URL(request.url);
  const configured = process.env.APP_ORIGIN;
  const isolatedTest = process.env.NODE_ENV === "test" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  // Opt in only when the application port is private and the configured TLS
  // proxy replaces these headers on every incoming request.
  const forwardedHost = request.headers.get("x-forwarded-host");
  const trustedProxy = process.env.CLOUDFORGE_DIAGNOSTICS_TRUST_TLS_PROXY === "true" &&
    request.headers.get("x-forwarded-proto") === "https" &&
    forwardedHost === request.headers.get("host") && configured === `https://${forwardedHost}`;
  const directTls = origin.protocol === "https:" && configured === origin.origin;
  return isolatedTest || directTls || trustedProxy;
}

export function requireDiagnosticsAccess(request: Request, user: AuthenticatedUser) {
  if (!diagnosticsUsesTrustedTransport(request)) {
    throw new HttpError(403, "DIAGNOSTICS_TLS_REQUIRED", "Use the configured secure CloudForge address for diagnostics.");
  }
  if (!user.mfaEnabled || user.mfaRecoveryAuthenticated) {
    throw new HttpError(403, "DIAGNOSTICS_MFA_REQUIRED", "Sign in with your enrolled authenticator to use diagnostics.");
  }
}

async function lockDiagnosticAsset(client: PoolClient, user: AuthenticatedUser, assetId: string) {
  const result = await client.query<{ customer_id: string | null; diagnostic_scope_revision: string; diagnostic_scope_started_at: string | null; status: string }>(
    `SELECT customer_id,diagnostic_scope_revision::text,diagnostic_scope_started_at::text,status FROM engineering_assets
       WHERE organization_id=$1 AND id=$2 FOR SHARE`,
    [user.organizationId, assetId],
  );
  if (!result.rows[0]) throw new HttpError(404, "DIAGNOSTICS_ASSET", "Equipment not found.");
  return result.rows[0];
}

// Lock equipment, opt-in, and request in that order. Shared locks allow
// concurrent readers and serialize reassignment, disablement, and revocation.
async function lockSetting(client: PoolClient, user: AuthenticatedUser, assetId: string, revision: string, mode: "read" | "write" = "write") {
  const result = await client.query<{ enabled: boolean }>(
    `SELECT enabled AND asset_scope_revision IS NOT DISTINCT FROM $3::bigint AS enabled
       FROM diagnostic_settings WHERE organization_id=$1 AND asset_id=$2 FOR ${mode === "read" ? "SHARE" : "UPDATE"}`,
    [user.organizationId, assetId, revision],
  );
  return result.rows[0]?.enabled === true;
}

async function lockRequest(client: PoolClient, user: AuthenticatedUser, id: string, mode: "read" | "write" = "write") {
  const found = await client.query<DiagnosticRequest>(
    "SELECT * FROM diagnostic_requests WHERE organization_id=$1 AND id=$2",
    [user.organizationId, id],
  );
  if (!found.rows[0] || (user.role !== "admin" && found.rows[0].requester_id !== user.id)) {
    throw new HttpError(404, "DIAGNOSTICS_REQUEST", "Diagnostic request not found.");
  }
  const asset = await lockDiagnosticAsset(client, user, found.rows[0].asset_id);
  const enabled = await lockSetting(client, user, found.rows[0].asset_id, asset.diagnostic_scope_revision, mode);
  const current = await client.query<DiagnosticRequest & { active: boolean }>(
    `SELECT *, status='approved' AND expires_at>clock_timestamp() AS active
     FROM diagnostic_requests WHERE organization_id=$1 AND id=$2 FOR ${mode === "read" ? "SHARE" : "UPDATE"}`,
    [user.organizationId, id],
  );
  if (!current.rows[0]) throw new HttpError(404, "DIAGNOSTICS_REQUEST", "Diagnostic request not found.");
  return { record: current.rows[0], asset, enabled };
}

export async function listDiagnostics(user: AuthenticatedUser) {
  return inTransaction(async client => {
    const isAdmin = user.role === "admin";
    const assets = await client.query(
      `SELECT a.id,a.asset_tag,a.name,coalesce(d.enabled,false) AS enabled
       FROM engineering_assets a LEFT JOIN diagnostic_settings d ON d.organization_id=a.organization_id AND d.asset_id=a.id
         AND d.asset_scope_revision=a.diagnostic_scope_revision
       WHERE a.organization_id=$1 AND a.status<>'retired' AND ($2 OR d.enabled) ORDER BY a.asset_tag LIMIT 200`,
      [user.organizationId, isAdmin],
    );
    const requests = await client.query(
      `SELECT r.id,r.asset_id,a.asset_tag,r.requester_id,u.display_name AS requester,r.purpose,r.scope,
        r.status,r.duration_minutes,r.expires_at,r.created_at,r.decided_by,r.decision_note,
        (r.status='approved' AND r.expires_at<=clock_timestamp()) AS expired,
        r.asset_scope_revision IS DISTINCT FROM a.diagnostic_scope_revision AS scope_changed
       FROM diagnostic_requests r JOIN engineering_assets a ON a.id=r.asset_id AND a.organization_id=r.organization_id
       JOIN users u ON u.id=r.requester_id
       WHERE r.organization_id=$1 AND ($2 OR r.requester_id=$3) ORDER BY r.created_at DESC LIMIT 200`,
      [user.organizationId, isAdmin, user.id],
    );
    return { assets: assets.rows, requests: requests.rows, role: user.role, userId: user.id };
  });
}

export async function changeDiagnostics(user: AuthenticatedUser, body: Record<string, unknown>) {
  const action = body.action;
  return inTransaction(async client => {
    if (action === "enable" || action === "disable") {
      requireRole(user, "admin");
      const assetId = requireUuid(body.assetId, "Equipment");
      const asset = await lockDiagnosticAsset(client, user, assetId);
      if (action === "enable" && asset.status === "retired") {
        throw new HttpError(409, "DIAGNOSTICS_ASSET_RETIRED", "Retired equipment cannot be enabled for diagnostics.");
      }
      await client.query(
        `INSERT INTO diagnostic_settings (organization_id,asset_id,enabled,asset_scope_revision) VALUES ($1,$2,$3,$4)
         ON CONFLICT(organization_id,asset_id) DO UPDATE
         SET enabled=EXCLUDED.enabled,asset_scope_revision=EXCLUDED.asset_scope_revision`,
        [user.organizationId, assetId, action === "enable", asset.diagnostic_scope_revision],
      );
      if (action === "disable") {
        const revoked = await client.query<{id: string}>(
          `UPDATE diagnostic_requests SET status='revoked' WHERE organization_id=$1 AND asset_id=$2
           AND status IN ('pending','approved') RETURNING id`,
          [user.organizationId, assetId],
        );
        for (const row of revoked.rows) await audit(client, user, "diagnostics.revoked", "diagnostic_request", row.id, { reason: "equipment_disabled" });
      }
      await audit(client, user, "diagnostics." + action, "engineering_asset", assetId, {
        customerId: asset.customer_id, scopeRevision: asset.diagnostic_scope_revision,
      });
      return { assetId };
    }
    if (action === "request") {
      const assetId = requireUuid(body.assetId, "Equipment");
      const scope = body.scope;
      const minutes = body.durationMinutes;
      if ((scope !== "read_only" && scope !== "elevated") || typeof minutes !== "number" ||
          !Number.isInteger(minutes) || minutes < 5 || minutes > 60) {
        throw new HttpError(400, "DIAGNOSTICS_SCOPE", "Choose an access scope and duration between 5 and 60 minutes.");
      }
      const purpose = shortText(body.purpose, "Purpose", 1000);
      if (purpose.length < 5) throw new HttpError(400, "DIAGNOSTICS_PURPOSE", "Describe the diagnostic purpose.");
      const asset = await lockDiagnosticAsset(client, user, assetId);
      if (asset.status === "retired" || !await lockSetting(client, user, assetId, asset.diagnostic_scope_revision)) {
        throw new HttpError(404, "DIAGNOSTICS_ASSET", "Diagnostics is unavailable for this equipment.");
      }
      const open = await client.query(
        `SELECT 1 FROM diagnostic_requests WHERE organization_id=$1 AND asset_id=$2 AND requester_id=$3 AND scope=$4
         AND asset_scope_revision=$5
         AND (status='pending' OR (status='approved' AND expires_at>clock_timestamp()))`,
        [user.organizationId, assetId, user.id, scope, asset.diagnostic_scope_revision],
      );
      if (open.rowCount) throw new HttpError(409, "DIAGNOSTICS_DUPLICATE", "You already have an open request in this scope.");
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO diagnostic_requests (organization_id,asset_id,requester_id,scope,purpose,duration_minutes,asset_scope_revision,customer_id_at_request)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [user.organizationId, assetId, user.id, scope, purpose, minutes, asset.diagnostic_scope_revision, asset.customer_id],
      );
      const id = inserted.rows[0].id;
      await audit(client, user, "diagnostics.requested", "diagnostic_request", id, {
        assetId, scope, customerId: asset.customer_id, scopeRevision: asset.diagnostic_scope_revision,
      });
      return { id };
    }

    const id = requireUuid(body.id, "Request");
    if (action !== "note") requireRole(user, "admin");
    const { record, asset, enabled } = await lockRequest(client, user, id);
    if (action === "note") {
      requireReadSession(user, record, enabled, asset.diagnostic_scope_revision);
      const notes = shortText(body.notes, "Diagnostic notes", 4000);
      await client.query("INSERT INTO diagnostic_notes (organization_id,request_id,author_id,notes) VALUES ($1,$2,$3,$4)",
        [user.organizationId, id, user.id, notes]);
    } else if (action === "revoke") {
      if (!["pending", "approved"].includes(record.status)) throw new HttpError(409, "DIAGNOSTICS_STATE", "The request is already closed.");
      await client.query("UPDATE diagnostic_requests SET status='revoked',decision_note=$3 WHERE organization_id=$1 AND id=$2",
        [user.organizationId, id, optionalText(body.note, "Revocation reason", 1200)]);
    } else {
      if ((action !== "approve" && action !== "reject") || record.status !== "pending") {
        throw new HttpError(409, "DIAGNOSTICS_STATE", "This request cannot be decided in its current state.");
      }
      if (record.requester_id === user.id) throw new HttpError(403, "DIAGNOSTICS_SELF_APPROVAL", "A different customer administrator must decide.");
      if (action === "approve") {
        if (record.asset_scope_revision !== asset.diagnostic_scope_revision) {
          throw new HttpError(409, "DIAGNOSTICS_SCOPE_CHANGED", "Equipment ownership or lifecycle changed. Request access again.");
        }
        if (!enabled) throw new HttpError(409, "DIAGNOSTICS_DISABLED", "Customer diagnostics is disabled for this equipment.");
        const member = await client.query(
          `SELECT 1 FROM organization_memberships m JOIN users u ON u.id=m.user_id
           WHERE m.organization_id=$1 AND u.id=$2 AND u.is_active AND u.mfa_enabled`,
          [user.organizationId, record.requester_id],
        );
        if (!member.rowCount) throw new HttpError(409, "DIAGNOSTICS_MEMBER", "The requester is no longer eligible.");
      }
      const note = optionalText(body.note, "Decision note", 1200);
      if (action === "approve" && record.scope === "elevated" && (body.confirmElevated !== true || note.length < 5)) {
        throw new HttpError(400, "DIAGNOSTICS_ELEVATED_CONFIRMATION", "Confirm the separate elevated request and document the approved scope.");
      }
      await client.query(
        `UPDATE diagnostic_requests SET status=$3,decided_by=$4,decision_note=$5,
         expires_at=CASE WHEN $3='approved' THEN clock_timestamp()+duration_minutes*interval '1 minute' ELSE NULL END
         WHERE organization_id=$1 AND id=$2`,
        [user.organizationId, id, action === "approve" ? "approved" : "rejected", user.id, note],
      );
    }
    await audit(client, user, "diagnostics." + action, "diagnostic_request", id, { assetId: record.asset_id, scope: record.scope });
    return { id };
  });
}

function requireReadSession(user: AuthenticatedUser, record: DiagnosticRequest & { active: boolean }, enabled: boolean, revision: string) {
  if (record.requester_id !== user.id || !record.active || record.scope !== "read_only") {
    throw new HttpError(403, "DIAGNOSTICS_SESSION_DENIED", "This read-only diagnostic session is unavailable.");
  }
  if (record.asset_scope_revision !== revision) {
    throw new HttpError(403, "DIAGNOSTICS_SCOPE_CHANGED", "Equipment ownership or lifecycle changed. Request access again.");
  }
  if (!enabled) throw new HttpError(403, "DIAGNOSTICS_SESSION_DENIED", "This read-only diagnostic session is unavailable.");
}

export async function getDiagnosticSnapshot(user: AuthenticatedUser, id: string, report: boolean) {
  return inTransaction(async client => {
    const { record, asset, enabled } = await lockRequest(client, user, id, "read");
    requireReadSession(user, record, enabled, asset.diagnostic_scope_revision);
    const params = [user.organizationId, record.asset_id];
    const historyParams = [...params, asset.diagnostic_scope_started_at];
    const commercial = process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" ||
      process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true";
    const modules = commercial ? (await requireValidatedOrganizationLicense(client,user.organizationId)).claims.modules : null;
    const equipment = await client.query(
      "SELECT asset_tag,name,status,manufacturer,model,location FROM engineering_assets WHERE organization_id=$1 AND id=$2", params,
    );
    const communication = await client.query<{ provider: string; enabled: boolean; connection_state: string; last_seen_at: Date | null; last_status_at: Date | null; gateway_name: string | null; gateway_enabled: boolean | null; gateway_revoked_at: Date | null; gateway_expires_at: Date | null }>(
      `SELECT s.provider,s.enabled,s.connection_state,s.last_seen_at,s.last_status_at,g.name AS gateway_name,
         g.enabled AS gateway_enabled,g.revoked_at AS gateway_revoked_at,g.expires_at AS gateway_expires_at
       FROM asset_telemetry_sources s LEFT JOIN industrial_gateways g ON g.id=s.gateway_id AND g.organization_id=s.organization_id
       WHERE s.organization_id=$1 AND s.asset_id=$2
         AND ($3::timestamptz IS NULL OR GREATEST(s.last_seen_at,s.last_status_at)>=$3)
       ORDER BY s.provider`, historyParams,
    );
    const readings = await client.query<{ observed_at: Date; [key: string]: unknown }>(
      `SELECT t.label,t.tag_name,t.unit,s.provider,v.value,v.quality,v.ordering_state,v.observed_at,v.received_at
       FROM asset_telemetry_sources s
       JOIN asset_telemetry_tags t ON t.organization_id=s.organization_id AND t.asset_id=s.asset_id AND t.enabled
       JOIN LATERAL (
         SELECT v.value,v.quality,v.ordering_state,v.observed_at,v.received_at FROM asset_telemetry_samples v
         WHERE v.organization_id=s.organization_id AND v.source_id=s.id AND v.tag_id=t.id
           AND ($3::timestamptz IS NULL OR (v.observed_at>=$3 AND v.received_at>=$3))
         ORDER BY v.observed_at DESC,v.received_at DESC LIMIT 12
       ) v ON true WHERE s.organization_id=$1 AND s.asset_id=$2
       ORDER BY s.provider,t.tag_name,v.observed_at DESC LIMIT 360`, historyParams,
    );
    const history = await client.query(
      `SELECT CASE WHEN alarm.cleared_at IS NOT NULL THEN 'cleared' WHEN alarm.acknowledged_at IS NOT NULL THEN 'acknowledged' ELSE 'active' END AS state,rule.name AS rule_name,alarm.triggered_at,alarm.cleared_at,alarm.acknowledged_at,
        source.provider FROM equipment_alarms alarm
       JOIN equipment_alarm_rules rule ON rule.id=alarm.rule_id AND rule.organization_id=alarm.organization_id
       JOIN asset_telemetry_sources source ON source.id=alarm.source_id AND source.organization_id=alarm.organization_id
       WHERE alarm.organization_id=$1 AND rule.asset_id=$2 AND ($3::timestamptz IS NULL OR alarm.triggered_at>=$3)
       ORDER BY alarm.triggered_at DESC LIMIT 100`, historyParams,
    );
    const downtime = !modules || modules.includes("equipment") ? await client.query(
      `SELECT started_at,ended_at,reason FROM asset_downtime_events WHERE organization_id=$1 AND asset_id=$2
       AND ($3::timestamptz IS NULL OR started_at>=$3) ORDER BY started_at DESC LIMIT 100`, historyParams,
    ) : null;
    const maintenance = !modules || modules.includes("equipment") ? await client.query(
      `SELECT title,work_type,status,completed_at FROM maintenance_work_orders WHERE organization_id=$1 AND asset_id=$2
       AND ($3::timestamptz IS NULL OR created_at>=$3) ORDER BY created_at DESC LIMIT 100`, historyParams,
    ) : null;
    const service = !modules || modules.includes("field_service") ? await client.query(
      `SELECT title,status,scheduled_date FROM field_service_jobs WHERE organization_id=$1 AND asset_id=$2
       AND ($3::timestamptz IS NULL OR created_at>=$3) ORDER BY created_at DESC LIMIT 100`, historyParams,
    ) : null;
    const engineering = !modules || modules.includes("engineering") ? await client.query(
      `SELECT d.title,d.kind,r.revision,r.approved_at FROM engineering_documents d
       JOIN engineering_revisions r ON r.organization_id=d.organization_id AND r.document_id=d.id AND r.status='approved'
       WHERE d.organization_id=$1 AND d.asset_id=$2 AND ($3::timestamptz IS NULL OR (d.created_at>=$3 AND r.created_at>=$3))
       ORDER BY r.approved_at DESC LIMIT 100`, historyParams,
    ) : null;
    const notes = await client.query("SELECT notes,author_id,created_at FROM diagnostic_notes WHERE organization_id=$1 AND request_id=$2 ORDER BY created_at DESC LIMIT 100",
      [user.organizationId, id]);
    await audit(client, user, report ? "diagnostics.report_exported" : "diagnostics.snapshot_read", "diagnostic_request", id, { assetId: record.asset_id });
    const { rows: [authorization] } = await client.query<{ active: boolean }>(
      `SELECT expires_at>clock_timestamp() AS active FROM diagnostic_requests
       WHERE organization_id=$1 AND id=$2`, [user.organizationId, id],
    );
    if (!authorization?.active) {
      throw new HttpError(403, "DIAGNOSTICS_SESSION_DENIED", "This read-only diagnostic session is unavailable.");
    }
    const now = new Date();
    return {
      equipment: equipment.rows[0], expiresAt: record.expires_at,
      communication: communication.rows.map(source => {
        const available = source.enabled && (source.provider !== "gateway" ||
          (source.gateway_enabled && !source.gateway_revoked_at && source.gateway_expires_at && source.gateway_expires_at > now));
        return { ...source, connection_state: connectionStatus(available ? source.connection_state : "disconnected", source.last_seen_at, now, source.last_status_at) };
      }),
      readings: readings.rows.map(reading => ({ ...reading, freshness: telemetryFreshness(reading.observed_at, now) })),
      alarms: history.rows, downtime: downtime?.rows ?? [], maintenance: maintenance?.rows ?? [], service: service?.rows ?? [],
      engineering: engineering?.rows ?? [], notes: notes.rows,
    };
  });
}
