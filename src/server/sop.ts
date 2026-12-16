import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { sopContextLabels, type SopContextKind } from "@/lib/sop-links";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { audit, requireUuid, shortText } from "@/server/operations";
import { assetViewerScope, optionalText, parseDate, requireAssetAccess } from "@/server/phase4/shared";
import { sopDraftAssistanceAvailable } from "@/server/sop-drafting";
import { requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { readOperationalAttachment, scanEngineeringFile, validateEngineeringFileIntegrity } from "@/server/engineering-file-security";
import { revalidateStaffOperation } from "@/server/tenant-context";

type Status = "draft" | "review" | "approved" | "published" | "rejected" | "superseded" | "archived";
type Revision = {
  id: string; procedure_id: string; revision: number; edit_version: number; title: string;
  category: string; department: string; asset_id: string | null; project_id: string | null;
  content: { details: Record<string, string>; steps: { instruction: string; check: string }[] };
  change_summary: string; is_template: boolean; status: Status; effective_date: string | null;
  author_id: string; submitted_by: string | null;
};
const detailFields = ["process", "responsible", "qualifications", "tools", "materials", "ppe", "precautions", "prerequisites"] as const;
const relatedRecords = {
  maintenanceOrderId: { table: "maintenance_work_orders", license: "equipment", label: "Maintenance work order" },
  productionJobId: { table: "production_jobs", license: "production", label: "Production job" },
  engineeringDocumentId: { table: "engineering_documents", license: "engineering", label: "Engineering document" },
  serviceJobId: { table: "field_service_jobs", license: "field_service", label: "Field service job" },
} as const;
type RelatedField = keyof typeof relatedRecords;
const relatedFields = Object.keys(relatedRecords) as RelatedField[];
const operationalRecords = {
  equipment: { table: "engineering_assets", license: "equipment", column: "asset_id" },
  project: { table: "projects", license: "projects", column: "project_id" },
  maintenance: { ...relatedRecords.maintenanceOrderId, column: "maintenance_order_id" },
  production: { ...relatedRecords.productionJobId, column: "production_job_id" },
  engineering: { ...relatedRecords.engineeringDocumentId, column: "engineering_document_id" },
  service: { ...relatedRecords.serviceJobId, column: "service_job_id" },
} as const;

function editor(user: AuthenticatedUser) {
  return user.role === "admin" || user.role === "operator";
}

function published(alias: string) {
  return `${alias}.status='published' AND NOT ${alias}.is_template
    AND (${alias}.effective_date IS NULL OR ${alias}.effective_date<=current_date)`;
}

function viewerProcedureScope(revision: string, user: string) {
  return `(EXISTS (SELECT 1 FROM maintenance_work_orders mw WHERE mw.organization_id=${revision}.organization_id
      AND mw.id=${revision}.maintenance_order_id AND mw.assigned_to=${user})
    OR EXISTS (SELECT 1 FROM field_service_jobs fs WHERE fs.organization_id=${revision}.organization_id
      AND fs.id=${revision}.service_job_id AND fs.assigned_to=${user})
    OR (${revision}.maintenance_order_id IS NULL AND ${revision}.service_job_id IS NULL
      AND (${revision}.asset_id IS NULL OR EXISTS (
        SELECT 1 FROM engineering_assets a WHERE a.organization_id=${revision}.organization_id
        AND a.id=${revision}.asset_id AND ${assetViewerScope("a",user)}
      ))))`;
}

function bindViewerScope(user: AuthenticatedUser, parameters: (string | boolean | null)[]) {
  if (editor(user)) return "";
  parameters.push(user.id);
  return " AND " + viewerProcedureScope("r", `$${parameters.length}`);
}

function draftInput(body: Record<string, unknown>) {
  const steps = body.steps;
  if (!Array.isArray(steps) || steps.length > 50) {
    throw new HttpError(400, "INVALID_STEPS", "Provide an ordered list of up to 50 steps.");
  }
  const content = {
    details: Object.fromEntries(detailFields.map(key => [key, optionalText(body[key], key, 1600)])),
    steps: steps.map((step, index) => {
      if (!step || typeof step !== "object" || Array.isArray(step)) {
        throw new HttpError(400, "INVALID_STEP", "Each step must contain an instruction.");
      }
      return {
        instruction: shortText(step.instruction, `Step ${index + 1}`, 1500),
        check: optionalText(step.check, "Checklist item", 400),
      };
    }),
  };
  if (Buffer.byteLength(JSON.stringify(content), "utf8") > 48_000) {
    throw new HttpError(413, "SOP_TOO_LARGE", "The procedure exceeds the maximum draft size.");
  }
  return {
    title: shortText(body.title, "Title", 160),
    category: optionalText(body.category, "Category", 80),
    department: optionalText(body.department, "Department", 80),
    assetId: body.assetId ? requireUuid(body.assetId, "Equipment") : null,
    projectId: body.projectId ? requireUuid(body.projectId, "Project") : null,
    related: Object.fromEntries(relatedFields.map(key => [key, body[key] ? requireUuid(body[key], relatedRecords[key].label) : null])) as Record<RelatedField, string | null>,
    content: JSON.stringify(content),
    changeSummary: optionalText(body.changeSummary, "Change summary", 1800),
    isTemplate: body.isTemplate === true,
    effectiveDate: parseDate(body.effectiveDate, "Effective date"),
  };
}

async function entitledModules(client: PoolClient, user: AuthenticatedUser) {
  return process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true"
    ? (await requireValidatedOrganizationLicense(client, user.organizationId)).claims.modules : null;
}

async function operationalScope(client: PoolClient, user: AuthenticatedUser, search: URLSearchParams) {
  const kind = search.get("recordKind") as SopContextKind | null;
  const recordId = search.get("recordId");
  if (kind === null && recordId === null) return null;
  if (!kind || !Object.hasOwn(operationalRecords, kind)) {
    throw new HttpError(400, "INVALID_SOP_SCOPE", "Select a supported procedure record type.");
  }
  const record = operationalRecords[kind];
  const id = requireUuid(recordId, sopContextLabels[kind]);
  const modules = await entitledModules(client, user);
  if (modules && !modules.includes(record.license)) {
    throw new HttpError(403, "MODULE_NOT_LICENSED", "The linked record is unavailable under the current license.");
  }

  let assetId: string | null = null;
  if (kind === "equipment") {
    await requireAssetAccess(client, id, user);
  } else {
    const assigneeScoped = user.role === "viewer" && (kind === "maintenance" || kind === "service");
    const scope = await client.query<{ asset_id: string | null }>(
      `SELECT ${kind === "maintenance" ? "asset_id" : "NULL AS asset_id"}
       FROM ${record.table} WHERE organization_id=$1 AND id=$2${assigneeScoped ? " AND assigned_to=$3" : ""}`,
      assigneeScoped ? [user.organizationId, id, user.id] : [user.organizationId, id],
    );
    if (!scope.rowCount) throw new HttpError(404, "SOP_RECORD_NOT_FOUND", "The linked record was not found.");
    assetId = scope.rows[0].asset_id;
  }
  return { id, kind, column: record.column, assetId };
}

function operationalPredicate(scope: NonNullable<Awaited<ReturnType<typeof operationalScope>>>, record: string, asset: string) {
  const general = "r.maintenance_order_id IS NULL AND r.production_job_id IS NULL AND r.service_job_id IS NULL AND r.engineering_document_id IS NULL";
  const direct = `r.${scope.column}=${record}`;
  const association = scope.kind === "equipment" || scope.kind === "project"
    ? `(${direct} AND ${general})`
    : scope.kind === "maintenance" ? `(${direct} OR (r.asset_id=${asset} AND ${general}))` : direct;
  return `${published("r")} AND ${association}`;
}

async function validateLinks(client: PoolClient, user: AuthenticatedUser, { assetId, projectId, related }: ReturnType<typeof draftInput>) {
  const modules = assetId || projectId || Object.values(related).some(Boolean) ? await entitledModules(client, user) : null;
  if (assetId && modules && !modules.includes("equipment")) throw new HttpError(403, "MODULE_NOT_LICENSED", "Equipment is unavailable under the current license.");
  if (projectId && modules && !modules.includes("projects")) throw new HttpError(403, "MODULE_NOT_LICENSED", "Projects are unavailable under the current license.");
  if (assetId) {
    const asset = await client.query<{ project_id: string | null }>(
      "SELECT project_id FROM engineering_assets WHERE id=$1 AND organization_id=$2", [assetId, user.organizationId],
    );
    if (!asset.rows.length || (asset.rows[0].project_id && projectId && asset.rows[0].project_id !== projectId)) {
      throw new HttpError(400, "INVALID_EQUIPMENT", "Choose equipment available in the selected project.");
    }
  }
  if (projectId && !(await client.query(
    "SELECT 1 FROM projects WHERE id=$1 AND organization_id=$2", [projectId, user.organizationId],
  )).rowCount) {
    throw new HttpError(400, "INVALID_PROJECT", "Choose a project available in this organization.");
  }
  for (const field of relatedFields) {
    const id = related[field];
    if (!id) continue;
    const definition = relatedRecords[field];
    if (modules && !modules.includes(definition.license)) throw new HttpError(403, "MODULE_NOT_LICENSED", `${definition.label} is unavailable under the current license.`);
    const record = await client.query<{ asset_id: string | null; project_id: string | null }>(
      `SELECT asset_id,project_id FROM ${definition.table} WHERE organization_id=$1 AND id=$2`, [user.organizationId, id],
    );
    const row = record.rows[0];
    if (!row || (assetId && row.asset_id && row.asset_id !== assetId) || (projectId && row.project_id && row.project_id !== projectId)) {
      throw new HttpError(400, "INVALID_SOP_LINK", `Choose a ${definition.label.toLowerCase()} available for the selected equipment and project.`);
    }
  }
}

async function lockRevision(client: PoolClient, user: AuthenticatedUser, id: string) {
  const found = await client.query<Revision>(
    `SELECT r.* FROM sop_revisions r
     JOIN sop_procedures p ON p.id=r.procedure_id AND p.organization_id=r.organization_id
     WHERE r.id=$1 AND r.organization_id=$2 FOR UPDATE OF p, r`, [id, user.organizationId],
  );
  if (!found.rows[0]) throw new HttpError(404, "SOP_NOT_FOUND", "Procedure revision not found.");
  return found.rows[0];
}

function checkVersion(body: Record<string, unknown>, revision: Revision) {
  if (body.editVersion !== revision.edit_version) {
    throw new HttpError(409, "SOP_CHANGED", "This revision changed. Reload it before saving your changes.");
  }
}

export async function listSops(user: AuthenticatedUser, search: URLSearchParams) {
  const equipment = search.get("equipment");
  const query = search.get("q")?.trim() ?? "";
  const category = search.get("category")?.trim() ?? "";
  if (query.length > 160 || category.length > 80) throw new HttpError(400, "INVALID_FILTER", "Filter is too long.");
  return inTransaction(async client => {
    const scope = await operationalScope(client, user, search);
    if (scope) {
      const params: (string | null)[] = [user.organizationId, scope.id, query, category];
      if (scope.kind === "maintenance") params.push(scope.assetId);
      const restrictViewer = bindViewerScope(user, params);
      const equipmentSearch = scope.kind === "equipment";
      const rows = await client.query(
        `SELECT p.id,p.identifier,r.id AS revision_id,r.revision,r.title,r.category,r.status,r.is_template
           ${equipmentSearch ? `,matched.step_number,matched.instruction` : ""}
         FROM sop_revisions r JOIN sop_procedures p ON p.id=r.procedure_id AND p.organization_id=r.organization_id
         ${equipmentSearch ? `LEFT JOIN LATERAL (
           SELECT step.position::int AS step_number, step.value->>'instruction' AS instruction
           FROM jsonb_array_elements(r.content->'steps') WITH ORDINALITY AS step(value, position)
           WHERE $3<>'' AND strpos(lower(concat_ws(' ',step.value->>'instruction',step.value->>'check')),lower($3))>0
           ORDER BY step.position LIMIT 1
         ) matched ON true` : ""}
         WHERE r.organization_id=$1 AND ${operationalPredicate(scope, "$2", "$5")}${restrictViewer}
         AND ($3='' OR strpos(lower(r.title || ' ' || p.identifier), lower($3))>0
           ${equipmentSearch ? "OR matched.step_number IS NOT NULL" : ""})
         AND ($4='' OR lower(r.category)=lower($4)) ORDER BY p.identifier LIMIT 200`, params,
      );
      const manuals = equipmentSearch && editor(user) ? await client.query(
        `SELECT d.title,r.id AS revision_id,r.revision,r.file_name
         FROM engineering_documents d JOIN engineering_revisions r ON (r.organization_id,r.document_id)=(d.organization_id,d.id)
         WHERE d.organization_id=$1 AND d.asset_id=$2 AND d.kind='manual' AND r.status='approved'
         AND ($3='' OR strpos(lower(d.title || ' ' || r.file_name),lower($3))>0)
         ORDER BY d.title,d.id LIMIT 100`, [user.organizationId,scope.id,query],
      ) : undefined;
      return { procedures: rows.rows, equipment: [], projects: [], relatedOptions: {}, role: user.role,
        assistanceSources: [], aiAvailable: false, operationalContext: sopContextLabels[scope.kind],
        ...(manuals ? { manuals: manuals.rows } : {}) };
    }
    const rows = await client.query(
      `SELECT p.id, p.identifier, r.id AS revision_id, r.revision, r.title, r.category, r.status, r.is_template
       FROM sop_procedures p
       JOIN LATERAL (
         SELECT s.* FROM sop_revisions s WHERE s.organization_id=p.organization_id AND s.procedure_id=p.id
         AND ($2 OR (${published("s")} AND ${viewerProcedureScope("s", "$6")}))
         AND ($3::uuid IS NULL OR s.asset_id=$3) ORDER BY s.revision DESC LIMIT 1
       ) r ON true WHERE p.organization_id=$1
       AND ($4='' OR strpos(lower(r.title || ' ' || p.identifier), lower($4))>0)
       AND ($5='' OR lower(r.category)=lower($5)) ORDER BY p.identifier LIMIT 200`,
      [user.organizationId, editor(user), equipment ? requireUuid(equipment, "Equipment") : null, query, category, user.id],
    );
    const modules = editor(user) ? await entitledModules(client,user) : null;
    const equipmentOptions = editor(user) && (!modules || modules.includes("equipment")) ? await client.query(
      "SELECT id,asset_tag,name FROM engineering_assets WHERE organization_id=$1 ORDER BY asset_tag LIMIT 200", [user.organizationId],
    ) : null;
    const projects = editor(user) && (!modules || modules.includes("projects")) ? await client.query(
      "SELECT id,code,name FROM projects WHERE organization_id=$1 ORDER BY code LIMIT 200", [user.organizationId],
    ) : null;
    const relatedOptions: Partial<Record<RelatedField, Array<{ id: string; name: string }>>> = {};
    if (editor(user)) for (const field of relatedFields) {
      const { table, license } = relatedRecords[field];
      if (!modules || modules.includes(license)) {
        relatedOptions[field] = (await client.query<{ id: string; name: string }>(
          `SELECT id,title AS name FROM ${table} WHERE organization_id=$1 ORDER BY title,id LIMIT 200`, [user.organizationId],
        )).rows;
      }
    }
    const aiAvailable = editor(user) && sopDraftAssistanceAvailable();
    const sources = aiAvailable ? await client.query(
      `SELECT r.id,r.title,r.revision,p.identifier FROM sop_revisions r JOIN sop_procedures p ON p.id=r.procedure_id AND p.organization_id=r.organization_id
       WHERE r.organization_id=$1 AND r.status='published' AND (r.effective_date IS NULL OR r.effective_date<=current_date)
       ORDER BY p.identifier LIMIT 200`, [user.organizationId],
    ) : null;
    return { procedures: rows.rows, equipment: equipmentOptions?.rows ?? [], projects: projects?.rows ?? [], relatedOptions,
      role: user.role, assistanceSources: sources?.rows ?? [], aiAvailable };
  });
}

export async function createSop(request: Request, initialUser: AuthenticatedUser, body: Record<string, unknown>) {
  requireRole(initialUser, "admin", "operator");
  const identifier = shortText(body.identifier, "Procedure identifier", 60).toUpperCase();
  const input = draftInput(body);
  return inTransaction(async client => {
    const user = await revalidateStaffOperation(client, request, initialUser, "engineering");
    requireRole(user, "admin", "operator");
    await validateLinks(client, user, input);
    const procedure = await client.query<{ id: string }>(
      "INSERT INTO sop_procedures (organization_id,identifier) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING id",
      [user.organizationId, identifier],
    );
    if (!procedure.rows.length) throw new HttpError(409, "SOP_EXISTS", "This procedure identifier already exists.");
    const { id } = procedure.rows[0];
    const revision = await client.query<{ id: string }>(
      `INSERT INTO sop_revisions (organization_id,procedure_id,revision,title,category,department,asset_id,project_id,content,change_summary,is_template,effective_date,author_id,
        maintenance_order_id,production_job_id,engineering_document_id,service_job_id)
       VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [user.organizationId, id, input.title, input.category, input.department, input.assetId, input.projectId,
        input.content, input.changeSummary, input.isTemplate, input.effectiveDate, user.id, ...relatedFields.map(field => input.related[field])],
    );
    await audit(client, user, "sop.created", "sop_procedure", id, { revision: 1 });
    return { id, revisionId: revision.rows[0].id };
  });
}

export async function getSop(user: AuthenticatedUser, id: string, search: URLSearchParams) {
  return inTransaction(async client => {
    const scope = await operationalScope(client, user, search);
    const canReview = !scope && editor(user);
    const params = scope
      ? [id, user.organizationId, scope.id, ...(scope.kind === "maintenance" ? [scope.assetId] : [])]
      : [id, user.organizationId, canReview];
    const restrictViewer = bindViewerScope(user, params);
    const revision = await client.query<Revision & { identifier: string }>(
      `SELECT r.*, to_char(r.effective_date,'YYYY-MM-DD') AS effective_date, p.identifier
       FROM sop_revisions r JOIN sop_procedures p ON p.id=r.procedure_id AND p.organization_id=r.organization_id
       WHERE r.id=$1 AND r.organization_id=$2
       AND ${scope ? operationalPredicate(scope, "$3", "$4") : `($3 OR (${published("r")}))`}${restrictViewer}`,
      params,
    );
    const row = revision.rows[0];
    if (!row) throw new HttpError(404, "SOP_NOT_FOUND", "Procedure revision not found.");
    const files = await client.query("SELECT id,file_name,sha256,octet_length(file_data) AS bytes FROM sop_attachments WHERE organization_id=$1 AND revision_id=$2 ORDER BY file_name",
      [user.organizationId, id]);
    const history = canReview ? await client.query(
      "SELECT id,revision,title,status,change_summary,updated_at FROM sop_revisions WHERE organization_id=$1 AND procedure_id=$2 ORDER BY revision DESC LIMIT 100",
      [user.organizationId, row.procedure_id],
    ) : null;
    const approvals = canReview ? await client.query(
      `SELECT a.action,a.actor_user_id,u.display_name AS actor_name,a.occurred_at AS created_at,a.details FROM audit_events a
       LEFT JOIN users u ON u.id=a.actor_user_id
       WHERE a.organization_id=$1 AND a.entity_id=$2 AND a.entity_type='sop_procedure' ORDER BY a.occurred_at DESC LIMIT 100`,
      [user.organizationId, row.procedure_id],
    ) : null;
    const acknowledged = await client.query(
      "SELECT 1 FROM sop_acknowledgements WHERE organization_id=$1 AND revision_id=$2 AND user_id=$3", [user.organizationId, id, user.id],
    );
    return {
      revision: row, files: files.rows, history: history?.rows ?? [], approvals: approvals?.rows ?? [],
      acknowledged: !!acknowledged.rowCount,
      canEdit: canReview && row.status === "draft" && (user.role === "admin" || row.author_id === user.id),
      canApprove: canReview && row.status === "review" && user.role === "admin" && row.author_id !== user.id && row.submitted_by !== user.id,
    };
  });
}

export async function changeSop(request: Request, initialUser: AuthenticatedUser, id: string, body: Record<string, unknown>) {
  return inTransaction(async client => {
    const user = await revalidateStaffOperation(client, request, initialUser, "engineering");
    const { action } = body;
    const scope = await operationalScope(client, user, new URL(request.url).searchParams);
    if (scope && action !== "acknowledge") {
      throw new HttpError(403, "SOP_OPERATIONAL_READ_ONLY", "Use SOP Builder to change a procedure.");
    }
    if (action !== "acknowledge") requireRole(user, "admin", "operator");
    const revision = await lockRevision(client, user, id);
    if (action === "acknowledge") {
      const params = [user.organizationId, id];
      if (scope) params.push(scope.id);
      const selection = scope ? operationalPredicate(scope, "$3", "$4") : published("r");
      const authorization = scope?.kind === "maintenance" ? [...params, scope.assetId] : params;
      const restrictViewer = bindViewerScope(user, authorization);
      if (!(await client.query(
        `SELECT 1 FROM sop_revisions r WHERE r.organization_id=$1 AND r.id=$2 AND ${selection}${restrictViewer}`, authorization,
      )).rowCount) throw new HttpError(404, "SOP_NOT_FOUND", "Published procedure not found.");
      const inserted = await client.query(
        `INSERT INTO sop_acknowledgements (organization_id,revision_id,user_id)
         SELECT organization_id,id,$3 FROM sop_revisions WHERE organization_id=$1 AND id=$2
         AND status='published' AND (effective_date IS NULL OR effective_date<=current_date)
         ON CONFLICT DO NOTHING`, [user.organizationId, id, user.id],
      );
      if (revision.status !== "published" || (!inserted.rowCount && !(await client.query(
        "SELECT 1 FROM sop_acknowledgements WHERE organization_id=$1 AND revision_id=$2 AND user_id=$3", [user.organizationId, id, user.id],
      )).rowCount)) throw new HttpError(404, "SOP_NOT_FOUND", "Published procedure not found.");
      if (inserted.rowCount) await audit(client, user, "sop.acknowledged", "sop_procedure", revision.procedure_id, { revisionId: id });
      return { revisionId: id };
    }
    checkVersion(body, revision);
    if (action === "revise") {
      if (!["published", "rejected", "superseded", "archived"].includes(revision.status)) {
        throw new HttpError(409, "SOP_STATE", "Select a closed revision to start a new draft.");
      }
      if ((await client.query(
        "SELECT id FROM sop_revisions WHERE organization_id=$1 AND procedure_id=$2 AND status IN ('draft','review','approved')",
        [user.organizationId, revision.procedure_id],
      )).rowCount) throw new HttpError(409, "SOP_OPEN_REVISION", "A revision is already in progress.");
      const copied = await client.query<{ id: string }>(
        `INSERT INTO sop_revisions (organization_id,procedure_id,revision,title,category,department,asset_id,project_id,content,is_template,author_id,
           maintenance_order_id,production_job_id,engineering_document_id,service_job_id)
         SELECT organization_id,procedure_id,
           (SELECT max(r.revision)+1 FROM sop_revisions r WHERE r.organization_id=s.organization_id AND r.procedure_id=s.procedure_id),
           title,category,department,asset_id,project_id,content,is_template,$3,maintenance_order_id,production_job_id,engineering_document_id,service_job_id
         FROM sop_revisions s WHERE organization_id=$1 AND id=$2 RETURNING id`,
        [user.organizationId, id, user.id],
      );
      const next = copied.rows[0].id;
      await client.query(
        "INSERT INTO sop_attachments (organization_id,revision_id,file_name,file_data,sha256) SELECT organization_id,$3,file_name,file_data,sha256 FROM sop_attachments WHERE organization_id=$1 AND revision_id=$2",
        [user.organizationId, id, next],
      );
      await audit(client, user, "sop.revised", "sop_procedure", revision.procedure_id, { revisionId: next, previousId: id });
      return { revisionId: next };
    }
    if (action === "save") {
      if (revision.status !== "draft" || (revision.author_id !== user.id && user.role !== "admin")) {
        throw new HttpError(403, "SOP_EDIT_DENIED", "Only the draft author or an administrator may edit a draft.");
      }
      const input = draftInput(body);
      await validateLinks(client, user, input);
      await client.query(
        `UPDATE sop_revisions SET title=$3,category=$4,department=$5,asset_id=$6,project_id=$7,content=$8,change_summary=$9,
         is_template=$10,effective_date=$11,maintenance_order_id=$12,production_job_id=$13,engineering_document_id=$14,service_job_id=$15,
         edit_version=edit_version+1,updated_at=now() WHERE organization_id=$1 AND id=$2`,
        [user.organizationId, id, input.title, input.category, input.department, input.assetId, input.projectId, input.content,
          input.changeSummary, input.isTemplate, input.effectiveDate, ...relatedFields.map(field => input.related[field])],
      );
    } else {
      const transitions: Record<string, [Status, Status]> = {
        submit: ["draft", "review"], approve: ["review", "approved"], reject: ["review", "rejected"],
        publish: ["approved", "published"], archive: ["published", "archived"],
      };
      const transition = typeof action === "string" && Object.hasOwn(transitions, action) ? transitions[action] : undefined;
      if (!transition || revision.status !== transition[0]) throw new HttpError(409, "SOP_STATE", "This action is unavailable in the current status.");
      if (action === "submit") {
        if (revision.author_id !== user.id && user.role !== "admin") throw new HttpError(403, "SOP_EDIT_DENIED", "You cannot submit this draft.");
        if (!revision.content.steps.length) throw new HttpError(400, "SOP_STEPS_REQUIRED", "Add at least one step before review.");
      } else {
        requireRole(user, "admin");
        if (action === "approve" && (revision.author_id === user.id || revision.submitted_by === user.id)) {
          throw new HttpError(403, "SOP_INDEPENDENT_REVIEW", "A different administrator must approve this revision.");
        }
      }
      if (action === "publish") {
        const scheduled = await client.query(
          "SELECT 1 FROM sop_revisions WHERE organization_id=$1 AND id=$2 AND effective_date>current_date", [user.organizationId, id],
        );
        if (scheduled.rowCount) throw new HttpError(409, "SOP_NOT_EFFECTIVE", "Publish on or after the effective date.");
        await client.query(
          `UPDATE sop_revisions SET status='superseded',edit_version=edit_version+1,updated_at=now()
           WHERE organization_id=$1 AND procedure_id=$2 AND status='published'`, [user.organizationId, revision.procedure_id],
        );
      }
      await client.query(
        `UPDATE sop_revisions SET status=$3,submitted_by=CASE WHEN $3='review' THEN $4 ELSE submitted_by END,
         edit_version=edit_version+1,updated_at=now() WHERE organization_id=$1 AND id=$2`,
        [user.organizationId, id, transition[1], user.id],
      );
    }
    await audit(client, user, "sop." + action, "sop_procedure", revision.procedure_id, {
      revisionId: id, note: optionalText(body.note, "Review note", 1200),
    });
    return { revisionId: id };
  });
}

export async function uploadSopFile(user: AuthenticatedUser, id: string, request: Request) {
  requireRole(user, "admin", "operator");
  const editVersion = Number(request.headers.get("x-edit-version"));
  const authorize = (revision: Pick<Revision, "status" | "author_id" | "edit_version">, actor: AuthenticatedUser) => {
    requireRole(actor, "admin", "operator");
    if (revision.status !== "draft" || (revision.author_id !== actor.id && actor.role !== "admin")) {
      throw new HttpError(403, "SOP_EDIT_DENIED", "You cannot attach a file to this revision.");
    }
    if (editVersion !== revision.edit_version) {
      throw new HttpError(409, "SOP_CHANGED", "This revision changed. Reload it before saving your changes.");
    }
  };
  await inTransaction(async client => {
    const result = await client.query<Pick<Revision, "status" | "author_id" | "edit_version">>(
      "SELECT status,author_id,edit_version FROM sop_revisions WHERE organization_id=$1 AND id=$2", [user.organizationId, id],
    );
    if (!result.rows[0]) throw new HttpError(404, "SOP_NOT_FOUND", "Procedure revision not found.");
    authorize(result.rows[0], user);
  });
  const { name, bytes } = await readOperationalAttachment(request, { limit: "SOP_FILE_LIMIT", empty: "SOP_FILE_REQUIRED" });
  await scanEngineeringFile(bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return inTransaction(async client => {
    const actor = await revalidateStaffOperation(client, request, user, "engineering");
    const revision = await lockRevision(client, actor, id);
    authorize(revision, actor);
    const count = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM sop_attachments WHERE organization_id=$1 AND revision_id=$2", [user.organizationId, id],
    );
    if (count.rows[0].count >= 12) throw new HttpError(409, "SOP_ATTACHMENT_LIMIT", "Use up to 12 attachments per revision.");
    const file = await client.query<{ id: string }>(
      `INSERT INTO sop_attachments (organization_id,revision_id,file_name,file_data,sha256)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`, [user.organizationId, id, name, bytes, sha256],
    );
    if (!file.rowCount) throw new HttpError(409, "SOP_ATTACHMENT_EXISTS", "This revision already contains an attachment by that name.");
    await client.query("UPDATE sop_revisions SET edit_version=edit_version+1,updated_at=now() WHERE organization_id=$1 AND id=$2", [user.organizationId,id]);
    await audit(client, actor, "sop.attachment_added", "sop_procedure", revision.procedure_id, { revisionId: id, sha256 });
    return { id: file.rows[0].id };
  });
}

export async function downloadSopFile(request: Request, user: AuthenticatedUser, id: string) {
  const search = new URL(request.url).searchParams;
  async function loadFile(client: PoolClient, actor: AuthenticatedUser, includeBytes: boolean) {
    const scope = await operationalScope(client, actor, search);
    const params = scope
      ? [actor.organizationId, id, scope.id, ...(scope.kind === "maintenance" ? [scope.assetId] : [])]
      : [actor.organizationId, id, editor(actor)];
    const restrictViewer = bindViewerScope(actor, params);
    const { rows: [file] } = await client.query<{
      file_name: string; file_data: Buffer | null; sha256: string; bytes: number; procedure_id: string;
    }>(
      `SELECT f.file_name,${includeBytes ? "f.file_data" : "NULL AS file_data"},f.sha256,octet_length(f.file_data) AS bytes,r.procedure_id
       FROM sop_attachments f JOIN sop_revisions r ON f.revision_id=r.id AND f.organization_id=r.organization_id
       WHERE f.organization_id=$1 AND f.id=$2
       AND ${scope ? operationalPredicate(scope, "$3", "$4") : `($3 OR (${published("r")}))`}${restrictViewer}
       ${includeBytes ? "" : "FOR SHARE OF f,r"}`, params,
    );
    if (!file) throw new HttpError(404, "SOP_FILE_NOT_FOUND", "Procedure attachment not found.");
    return file;
  }
  const file = await inTransaction(client => loadFile(client, user, true));
  const bytes = file.file_data;
  if (!bytes) throw new HttpError(404, "SOP_FILE_NOT_FOUND", "Procedure attachment not found.");
  validateEngineeringFileIntegrity(bytes, file.sha256, file.bytes);
  await scanEngineeringFile(bytes);
  await inTransaction(async client => {
    const actor = await revalidateStaffOperation(client, request, user, "engineering");
    const current = await loadFile(client, actor, false);
    if (current.sha256 !== file.sha256 || current.bytes !== file.bytes ||
        current.file_name !== file.file_name || current.procedure_id !== file.procedure_id) {
      throw new HttpError(409, "SOP_FILE_CHANGED", "The procedure attachment changed. Request it again.");
    }
    await audit(client, actor, "sop.attachment_downloaded", "sop_procedure", current.procedure_id, { fileId: id, sha256: file.sha256 });
  });
  return { ...file, file_data: bytes };
}
