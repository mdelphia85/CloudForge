import { licenseEnforced, withOrganizationRoute } from "@/server/tenant-context";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getAuthenticatedUser, requireRole, requireUser, type AuthenticatedUser } from "@/server/auth";
import { getPool, inTransaction } from "@/server/db";
import { errorResponse, HttpError, requireSameOrigin } from "@/server/errors";
import { audit, operationsError, requireUuid } from "@/server/operations";
import { scanEngineeringFile,validateEngineeringFileIntegrity } from "@/server/engineering-file-security";
import { requireLicensedModule } from "@/server/license-entitlements";
type Context={params:Promise<{id:string}>};
type Revision = {
  document_id:string; file_name:string; sha256:string; kind:string;
  project_id:string|null; asset_id:string|null; status:string; uploaded_by:string; byte_size:number;
};

const revisionMetadata = "r.document_id,r.file_name,r.sha256,d.kind,d.project_id,d.asset_id,r.status,r.uploaded_by,r.byte_size";
const revisionScope = "FROM engineering_revisions r JOIN engineering_documents d ON d.id=r.document_id " +
  "WHERE r.id=$1 AND r.organization_id=$2 AND d.organization_id=$2";

async function authorizeRevision(row:Revision,user:AuthenticatedUser,client?:PoolClient) {
  if (row.status !== "approved") {
    if (user.role !== "admin" && row.uploaded_by !== user.id) {
      throw new HttpError(403,"NOT_APPROVED","Only approved engineering releases may be downloaded.");
    }
    return;
  }
  if (user.role !== "viewer") {
    requireRole(user,"admin","operator");
    return;
  }
  const assigned = await (client ?? getPool()).query(
    "SELECT 1 FROM field_service_jobs s WHERE s.assigned_to=$1 AND s.status<>'completed' "+
    "AND s.organization_id=$5 AND $2 IN ('plc','hmi','electrical_schematic','mechanical_schematic') "+
    "AND (s.asset_id=$3 OR ($3 IS NULL AND s.project_id=$4)) LIMIT 1" + (client ? " FOR SHARE" : ""),
    [user.id,row.kind,row.asset_id,row.project_id,user.organizationId],
  );
  if (!assigned.rowCount) {
    throw new HttpError(403,"FORBIDDEN","Approved programs are available only to technicians assigned to matching open service work.");
  }
}

async function handleGET(request:Request,{params}:Context) {
  try {
    const user=await requireUser(request);
    const {id}=await params;
    const revisionId=requireUuid(id);
    const scope=[revisionId,user.organizationId];
    const { rows:[row] }=await getPool().query<Revision&{file_data:Buffer}>(
      `SELECT ${revisionMetadata},r.file_data ${revisionScope}`,scope,
    );
    if(!row) throw new HttpError(404,"NOT_FOUND","Revision not found.");
    await authorizeRevision(row,user);
    validateEngineeringFileIntegrity(row.file_data,row.sha256,row.byte_size);
    await scanEngineeringFile(row.file_data);

    await inTransaction(async client=>{
      if (licenseEnforced()) await requireLicensedModule(client,user.organizationId,"engineering");
      const actor=await getAuthenticatedUser(request,"staff",client);
      if (!actor || actor.id!==user.id || actor.organizationId!==user.organizationId ||
          (process.env.CLOUDFORGE_MFA_REQUIRED==="true" && !actor.mfaEnabled)) {
        throw new HttpError(401,"UNAUTHENTICATED","Sign in to continue.");
      }
      // Approval locks the document before the revision. Hold this order and
      // revalidate the same file and current assignment after the scan.
      const document=await client.query(
        "SELECT id FROM engineering_documents WHERE id=$1 AND organization_id=$2 FOR SHARE",[row.document_id,user.organizationId],
      );
      if (!document.rowCount) throw new HttpError(404,"NOT_FOUND","Revision not found.");
      const { rows:[current] }=await client.query<Revision>(
        `SELECT ${revisionMetadata} ${revisionScope} AND r.document_id=$3 FOR SHARE OF r`,[...scope,row.document_id],
      );
      if (!current) throw new HttpError(404,"NOT_FOUND","Revision not found.");
      if (current.sha256!==row.sha256 || current.file_name!==row.file_name || current.byte_size!==row.byte_size) {
        throw new HttpError(409,"REVISION_CHANGED","The engineering file changed. Request the revision again.");
      }
      await authorizeRevision(current,actor,client);
      await audit(client,actor,"engineering.revision_download","engineering_document",current.document_id,
        {revisionId,sha256:current.sha256,status:current.status});
    });
    // Treat PLC/HMI files as opaque downloads. Never execute or render them.
    const safeName=row.file_name.replace(/["\\\r\n]/g,"_").slice(0,180);
    return new NextResponse(new Uint8Array(row.file_data),{
      status:200,
      headers:{
        "Content-Type":"application/octet-stream",
        "Content-Disposition":'attachment; filename="download"; filename*=UTF-8\u0027\u0027'+encodeURIComponent(safeName),
        "Content-Length":String(row.byte_size),
        "X-Content-Type-Options":"nosniff",
        "Cache-Control":"private, no-store, max-age=0",
        "X-File-SHA256":row.sha256,
      },
    });
  } catch(error) {return errorResponse(error);}
}

async function handlePATCH(request:Request,{params}:Context) {
  try {
    requireSameOrigin(request);
    const user=await requireUser(request);
    requireRole(user,"admin");
    const {id}=await params;
    const revisionId=requireUuid(id);
    const result=await inTransaction(async client=>{
      const check=await client.query<{document_id:string}>(
        "SELECT document_id FROM engineering_revisions WHERE id=$1 AND organization_id=$2",
        [revisionId,user.organizationId],
      );
      if(!check.rowCount) throw new HttpError(404,"NOT_FOUND","Revision not found.");
      const documentId=check.rows[0].document_id;
      await client.query("SELECT id FROM engineering_documents WHERE id=$1 AND organization_id=$2 FOR UPDATE",
        [documentId,user.organizationId]);
      const revision=await client.query<{status:string;revision:number}>(
        "SELECT status,revision FROM engineering_revisions WHERE id=$1 AND organization_id=$2 FOR UPDATE",
        [revisionId,user.organizationId],
      );
      if(revision.rows[0].status==="approved") return {id:revisionId,status:"approved",alreadyApproved:true};
      if(revision.rows[0].status!=="draft")
        throw new HttpError(409,"IMMUTABLE_REVISION","Superseded revisions cannot be approved again.");
      await client.query(
        "UPDATE engineering_revisions SET status='superseded' WHERE document_id=$1 AND organization_id=$2 AND status='approved'",
        [documentId,user.organizationId],
      );
      await client.query(
        "UPDATE engineering_revisions SET status='approved',approved_at=now(),approved_by=$2 WHERE id=$1 AND organization_id=$3",
        [revisionId,user.id,user.organizationId],
      );
      await audit(client,user,"engineering.revision_approved","engineering_document",documentId,
        {revisionId,revision:revision.rows[0].revision});
      return {id:revisionId,status:"approved",alreadyApproved:false};
    });
    return NextResponse.json(result);
  } catch(error) {return errorResponse(operationsError(error));}
}

export const GET = withOrganizationRoute(handleGET);
export const PATCH = withOrganizationRoute(handlePATCH);
