import "server-only";
import type { PoolClient } from "pg";
import {
  customerImportMaximumBytes, customerTransferColumns, formatCustomerCsv, parseCustomerCsv,
} from "@/lib/customer-transfer";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { getPool, inTransaction } from "@/server/db";
import { changeCustomerQuote, getCustomerQuoteRevision, listCustomerQuotes } from "@/server/customer-quotes";
import { endCustomerPortalSessions, listPortalAccounts, setPortalAccountAccess } from "@/server/customer-portal";
import { HttpError } from "@/server/errors";
import { requireLicensedModule, requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { audit, optionalText, parseDate, requireOperationsRole, requireUuid, shortText } from "@/server/phase4/shared";
import { revalidateStaffOperation } from "@/server/tenant-context";

const statuses = ["prospective", "active", "inactive", "archived"] as const;
const stages = ["lead", "contact", "qualified", "discovery", "demonstration", "proposal", "negotiation", "won", "lost"] as const;
const licensed = () => process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true";
type Body = Record<string, unknown>;
type Value = string | number | null;

function choice<T extends string>(value: unknown, options: readonly T[], label: string): T {
  const allowed = options.find(option => option === value);
  if (!allowed) throw new HttpError(400, "INVALID_CUSTOMER_FIELD", `Choose a valid ${label}.`);
  return allowed;
}

function code(value: unknown) {
  const result = shortText(value, "Code", 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(result)) throw new HttpError(400, "INVALID_CUSTOMER_CODE", "Use 2 to 40 letters, digits, dots, underscores or hyphens for the code.");
  return result;
}

function version(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) throw new HttpError(400, "VERSION_REQUIRED", "A current record version is required.");
  return value;
}

function name(value: unknown, label: string, limit = 160) {
  const result = shortText(value, label, limit);
  if (result.length < 2) throw new HttpError(400, "INVALID_CUSTOMER_FIELD", `${label} must contain at least two characters.`);
  return result;
}

function optionalId(value: unknown, label: string) {
  return value === "" || value === null || value === undefined ? null : requireUuid(value, label);
}

function website(value: unknown) {
  const text = optionalText(value, "Website", 400);
  if (!text) return text;
  try {
    const url = new URL(text);
    if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url.href;
  } catch { /* report all invalid external addresses consistently */ }
  throw new HttpError(400, "INVALID_WEBSITE", "Use a valid HTTP or HTTPS website address.");
}

function email(value: unknown) {
  const text = optionalText(value, "Email", 254).toLowerCase();
  if (text && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) throw new HttpError(400, "INVALID_EMAIL", "Enter a valid email address.");
  return text;
}

function amount(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) throw new HttpError(400, "INVALID_OPPORTUNITY_VALUE", "Enter a nonnegative amount with up to two decimal places.");
  return value;
}

async function activeMember(client: PoolClient, user: AuthenticatedUser, member: string | null) {
  if (!member) return;
  const allowed = await client.query("SELECT 1 FROM organization_memberships m JOIN users u ON u.id=m.user_id WHERE m.organization_id=$1 AND m.user_id=$2 AND u.is_active FOR SHARE OF m,u", [user.organizationId, member]);
  if (!allowed.rowCount) throw new HttpError(404, "MEMBER_NOT_FOUND", "Select a member of this organization.");
}

async function customer(client: PoolClient, user: AuthenticatedUser, id: string, lock = false) {
  const result = await client.query<{ id: string; status: string; version: number; company_name: string }>(
    `SELECT * FROM customers WHERE organization_id=$1 AND id=$2 ${lock ? "FOR UPDATE" : ""}`, [user.organizationId, id],
  );
  if (!result.rowCount) throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
  return result.rows[0];
}

function ensureVersion(current: number, expected: unknown) {
  if (current !== version(expected)) throw new HttpError(409, "CUSTOMER_CONFLICT", "This record changed. Reload it before saving.");
}

function customerFields(body: Body) {
  return {
    company_name: name(body.company_name, "Company name"),
    legal_name: optionalText(body.legal_name, "Legal name", 160),
    trading_name: optionalText(body.trading_name, "Trading name", 160),
    classification: optionalText(body.classification, "Classification", 80),
    industry: optionalText(body.industry, "Industry", 120),
    website: website(body.website),
    notes: optionalText(body.notes, "Notes", 3000),
    status: choice(body.status ?? "prospective", ["prospective", "active", "inactive"] as const, "customer status"),
    owner_user_id: optionalId(body.owner_user_id, "Account owner"),
  };
}

// Table and column identifiers come from the fixed record definitions below.
function insert(client: PoolClient, table: string, record: Record<string, Value>) {
  const columns = Object.keys(record);
  return client.query<{ id: string }>(
    `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(",")}) RETURNING id`,
    Object.values(record),
  );
}

function update(client: PoolClient, table: string, match: Record<string, Value>, record: Record<string, Value>) {
  const assignments = Object.keys(record).map((field, index) => `${field}=$${index + 1}`);
  const filters = Object.keys(match).map((field, index) => `${field}=$${assignments.length + index + 1}`);
  return client.query(
    `UPDATE ${table} SET ${assignments.join(",")} WHERE ${filters.join(" AND ")}`,
    [...Object.values(record), ...Object.values(match)],
  );
}

export async function listCustomers(user: AuthenticatedUser, search: URLSearchParams) {
  requireOperationsRole(user);
  const filters = directoryFilters(user.organizationId, search);
  const after = search.get("after");
  const rows = (await getPool().query<{ code: string }>({
    name: process.env.DATABASE_PREPARE_READS === "true" ? "cloudforge-customer-directory-list" : undefined,
    text: `SELECT id,code,company_name,legal_name,status,industry FROM customers WHERE ${directoryScope}
      AND ($4::text IS NULL OR code>$4) ORDER BY code LIMIT 51`,
    values: [...filters, after ? code(after) : null],
  })).rows;
  const canEdit = user.role === "admin" || user.role === "operator";
  return { customers: rows.slice(0, 50), next: rows.length > 50 ? rows[49].code : null, canEdit, isAdmin: user.role === "admin" };
}

const directoryScope = `organization_id=$1
  AND ($2='' OR strpos(lower(code || ' ' || company_name || ' ' || legal_name || ' ' || trading_name),lower($2))>0)
  AND ($3::text IS NULL AND status<>'archived' OR status=$3)`;

function directoryFilters(organizationId: string, search: URLSearchParams) {
  const status = search.get("status");
  return [organizationId, optionalText(search.get("q"), "Search", 160), status ? choice(status, statuses, "status filter") : null];
}

export async function exportCustomers(request: Request, initialUser: AuthenticatedUser, search: URLSearchParams) {
  requireRole(initialUser, "admin");
  return inTransaction(async client => {
    const user = await revalidateStaffOperation(client, request, initialUser, "crm");
    requireRole(user, "admin");
    const { rows } = await client.query<Record<typeof customerTransferColumns[number], string>>(
      `SELECT ${customerTransferColumns.join(",")} FROM customers WHERE ${directoryScope} ORDER BY code LIMIT 1001`,
      directoryFilters(user.organizationId, search),
    );
    if (rows.length > 1000) {
      throw new HttpError(400, "CUSTOMER_EXPORT_LIMIT", "Narrow the search to export up to 1,000 customers.");
    }
    await audit(client, user, "customer.directory_exported", "customer_directory", user.organizationId, { count: rows.length });
    return formatCustomerCsv(rows);
  });
}

export async function importCustomers(request: Request, initialUser: AuthenticatedUser, body: Body) {
  requireRole(initialUser, "admin");
  if (typeof body.csv !== "string" || typeof body.preview !== "boolean") {
    throw new HttpError(400, "INVALID_CUSTOMER_IMPORT", "Choose a customer CSV file and validate it before importing.");
  }
  if (Buffer.byteLength(body.csv, "utf8") > customerImportMaximumBytes) {
    throw new HttpError(413, "CUSTOMER_IMPORT_LIMIT", "Use a customer CSV file up to 24 KiB.");
  }
  const preview = body.preview;
  let input: Record<string, string>[];
  try {
    input = parseCustomerCsv(body.csv);
  } catch (error) {
    throw new HttpError(400, "INVALID_CUSTOMER_IMPORT", error instanceof Error ? error.message : "The customer file is invalid.");
  }
  const codes = new Set<string>();
  const records = input.map((entry, index) => {
    try {
      const identifier = code(entry.code);
      if (codes.has(identifier)) throw new HttpError(400, "DUPLICATE_CUSTOMER_CODE", "Each customer code must appear once.");
      codes.add(identifier);
      return { code: identifier, ...customerFields({ ...entry, status: entry.status || undefined }) };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      throw new HttpError(error.status, error.code, `Record ${index + 1}. ${error.message}`);
    }
  });
  // Lock customer codes in a consistent order when batches overlap.
  records.sort((a, b) => a.code < b.code ? -1 : 1);

  return inTransaction(async client => {
    const user = await revalidateStaffOperation(client, request, initialUser, "crm");
    requireRole(user, "admin");
    let newCustomers = 0;
    let existingCustomers = 0;
    for (const record of records) {
      if (!preview) {
        const { rows: [created] } = await client.query<{ id: string }>(
          `INSERT INTO customers (organization_id,code,company_name,legal_name,trading_name,classification,industry,website,status,notes,created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           ON CONFLICT (organization_id,code) DO NOTHING RETURNING id`,
          [user.organizationId, record.code, record.company_name, record.legal_name, record.trading_name, record.classification,
            record.industry, record.website, record.status, record.notes, user.id],
        );
        if (created) {
          await audit(client, user, "customer.created", "customer", created.id, { status: record.status, source: "csv_import" });
          newCustomers++;
          continue;
        }
      }
      const { rows: [existing] } = await client.query<Record<typeof customerTransferColumns[number], string>>(
        `SELECT ${customerTransferColumns.join(",")} FROM customers WHERE organization_id=$1 AND code=$2 FOR SHARE`,
        [user.organizationId, record.code],
      );
      if (existing && customerTransferColumns.every(column => existing[column] === record[column])) {
        existingCustomers++;
      } else if (!existing && preview) {
        newCustomers++;
      } else {
        throw new HttpError(409, "CUSTOMER_IMPORT_CONFLICT", `Customer code ${record.code} already has different data. Review that record before importing.`);
      }
    }
    return { newCustomers, existingCustomers };
  });
}

export async function createCustomer(request: Request, initialUser: AuthenticatedUser, body: Body) {
  requireOperationsRole(initialUser);
  const fields = customerFields(body);
  return inTransaction(async client => {
    const user = await revalidateStaffOperation(client, request, initialUser, "crm");
    requireOperationsRole(user);
    await activeMember(client, user, fields.owner_user_id);
    const result = await insert(client, "customers", { organization_id: user.organizationId, code: code(body.code), ...fields, created_by: user.id });
    const id = result.rows[0].id;
    await audit(client, user, "customer.created", "customer", id, { status: fields.status });
    return { id };
  });
}

function normalizeProjectedDates(rows: Record<string, unknown>[], ...fields: string[]) {
  // Preserve the timestamp representation previously returned by pg's column parsers.
  for (const row of rows) for (const field of fields) {
    if (typeof row[field] === "string") row[field] = new Date(row[field]).toISOString();
  }
}

export async function getCustomer(user: AuthenticatedUser, id: string, query: URLSearchParams) {
  requireOperationsRole(user);
  return inTransaction(async client => {
    const record = await customer(client, user, id);
    if (query.has("quote") || query.has("revision")) {
      const quoteId = requireUuid(query.get("quote"), "Quote");
      return getCustomerQuoteRevision(client,user.organizationId,id,quoteId,Number(query.get("revision")));
    }
    const scope = [user.organizationId, id];
    const modules = licensed() ? (await requireValidatedOrganizationLicense(client, user.organizationId)).claims.modules : null;
    const fieldServiceAllowed = !modules || modules.includes("field_service");
    const quotes = await listCustomerQuotes(client,user.organizationId,id,fieldServiceAllowed);
    const portalAccounts = await listPortalAccounts(client,user,id);
    const projectsAllowed = !modules || modules.includes("projects");
    const equipmentAllowed = !modules || modules.includes("equipment");
    const canLinkProjects = user.role === "admin" && projectsAllowed;
    const canLinkEquipment = user.role === "admin" && equipmentAllowed;
    const canCreateQuoteService = record.status === "active" && canLinkEquipment && fieldServiceAllowed;
    // Each section keeps its own limit and sends a single bounded result.
    // Opportunity values stay decimal strings when projected to JSON.
    const { rows: [sections] } = await client.query({
      name: process.env.DATABASE_PREPARE_READS==="true" ? "cloudforge-crm-customer-sections" : undefined,
      text: `SELECT
         ARRAY(SELECT row_to_json(f) FROM (
           SELECT * FROM customer_facilities WHERE organization_id=$1 AND customer_id=$2 ORDER BY code LIMIT 200
         ) f) AS facilities,
         ARRAY(SELECT row_to_json(c) FROM (
           SELECT * FROM customer_contacts WHERE organization_id=$1 AND customer_id=$2 ORDER BY name,id LIMIT 200
         ) c) AS contacts,
         ARRAY(SELECT to_jsonb(o) || jsonb_build_object('estimated_value',o.estimated_value::text) FROM (
           SELECT * FROM customer_opportunities WHERE organization_id=$1 AND customer_id=$2 ORDER BY created_at DESC,id LIMIT 200
         ) o) AS opportunities,
         ARRAY(SELECT row_to_json(a) FROM (
           SELECT * FROM customer_activities WHERE organization_id=$1 AND customer_id=$2 ORDER BY occurred_at DESC,id LIMIT 100
         ) a) AS activities,
         ARRAY(SELECT row_to_json(h) FROM (
           SELECT action,actor_user_id,details,occurred_at FROM audit_events
           WHERE organization_id=$1 AND entity_type='customer' AND entity_id=$2 ORDER BY occurred_at DESC LIMIT 100
         ) h) AS history,
         ARRAY(SELECT row_to_json(m) FROM (
           SELECT u.id,u.display_name AS name FROM users u JOIN organization_memberships m ON m.user_id=u.id
           WHERE m.organization_id=$1 AND u.is_active ORDER BY u.display_name,u.id LIMIT 500
         ) m) AS members,
         CASE WHEN $3 THEN ARRAY(SELECT row_to_json(p) FROM (
           SELECT id,code,name,status FROM projects WHERE organization_id=$1 AND customer_id=$2 ORDER BY code LIMIT 100
         ) p) ELSE '{}'::json[] END AS projects,
         CASE WHEN $4 THEN ARRAY(SELECT row_to_json(a) FROM (
           SELECT id,asset_tag AS code,name,status,customer_facility_id FROM engineering_assets
            WHERE organization_id=$1 AND customer_id=$2 ORDER BY asset_tag LIMIT 100
         ) a) ELSE '{}'::json[] END AS equipment,
         CASE WHEN $4 THEN ARRAY(SELECT row_to_json(m) FROM (
           SELECT m.id,m.title,m.status,a.asset_tag AS equipment FROM maintenance_work_orders m
            JOIN engineering_assets a ON a.id=m.asset_id AND a.organization_id=m.organization_id
            WHERE a.organization_id=$1 AND a.customer_id=$2 ORDER BY m.created_at DESC,m.id LIMIT 100
         ) m) ELSE '{}'::json[] END AS maintenance,
         CASE WHEN $5 THEN ARRAY(SELECT row_to_json(j) FROM (
           SELECT j.id,j.title,j.status,a.asset_tag AS equipment FROM field_service_jobs j
            JOIN engineering_assets a ON a.id=j.asset_id AND a.organization_id=j.organization_id
            WHERE a.organization_id=$1 AND a.customer_id=$2 ORDER BY j.created_at DESC,j.id LIMIT 100
         ) j) ELSE '{}'::json[] END AS service,
         CASE WHEN $6 THEN ARRAY(SELECT row_to_json(p) FROM (
           SELECT id,code,name FROM projects WHERE organization_id=$1 AND customer_id IS NULL ORDER BY code LIMIT 200
         ) p) ELSE '{}'::json[] END AS "unlinkedProjects",
         CASE WHEN $7 THEN ARRAY(SELECT row_to_json(a) FROM (
           SELECT a.id,a.asset_tag AS code,a.name FROM engineering_assets a
            LEFT JOIN projects p ON p.id=a.project_id AND p.organization_id=a.organization_id
            WHERE a.organization_id=$1 AND a.customer_id IS NULL AND (p.customer_id IS NULL OR p.customer_id=$2)
            ORDER BY a.asset_tag LIMIT 200
         ) a) ELSE '{}'::json[] END AS "unlinkedEquipment"`,
      values: [...scope, projectsAllowed, equipmentAllowed, fieldServiceAllowed, canLinkProjects, canLinkEquipment],
    });
    normalizeProjectedDates(sections.facilities, "archived_at");
    normalizeProjectedDates(sections.contacts, "archived_at");
    normalizeProjectedDates(sections.opportunities, "created_at", "updated_at", "expected_close", "follow_up");
    normalizeProjectedDates(sections.activities, "occurred_at");
    normalizeProjectedDates(sections.history, "occurred_at");
    return { customer: record, ...sections, quotes, portalAccounts, canLinkProjects, canLinkEquipment, canCreateQuoteService, actorId: user.id };
  });
}

const children = {
  facility: "customer_facilities", contact: "customer_contacts", opportunity: "customer_opportunities",
} as const;
type Child = keyof typeof children;

function facilityFields(body: Body) {
  return {
    name: name(body.name, "Facility name"), address_kind: choice(body.address_kind ?? "service", ["service", "billing", "shipping"], "address type"),
    street: optionalText(body.street, "Street address", 300), city: optionalText(body.city, "City", 120),
    region: optionalText(body.region, "Region", 120), postal_code: optionalText(body.postal_code, "Postal code", 25),
    country: optionalText(body.country, "Country", 100), operating_hours: optionalText(body.operating_hours, "Operating hours", 300),
    access_requirements: optionalText(body.access_requirements, "Site access requirements", 1800),
    safety_requirements: optionalText(body.safety_requirements, "Site safety requirements", 1800),
  };
}

async function verifyFacility(client: PoolClient, user: AuthenticatedUser, customerId: string, facilityId: string | null) {
  if (!facilityId) return;
  const facility = await client.query("SELECT 1 FROM customer_facilities WHERE organization_id=$1 AND customer_id=$2 AND id=$3 AND archived_at IS NULL", [user.organizationId, customerId, facilityId]);
  if (!facility.rowCount) throw new HttpError(404, "FACILITY_NOT_FOUND", "Active facility not found for this customer.");
}

async function contactFields(client: PoolClient, user: AuthenticatedUser, customerId: string, body: Body) {
  const facilityId = optionalId(body.facility_id, "Facility");
  await verifyFacility(client, user, customerId, facilityId);
  return {
    name: name(body.name, "Contact name"), facility_id: facilityId,
    job_title: optionalText(body.job_title, "Job title", 120),
    contact_role: choice(body.contact_role ?? "general", ["primary", "technical", "purchasing", "billing", "general"], "contact role"),
    email: email(body.email), phone: optionalText(body.phone, "Phone", 60), preferences: optionalText(body.preferences, "Communication preferences", 500),
  };
}

async function opportunityFields(client: PoolClient, user: AuthenticatedUser, body: Body) {
  const stage = choice(body.stage ?? "lead", stages, "sales stage");
  const currency = shortText(body.currency, "Currency", 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, "INVALID_CURRENCY", "Use a three-letter currency code.");
  const lossReason = stage === "lost" ? name(body.loss_reason, "Loss reason", 500) : "";
  const assignee = optionalId(body.assigned_to, "Sales representative");
  await activeMember(client, user, assignee);
  return {
    title: name(body.title, "Opportunity title", 200), stage, estimated_value: amount(body.estimated_value), currency,
    expected_close: parseDate(body.expected_close, "Expected close"), follow_up: parseDate(body.follow_up, "Follow-up date"),
    loss_reason: lossReason, assigned_to: assignee,
  };
}

async function changeChild(client: PoolClient, user: AuthenticatedUser, record: Awaited<ReturnType<typeof customer>>, kind: Child, body: Body) {
  const table = children[kind];
  const id = optionalId(body.id, "Record");
  const scope = { organization_id: user.organizationId, customer_id: record.id };
  const prior = id ? (await client.query<{ version: number; archived_at?: string; stage?: string }>(
    `SELECT * FROM ${table} WHERE organization_id=$1 AND customer_id=$2 AND id=$3 FOR UPDATE`, [scope.organization_id, scope.customer_id, id],
  )).rows[0] : undefined;
  if (id && !prior) throw new HttpError(404, "CUSTOMER_RECORD_NOT_FOUND", "Record not found for this customer.");
  if (prior) ensureVersion(prior.version, body.version);
  if (prior?.archived_at) throw new HttpError(409, "CUSTOMER_RECORD_ARCHIVED", "The record has been archived.");
  if (body.archive === true) {
    requireRole(user, "admin");
    if (!id || !prior || kind === "opportunity") throw new HttpError(400, "INVALID_ARCHIVAL", "Select a current facility or contact to archive.");
    await client.query(`UPDATE ${table} SET archived_at=now(),version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3`, [scope.organization_id, scope.customer_id, id]);
    await audit(client, user, `customer.${kind}.archived`, "customer", record.id, { recordId: id });
    return { id };
  }
  const input = kind === "facility" ? facilityFields(body) : kind === "contact" ? await contactFields(client, user, record.id, body) : await opportunityFields(client, user, body);
  const stage = "stage" in input ? input.stage : undefined;
  if (prior?.stage && (prior.stage === "won" || prior.stage === "lost") && stage !== prior.stage) throw new HttpError(409, "OPPORTUNITY_CLOSED", "A closed opportunity cannot change stage.");
  if (stage === "won" && record.status !== "active" && record.status !== "prospective") throw new HttpError(409, "CUSTOMER_NOT_ACTIVE", "Reactivate the account before closing an opportunity as won.");
  let savedId = id;
  if (id && prior) {
    await update(client, table, { ...scope, id }, { ...input, version: prior.version + 1, ...(kind === "opportunity" ? { updated_at: new Date().toISOString() } : {}) });
  } else {
    const result = await insert(client, table, { ...scope, ...input, ...(kind === "facility" ? { code: code(body.code) } : {}), ...(kind === "opportunity" ? { created_by: user.id } : {}) });
    savedId = result.rows[0].id;
  }
  if (stage === "won" && record.status === "prospective") {
    await client.query("UPDATE customers SET status='active',version=version+1,updated_at=now() WHERE organization_id=$1 AND id=$2", [scope.organization_id, scope.customer_id]);
    await audit(client, user, "customer.converted", "customer", record.id, { opportunityId: savedId });
  }
  await audit(client, user, `customer.${kind}.${id ? "updated" : "created"}`, "customer", record.id, { recordId: savedId, ...(stage ? { stage, previousStage: prior?.stage } : {}) });
  return { id: savedId };
}

async function addActivity(client: PoolClient, user: AuthenticatedUser, customerId: string, body: Body) {
  const contactId = optionalId(body.contact_id, "Contact");
  const opportunityId = optionalId(body.opportunity_id, "Opportunity");
  for (const [table, id] of [["customer_contacts", contactId], ["customer_opportunities", opportunityId]] as const) {
    if (id && !(await client.query(`SELECT 1 FROM ${table} WHERE organization_id=$1 AND customer_id=$2 AND id=$3`, [user.organizationId, customerId, id])).rowCount) {
      throw new HttpError(404, "CUSTOMER_RECORD_NOT_FOUND", "The selected activity reference does not belong to the customer.");
    }
  }
  const kind = choice(body.kind, ["note", "meeting", "call", "email", "inquiry", "service_request", "follow_up"], "activity type");
  const row = await insert(client, "customer_activities", { organization_id: user.organizationId, customer_id: customerId,
    contact_id: contactId, opportunity_id: opportunityId, kind, summary: name(body.summary, "Activity summary", 2000), created_by: user.id });
  await audit(client, user, "customer.activity.created", "customer", customerId, { activityId: row.rows[0].id, kind });
  return { id: row.rows[0].id };
}

async function linkRecord(client: PoolClient, user: AuthenticatedUser, customerId: string, body: Body) {
  requireRole(user, "admin");
  const resource = choice(body.resource, ["project", "equipment"], "record type");
  if (licensed()) await requireLicensedModule(client, user.organizationId, resource === "project" ? "projects" : "equipment");
  const id = requireUuid(body.id, "Record");
  const scope = [user.organizationId, id, customerId];
  if (resource === "project") {
    await client.query("SELECT id FROM projects WHERE organization_id=$1 AND id=$2 FOR UPDATE", scope.slice(0, 2));
    const linked = await client.query(
      `UPDATE projects SET customer_id=$3 WHERE organization_id=$1 AND id=$2 AND (customer_id IS NULL OR customer_id=$3)
       AND NOT EXISTS (SELECT 1 FROM engineering_assets a WHERE a.organization_id=$1 AND a.project_id=$2 AND a.customer_id<>$3)`, scope,
    );
    if (!linked.rowCount) throw new HttpError(409, "CUSTOMER_ASSOCIATION_UNAVAILABLE", "This project cannot be linked to this customer.");
  } else {
    const facilityId = optionalId(body.facility_id, "Facility");
    await verifyFacility(client, user, customerId, facilityId);
    await client.query("SELECT id FROM engineering_assets WHERE organization_id=$1 AND id=$2 FOR UPDATE", scope.slice(0, 2));
    // Serialize changes against assignment of the asset's existing project to a customer.
    const project = await client.query<{ customer_id: string | null }>(
      `SELECT p.customer_id FROM engineering_assets a JOIN projects p ON p.organization_id=a.organization_id AND p.id=a.project_id
        WHERE a.organization_id=$1 AND a.id=$2 FOR UPDATE OF p`, scope.slice(0, 2),
    );
    if (project.rows[0]?.customer_id && project.rows[0].customer_id !== customerId) throw new HttpError(409, "CUSTOMER_ASSOCIATION_UNAVAILABLE", "This equipment belongs to another customer's project.");
    const linked = await client.query(
      "UPDATE engineering_assets SET customer_id=$3,customer_facility_id=$4 WHERE organization_id=$1 AND id=$2 AND (customer_id IS NULL OR customer_id=$3)", [...scope, facilityId],
    );
    if (!linked.rowCount) throw new HttpError(409, "CUSTOMER_ASSOCIATION_UNAVAILABLE", "This equipment cannot be linked to this customer.");
  }
  await audit(client, user, "customer.record.linked", "customer", customerId, { resource, recordId: id });
  return { id };
}

export async function changeCustomer(request: Request, initialUser: AuthenticatedUser, id: string, body: Body) {
  requireOperationsRole(initialUser);
  return inTransaction(async client => {
    const user = await revalidateStaffOperation(client, request, initialUser, "crm");
    requireOperationsRole(user);
    const record = await customer(client, user, id, true);
    if (record.status === "archived") throw new HttpError(409, "CUSTOMER_ARCHIVED", "This customer is archived.");
    switch (body.action) {
      case "update": {
        ensureVersion(record.version, body.version);
        const fields = customerFields(body);
        await activeMember(client, user, fields.owner_user_id);
        await update(client, "customers", { organization_id: user.organizationId, id }, {
          ...fields, version: record.version + 1, updated_at: new Date().toISOString(),
        });
        if (record.status === "active" && fields.status !== "active") {
          await endCustomerPortalSessions(client,user.organizationId,id);
        }
        await audit(client, user, "customer.updated", "customer", id, { status: fields.status, previousStatus: record.status });
        return { id };
      }
      case "archive":
        requireRole(user, "admin");
        ensureVersion(record.version, body.version);
        await client.query("UPDATE customers SET status='archived',updated_at=now(),version=version+1 WHERE organization_id=$1 AND id=$2", [user.organizationId, id]);
        await endCustomerPortalSessions(client,user.organizationId,id);
        await audit(client, user, "customer.archived", "customer", id, { previousStatus: record.status });
        return { id };
      case "facility":
      case "contact":
      case "opportunity":
        return changeChild(client, user, record, body.action, body);
      case "activity":
        return addActivity(client, user, id, body);
      case "quote":
        return changeCustomerQuote(client,user,record,body);
      case "portal_access":
        return setPortalAccountAccess(client,user,id,body);
      case "link":
        return linkRecord(client, user, id, body);
      default:
        throw new HttpError(400, "INVALID_CUSTOMER_ACTION", "Choose a supported customer action.");
    }
  });
}
