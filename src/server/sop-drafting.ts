import "server-only";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { audit, shortText, requireUuid } from "@/server/operations";
import { HttpError } from "@/server/errors";
import { inTransaction } from "@/server/db";

function provider() {
  const address = process.env.CLOUDFORGE_SOP_DRAFT_PROVIDER_URL;
  const key = process.env.CLOUDFORGE_SOP_DRAFT_PROVIDER_KEY;
  if (!address || !key || key.length < 24) return null;
  try {
    const url = new URL(address);
    const localTest = process.env.NODE_ENV === "test" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !localTest) || url.username || url.password || url.hash || url.search) return null;
    return { url, key };
  } catch { return null; }
}

export function sopDraftAssistanceAvailable() {
  return !!provider();
}

export async function suggestSopSteps(user: AuthenticatedUser, body: Record<string, unknown>) {
  requireRole(user, "admin", "operator");
  const service = provider();
  if (!service) throw new HttpError(503, "SOP_ASSIST_UNAVAILABLE", "Draft assistance is unavailable. You can edit the draft manually.");
  const sourceId = requireUuid(body.sourceId, "Published source revision");
  const goal = shortText(body.goal, "Draft goal", 500);
  // Select only a currently authorized published source, even for editors.
  const result = await inTransaction(client => client.query<{
    procedure_id: string; revision: number; identifier: string; title: string;
    content: { steps: { instruction: string; check: string }[] };
  }>(`SELECT r.procedure_id,r.revision,p.identifier,r.title,r.content
      FROM sop_revisions r JOIN sop_procedures p ON p.organization_id=r.organization_id AND p.id=r.procedure_id
      WHERE r.organization_id=$1 AND r.id=$2 AND r.status='published'
      AND (r.effective_date IS NULL OR r.effective_date<=current_date)`, [user.organizationId, sourceId]));
  const source = result.rows[0];
  if (!source) throw new HttpError(404, "SOP_SOURCE_NOT_FOUND", "Published source not found.");
  const steps = source.content.steps.map((step,index) => ({ number: index + 1, ...step }));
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
  await inTransaction(client => audit(client, user, "sop.assisted_draft", "sop_procedure", source.procedure_id,
    { sourceId, revision: source.revision, stepNumbers: suggestions.map(step => step.number), contract: "select_relevant_verbatim_steps" }));
  return { suggestions, source: { id: sourceId, identifier: source.identifier, revision: source.revision } };
}
