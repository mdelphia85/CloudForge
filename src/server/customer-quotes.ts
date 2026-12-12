import "server-only";
import type { PoolClient } from "pg";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { HttpError } from "@/server/errors";
import { requireLicensedModule } from "@/server/license-entitlements";
import { audit, optionalText, parseDate, requireUuid, shortText } from "@/server/phase4/shared";

type Customer = { id: string; status: string; company_name: string };
type Quote = {
  status: string;
  current_revision: number;
  portal_revision: number | null;
  project_id: string | null;
  service_asset_id: string | null;
  service_job_id: string | null;
  title: string;
  portal_terms: string | null;
  expired: boolean;
  created_by: string;
};
type Body = Record<string, unknown>;

function identifier(value: unknown, label: string) {
  const code = shortText(value, label, 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(code)) {
    throw new HttpError(400, "INVALID_CODE", "Use 2 to 40 letters, numbers, dots, hyphens or underscores.");
  }
  return code;
}

function decimal(value: unknown, expression: RegExp, label: string) {
  if (typeof value !== "string" || !expression.test(value)) {
    throw new HttpError(400, "INVALID_QUOTE_AMOUNT", `Enter a valid ${label}.`);
  }
  return value;
}

async function saveRevision(client: PoolClient, user: AuthenticatedUser, customer: Customer, quoteId: string, revision: number, body: Body) {
  const title = shortText(body.title, "Quote title", 200);
  const notes = optionalText(body.notes, "Quote terms", 4000);
  const portalTerms = optionalText(body.portal_terms,"Customer-facing quote terms",4000) || null;
  if (portalTerms !== null && portalTerms.length < 2) {
    throw new HttpError(400,"INVALID_FIELD","Customer-facing quote terms must be at least two characters.");
  }
  const currency = shortText(body.currency, "Currency", 3).toUpperCase();
  const validity = parseDate(body.valid_until, "Valid through");
  if (!/^[A-Z]{3}$/.test(currency) || !validity) throw new HttpError(400, "INVALID_QUOTE", "Provide a currency code and a validity date.");
  if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 100) {
    throw new HttpError(400, "INVALID_QUOTE_LINES", "Enter between 1 and 100 quote lines.");
  }
  const lines = body.lines.map((line: unknown, index) => {
    if (!line || typeof line !== "object" || Array.isArray(line)) throw new HttpError(400, "INVALID_QUOTE_LINE", "Enter a valid quote line.");
    const input = line as Body;
    const quantity = decimal(input.quantity, /^\d{1,10}(?:\.\d{1,3})?$/, "quantity");
    const unitPrice = decimal(input.unit_price, /^\d{1,12}(?:\.\d{1,2})?$/, "unit price");
    const discount = decimal(input.discount_percent ?? "0", /^\d{1,3}(?:\.\d{1,2})?$/, "discount percentage");
    if (Number(quantity) <= 0 || Number(discount) > 100) throw new HttpError(400, "INVALID_QUOTE_AMOUNT", "Quantity must be positive and discount must be 0 to 100 percent.");
    return { position: index + 1, description: shortText(input.description, "Line description", 250), quantity, unit_price: unitPrice, discount_percent: discount };
  });
  const keys = [user.organizationId, customer.id, quoteId, revision];
  await client.query(
    `INSERT INTO customer_quote_revisions(organization_id,customer_id,quote_id,revision,title,status_notes,currency,valid_until,created_by,portal_terms)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [...keys,title,notes,currency,validity,user.id,portalTerms],
  );
  await client.query(
    `INSERT INTO customer_quote_lines(organization_id,customer_id,quote_id,revision,position,description,quantity,unit_price,discount_percent)
      SELECT $1,$2,$3,$4,line.position,line.description,line.quantity,line.unit_price,line.discount_percent
        FROM jsonb_to_recordset($5) AS line(position integer,description text,quantity numeric,unit_price numeric,discount_percent numeric)`,
    [...keys,JSON.stringify(lines)],
  );
  await audit(client,user,"customer.quote.revised","customer",customer.id,{ quoteId, revision, lineCount: lines.length });
}

export async function listCustomerQuotes(client: PoolClient, organization: string, customer: string, includeService: boolean) {
  const scope = [organization,customer];
  const quotes = await client.query(
    `SELECT id,quote_number,opportunity_id,project_id,CASE WHEN $3 THEN service_job_id END AS service_job_id,
       current_revision,portal_revision,status,decision_reference,
       EXISTS (SELECT 1 FROM customer_quote_publications p WHERE
         (p.organization_id,p.customer_id,p.quote_id,p.revision)=(q.organization_id,q.customer_id,q.id,q.current_revision)) AS was_shared
       FROM customer_quotes q WHERE organization_id=$1 AND customer_id=$2 ORDER BY created_at DESC,id LIMIT 50`, [...scope,includeService],
  );
  if (!quotes.rows.length) return [];
  const revisions = await client.query(
    `SELECT r.quote_id,r.revision,r.title,r.status_notes,r.portal_terms,r.currency,r.valid_until::text,r.created_by,
       (r.valid_until < (now() AT TIME ZONE 'UTC')::date) AS expired,
       sum(l.line_total)::text AS total,
       CASE WHEN r.revision=q.current_revision THEN jsonb_agg(jsonb_build_object('position',l.position,'description',l.description,'quantity',l.quantity::text,
         'unit_price',l.unit_price::text,'discount_percent',l.discount_percent::text,'line_total',l.line_total::text) ORDER BY l.position) ELSE NULL END AS lines
       FROM customer_quote_revisions r JOIN customer_quote_lines l USING (organization_id,customer_id,quote_id,revision)
       JOIN customer_quotes q ON q.organization_id=r.organization_id AND q.customer_id=r.customer_id AND q.id=r.quote_id
       WHERE r.organization_id=$1 AND r.customer_id=$2 AND r.quote_id=ANY($3)
       GROUP BY r.organization_id,r.customer_id,r.quote_id,r.revision,q.current_revision ORDER BY r.revision DESC`,
    [...scope,quotes.rows.map(row => row.id)],
  );
  return quotes.rows.map(quote => ({ ...quote, revisions: revisions.rows.filter(revision => revision.quote_id === quote.id) }));
}

export async function getCustomerQuoteRevision(client: PoolClient, organizationId: string, customerId: string, quoteId: string, revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 1 || revision > 20) throw new HttpError(400,"INVALID_REVISION","Choose a valid quote revision.");
  const scope = [organizationId,customerId,quoteId,revision];
  const { rows } = await client.query(
    "SELECT quote_id,revision,title,status_notes,portal_terms,currency,valid_until::text,created_by FROM customer_quote_revisions WHERE organization_id=$1 AND customer_id=$2 AND quote_id=$3 AND revision=$4",
    scope,
  );
  if (!rows[0]) throw new HttpError(404,"QUOTE_NOT_FOUND","Quote revision not found for this customer.");
  const lines = await client.query(
    `SELECT position,description,quantity::text,unit_price::text,discount_percent::text,line_total::text
       FROM customer_quote_lines WHERE organization_id=$1 AND customer_id=$2 AND quote_id=$3 AND revision=$4 ORDER BY position`,
    scope,
  );
  return { ...rows[0], lines: lines.rows };
}

export async function changeCustomerQuote(client: PoolClient, user: AuthenticatedUser, customer: Customer, body: Body) {
  const scope = [user.organizationId, customer.id];
  const action = body.quote_action;
  if (action === "create") {
    const code = identifier(body.quote_number, "Quote number");
    const opportunity = body.opportunity_id ? requireUuid(body.opportunity_id, "Opportunity") : null;
    if (opportunity && !(await client.query("SELECT 1 FROM customer_opportunities WHERE organization_id=$1 AND customer_id=$2 AND id=$3", [...scope,opportunity])).rowCount) {
      throw new HttpError(404,"CUSTOMER_RECORD_NOT_FOUND","Opportunity not found for this customer.");
    }
    const { rows } = await client.query<{ id: string }>(
      "INSERT INTO customer_quotes(organization_id,customer_id,quote_number,opportunity_id,current_revision,status) VALUES($1,$2,$3,$4,1,'draft') RETURNING id",
      [...scope,code,opportunity],
    );
    await saveRevision(client,user,customer,rows[0].id,1,body);
    return rows[0];
  }
  const id = requireUuid(body.id, "Quote");
  const { rows } = await client.query<Quote>(
    `SELECT q.status,q.current_revision,q.portal_revision,q.project_id,q.service_asset_id,q.service_job_id,r.title,r.portal_terms,r.created_by,
       r.valid_until < (clock_timestamp() AT TIME ZONE 'UTC')::date AS expired
       FROM customer_quotes q JOIN customer_quote_revisions r
         ON r.organization_id=q.organization_id AND r.customer_id=q.customer_id AND r.quote_id=q.id AND r.revision=q.current_revision
       WHERE q.organization_id=$1 AND q.customer_id=$2 AND q.id=$3 FOR UPDATE OF q`,
    [...scope,id],
  );
  const quote = rows[0];
  if (!quote) throw new HttpError(404,"QUOTE_NOT_FOUND","Quote not found for this customer.");
  if (body.revision !== quote.current_revision) throw new HttpError(409,"QUOTE_CONFLICT","Load the current quote revision before making changes.");
  if (action === "revise") {
    if (quote.status === "accepted") throw new HttpError(409,"QUOTE_ACCEPTED","An accepted quote is fixed. Create a separate quote for new work.");
    if (quote.current_revision >= 20) throw new HttpError(409,"QUOTE_REVISION_LIMIT","This quote has reached 20 revisions. Create a separate quote for further changes.");
    const next = quote.current_revision + 1;
    await saveRevision(client,user,customer,id,next,body);
    await client.query(
      "UPDATE customer_quotes SET current_revision=$4,portal_revision=NULL,status='draft',decision_reference='' WHERE organization_id=$1 AND customer_id=$2 AND id=$3",
      [...scope,id,next],
    );
    return { id };
  }
  requireRole(user,"admin");
  if (action === "publish_portal" || action === "withdraw_portal") {
    const publicationScope = [...scope,id,quote.current_revision];
    const publication = await client.query(
      `SELECT 1 FROM customer_quote_publications
       WHERE organization_id=$1 AND customer_id=$2 AND quote_id=$3 AND revision=$4`,publicationScope,
    );
    if (action === "publish_portal") {
      if (publication.rowCount) {
        if (quote.portal_revision === quote.current_revision) return { id };
        throw new HttpError(409,"QUOTE_PUBLICATION_CONFLICT","Create and approve a new revision to share a withdrawn quote.");
      }
      if (customer.status !== "active" || quote.status !== "approved" || quote.expired) {
        throw new HttpError(409,"QUOTE_UNAVAILABLE","Share a current approved quote within its validity period for an active customer.");
      }
      if (!quote.portal_terms) throw new HttpError(409,"QUOTE_PORTAL_TERMS_REQUIRED","Create an approved revision with customer-facing terms before sharing.");
      await client.query(
        `INSERT INTO customer_quote_publications(organization_id,customer_id,quote_id,revision,published_by)
         VALUES ($1,$2,$3,$4,$5)`,[...publicationScope,user.id],
      );
      await client.query(
        `UPDATE customer_quotes SET portal_revision=$4 WHERE organization_id=$1 AND customer_id=$2 AND id=$3`,publicationScope,
      );
    } else {
      if (!publication.rowCount) throw new HttpError(409,"QUOTE_NOT_PUBLISHED","This revision has not been shared.");
      if (!quote.portal_revision) return { id };
      await client.query(
        `UPDATE customer_quotes SET portal_revision=NULL WHERE organization_id=$1 AND customer_id=$2 AND id=$3`,[...scope,id],
      );
    }
    await audit(client,user,action === "publish_portal" ? "customer.quote.published" : "customer.quote.withdrawn",
      "customer",customer.id,{ quoteId:id,revision:quote.current_revision });
    return { id };
  }
  if (action === "convert_service") {
    if (quote.status !== "accepted") throw new HttpError(409,"QUOTE_NOT_ACCEPTED","Record the customer's acceptance before creating a field service job.");
    if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
      await requireLicensedModule(client,user.organizationId,"field_service");
      await requireLicensedModule(client,user.organizationId,"equipment");
    }
    const assetId = requireUuid(body.asset_id, "Equipment").toLowerCase();
    if (quote.service_job_id) {
      if (assetId !== quote.service_asset_id) throw new HttpError(409,"QUOTE_SERVICE_CONFLICT","This quote already created a field service job for different equipment.");
      return { id, serviceJobId: quote.service_job_id };
    }
    if (customer.status !== "active") throw new HttpError(409,"CUSTOMER_NOT_ACTIVE","Activate this customer before creating a field service job.");
    const asset = await client.query<{ project_id: string | null }>(
      `SELECT project_id FROM engineering_assets WHERE organization_id=$1 AND customer_id=$2 AND id=$3 AND status<>'retired' FOR SHARE`,
      [...scope,assetId],
    );
    if (!asset.rowCount) throw new HttpError(404,"CUSTOMER_EQUIPMENT_NOT_FOUND","Serviceable equipment was not found for this customer.");
    const job = await client.query<{ id: string }>(
      `INSERT INTO field_service_jobs(organization_id,project_id,asset_id,title,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id`,
      [user.organizationId,asset.rows[0].project_id,assetId,quote.title,user.id],
    );
    const serviceJobId = job.rows[0].id;
    await client.query("UPDATE customer_quotes SET service_asset_id=$4,service_job_id=$5 WHERE organization_id=$1 AND customer_id=$2 AND id=$3",[...scope,id,assetId,serviceJobId]);
    await audit(client,user,"field service job.created","field_service_jobs",serviceJobId,{quoteId:id,assetId});
    await audit(client,user,"customer.quote.converted_to_service","customer",customer.id,{quoteId:id,serviceJobId});
    return { id, serviceJobId };
  }
  if (action === "convert") {
    if (quote.status !== "accepted") throw new HttpError(409,"QUOTE_NOT_ACCEPTED","Record the customer's acceptance before creating a project.");
    if (quote.project_id) return { id, projectId: quote.project_id };
    if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
      await requireLicensedModule(client,user.organizationId,"projects");
    }
    const code = identifier(body.project_code,"Project code");
    const name = shortText(body.project_name,"Project name",200);
    const created = await client.query<{ id: string }>(
      "INSERT INTO projects(organization_id,customer_id,code,name,customer,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
      [...scope,code,name,customer.company_name,user.id],
    );
    const projectId = created.rows[0].id;
    await client.query("UPDATE customer_quotes SET project_id=$4 WHERE organization_id=$1 AND customer_id=$2 AND id=$3",[...scope,id,projectId]);
    await audit(client,user,"project.created","project",projectId,{quoteId:id});
    await audit(client,user,"customer.quote.converted","customer",customer.id,{quoteId:id,projectId});
    return { id, projectId };
  }
  let status: string;
  let reference = "";
  if (action === "approve") {
    if (quote.status !== "draft" || quote.expired) throw new HttpError(409,"QUOTE_UNAVAILABLE","Approve a current draft within its validity period.");
    if (quote.created_by === user.id) throw new HttpError(403,"INDEPENDENT_APPROVAL_REQUIRED","A different administrator must approve this revision.");
    status = "approved";
  } else if (action === "accept" || action === "reject") {
    if (quote.status !== "approved" || quote.expired) throw new HttpError(409,"QUOTE_UNAVAILABLE","Record a customer decision on an approved, valid quote.");
    reference = shortText(body.decision_reference,"Recorded customer decision reference",500);
    status = action === "accept" ? "accepted" : "rejected";
  } else {
    throw new HttpError(400,"INVALID_QUOTE_ACTION","Choose a supported quote action.");
  }
  await client.query(
    "UPDATE customer_quotes SET status=$4,decision_reference=$5 WHERE organization_id=$1 AND customer_id=$2 AND id=$3", [...scope,id,status,reference],
  );
  await audit(client,user,`customer.quote.${status}`,"customer",customer.id,{quoteId:id,revision:quote.current_revision});
  return { id };
}
