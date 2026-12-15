import "server-only";
import { listEffectiveEquipmentAgreements } from "@/server/agreement-coverage";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { AuthenticatedUser } from "@/server/auth";
import { getPool, inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { requireLicensedModule, requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { maintenanceEvidenceEditable, maintenanceTransition, maintenanceWorkTypes } from "@/lib/maintenance-workflow";
import { readOperationalAttachment, scanEngineeringFile, validateEngineeringFileIntegrity } from "@/server/engineering-file-security";
import { deductAvailableStock, requireReservableStock } from "@/server/inventory-allocation";
import { evaluateAutoReorder } from "@/server/auto-reorder";
import { maintenanceDraftAssistanceAvailable, reviewableDraftSource } from "@/server/sop-drafting";
import { revalidateStaffOperation } from "@/server/tenant-context";
import {
  audit,
  idempotencyKey,
  parseDate,
  optionalText,
  parsePriority,
  parseTimestamp,
  positive,
  requireAssetAccess,
  requireOperationsRole,
  requireUuid,
  shortText,
} from "./shared";

type PlanTrigger = "calendar" | "runtime" | "cycle";

async function maintenanceCounterAvailable(client: PoolClient, organizationId: string) {
  if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED !== "true" && process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED !== "true") return true;
  const { claims } = await requireLicensedModule(client, organizationId, "equipment");
  return claims.modules.includes("telemetry");
}

async function requireMaintenanceCounter(client: PoolClient, organizationId: string) {
  if (!await maintenanceCounterAvailable(client, organizationId)) {
    throw new HttpError(403, "MODULE_NOT_LICENSED", "The Telemetry entitlement is required for meter-based maintenance plans.");
  }
}

const materialPlanningStates = ["approved", "planned", "scheduled", "assigned", "in_progress", "awaiting_parts", "on_hold"];
type MaintenanceWorkOrder = {
  id: string;
  asset_id: string;
  project_id: string | null;
  assigned_to: string | null;
  status: string;
  work_type: string;
  controlled_workflow: boolean;
  completed_by: string | null;
  scheduled_start_at: Date | null;
  scheduled_end_at: Date | null;
};

function recordObject(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "INVALID_FIELD", `${name} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function parseChecklist(value: unknown): Array<{ label: string; required: boolean }> {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) {
    throw new HttpError(400, "INVALID_CHECKLIST", "A checklist may contain at most 50 items.");
  }
  return value.map((entry, index) => {
    const item = recordObject(entry, `checklist[${index}]`);
    if (item.required !== undefined && typeof item.required !== "boolean") {
      throw new HttpError(400, "INVALID_CHECKLIST", "Checklist required must be a boolean.");
    }
    return { label: shortText(item.label, `checklist[${index}].label`, 240), required: item.required !== false };
  });
}

function parseIntervalDays(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 3650) {
    throw new HttpError(400, "INVALID_INTERVAL", "Calendar intervalDays must be an integer from 1 to 3650.");
  }
  return parsed;
}

function parseAssignedTo(value: unknown): string | null {
  return value === undefined || value === null || value === "" ? null : requireUuid(value, "assignedTo");
}

async function requireActiveAssignee(client: PoolClient, organizationId: string, userId: string): Promise<void> {
  const result = await client.query(
    `SELECT u.id FROM users u
       JOIN organization_memberships m ON m.user_id=u.id
      WHERE u.id=$1 AND u.is_active AND m.organization_id=$2
      FOR SHARE OF u, m`,
    [userId, organizationId],
  );
  if (!result.rowCount) throw new HttpError(404, "USER_NOT_FOUND", "The selected assignee is not active.");
}

async function requireWorkOrder(
  client: PoolClient,
  workOrderId: string,
  user: AuthenticatedUser,
  lock: boolean | "share" = false,
): Promise<MaintenanceWorkOrder> {
  const result = await client.query<MaintenanceWorkOrder>(
    `SELECT id,asset_id,project_id,assigned_to,status,work_type,controlled_workflow,completed_by,scheduled_start_at,scheduled_end_at
       FROM maintenance_work_orders WHERE id=$1 AND organization_id=$2${lock==="share" ? " FOR SHARE" : lock ? " FOR UPDATE" : ""}`,
    [workOrderId,user.organizationId],
  );
  if (!result.rowCount) throw new HttpError(404, "WORK_ORDER_NOT_FOUND", "Maintenance work order not found.");
  const workOrder = result.rows[0];
  await requireAssetAccess(client, workOrder.asset_id, user);
  if (user.role === "viewer" && workOrder.assigned_to !== user.id) {
    throw new HttpError(403, "FORBIDDEN", "Only the assigned technician can access this maintenance work order.");
  }
  return workOrder;
}

export async function listMaintenancePlans(user: AuthenticatedUser) {
  requireOperationsRole(user);
  const result = await getPool().query(
    "SELECT p.id,p.asset_id AS \"assetId\",a.asset_tag AS \"assetTag\",a.name AS \"assetName\",p.name,p.description,p.priority, " +
      "p.trigger_type AS \"triggerType\",p.interval_days AS \"intervalDays\",p.interval_value::text AS \"intervalValue\", " +
      "p.next_due_at AS \"nextDueAt\",p.next_due_value::text AS \"nextDueValue\",p.assigned_to AS \"assignedTo\", " +
      "u.display_name AS \"assigneeName\",p.is_active AS \"isActive\",p.created_at AS \"createdAt\", " +
      "p.source_sop_revision_id AS \"sourceSopRevisionId\", " +
      "(p.source_sop_revision_id IS NULL OR COALESCE(r.status='published' AND (r.effective_date IS NULL OR r.effective_date<=current_date),false)) AS \"sourceCurrent\", " +
      "(SELECT count(*)::int FROM maintenance_plan_checklist c WHERE c.plan_id=p.id) AS \"checklistCount\" " +
      "FROM maintenance_plans p JOIN engineering_assets a ON a.id=p.asset_id " +
      "LEFT JOIN sop_revisions r ON (r.organization_id,r.id)=(p.organization_id,p.source_sop_revision_id) " +
      "LEFT JOIN users u ON u.id=p.assigned_to ORDER BY p.is_active DESC,p.next_due_at NULLS LAST,a.asset_tag,p.name LIMIT 500",
  );
  return { plans: result.rows, draftAssistanceAvailable: maintenanceDraftAssistanceAvailable() };
}

export async function createMaintenancePlan(body: Record<string, unknown>, user: AuthenticatedUser) {
  requireOperationsRole(user);
  const assetId = requireUuid(body.assetId, "assetId");
  const name = shortText(body.name, "name", 200);
  const description = body.description === undefined || body.description === "" ? "" : shortText(body.description, "description", 2000);
  const priority = parsePriority(body.priority);
  const triggerType = body.triggerType;
  if (triggerType !== "calendar" && triggerType !== "runtime" && triggerType !== "cycle") {
    throw new HttpError(400, "INVALID_TRIGGER", "Choose calendar, runtime, or cycle.");
  }
  const assignedTo = parseAssignedTo(body.assignedTo);
  const checklist = parseChecklist(body.checklist);
  const sourceId = body.sourceSopRevisionId === undefined ? null : requireUuid(body.sourceSopRevisionId, "Published source revision");
  if (sourceId && body.reviewed !== true) {
    throw new HttpError(400, "REVIEW_REQUIRED", "Confirm that you reviewed the procedure and the maintenance plan.");
  }
  let intervalDays: number | null = null;
  let intervalValue: string | null = null;
  let nextDueAt: Date | null = null;
  let nextDueValue: string | null = null;
  if (triggerType === "calendar") {
    intervalDays = parseIntervalDays(body.intervalDays);
    if (body.nextDueAt === undefined) throw new HttpError(400, "MISSING_FIELD", "nextDueAt is required for a calendar plan.");
    nextDueAt = parseTimestamp(body.nextDueAt, "nextDueAt");
  } else {
    intervalValue = positive(body.intervalValue, "intervalValue");
    nextDueValue = positive(body.nextDueValue, "nextDueValue");
  }

  return inTransaction(async (client) => {
    const asset = await requireAssetAccess(client, assetId, user, true);
    if (asset.status === "retired") throw new HttpError(409, "EQUIPMENT_RETIRED", "Maintenance plans cannot be created for retired equipment.");
    if (triggerType !== "calendar") await requireMaintenanceCounter(client, user.organizationId);
    if (assignedTo) await requireActiveAssignee(client, user.organizationId, assignedTo);
    if (sourceId) {
      if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
        await requireLicensedModule(client, user.organizationId, "engineering");
      }
      if (!await reviewableDraftSource(client,user.organizationId,sourceId,assetId)) {
        throw new HttpError(404, "SOP_SOURCE_NOT_FOUND", "Select a currently published procedure for this equipment.");
      }
    }
    const created = await client.query<{ id: string }>(
      "INSERT INTO maintenance_plans(asset_id,name,description,priority,trigger_type,interval_days,interval_value,next_due_at,next_due_value,assigned_to,created_by,updated_by,source_sop_revision_id) " +
        "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12) RETURNING id",
      [assetId,name,description,priority,triggerType,intervalDays,intervalValue,nextDueAt,nextDueValue,assignedTo,user.id,sourceId],
    );
    for (const [index, item] of checklist.entries()) {
      await client.query(
        "INSERT INTO maintenance_plan_checklist(plan_id,position,label,required) VALUES($1,$2,$3,$4)",
        [created.rows[0].id,index + 1,item.label,item.required],
      );
    }
    await audit(client, user, "maintenance.plan.created", "maintenance_plan", created.rows[0].id, {
      assetId, triggerType, intervalDays, intervalValue, nextDueAt, nextDueValue, checklistCount: checklist.length,
      ...(sourceId ? { sourceSopRevisionId: sourceId, reviewed: true } : {}),
    });
    return { id: created.rows[0].id };
  });
}

export async function updateMaintenancePlan(planId: string, body: Record<string, unknown>, user: AuthenticatedUser) {
  requireOperationsRole(user);
  if (typeof body.isActive !== "boolean" && body.assignedTo === undefined) {
    throw new HttpError(400, "NO_UPDATES", "Provide isActive or assignedTo.");
  }
  const assignedTo = body.assignedTo === undefined ? undefined : parseAssignedTo(body.assignedTo);
  return inTransaction(async (client) => {
    const plan = await client.query<{ asset_id: string; is_active: boolean; trigger_type: PlanTrigger; source_sop_revision_id: string | null }>(
      "SELECT asset_id,is_active,trigger_type,source_sop_revision_id FROM maintenance_plans WHERE id=$1 FOR UPDATE",
      [planId],
    );
    if (!plan.rowCount) throw new HttpError(404, "PLAN_NOT_FOUND", "Maintenance plan not found.");
    await requireAssetAccess(client, plan.rows[0].asset_id, user);
    if (body.isActive === true && plan.rows[0].trigger_type !== "calendar") {
      await requireMaintenanceCounter(client, user.organizationId);
    }
    const sourceId = plan.rows[0].source_sop_revision_id;
    if (body.isActive === true && sourceId && !await reviewableDraftSource(client,user.organizationId,sourceId,plan.rows[0].asset_id)) {
      throw new HttpError(409, "SOP_SOURCE_OBSOLETE", "Create a reviewed plan with a currently published procedure before resuming this schedule.");
    }
    if (assignedTo) await requireActiveAssignee(client, user.organizationId, assignedTo);
    const nextActive = typeof body.isActive === "boolean" ? body.isActive : plan.rows[0].is_active;
    await client.query(
      "UPDATE maintenance_plans SET is_active=$2,assigned_to=CASE WHEN $3 THEN $4::uuid ELSE assigned_to END,updated_by=$5,updated_at=now() WHERE id=$1",
      [planId,nextActive,assignedTo !== undefined,assignedTo ?? null,user.id],
    );
    await audit(client, user, "maintenance.plan.updated", "maintenance_plan", planId, {
      isActive: nextActive, assignedTo: assignedTo ?? null,
    });
    return { id: planId, isActive: nextActive };
  });
}

export async function listMaintenanceWorkOrders(user: AuthenticatedUser) {
  const result = await getPool().query(
    "SELECT m.id,m.asset_id AS \"assetId\",a.asset_tag AS \"assetTag\",a.name AS \"assetName\",m.project_id AS \"projectId\", " +
      "m.plan_id AS \"planId\",m.work_type AS \"workType\",m.title,m.description,m.priority,m.status,m.due_at AS \"dueAt\", " +
      "m.assigned_to AS \"assignedTo\",u.display_name AS \"assigneeName\",m.started_at AS \"startedAt\", " +
      "m.completed_at AS \"completedAt\",m.created_at AS \"createdAt\",m.controlled_workflow AS \"controlledWorkflow\", " +
      "m.scheduled_start_at AS \"scheduledStartAt\",m.scheduled_end_at AS \"scheduledEndAt\", " +
      "(SELECT count(*)::int FROM maintenance_work_order_checklist c WHERE c.work_order_id=m.id AND c.required AND c.result='pending') AS \"pendingChecklistCount\", " +
      "(SELECT COALESCE(sum(amount),0)::text FROM maintenance_work_order_cost_events c WHERE c.work_order_id=m.id) AS \"totalCost\" " +
      "FROM maintenance_work_orders m JOIN engineering_assets a ON a.id=m.asset_id " +
      "LEFT JOIN users u ON u.id=m.assigned_to " +
      "WHERE $1 <> 'viewer' OR m.assigned_to=$2 ORDER BY m.due_at NULLS LAST,m.created_at DESC LIMIT 500",
    [user.role,user.id],
  );
  return { workOrders: result.rows };
}

export async function createMaintenanceWorkOrder(body: Record<string, unknown>, user: AuthenticatedUser) {
  requireOperationsRole(user);
  const assetId = requireUuid(body.assetId, "assetId");
  const title = shortText(body.title, "title", 200);
  const description = body.description === undefined || body.description === "" ? "" : shortText(body.description, "description", 2000);
  const workType = body.workType === undefined ? "corrective" : body.workType;
  const controlled = body.controlledWorkflow === true;
  if (!maintenanceWorkTypes.some(type => type === workType) || (!controlled && workType !== "preventive" && workType !== "corrective")) {
    throw new HttpError(400, "INVALID_WORK_TYPE", "Choose a supported work-order type.");
  }
  const priority = parsePriority(body.priority);
  const dueAt = body.dueAt ? parseTimestamp(body.dueAt, "dueAt") : null;
  const assignedTo = parseAssignedTo(body.assignedTo);
  const checklist = parseChecklist(body.checklist);
  const key = controlled ? idempotencyKey(body.idempotencyKey) : null;
  const alarmId = body.sourceAlarmId == null ? null : requireUuid(body.sourceAlarmId,"Source alarm");
  if (alarmId && (!controlled || workType !== "condition")) throw new HttpError(400,"INVALID_ALARM_LINK","Alarm-linked work must use the controlled condition workflow.");
  const intakeHash = key ? createHash("sha256").update(JSON.stringify({
    assetId,title,description,workType,priority,dueAt,assignedTo,checklist,alarmId,
  })).digest("hex") : null;
  return inTransaction(async (client) => {
    if (alarmId && (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED==="true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED==="true")) {
      await requireLicensedModule(client,user.organizationId,"telemetry");
    }
    if (key) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [JSON.stringify(["maintenance-intake",user.organizationId,user.id,key])]);
      const previous = await client.query<{ id: string; intake_sha256: string }>(
        "SELECT id,intake_sha256 FROM maintenance_work_orders WHERE organization_id=$1 AND created_by=$2 AND intake_key=$3",
        [user.organizationId,user.id,key],
      );
      if (previous.rows[0]) {
        if (previous.rows[0].intake_sha256 !== intakeHash) {
          throw new HttpError(409, "WORK_ORDER_REQUEST_CONFLICT", "This request key has already been used for different work.");
        }
        return { id: previous.rows[0].id };
      }
    }
    const asset = await requireAssetAccess(client, assetId, user, true);
    if (asset.status === "retired") throw new HttpError(409, "EQUIPMENT_RETIRED", "Work orders cannot be created for retired equipment.");
    if (alarmId) {
      const alarm = await client.query(
        "SELECT 1 FROM equipment_alarms WHERE organization_id=$1 AND asset_id=$2 AND id=$3",
        [user.organizationId,assetId,alarmId],
      );
      if (!alarm.rowCount) throw new HttpError(404,"ALARM_NOT_FOUND","Alarm not found for this equipment.");
      const linked = await client.query<{ id: string }>(
        "SELECT id FROM maintenance_work_orders WHERE organization_id=$1 AND source_alarm_id=$2",[user.organizationId,alarmId],
      );
      if (linked.rows[0]) return { id: linked.rows[0].id };
    }
    if (assignedTo) await requireActiveAssignee(client, user.organizationId, assignedTo);
    const created = await client.query<{ id: string }>(
      "INSERT INTO maintenance_work_orders(asset_id,project_id,work_type,title,description,priority,due_at,assigned_to,created_by,status,controlled_workflow,intake_key,intake_sha256,source_alarm_id) " +
        "SELECT id,project_id,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 FROM engineering_assets WHERE id=$1 RETURNING id",
      [assetId,workType,title,description,priority,dueAt,assignedTo,user.id,controlled ? "requested" : "scheduled",controlled,key,intakeHash,alarmId],
    );
    for (const [index, item] of checklist.entries()) {
      await client.query(
        "INSERT INTO maintenance_work_order_checklist(work_order_id,position,label,required) VALUES($1,$2,$3,$4)",
        [created.rows[0].id,index + 1,item.label,item.required],
      );
    }
    await recordWorkOrderEvent(client, user, created.rows[0].id, "created", {
      assetId, workType, dueAt, checklistCount: checklist.length, controlledWorkflow: controlled, sourceAlarmId: alarmId,
    });
    await audit(client, user, "maintenance.work_order.created", "maintenance_work_order", created.rows[0].id, {
      assetId, workType, dueAt, assignedTo, sourceAlarmId: alarmId,
    });
    return { id: created.rows[0].id };
  });
}

export async function getMaintenanceWorkOrder(workOrderId: string, user: AuthenticatedUser) {
  return inTransaction(async (client) => {
    const licenseRequired = process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" ||
      process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true";
    const modules = licenseRequired ? (await requireValidatedOrganizationLicense(client,user.organizationId)).claims.modules : null;
    const current = await requireWorkOrder(client, workOrderId, user, "share");
    const includeProcedures = !modules || modules.includes("engineering");
    const includeReservations = !modules || modules.includes("inventory");
    const includePurchasing = !modules || modules.includes("purchasing");
    const order = await client.query(
      "SELECT m.*,a.asset_tag AS \"assetTag\",a.name AS \"assetName\",u.display_name AS \"assigneeName\", " +
        "(SELECT COALESCE(sum(c.amount),0)::text FROM maintenance_work_order_cost_events c WHERE c.work_order_id=m.id) AS \"totalCost\" " +
        "FROM maintenance_work_orders m JOIN engineering_assets a ON a.id=m.asset_id " +
        "LEFT JOIN users u ON u.id=m.assigned_to WHERE m.id=$1",
      [workOrderId],
    );
    const checklist = await client.query(
      "SELECT c.id,c.position,c.label,c.required,c.result,c.notes,c.updated_at AS \"updatedAt\",u.display_name AS \"updatedByName\" " +
        "FROM maintenance_work_order_checklist c LEFT JOIN users u ON u.id=c.updated_by " +
        "WHERE c.work_order_id=$1 ORDER BY c.position",
      [workOrderId],
    );
    const parts = await client.query(
      "SELECT p.id,p.action,p.quantity::text,p.location,p.bin,p.unit_cost::text AS \"unitCost\",p.notes,p.created_at AS \"createdAt\", " +
        "i.sku,i.name AS \"itemName\",i.unit FROM maintenance_work_order_parts p " +
        "JOIN inventory_items i ON i.id=p.item_id WHERE p.work_order_id=$1 ORDER BY p.created_at DESC",
      [workOrderId],
    );
    const costs = await client.query(
      "SELECT id,cost_type AS \"costType\",description,amount::text,created_at AS \"createdAt\" " +
        "FROM maintenance_work_order_cost_events WHERE work_order_id=$1 ORDER BY created_at DESC",
      [workOrderId],
    );
    const events = await client.query(
      "SELECT e.id,e.event_type AS \"eventType\",e.details,e.created_at AS \"createdAt\",u.display_name AS actor " +
        "FROM maintenance_work_order_events e JOIN users u ON u.id=e.actor_id " +
        "WHERE e.work_order_id=$1 ORDER BY e.created_at DESC LIMIT 200",
      [workOrderId],
    );
    const attachments = await client.query(
      `SELECT id,file_name AS "fileName",octet_length(file_data) AS bytes,uploaded_at AS "uploadedAt"
         FROM maintenance_work_order_attachments WHERE organization_id=$1 AND work_order_id=$2 ORDER BY uploaded_at,id`,
      [user.organizationId,workOrderId],
    );
    const procedures = includeProcedures ? (await client.query(
      `SELECT p.identifier,r.id,r.title,r.revision,r.effective_date AS "effectiveDate"
         FROM sop_revisions r JOIN sop_procedures p ON p.organization_id=r.organization_id AND p.id=r.procedure_id
        WHERE r.organization_id=$1 AND r.status='published' AND NOT r.is_template
          AND (r.effective_date IS NULL OR r.effective_date<=current_date)
          AND (r.maintenance_order_id=$2 OR (
            r.maintenance_order_id IS NULL AND r.asset_id=$3 AND r.production_job_id IS NULL
              AND r.service_job_id IS NULL AND r.engineering_document_id IS NULL
          ))
        ORDER BY p.identifier,r.revision DESC LIMIT 100`,
      [user.organizationId,workOrderId,current.asset_id],
    )).rows : [];
    const reservations = includeReservations ? (await client.query(
      `SELECT r.id,i.sku,r.location,r.bin,r.quantity::text,r.consumed_qty::text AS "consumedQty",r.status
         FROM inventory_reservations r JOIN inventory_items i ON i.organization_id=r.organization_id AND i.id=r.item_id
        WHERE r.organization_id=$1 AND r.maintenance_work_order_id=$2 ORDER BY r.created_at DESC,r.id`,
      [user.organizationId,workOrderId],
    )).rows : [];
    const purchaseRequests = includePurchasing ? (await client.query(
      `SELECT r.id,i.sku,r.quantity::text,r.status,r.needed_by::text AS "neededBy",
              p.po_number AS "poNumber",p.status AS "orderStatus"
         FROM purchase_requests r JOIN inventory_items i ON i.organization_id=r.organization_id AND i.id=r.item_id
         LEFT JOIN purchase_orders p ON p.organization_id=r.organization_id AND p.purchase_request_id=r.id AND p.status<>'cancelled'
        WHERE r.organization_id=$1 AND r.maintenance_work_order_id=$2 ORDER BY r.created_at DESC,r.id`,
      [user.organizationId,workOrderId],
    )).rows : [];
    const canPlanMaterials = user.role !== "viewer" && materialPlanningStates.includes(current.status);
    const agreementCoverage = user.role !== "viewer" && (!modules || modules.includes("crm"))
      ? await listEffectiveEquipmentAgreements(client,user.organizationId,current.asset_id)
      : null;
    return { workOrder: order.rows[0], checklist: checklist.rows, parts: parts.rows, costs: costs.rows, events: events.rows,
      attachments: attachments.rows, procedures, proceduresAvailable: includeProcedures, reservations, agreementCoverage,
      canReserveParts: includeReservations && canPlanMaterials, purchaseRequests,
      canRecordParts: includeReservations && ["in_progress","completed"].includes(current.status),
      canRequestParts: includePurchasing && includeReservations && canPlanMaterials };
  });
}

export async function uploadMaintenanceAttachment(workOrderId: string, request: Request, user: AuthenticatedUser) {
  const authorize = (order: MaintenanceWorkOrder) => {
    if (!maintenanceEvidenceEditable(order.status)) {
      throw new HttpError(409, "MAINTENANCE_EVIDENCE_LOCKED", "Attachments are locked once work is submitted or cancelled.");
    }
  };
  await inTransaction(async client => authorize(await requireWorkOrder(client, workOrderId, user)));
  const { name, bytes } = await readOperationalAttachment(request, { limit: "MAINTENANCE_FILE_LIMIT", empty: "MAINTENANCE_FILE_REQUIRED" });
  await scanEngineeringFile(bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const scope = [user.organizationId,workOrderId];

  return inTransaction(async client => {
    const actor = await revalidateStaffOperation(client, request, user, "equipment");
    authorize(await requireWorkOrder(client, workOrderId, actor, true));
    const existing = await client.query<{ id: string; sha256: string }>(
      "SELECT id,sha256 FROM maintenance_work_order_attachments WHERE organization_id=$1 AND work_order_id=$2 AND file_name=$3", [...scope,name],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].sha256 === sha256) return { id: existing.rows[0].id, replayed: true };
      throw new HttpError(409, "MAINTENANCE_FILE_EXISTS", "Use a different name for different evidence.");
    }
    const count = await client.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM maintenance_work_order_attachments WHERE organization_id=$1 AND work_order_id=$2", scope,
    );
    if (count.rows[0].count >= 12) throw new HttpError(409, "MAINTENANCE_ATTACHMENT_LIMIT", "Use up to 12 attachments per work order.");
    const added = await client.query<{ id: string }>(
      `INSERT INTO maintenance_work_order_attachments (organization_id,work_order_id,file_name,file_data,sha256,uploaded_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [...scope,name,bytes,sha256,user.id],
    );
    const id = added.rows[0].id;
    await audit(client,actor,"maintenance.attachment_added","maintenance_work_order",workOrderId,{ attachmentId: id, sha256 });
    return { id, replayed: false };
  });
}

export async function downloadMaintenanceAttachment(workOrderId: string, id: string, user: AuthenticatedUser, request: Request) {
  const scope = [user.organizationId,workOrderId,id];
  const file = await inTransaction(async client => {
    await requireWorkOrder(client, workOrderId, user);
    const result = await client.query<{ file_name: string; file_data: Buffer; sha256: string; bytes: number }>(
      `SELECT file_name,file_data,sha256,octet_length(file_data) AS bytes FROM maintenance_work_order_attachments
        WHERE organization_id=$1 AND work_order_id=$2 AND id=$3`, scope,
    );
    if (!result.rows[0]) throw new HttpError(404, "MAINTENANCE_FILE_NOT_FOUND", "Maintenance attachment not found.");
    return result.rows[0];
  });
  validateEngineeringFileIntegrity(file.file_data,file.sha256,file.bytes);
  await scanEngineeringFile(file.file_data);
  await inTransaction(async client => {
    const actor = await revalidateStaffOperation(client, request, user, "equipment");
    await requireWorkOrder(client, workOrderId, actor, "share");
    const allowed = await client.query(
      `SELECT id FROM maintenance_work_order_attachments
       WHERE (organization_id,work_order_id,id)=($1,$2,$3)
         AND (file_name,sha256,octet_length(file_data))=($4,$5,$6) FOR SHARE`,
      [...scope,file.file_name,file.sha256,file.bytes],
    );
    if (!allowed.rowCount) throw new HttpError(404,"MAINTENANCE_FILE_NOT_FOUND","Maintenance attachment not found.");
    await audit(client,actor,"maintenance.attachment_downloaded","maintenance_work_order",workOrderId,{ attachmentId: id, sha256: file.sha256 });
  });
  return file;
}

async function recordWorkOrderEvent(
  client: PoolClient,
  user: AuthenticatedUser,
  workOrderId: string,
  eventType: string,
  details: Record<string, unknown>,
) {
  await client.query(
    "INSERT INTO maintenance_work_order_events(work_order_id,event_type,details,actor_id) VALUES($1,$2,$3::jsonb,$4)",
    [workOrderId,eventType,JSON.stringify(details),user.id],
  );
}

async function releaseWorkOrderReservations(
  client: PoolClient, user: AuthenticatedUser, orderId: string, reason: string, reservationId?: string,
) {
  const released = await client.query<{ id: string; unissued_qty: string }>(
    `UPDATE inventory_reservations SET status='released',updated_at=now(),updated_by=$3
      WHERE organization_id=$1 AND maintenance_work_order_id=$2 AND status='reserved'
        AND ($4::uuid IS NULL OR id=$4)
      RETURNING id,(quantity-consumed_qty)::text AS unissued_qty`,
    [user.organizationId,orderId,user.id,reservationId ?? null],
  );
  for (const row of released.rows) {
    const details = { reservationId: row.id, workOrderId: orderId, unissuedQuantity: row.unissued_qty, reason };
    await recordWorkOrderEvent(client,user,orderId,"part_reservation_released",details);
    await audit(client,user,"inventory.reservation_released","inventory_reservation",row.id,details);
  }
  return released.rows.length > 0;
}

async function requireScheduleAvailability(
  client: PoolClient, user: AuthenticatedUser, order: MaintenanceWorkOrder,
  start: Date, end: Date, assignee: string | null,
) {
  // Both assigning and scheduling take the same tenant lock so overlapping
  // appointments cannot pass concurrent availability checks.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["maintenance-schedule:" + user.organizationId]);
  const conflict = await client.query(
    `SELECT 1 FROM maintenance_work_orders WHERE organization_id=$1 AND id<>$2
       AND (asset_id=$3 OR assigned_to=$4) AND status NOT IN ('completed','verified','closed','cancelled')
       AND scheduled_start_at<$6 AND scheduled_end_at>$5 LIMIT 1`,
    [user.organizationId,order.id,order.asset_id,assignee,start,end],
  );
  if (conflict.rowCount) throw new HttpError(409, "MAINTENANCE_SCHEDULE_CONFLICT", "The equipment or technician is already scheduled during this window.");
}

async function advanceControlledWorkOrder(
  client: PoolClient, order: MaintenanceWorkOrder, body: Record<string, unknown>, user: AuthenticatedUser,
) {
  const transition = maintenanceTransition(body.action);
  if (!transition) throw new HttpError(400, "INVALID_ACTION", "Choose a supported work-order action.");
  if (!transition.roles.includes(user.role)) throw new HttpError(403, "FORBIDDEN", "You are not permitted to perform this action.");
  if (!transition.from.includes(order.status)) throw new HttpError(409, "INVALID_TRANSITION", "This action is unavailable in the current work-order state.");
  const detail: Record<string, unknown> = { previousStatus: order.status, status: transition.to };
  const notes = optionalText(body.notes, "Notes", 2000);
  if (notes) detail.notes = notes;
  let start = order.scheduled_start_at;
  let end = order.scheduled_end_at;
  let assignee = order.assigned_to;
  if (body.action === "schedule") {
    start = parseTimestamp(body.scheduledStartAt, "Scheduled start");
    end = parseTimestamp(body.scheduledEndAt, "Scheduled end");
    if (start >= end) throw new HttpError(400, "INVALID_WINDOW", "Scheduled completion must be after scheduled start.");
    await requireScheduleAvailability(client,user,order,start,end,assignee);
    detail.scheduledStartAt = start;
    detail.scheduledEndAt = end;
  }
  if (body.action === "assign") {
    assignee = requireUuid(body.assignedTo, "Assignee");
    await requireActiveAssignee(client, user.organizationId, assignee);
    if (start && end) await requireScheduleAvailability(client,user,order,start,end,assignee);
    detail.assignedTo = assignee;
  }
  if (body.action === "start") {
    if (!assignee) throw new HttpError(409, "NO_ASSIGNEE", "Assign a technician before starting the work.");
    await requireActiveAssignee(client, user.organizationId, assignee);
  }
  if (body.action === "complete") {
    if (!notes) throw new HttpError(400, "COMPLETION_NOTES_REQUIRED", "Record the work performed before submitting completion.");
    const incomplete = await client.query(
      "SELECT 1 FROM maintenance_work_order_checklist WHERE work_order_id=$1 AND required AND result='pending' LIMIT 1",
      [order.id],
    );
    if (incomplete.rowCount) throw new HttpError(409, "CHECKLIST_INCOMPLETE", "Complete every required checklist item before submitting completion.");
  }
  if (body.action === "verify" && (order.completed_by === user.id || order.assigned_to === user.id)) {
    throw new HttpError(403, "INDEPENDENT_VERIFICATION_REQUIRED", "A different administrator must verify the completed work.");
  }
  await client.query(
    `UPDATE maintenance_work_orders SET status=$2,scheduled_start_at=$3,scheduled_end_at=$4,assigned_to=$5,
       started_at=CASE WHEN $2='in_progress' THEN COALESCE(started_at,now()) ELSE started_at END,
       completed_at=CASE WHEN $2='completed' THEN now() ELSE completed_at END,
       completed_by=CASE WHEN $2='completed' THEN $6 ELSE completed_by END,
       completion_notes=CASE WHEN $2='completed' THEN $7 ELSE completion_notes END,
       verified_at=CASE WHEN $2='verified' THEN now() ELSE verified_at END,
       verified_by=CASE WHEN $2='verified' THEN $6 ELSE verified_by END,updated_at=now() WHERE id=$1`,
    [order.id,transition.to,start,end,assignee,user.id,notes],
  );
  if (transition.to === "completed" || transition.to === "cancelled") {
    await releaseWorkOrderReservations(client,user,order.id,transition.to);
  }
  await recordWorkOrderEvent(client,user,order.id,transition.event,detail);
  await audit(client,user,`maintenance.work_order.${body.action}`,"maintenance_work_order",order.id,{
    previousStatus: order.status, status: transition.to,
  });
  return { id: order.id, status: transition.to, assignedTo: assignee };
}

export async function updateMaintenanceWorkOrder(
  workOrderId: string,
  body: Record<string, unknown>,
  user: AuthenticatedUser,
) {
  const action = body.action;
  return inTransaction(async (client) => {
    const order = await requireWorkOrder(client, workOrderId, user, true);
    if (order.controlled_workflow) return advanceControlledWorkOrder(client, order, body, user);
    if (action !== "assign" && action !== "start" && action !== "complete" && action !== "close" && action !== "cancel") {
      throw new HttpError(400, "INVALID_ACTION", "Choose assign, start, complete, close, or cancel.");
    }
    if (action === "assign" || action === "close" || action === "cancel") requireOperationsRole(user);
    if (action === "assign") {
      const assignee = parseAssignedTo(body.assignedTo);
      if (assignee) await requireActiveAssignee(client, user.organizationId, assignee);
      await client.query("UPDATE maintenance_work_orders SET assigned_to=$2,updated_at=now() WHERE id=$1", [workOrderId,assignee]);
      await recordWorkOrderEvent(client,user,workOrderId,"assigned",{assignedTo:assignee});
      await audit(client,user,"maintenance.work_order.assigned","maintenance_work_order",workOrderId,{assignedTo:assignee});
      return { id: workOrderId, assignedTo: assignee };
    }

    if (action === "start") {
      if (order.status !== "scheduled") throw new HttpError(409, "INVALID_TRANSITION", "Only scheduled work orders can be started.");
      await client.query(
        "UPDATE maintenance_work_orders SET status='in_progress',started_at=now(),updated_at=now() WHERE id=$1",
        [workOrderId],
      );
    } else if (action === "complete") {
      if (order.status !== "in_progress") throw new HttpError(409, "INVALID_TRANSITION", "Only in-progress work orders can be completed.");
      const incomplete = await client.query(
        "SELECT count(*)::int AS count FROM maintenance_work_order_checklist WHERE work_order_id=$1 AND required AND result='pending'",
        [workOrderId],
      );
      if (incomplete.rows[0].count > 0) {
        throw new HttpError(409, "CHECKLIST_INCOMPLETE", "Complete every required checklist item before completing this work order.");
      }
      await client.query(
        "UPDATE maintenance_work_orders SET status='completed',completed_at=now(),updated_at=now() WHERE id=$1",
        [workOrderId],
      );
    } else if (action === "close") {
      if (order.status !== "completed") throw new HttpError(409, "INVALID_TRANSITION", "Only completed work orders can be closed.");
      await client.query("UPDATE maintenance_work_orders SET status='closed',updated_at=now() WHERE id=$1", [workOrderId]);
    } else {
      if (order.status !== "scheduled") throw new HttpError(409, "INVALID_TRANSITION", "Only scheduled work orders can be cancelled.");
      await client.query("UPDATE maintenance_work_orders SET status='cancelled',updated_at=now() WHERE id=$1", [workOrderId]);
    }
    const eventType = action === "start" ? "started" : action === "complete" ? "completed" : action === "close" ? "closed" : "cancelled";
    if (eventType === "completed" || eventType === "cancelled") {
      await releaseWorkOrderReservations(client,user,workOrderId,eventType);
    }
    await recordWorkOrderEvent(client,user,workOrderId,eventType,{});
    await audit(client,user,`maintenance.work_order.${action}`,"maintenance_work_order",workOrderId,{});
    return { id: workOrderId, status: action === "start" ? "in_progress" : action === "complete" ? "completed" : action === "close" ? "closed" : "cancelled" };
  });
}

export async function updateMaintenanceChecklist(
  workOrderId: string,
  checklistId: string,
  body: Record<string, unknown>,
  user: AuthenticatedUser,
) {
  const result = body.result;
  if (result !== "pass" && result !== "fail" && result !== "not_applicable") {
    throw new HttpError(400, "INVALID_CHECKLIST_RESULT", "Choose pass, fail, or not_applicable.");
  }
  const notes = body.notes === undefined || body.notes === "" ? "" : shortText(body.notes, "notes", 1000);
  return inTransaction(async (client) => {
    const order = await requireWorkOrder(client,workOrderId,user,true);
    if (!["scheduled","assigned","in_progress"].includes(order.status)) {
      throw new HttpError(409, "WORK_ORDER_CLOSED", "Checklist items can only be updated on scheduled, assigned, or in-progress work orders.");
    }
    const updated = await client.query(
      "UPDATE maintenance_work_order_checklist SET result=$3,notes=$4,updated_by=$5,updated_at=now() " +
        "WHERE id=$1 AND work_order_id=$2 RETURNING label,required",
      [checklistId,workOrderId,result,notes,user.id],
    );
    if (!updated.rowCount) throw new HttpError(404, "CHECKLIST_ITEM_NOT_FOUND", "Checklist item not found.");
    await recordWorkOrderEvent(client,user,workOrderId,"checklist_updated",{
      checklistId,label:updated.rows[0].label,result,notes,
    });
    await audit(client,user,"maintenance.checklist.updated","maintenance_work_order",workOrderId,{
      checklistId,result,notes,
    });
    return { id: checklistId, result };
  });
}

function nonNegativeMoney(value: unknown, name: string): string {
  const raw = typeof value === "number" || typeof value === "string" ? String(value) : "";
  if (!/^\d{1,11}(?:\.\d{1,4})?$/.test(raw)) {
    throw new HttpError(400, "INVALID_AMOUNT", `${name} must be a non-negative amount with up to four decimal places.`);
  }
  return raw;
}

async function manageMaintenanceReservation(
  workOrderId: string, action: "reserve" | "release", body: Record<string, unknown>, user: AuthenticatedUser,
) {
  requireOperationsRole(user);
  return inTransaction(async client => {
    if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
      await requireLicensedModule(client,user.organizationId,"inventory");
    }
    const order = await requireWorkOrder(client,workOrderId,user,true);
    if (action === "release") {
      const id = requireUuid(body.reservationId,"Reservation");
      const { rows: [reservation] } = await client.query<{ status: string }>(
        "SELECT status FROM inventory_reservations WHERE organization_id=$1 AND maintenance_work_order_id=$2 AND id=$3",
        [user.organizationId,order.id,id],
      );
      if (!reservation) throw new HttpError(404,"NOT_FOUND","Reservation not found for this work order.");
      if (reservation.status === "released") return { id, status: "released", replayed: true };
      if (reservation.status !== "reserved") throw new HttpError(409,"RESERVATION_CLOSED","This reservation was fully issued.");
      await releaseWorkOrderReservations(client,user,order.id,"manual",id);
      return { id, status: "released", replayed: false };
    }
    const sku = shortText(body.sku,"sku",64).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)) throw new HttpError(400,"INVALID_SKU","Provide an existing inventory SKU.");
    const location = shortText(body.location,"location",160);
    const bin = shortText(body.bin,"bin",100);
    const quantity = positive(body.quantity,"quantity");
    const key = `maintenance-reservation:${idempotencyKey(body.idempotencyKey)}`;
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${user.organizationId}:${key}`]);
    const { rows: [previous] } = await client.query<{ id: string; status: string; matches: boolean }>(
      `SELECT r.id,r.status,r.maintenance_work_order_id IS NOT DISTINCT FROM $3::uuid
              AND i.sku=$4 AND r.location=$5 AND r.bin=$6 AND r.quantity=$7::numeric AS matches
         FROM inventory_reservations r JOIN inventory_items i ON i.organization_id=r.organization_id AND i.id=r.item_id
        WHERE r.organization_id=$1 AND r.idempotency_key=$2`,
      [user.organizationId,key,order.id,sku,location,bin,quantity],
    );
    if (previous) {
      if (!previous.matches) throw new HttpError(409,"KEY_REUSED","The reservation key was already used for a different request.");
      return { id: previous.id, status: previous.status, replayed: true };
    }
    if (!materialPlanningStates.includes(order.status)) {
      throw new HttpError(409,"RESERVATION_NOT_ALLOWED","Parts can be reserved after approval or scheduling and before submission or cancellation.");
    }
    const { rows: [item] } = await client.query<{ id: string }>(
      "SELECT id FROM inventory_items WHERE organization_id=$1 AND sku=$2 AND is_active FOR SHARE",[user.organizationId,sku],
    );
    if (!item) throw new HttpError(404,"ITEM_NOT_FOUND","Active inventory item not found.");
    await requireReservableStock(client,{ itemId: item.id,location,bin,quantity });
    const { rows: [{ id }] } = await client.query<{ id: string }>(
      `INSERT INTO inventory_reservations(organization_id,item_id,location,bin,maintenance_work_order_id,quantity,idempotency_key,created_by,updated_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id`,
      [user.organizationId,item.id,location,bin,order.id,quantity,key,user.id],
    );
    const details = { reservationId: id, workOrderId: order.id, itemId: item.id, sku, quantity, location, bin };
    await recordWorkOrderEvent(client,user,order.id,"part_reserved",details);
    await audit(client,user,"inventory.reserved","inventory_reservation",id,details);
    return { id, status: "reserved", replayed: false };
  });
}

async function requestMaintenanceParts(workOrderId: string, body: Record<string, unknown>, user: AuthenticatedUser) {
  requireOperationsRole(user);
  const sku = shortText(body.sku,"sku",64).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)) throw new HttpError(400,"INVALID_SKU","Provide an existing inventory SKU.");
  const quantity = positive(body.quantity,"quantity");
  const neededBy = parseDate(body.neededBy,"Needed by");
  const key = idempotencyKey(body.idempotencyKey);
  return inTransaction(async client => {
    if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
      const { claims } = await requireValidatedOrganizationLicense(client,user.organizationId);
      if (!claims.modules.includes("purchasing") || !claims.modules.includes("inventory")) {
        throw new HttpError(403,"MODULE_NOT_LICENSED","Inventory and Purchasing are required for a parts requisition.");
      }
    }
    const order = await requireWorkOrder(client,workOrderId,user,true);
    const { rows: [previous] } = await client.query<{ id: string; status: string; matches: boolean }>(
      `SELECT r.id,r.status,i.sku=$4 AND r.quantity=$5::numeric AND r.needed_by IS NOT DISTINCT FROM $6::date AS matches
         FROM purchase_requests r JOIN inventory_items i ON i.organization_id=r.organization_id AND i.id=r.item_id
        WHERE r.organization_id=$1 AND r.maintenance_work_order_id=$2 AND r.maintenance_request_key=$3`,
      [user.organizationId,order.id,key,sku,quantity,neededBy],
    );
    if (previous) {
      if (!previous.matches) throw new HttpError(409,"KEY_REUSED","The requisition key was already used for a different request.");
      return { id: previous.id, status: previous.status, replayed: true };
    }
    if (!materialPlanningStates.includes(order.status)) {
      throw new HttpError(409,"REQUISITION_NOT_ALLOWED","Request parts after approval or scheduling and before submission or cancellation.");
    }
    const { rows: [request] } = await client.query<{ id: string }>(
      `INSERT INTO purchase_requests(organization_id,project_id,item_id,quantity,needed_by,reference,created_by,maintenance_work_order_id,maintenance_request_key)
       SELECT $1,$2,i.id,$3,$4,$5,$6,$7,$8 FROM inventory_items i WHERE i.organization_id=$1 AND i.sku=$9 AND i.is_active
       RETURNING id`,[user.organizationId,order.project_id,quantity,neededBy,`Maintenance ${order.id}`,user.id,order.id,key,sku],
    );
    if (!request) throw new HttpError(404,"ITEM_NOT_FOUND","Active inventory item not found.");
    const details = { workOrderId: order.id, purchaseRequestId: request.id, sku, quantity, neededBy };
    await recordWorkOrderEvent(client,user,order.id,"parts_requested",details);
    await audit(client,user,"purchase_request.created","purchase_request",request.id,details);
    return { id: request.id, status: "requested", replayed: false };
  });
}

export async function recordMaintenancePart(
  workOrderId: string,
  body: Record<string, unknown>,
  user: AuthenticatedUser,
) {
  const action = body.action;
  if (action === "reserve" || action === "release") return manageMaintenanceReservation(workOrderId, action, body, user);
  if (action === "request_purchase") return requestMaintenanceParts(workOrderId, body, user);
  if (action !== "used" && action !== "returned") throw new HttpError(400, "INVALID_ACTION", "Choose used or returned.");
  const sku = shortText(body.sku, "sku", 64).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)) throw new HttpError(400, "INVALID_SKU", "Provide an existing inventory SKU.");
  const quantity = positive(body.quantity, "quantity");
  const location = shortText(body.location, "location", 160);
  const bin = shortText(body.bin, "bin", 100);
  const key = idempotencyKey(body.idempotencyKey);
  const notes = body.notes === undefined || body.notes === "" ? "" : shortText(body.notes, "notes", 1000);
  const submittedUnitCost = body.unitCost === undefined ? null : nonNegativeMoney(body.unitCost, "unitCost");
  if (action === "used" && submittedUnitCost === null) {
    throw new HttpError(400, "MISSING_FIELD", "unitCost is required when issuing a part.");
  }

  return inTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["maintenance-part:" + key]);
    const order = await requireWorkOrder(client,workOrderId,user,true);
    const previous = await client.query<{
      id: string; work_order_id: string; item_id: string; action: string; location: string; bin: string; notes: string; unit_cost: string;
    }>(
      "SELECT id,work_order_id,item_id,action,location,bin,notes,unit_cost::text FROM maintenance_work_order_parts WHERE idempotency_key=$1 AND organization_id=$2",
      [key,user.organizationId],
    );
    if (previous.rowCount) {
      const row = previous.rows[0];
      const matches = await client.query<{ quantity: boolean; unit_cost: boolean }>(
        "SELECT quantity=$1::numeric AS quantity,unit_cost=$3::numeric AS unit_cost FROM maintenance_work_order_parts WHERE id=$2",
        [quantity,row.id,submittedUnitCost],
      );
      const item = await client.query<{ id: string }>("SELECT id FROM inventory_items WHERE sku=$1", [sku]);
      if (row.work_order_id !== workOrderId || row.item_id !== item.rows[0]?.id || row.action !== action ||
          row.location !== location || row.bin !== bin || row.notes !== notes || !matches.rows[0].quantity ||
          (action === "used" && !matches.rows[0].unit_cost)) {
        throw new HttpError(409, "KEY_REUSED", "The idempotency key was already used for different part details.");
      }
      return { id: row.id, replayed: true };
    }
    if (action === "used" && order.status !== "in_progress") {
      throw new HttpError(409, "WORK_ORDER_NOT_STARTED", "Parts can only be issued to an in-progress work order.");
    }
    if (action === "returned" && order.status !== "in_progress" && order.status !== "completed") {
      throw new HttpError(409, "WORK_ORDER_CLOSED", "Parts can only be returned before the work order is closed or cancelled.");
    }
    const item = await client.query<{ id: string; unit: string }>(
      "SELECT id,unit FROM inventory_items WHERE sku=$1 AND ($2='returned' OR is_active=true) AND organization_id=$3 FOR UPDATE",
      [sku,action,user.organizationId],
    );
    if (!item.rowCount) throw new HttpError(404, "ITEM_NOT_FOUND", "Active inventory item not found.");

    let unitCost = submittedUnitCost ?? "0";
    let amount: string;
    if (action === "used") {
      await deductAvailableStock(client,item.rows[0].id,location,bin,quantity,user.id,{ kind:"maintenance_work_order", id:workOrderId });
      await evaluateAutoReorder(client,user.organizationId,item.rows[0].id,user.id);
      amount = (await client.query<{ amount: string }>(
        "SELECT round($1::numeric*$2::numeric,4)::text AS amount",[quantity,unitCost],
      )).rows[0].amount;
    } else {
      const issued = await client.query<{ unit_cost: string; amount: string }>(
        `WITH issued AS (
           SELECT COALESCE(SUM(CASE WHEN p.action='used' THEN p.quantity ELSE -p.quantity END),0) AS remaining,
                  greatest(COALESCE(SUM(c.amount),0),0) AS remaining_cost
             FROM maintenance_work_order_parts p JOIN maintenance_work_order_cost_events c
               ON c.organization_id=p.organization_id AND c.source_part_id=p.id
            WHERE p.work_order_id=$1 AND p.item_id=$2 AND p.location=$3 AND p.bin=$4
         ) SELECT round(remaining_cost/NULLIF(remaining,0),4)::text AS unit_cost,
                  (-least(remaining_cost,round(remaining_cost*$5::numeric/NULLIF(remaining,0),4)))::numeric(15,4)::text AS amount
             FROM issued WHERE remaining >= $5::numeric`,
        [workOrderId,item.rows[0].id,location,bin,quantity],
      );
      if (!issued.rows[0]) {
        throw new HttpError(409, "RETURN_EXCEEDS_USAGE", "Returned quantity cannot exceed parts issued from this bin.");
      }
      ({ unit_cost: unitCost, amount } = issued.rows[0]);
      const stock = await client.query(
        "UPDATE inventory_stock SET on_hand=on_hand+$1::numeric,updated_at=now(),updated_by=$2 " +
          "WHERE item_id=$3 AND location=$4 AND bin=$5 RETURNING id",
        [quantity,user.id,item.rows[0].id,location,bin],
      );
      if (!stock.rowCount) throw new HttpError(404, "STOCK_NOT_FOUND", "The return location/bin does not exist for this item.");
    }

    const movement = await client.query<{ id: string }>(
      action === "used"
        ? "INSERT INTO inventory_movements(item_id,movement_type,quantity_delta,from_location,from_bin,reference,actor_user_id,idempotency_key) " +
          "VALUES($1,'issue',-$2::numeric,$3,$4,$5,$6,$7) RETURNING id"
        : "INSERT INTO inventory_movements(item_id,movement_type,quantity_delta,to_location,to_bin,reference,actor_user_id,idempotency_key) " +
          "VALUES($1,'receipt',$2::numeric,$3,$4,$5,$6,$7) RETURNING id",
      action === "used"
        ? [item.rows[0].id,quantity,location,bin,`Maintenance ${workOrderId}`,user.id,`maintenance-part:${key}`]
        : [item.rows[0].id,quantity,location,bin,`Maintenance return ${workOrderId}`,user.id,`maintenance-part:${key}`],
    );
    const part = await client.query<{ id: string }>(
      "INSERT INTO maintenance_work_order_parts(work_order_id,item_id,action,quantity,location,bin,unit_cost,inventory_movement_id,idempotency_key,notes,actor_id) " +
        "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id",
      [workOrderId,item.rows[0].id,action,quantity,location,bin,unitCost,movement.rows[0].id,key,notes,user.id],
    );
    await client.query(
      "INSERT INTO maintenance_work_order_cost_events(work_order_id,project_id,source_part_id,cost_type,description,amount,idempotency_key,actor_id) " +
        "VALUES($1,$2,$3,'material',$4,$5,$6,$7)",
      [workOrderId,order.project_id,part.rows[0].id,`${action === "used" ? "Issued" : "Returned"} ${sku}`,amount,`maintenance-cost:${key}`,user.id],
    );
    await recordWorkOrderEvent(client,user,workOrderId,action === "used" ? "part_issued" : "part_returned",{
      partId:part.rows[0].id,sku,quantity,location,bin,unitCost,
    });
    await audit(client,user,`maintenance.part.${action}`,"maintenance_work_order",workOrderId,{
      partId:part.rows[0].id,sku,quantity,location,bin,unitCost,amount,
    });
    await audit(client,user,action === "used" ? "inventory.issue" : "inventory.receipt","inventory_item",item.rows[0].id,{
      workOrderId,sku,quantity,location,bin,
    });
    return { id: part.rows[0].id, replayed: false, amount };
  });
}

export async function recordMaintenanceCost(
  workOrderId: string,
  body: Record<string, unknown>,
  user: AuthenticatedUser,
) {
  requireOperationsRole(user);
  const costType = body.costType;
  if (costType !== "labor" && costType !== "other") throw new HttpError(400, "INVALID_COST_TYPE", "Choose labor or other.");
  const description = shortText(body.description, "description", 240);
  const amount = nonNegativeMoney(body.amount, "amount");
  const key = idempotencyKey(body.idempotencyKey);
  return inTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["maintenance-cost:" + key]);
    const order = await requireWorkOrder(client,workOrderId,user,true);
    const existing = await client.query<{ id: string; work_order_id: string; cost_type: string; description: string; matches_amount: boolean }>(
      "SELECT id,work_order_id,cost_type,description,amount=$1::numeric AS matches_amount " +
        "FROM maintenance_work_order_cost_events WHERE idempotency_key=$2 AND organization_id=$3",
      [amount,key,user.organizationId],
    );
    if (existing.rowCount) {
      const row = existing.rows[0];
      if (row.work_order_id !== workOrderId || row.cost_type !== costType || row.description !== description ||
          !row.matches_amount) {
        throw new HttpError(409, "KEY_REUSED", "The idempotency key was already used for different cost details.");
      }
      return { id: row.id, replayed: true };
    }
    if (order.status !== "in_progress" && order.status !== "completed") {
      throw new HttpError(409, "WORK_ORDER_CLOSED", "Costs can only be recorded on in-progress or completed work orders.");
    }
    const inserted = await client.query<{ id: string }>(
      "INSERT INTO maintenance_work_order_cost_events(work_order_id,project_id,cost_type,description,amount,idempotency_key,actor_id) " +
        "VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [workOrderId,order.project_id,costType,description,amount,key,user.id],
    );
    await audit(client,user,"maintenance.cost.recorded","maintenance_work_order",workOrderId,{
      costId:inserted.rows[0].id,costType,description,amount,
    });
    return { id: inserted.rows[0].id, replayed: false };
  });
}

async function readCounter(
  client: PoolClient,
  assetId: string,
  semanticType: PlanTrigger,
): Promise<number | null> {
  const result = await client.query<{ numeric_value: string }>(
    "SELECT s.numeric_value::text FROM asset_telemetry_samples s " +
      "JOIN asset_telemetry_tags t ON t.id=s.tag_id " +
      "JOIN asset_telemetry_sources src ON src.id=s.source_id " +
      "WHERE t.asset_id=$1 AND t.semantic_type=$2 AND t.enabled AND s.quality='good' " +
      "AND s.ordering_state='ordered' AND s.observed_at >= now()-interval '5 minutes' " +
      "AND src.enabled AND src.connection_state='connected' AND src.last_seen_at >= now()-interval '3 minutes' " +
      "AND (src.provider='simulated' OR EXISTS(SELECT 1 FROM industrial_gateways g WHERE g.id=src.gateway_id " +
      "AND g.enabled AND g.revoked_at IS NULL AND g.expires_at>now())) " +
      "AND src.id=(SELECT id FROM asset_telemetry_sources WHERE asset_id=$1 ORDER BY (provider='gateway') DESC LIMIT 1) " +
      "ORDER BY s.observed_at DESC,s.received_at DESC LIMIT 1",
    [assetId,semanticType === "runtime" ? "runtime_counter" : "cycle_counter"],
  );
  return result.rowCount ? Number(result.rows[0].numeric_value) : null;
}

async function createDueWorkOrder(
  client: PoolClient,
  user: AuthenticatedUser,
  plan: { id: string; asset_id: string; project_id: string | null; name: string; description: string; priority: string; assigned_to: string | null },
  dueInstance: string,
  dueAt: Date,
): Promise<boolean> {
  const result = await client.query<{ id: string }>(
    "INSERT INTO maintenance_work_orders(asset_id,project_id,plan_id,due_instance,work_type,title,description,priority,status,due_at,assigned_to,created_by) " +
      "VALUES($1,$2,$3,$4,'preventive',$5,$6,$7,'scheduled',$8,$9,$10) " +
      "ON CONFLICT(plan_id,due_instance) DO NOTHING RETURNING id",
    [plan.asset_id,plan.project_id,plan.id,dueInstance,plan.name,plan.description,plan.priority,dueAt,plan.assigned_to,user.id],
  );
  if (!result.rowCount) return false;
  await client.query(
    "INSERT INTO maintenance_work_order_checklist(work_order_id,source_item_id,position,label,required) " +
      "SELECT $1,id,position,label,required FROM maintenance_plan_checklist WHERE plan_id=$2 ORDER BY position",
    [result.rows[0].id,plan.id],
  );
  await recordWorkOrderEvent(client,user,result.rows[0].id,"created",{
    planId:plan.id,dueInstance,dueAt,
  });
  await audit(client,user,"maintenance.work_order.generated","maintenance_work_order",result.rows[0].id,{
    planId:plan.id,dueInstance,dueAt,
  });
  return true;
}

export async function generateDueMaintenanceWorkOrders(user: AuthenticatedUser) {
  requireOperationsRole(user);
  return inTransaction(async (client) => {
    const counterAvailable = await maintenanceCounterAvailable(client, user.organizationId);
    const plans = await client.query<{
      id: string; asset_id: string; project_id: string | null; name: string; description: string; priority: string;
      trigger_type: PlanTrigger; interval_days: number | null; interval_value: string | null;
      next_due_at: Date | null; next_due_value: string | null; assigned_to: string | null;
      source_sop_revision_id: string | null;
    }>(
      "SELECT p.id,p.asset_id,a.project_id,p.name,p.description,p.priority,p.trigger_type,p.interval_days, " +
        "p.interval_value::text,p.next_due_at,p.next_due_value::text,p.assigned_to,p.source_sop_revision_id " +
        "FROM maintenance_plans p JOIN engineering_assets a ON a.id=p.asset_id " +
      "WHERE p.is_active AND a.status<>'retired' AND ($1::boolean OR p.trigger_type='calendar') " +
        "ORDER BY p.id FOR UPDATE OF p SKIP LOCKED",
      [counterAvailable],
    );
    let generated = 0;
    let scanned = 0;
    let obsoleteSources = 0;
    const now = new Date();
    for (const plan of plans.rows) {
      if (plan.source_sop_revision_id && !await reviewableDraftSource(client,user.organizationId,plan.source_sop_revision_id,plan.asset_id)) {
        obsoleteSources += 1;
        continue;
      }
      if (plan.trigger_type === "calendar") {
        let dueAt = plan.next_due_at;
        if (!dueAt) continue;
        let count = 0;
        while (dueAt.getTime() <= now.getTime() && count < 100) {
          const dueInstance = `calendar:${dueAt.toISOString()}`;
          if (await createDueWorkOrder(client,user,plan,dueInstance,dueAt)) generated += 1;
          dueAt = new Date(dueAt);
          dueAt.setUTCDate(dueAt.getUTCDate() + (plan.interval_days ?? 1));
          count += 1;
        }
        scanned += count;
        if (count) {
          await client.query(
            "UPDATE maintenance_plans SET next_due_at=$2,updated_by=$3,updated_at=now() WHERE id=$1",
            [plan.id,dueAt,user.id],
          );
        }
        continue;
      }
      const counter = await readCounter(client,plan.asset_id,plan.trigger_type);
      if (counter === null || !plan.next_due_value || !plan.interval_value) continue;
      let nextDue = Number(plan.next_due_value);
      const interval = Number(plan.interval_value);
      let count = 0;
      while (counter >= nextDue && count < 100) {
        const dueValue = nextDue.toFixed(3);
        const dueInstance = `${plan.trigger_type}:${dueValue}`;
        if (await createDueWorkOrder(client,user,plan,dueInstance,now)) generated += 1;
        nextDue = Number((nextDue + interval).toFixed(3));
        count += 1;
      }
      scanned += count;
      if (count) {
        await client.query(
          "UPDATE maintenance_plans SET next_due_value=$2,updated_by=$3,updated_at=now() WHERE id=$1",
          [plan.id,nextDue.toFixed(3),user.id],
        );
      }
    }
    await audit(client,user,"maintenance.scheduler.ran","maintenance_plan",plans.rows[0]?.id ?? user.id,{
      plansChecked:plans.rowCount ?? 0,occurrencesScanned:scanned,workOrdersGenerated:generated,obsoleteSources,
    });
    return { plansChecked: plans.rowCount ?? 0, occurrencesScanned: scanned, workOrdersGenerated: generated, obsoleteSources };
  });
}

export async function maintenanceOptions(user: AuthenticatedUser) {
  requireOperationsRole(user);
  return inTransaction(async client => {
    const modules = process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true"
      ? (await requireValidatedOrganizationLicense(client,user.organizationId)).claims.modules : undefined;
    const equipment = await client.query(
      "SELECT id,asset_tag AS \"assetTag\",name FROM engineering_assets WHERE status<>'retired' ORDER BY asset_tag LIMIT 500",
    );
    const users = await client.query(
      `SELECT u.id,u.display_name AS "displayName",m.role
         FROM users u JOIN organization_memberships m ON m.user_id=u.id
        WHERE u.is_active AND m.organization_id=$1
        ORDER BY u.display_name,u.id LIMIT 500`,
      [user.organizationId],
    );
    const items = !modules || modules.includes("inventory")
      ? (await client.query("SELECT sku,name,unit FROM inventory_items WHERE is_active ORDER BY sku LIMIT 500")).rows : [];
    const projects = !modules || modules.includes("projects")
      ? (await client.query("SELECT id,code,name FROM projects ORDER BY code LIMIT 500")).rows : [];
    return { equipment: equipment.rows, users: users.rows, items, projects };
  });
}
