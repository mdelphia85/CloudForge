import "server-only";
import { getAuthenticatedUser, requireRole, type AuthenticatedUser } from "@/server/auth";
import { audit, shortText, requireUuid } from "@/server/operations";
import { HttpError } from "@/server/errors";
import { inTransaction } from "@/server/db";
import { requireLicensedModule } from "@/server/license-entitlements";
import type { PoolClient } from "pg";

function provider(kind: "sop" | "maintenance") {
  const address = kind === "sop" ? process.env.CLOUDFORGE_SOP_DRAFT_PROVIDER_URL : process.env.CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_URL;
  const key = kind === "sop" ? process.env.CLOUDFORGE_SOP_DRAFT_PROVIDER_KEY : process.env.CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_KEY;
  if (!address || !key || key.length < 24) return null;
  try {
    const url = new URL(address);
    const localTest = process.env.NODE_ENV === "test" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !localTest) || url.username || url.password || url.hash || url.search) return null;
    return { url, key };
  } catch { return null; }
}

export function sopDraftAssistanceAvailable() {
  return !!provider("sop");
}

export function maintenanceDraftAssistanceAvailable() {
  return !!provider("maintenance");
}

const eligibleDraftSource = `r.status='published' AND (r.effective_date IS NULL OR r.effective_date<=current_date)
  AND ($3::uuid IS NULL OR (r.asset_id=$3 AND NOT r.is_template AND r.maintenance_order_id IS NULL
    AND r.production_job_id IS NULL AND r.service_job_id IS NULL AND r.engineering_document_id IS NULL))`;

export async function reviewableDraftSource(client: PoolClient, organizationId: string, sourceId: string, assetId: string | null) {
  const result = await client.query(
    `SELECT 1 FROM sop_revisions r WHERE r.organization_id=$1 AND r.id=$2 AND ${eligibleDraftSource} FOR SHARE`,
    [organizationId, sourceId, assetId],
  );
  return Boolean(result.rowCount);
}

export async function suggestSopSteps(
  request: Request, user: AuthenticatedUser, body: Record<string, unknown>, kind: "sop" | "maintenance" = "sop",
) {
  requireRole(user, "admin", "operator");
  const service = provider(kind);
  if (!service) throw new HttpError(503, "SOP_ASSIST_UNAVAILABLE", "Draft assistance is unavailable. You can edit the draft manually.");
  const sourceId = requireUuid(body.sourceId, "Published source revision");
  const assetId = kind === "maintenance" ? requireUuid(body.assetId, "Equipment") : null;
  const goal = shortText(body.goal, "Draft goal", 500);
  const sourceScope = [user.organizationId, sourceId, assetId];
  // Select only a currently authorized published source, even for editors.
  const result = await inTransaction(client => client.query<{
    procedure_id: string; revision: number; identifier: string; title: string;
    content: { steps: { instruction: string; check: string }[] };
  }>(`SELECT r.procedure_id,r.revision,p.identifier,r.title,r.content
      FROM sop_revisions r JOIN sop_procedures p ON p.organization_id=r.organization_id AND p.id=r.procedure_id
      WHERE r.organization_id=$1 AND r.id=$2 AND ${eligibleDraftSource}`, sourceScope));
  const source = result.rows[0];
  if (!source) throw new HttpError(404, "SOP_SOURCE_NOT_FOUND", "Published source not found.");
  const steps = source.content.steps.map((step,index) => ({ number: index + 1, ...step }));
  if (!steps.length) throw new HttpError(409, "SOP_SOURCE_EMPTY", "The published source has no steps to suggest.");
  await inTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`draft-assistance:${user.organizationId}`]);
    const usage = await client.query<{ organization: number; user: number }>(
      `SELECT count(*)::int AS organization,count(*) FILTER(WHERE actor_user_id=$2)::int AS "user"
         FROM audit_events WHERE organization_id=$1 AND entity_type='organization' AND entity_id=$1
          AND action='draft_assistance.requested' AND occurred_at>now()-interval '1 hour'`,
      [user.organizationId, user.id],
    );
    if (usage.rows[0].organization >= 120 || usage.rows[0].user >= 20) {
      throw new HttpError(429, "DRAFT_ASSISTANCE_LIMIT", "The hourly draft assistance limit was reached. Continue editing manually.");
    }
    await audit(client, user, "draft_assistance.requested", "organization", user.organizationId, { kind, sourceId });
  });
  let response: unknown;
  try {
    const output = await fetch(service.url, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000),
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + service.key },
      body: JSON.stringify({ task: "select_relevant_verbatim_steps", goal, source: { title: source.title, steps } }),
    });
    if (!output.ok || !output.body) throw new Error("The provider did not return suggestions.");
    const reader = output.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 8192) {
          await reader.cancel();
          throw new Error("Provider response is too large.");
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    response = JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    throw new HttpError(503, "SOP_ASSIST_UNAVAILABLE", "Draft assistance did not respond. Continue editing manually.");
  }
  if (!response || typeof response !== "object" || !("stepNumbers" in response) ||
      !Array.isArray(response.stepNumbers) || !response.stepNumbers.length || response.stepNumbers.length > 20 ||
      !response.stepNumbers.every(number => Number.isInteger(number) && number >= 1 && number <= steps.length) ||
      new Set(response.stepNumbers).size !== response.stepNumbers.length) {
    throw new HttpError(502, "SOP_ASSIST_INVALID", "The provider did not return valid source references. Review the published procedure manually.");
  }
  // The provider can select records. Text returned to the editor always comes
  // from the reviewed source and stays in its published order.
  const suggestions = steps.filter(step => (response as {stepNumbers: number[]}).stepNumbers.includes(step.number));
  const currentUser = await getAuthenticatedUser(request);
  if (!currentUser || currentUser.id !== user.id || currentUser.organizationId !== user.organizationId) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in to continue.");
  }
  requireRole(currentUser, "admin", "operator");
  if (process.env.CLOUDFORGE_MFA_REQUIRED === "true" && !currentUser.mfaEnabled) {
    throw new HttpError(403, "MFA_SETUP_REQUIRED", "Set up an authenticator and recovery codes before accessing commercial operations.");
  }
  await inTransaction(async client => {
    if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
      const { claims } = await requireLicensedModule(client, currentUser.organizationId, "engineering");
      if (kind === "maintenance" && !claims.modules.includes("equipment")) {
        throw new HttpError(403, "MODULE_NOT_LICENSED", "The equipment module is required to draft a maintenance plan.");
      }
    }
    if (!await reviewableDraftSource(client, currentUser.organizationId, sourceId, assetId)) {
      throw new HttpError(404, "SOP_SOURCE_NOT_FOUND", "Published source not found.");
    }
    await audit(client, currentUser, kind === "sop" ? "sop.assisted_draft" : "maintenance.assisted_draft", "sop_procedure", source.procedure_id,
      { sourceId, assetId, revision: source.revision, stepNumbers: suggestions.map(step => step.number), contract: "select_relevant_verbatim_steps" });
  });
  return { suggestions, source: { id: sourceId, identifier: source.identifier, revision: source.revision } };
}
