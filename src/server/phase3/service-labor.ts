import "server-only";
import { createHash } from "node:crypto";
import type { AuthenticatedUser } from "@/server/auth";
import { normalizeOperationDecimal } from "@/lib/browser-operation-replay";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { audit, idempotencyKey, parseDate, requireUuid, shortText } from "@/server/phase4/shared";
import { requireServiceAccess } from "./field-service";

type LaborEntry = { id:string };
const pageSize=50;

export async function listServiceLabor(jobId:string,user:AuthenticatedUser,after:string|null) {
  const cursor=after===null ? null : requireUuid(after,"Labor page");
  return inTransaction(async client=>{
    await requireServiceAccess(client,jobId,user,"share");
    const showCosts=user.role!=="viewer";
    const scope=[user.organizationId,jobId,showCosts?null:user.id];
    const {rows}=await client.query<LaborEntry>(
      `WITH visible AS (
         SELECT * FROM field_service_labor_events
         WHERE organization_id=$1 AND service_job_id=$2 AND ($3::uuid IS NULL OR technician_id=$3)
       )
       SELECT e.id,e.worked_on::text AS "workedOn",e.minutes,e.description,e.reverses_id AS "reversesId",
         EXISTS (SELECT 1 FROM visible reversal WHERE reversal.reverses_id=e.id) AS "isReversed",
         CASE WHEN $6 THEN e.hourly_rate::text END AS "hourlyRate",CASE WHEN $6 THEN e.currency END AS currency,
         CASE WHEN $6 THEN e.amount::text END AS amount,u.display_name AS technician
       FROM visible e JOIN users u ON u.id=e.technician_id
       WHERE $4::uuid IS NULL OR (e.created_at,e.id)<(SELECT created_at,id FROM visible WHERE id=$4)
       ORDER BY e.created_at DESC,e.id DESC LIMIT $5`,[...scope,cursor,pageSize+1,showCosts],
    );
    const {rows:[time]}=await client.query<{ minutes:string }>(
      `SELECT COALESCE(sum(CASE WHEN reverses_id IS NULL THEN minutes ELSE -minutes END),0)::text AS minutes
       FROM field_service_labor_events
       WHERE organization_id=$1 AND service_job_id=$2 AND ($3::uuid IS NULL OR technician_id=$3)`,scope,
    );
    const totals=showCosts ? (await client.query(
      `SELECT currency,sum(CASE WHEN reverses_id IS NULL THEN amount ELSE -amount END)::text AS amount,
        sum(CASE WHEN reverses_id IS NULL THEN minutes ELSE -minutes END)::text AS minutes
       FROM field_service_labor_events WHERE organization_id=$1 AND service_job_id=$2
       GROUP BY currency ORDER BY currency NULLS LAST`,scope.slice(0,2),
    )).rows : [];
    const entries=rows.slice(0,pageSize);
    return {entries,next:rows.length>pageSize?entries[pageSize-1].id:null,minutes:time.minutes,totals,showCosts};
  });
}

function supplied(value:unknown) {
  return value!==undefined && value!==null && value!=="";
}

function laborRate(body:Record<string,unknown>) {
  const hourlyRate=body.hourlyRate;
  const currency=body.currency;
  if (!supplied(hourlyRate) && !supplied(currency)) return {hourlyRate:null,currency:null};
  if (typeof hourlyRate!=="string" || !/^\d{1,10}(\.\d{1,4})?$/.test(hourlyRate) ||
      typeof currency!=="string" || !/^[A-Z]{3}$/.test(currency.trim().toUpperCase())) {
    throw new HttpError(400,"INVALID_LABOR_RATE","Enter an hourly rate with up to four decimal places and a three-letter currency code.");
  }
  return {hourlyRate:normalizeOperationDecimal(hourlyRate,4),currency:currency.trim().toUpperCase()};
}

export async function recordServiceLabor(jobId:string,user:AuthenticatedUser,body:Record<string,unknown>) {
  const key=idempotencyKey(body.idempotencyKey);
  const description=shortText(body.description,"Labor description",500);
  if (body.action!=="record" && body.action!=="reverse") {
    throw new HttpError(400,"INVALID_LABOR_ACTION","Choose to record or reverse labor.");
  }
  if (user.role==="viewer" && (body.action==="reverse" || [body.technicianId,body.hourlyRate,body.currency].some(supplied))) {
    throw new HttpError(403,"FORBIDDEN","The assigned technician can record their own time. Staff manage labor costs and corrections.");
  }
  const reversesId=body.action==="reverse" ? requireUuid(body.reversesId,"Labor entry").toLowerCase() : null;
  const technicianId=supplied(body.technicianId) ? requireUuid(body.technicianId,"Technician").toLowerCase() : user.id;
  const workedOn=reversesId ? null : parseDate(body.workedOn,"Date worked");
  const minutes=typeof body.minutes==="string" && /^\d{1,4}$/.test(body.minutes) ? Number(body.minutes) : body.minutes;
  const rates=reversesId ? {hourlyRate:null,currency:null} : laborRate(body);
  if (!reversesId && (!workedOn || typeof minutes!=="number" || !Number.isInteger(minutes) || minutes<1 || minutes>1440)) {
    throw new HttpError(400,"INVALID_LABOR","Provide the date worked and between 1 and 1,440 whole minutes.");
  }
  const keyInputs=reversesId ? ["reverse",reversesId,description] : ["record",technicianId,workedOn,minutes,rates.hourlyRate,rates.currency,description];
  const digest=createHash("sha256").update(JSON.stringify([user.id,...keyInputs])).digest("hex");
  const scope=[user.organizationId,jobId];
  return inTransaction(async client=>{
    const job=await requireServiceAccess(client,jobId,user,"update");
    const {rows:[prior]}=await client.query<{id:string;request_sha256:string}>(
      `SELECT id,request_sha256 FROM field_service_labor_events WHERE organization_id=$1 AND service_job_id=$2 AND idempotency_key=$3`,
      [...scope,key],
    );
    if (prior) {
      if (prior.request_sha256!==digest) throw new HttpError(409,"KEY_REUSED","The request key was already used for different labor details.");
      return {id:prior.id,replayed:true};
    }
    if (job.status!=="in_progress" && !(job.status==="completed" && user.role!=="viewer")) {
      throw new HttpError(409,"LABOR_UNAVAILABLE","Record labor on work in progress. Authorized staff can reconcile completed work.");
    }
    let id:string;
    if (reversesId) {
      const {rows:[reversed]}=await client.query<LaborEntry>(
        `INSERT INTO field_service_labor_events(organization_id,service_job_id,technician_id,actor_id,worked_on,minutes,
           hourly_rate,currency,description,reverses_id,idempotency_key,request_sha256)
         SELECT organization_id,service_job_id,technician_id,$4,worked_on,minutes,hourly_rate,currency,$5,id,$6,$7
         FROM field_service_labor_events WHERE organization_id=$1 AND service_job_id=$2 AND id=$3 AND reverses_id IS NULL
         ON CONFLICT (organization_id,service_job_id,reverses_id) DO NOTHING RETURNING id`,
        [...scope,reversesId,user.id,description,key,digest],
      );
      if (!reversed) throw new HttpError(409,"LABOR_REVERSAL_UNAVAILABLE","Choose an original entry that has not already been reversed.");
      id=reversed.id;
    } else {
      const technician=await client.query(
        `SELECT u.id FROM users u JOIN organization_memberships m ON m.user_id=u.id
         WHERE m.organization_id=$1 AND u.id=$2 AND u.is_active AND u.account_kind='staff' FOR SHARE OF u,m`,
        [user.organizationId,technicianId],
      );
      if (!technician.rowCount) throw new HttpError(404,"TECHNICIAN_NOT_FOUND","Choose an active staff member for this organization.");
      const {rows:[logged]}=await client.query<LaborEntry>(
        `INSERT INTO field_service_labor_events(organization_id,service_job_id,technician_id,actor_id,worked_on,minutes,
           hourly_rate,currency,description,idempotency_key,request_sha256)
         SELECT $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::date,$6::integer,$7::numeric,$8,$9,$10,$11
         WHERE $5::date<=(clock_timestamp() AT TIME ZONE 'UTC')::date RETURNING id`,
        [...scope,technicianId,user.id,workedOn,minutes,rates.hourlyRate,rates.currency,description,key,digest],
      );
      if (!logged) throw new HttpError(400,"INVALID_LABOR_DATE","Use a work date no later than today in UTC.");
      id=logged.id;
    }
    await audit(client,user,reversesId ? "field_service.labor.reversed" : "field_service.labor.recorded","field_service_job",jobId,
      {laborId:id,reversesId});
    return {id,replayed:false};
  });
}
