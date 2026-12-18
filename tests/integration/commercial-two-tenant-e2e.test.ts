import { spawnSync } from "node:child_process";
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { assertSafeTestDatabaseUrl } from "./database-guard";
import {
  call, closeDatabases, hashToken, itemBody, loadHandlers, ORIGIN, resetDatabase,
  seedActors, STRONG_PASSWORD, testPool, type Actors, type Handlers,
} from "./harness";
import { hashPassword } from "@/server/password";
import * as inventory from "@/app/api/inventory/route";
import * as customers from "@/app/api/customers/route";
import * as customerDetail from "@/app/api/customers/[id]/route";
import * as customerAgreements from "@/app/api/customers/[id]/agreements/route";
import * as customerDeadlines from "@/app/api/customers/agreements/deadlines/route";
import * as agreementUpload from "@/app/api/customers/[id]/agreements/[agreementId]/revisions/[revision]/files/route";
import * as agreementDownload from "@/app/api/customers/[id]/agreements/[agreementId]/revisions/[revision]/files/[fileId]/route";
import * as customerPortal from "@/app/api/customer-portal/route";
import * as portalQuotes from "@/app/api/customer-portal/quotes/route";
import * as portalDocument from "@/app/api/customer-portal/agreements/[agreementId]/publications/[publication]/files/[fileId]/route";
import * as inviteAccept from "@/app/api/organization-invitations/accept/route";
import * as organizationInvitations from "@/app/api/organizations/invitations/route";
import * as portalMfaSetup from "@/app/api/auth/mfa/setup/route";
import * as portalMfaVerify from "@/app/api/auth/mfa/verify/route";
import { totpAt } from "@/server/mfa";
import * as movements from "@/app/api/inventory/movements/route";
import * as reorder from "@/app/api/inventory/reorder/route";
import * as resources from "@/app/api/operations/[resource]/route";
import * as resourceStatus from "@/app/api/operations/[resource]/[id]/route";
import * as overview from "@/app/api/operations/overview/route";
import * as uploader from "@/app/api/engineering/uploads/route";
import * as uploadRevision from "@/app/api/engineering/documents/[id]/revisions/route";
import * as revision from "@/app/api/engineering/revisions/[id]/route";
import * as releases from "@/app/api/engineering/releases/route";
import * as organization from "@/app/api/auth/organization/route";
import * as maintenanceOptions from "@/app/api/operations/maintenance/options/route";
import * as maintenancePlans from "@/app/api/operations/maintenance/plans/route";
import * as maintenanceDraft from "@/app/api/operations/maintenance/plans/assist/route";
import * as maintenanceScheduler from "@/app/api/operations/maintenance/scheduler/route";
import * as maintenancePlan from "@/app/api/operations/maintenance/plans/[id]/route";
import * as maintenanceCostReport from "@/app/api/operations/analytics/maintenance-costs/route";
import * as operationalQuestions from "@/app/api/operations/analytics/questions/route";
import * as workOrders from "@/app/api/operations/maintenance/work-orders/route";
import * as workOrder from "@/app/api/operations/maintenance/work-orders/[id]/route";
import * as workOrderChecklist from "@/app/api/operations/maintenance/work-orders/[id]/checklist/[checklistId]/route";
import * as workOrderParts from "@/app/api/operations/maintenance/work-orders/[id]/parts/route";
import * as inventoryReservation from "@/app/api/operations/reservations/[id]/route";
import * as workOrderAttachments from "@/app/api/operations/maintenance/work-orders/[id]/attachments/route";
import * as workOrderAttachment from "@/app/api/operations/maintenance/work-orders/[id]/attachments/[fileId]/route";
import * as fieldServiceUpdate from "@/app/api/operations/service/[id]/updates/route";
import * as fieldServiceParts from "@/app/api/operations/service/[id]/parts/route";
import * as fieldServiceWorklog from "@/app/api/operations/service/[id]/worklog/route";
import * as fieldServiceInstalls from "@/app/api/operations/service/[id]/installs/route";
import * as fieldServiceLabor from "@/app/api/operations/service/[id]/labor/route";
import * as equipment from "@/app/api/operations/equipment/[id]/route";
import * as equipmentRegistry from "@/app/api/operations/equipment/route";
import * as equipmentDowntime from "@/app/api/operations/equipment/[id]/downtime/route";
import * as equipmentTelemetry from "@/app/api/operations/equipment/[id]/telemetry/route";
import * as equipmentTelemetryHistory from "@/app/api/operations/equipment/[id]/telemetry/history/route";
import * as alarms from "@/app/api/operations/equipment/[id]/alarms/route";
import * as suppliers from "@/app/api/operations/suppliers/route";
import * as supplier from "@/app/api/operations/suppliers/[id]/route";
import * as purchaseOrders from "@/app/api/operations/purchase-orders/route";
import * as purchaseStatus from "@/app/api/operations/purchase-orders/[id]/status/route";
import * as purchaseReceive from "@/app/api/operations/purchase-orders/[id]/receive/route";
import * as phaseOptions from "@/app/api/operations/phase3/options/route";
import * as productionResources from "@/app/api/operations/production/resources/route";
import * as projectPlanning from "@/app/api/operations/projects/[id]/planning/route";
import * as workCenters from "@/app/api/operations/production/work-centers/route";
import * as productionEvents from "@/app/api/operations/production/[id]/events/route";
import * as sop from "@/app/api/sop/route";
import * as sopAssist from "@/app/api/sop/assist/route";
import * as sopRevision from "@/app/api/sop/[id]/route";
import * as sopUpload from "@/app/api/sop/[id]/files/route";
import * as sopFile from "@/app/api/sop/files/[id]/route";
import * as diagnostics from "@/app/api/diagnostics/route";
import * as diagnosticSnapshot from "@/app/api/diagnostics/[id]/route";
import * as simulate from "@/app/api/operations/telemetry/simulate/route";
import { getPool } from "@/server/db";

const root=fileURLToPath(new URL("../../",import.meta.url));
const originalDatabaseUrl=process.env.DATABASE_URL;
const originalPublicKey=process.env.LICENSE_PUBLIC_KEY;
const originalFlags={
  multi:process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED,
  license:process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED,
  scannerHost:process.env.CLOUDFORGE_CLAMAV_HOST,
  scannerPort:process.env.CLOUDFORGE_CLAMAV_PORT,
};
const keys=generateKeyPairSync("ed25519");
const publicKey=keys.publicKey.export({type:"spki",format:"pem"}).toString();
const APP_DB_ROLE="cloudforge_e2e_test";
const APP_DB_PASSWORD="CI-Only-E2E-Database-Password-2026!";

let h:Handlers;
let scanner:Server;
let a:Actors;
let aOrg="";
let bOrg="";
let bCookie="";
let bUserId="";
const projectCode="SANDING-ROBOT";
const sameSku="COMMON-PART-001";

function asAppRoleDatabaseUrl(original:string):string {
  const value=new URL(original);
  value.username=APP_DB_ROLE;
  value.password=APP_DB_PASSWORD;
  return value.toString();
}
const allModules = ["inventory","projects","engineering","production","purchasing","field_service","equipment","telemetry","crm"];

async function license(orgId:string,seats:number,modules=allModules,issuedOffsetMs=60_000) {
  const issuedAt=new Date(Date.now()-issuedOffsetMs).toISOString();
  const expiresAt=new Date(Date.now()+86_400_000).toISOString();
  const licenseId = randomUUID();
  const bytes=Buffer.from(JSON.stringify({
    version:1,licenseId,organizationId:orgId,
    licenseType:"saas",tier:"engineering",seatLimit:seats,
    modules,
    issuedAt,activatedAt:issuedAt,expiresAt,
  }));
  await testPool().query(
    `INSERT INTO organization_licenses
       (license_id,organization_id,signed_payload,signature,issued_at,activated_at,expires_at,installed_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      licenseId,orgId,bytes.toString("base64url"),
      sign(null,bytes,keys.privateKey).toString("base64url"),
      issuedAt,issuedAt,expiresAt,a.admin.id,
    ],
  );
  return licenseId;
}
const resourceGet=(resource:string,cookie:string)=>
  call(request=>resources.GET(request,{params:Promise.resolve({resource})}),{
    cookie,path:"/api/operations/"+resource,
  });

function delayedRequest(path: string, method: string, cookie: string, body: object, beforeBody: () => Promise<unknown>) {
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      await beforeBody();
      controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
      controller.close();
    },
  }, { highWaterMark: 0 });
  const init = { method, body: stream, headers: { origin: ORIGIN, cookie }, duplex: "half" };
  return new Request(ORIGIN + path, init);
}

async function whileFileIsScanning(request: () => Promise<Response>, changeAccess: () => Promise<unknown>) {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const pausedScanner = createServer(socket => {
    socket.once("data", () => {
      started.resolve();
      void release.promise.then(() => socket.end("stream: OK\0"));
    });
  });
  await new Promise<void>((resolve,reject) => pausedScanner.once("error",reject).listen(0,"127.0.0.1",resolve));
  const previousPort = process.env.CLOUDFORGE_CLAMAV_PORT;
  process.env.CLOUDFORGE_CLAMAV_PORT = String((pausedScanner.address() as AddressInfo).port);
  const pending = request();
  try {
    await Promise.race([started.promise, pending.then(response => {
      throw new Error("The authorized file request did not reach the scanner. HTTP " + response.status);
    })]);
    await changeAccess();
    release.resolve();
    return await pending;
  } finally {
    release.resolve();
    await pending.catch(() => undefined);
    await new Promise<void>(resolve => pausedScanner.close(() => resolve()));
    if (previousPort === undefined) delete process.env.CLOUDFORGE_CLAMAV_PORT;
    else process.env.CLOUDFORGE_CLAMAV_PORT = previousPort;
  }
}

beforeAll(async()=>{
  scanner=createServer(socket=>{
    let buffer=Buffer.alloc(0);
    let command=false;
    let pending=-1;
    const chunks:Buffer[]=[];
    socket.on("data",(received:Buffer)=>{
      buffer=Buffer.concat([buffer,received]);
      if(!command) {
        if(buffer.toString()==="zPING\0"){socket.end("PONG\0");return;}
        if(buffer.length<10)return;
        if(buffer.subarray(0,10).toString()!=="zINSTREAM\0"){
          socket.end("stream: ERROR\0");return;
        }
        buffer=buffer.subarray(10);
        command=true;
      }
      while(true) {
        if(pending<0) {
          if(buffer.length<4)return;
          pending=buffer.readUInt32BE(0);
          buffer=buffer.subarray(4);
          if(pending===0) {
            const payload=Buffer.concat(chunks);
            socket.end(payload.includes(Buffer.from("EICAR"))?
              "stream: EICAR-Test-Signature FOUND\0":"stream: OK\0");
            return;
          }
        }
        if(buffer.length<pending)return;
        chunks.push(Buffer.from(buffer.subarray(0,pending)));
        buffer=buffer.subarray(pending);
        pending=-1;
      }
    });
  });
  await new Promise<void>((resolve,reject)=>{
    scanner.once("error",reject);
    scanner.listen(0,"127.0.0.1",resolve);
  });
  process.env.CLOUDFORGE_CLAMAV_HOST="127.0.0.1";
  process.env.CLOUDFORGE_CLAMAV_PORT=String((scanner.address() as AddressInfo).port);
  // Never run this test against a real customer database. The guard rejects
  // production names, provider hosts, and non-test Postgres users.
  const safeUrl=assertSafeTestDatabaseUrl({...process.env,DATABASE_URL:undefined});
  await resetDatabase();
  h=await loadHandlers();
  a=await seedActors(h);
  aOrg=(await testPool().query<{id:string}>(
    "SELECT id FROM organizations WHERE identifier='existing-installation'",
  )).rows[0].id;
  await testPool().query("INSERT INTO platform_owners(user_id) VALUES($1)",[a.admin.id]);

  await testPool().query(`DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='cloudforge_e2e_test') THEN
        CREATE ROLE cloudforge_e2e_test LOGIN PASSWORD 'CI-Only-E2E-Database-Password-2026!'
        NOSUPERUSER NOBYPASSRLS;
      END IF;
    END $$`);
  await testPool().query("ALTER ROLE cloudforge_e2e_test NOSUPERUSER NOBYPASSRLS LOGIN");
  await testPool().query("GRANT USAGE ON SCHEMA public TO cloudforge_e2e_test");
  await testPool().query(
    "GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO cloudforge_e2e_test",
  );
  await testPool().query("GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO cloudforge_e2e_test");

  const activation=spawnSync(process.execPath,["scripts/activate-multiorg.mjs","--apply"],{
    cwd:root,encoding:"utf8",timeout:30_000,
    env:{
      ...process.env,NODE_ENV:"test",DATABASE_URL:safeUrl,
      CLOUDFORGE_APP_DATABASE_ROLE:APP_DB_ROLE,
      CLOUDFORGE_ACTIVATION_APPROVAL:"AUTHORIZE_MULTI_ORGANIZATION_ISOLATION",
      CLOUDFORGE_ACTIVATION_APPROVER_ID:a.admin.id,
    },
  });
  expect(activation.status,`${activation.stdout}\n${activation.stderr}`).toBe(0);

  bOrg=(await testPool().query<{id:string}>(
    "INSERT INTO organizations(identifier,name,status,deployment_type) " +
      "VALUES('second-test-organization','Second Test Organization','active','saas') RETURNING id",
  )).rows[0].id;

  const hash=await hashPassword(STRONG_PASSWORD);
  bUserId=(await testPool().query<{id:string}>(
    "INSERT INTO users(email,display_name,password_hash,role) " +
      "VALUES('second-tenant-admin@example.test','Second Tenant Admin',$1,'viewer') RETURNING id",
    [hash],
  )).rows[0].id;
  await testPool().query(
    "INSERT INTO organization_memberships(organization_id,user_id,role) VALUES($1,$2,'admin')",
    [bOrg,bUserId],
  );
  await license(aOrg,3);
  await license(bOrg,1);
  await testPool().query(
    `INSERT INTO projects(organization_id,code,name,customer,created_by)
       VALUES($1,$2,'Sanding Robot','Example Manufacturer',$3)`,
    [aOrg,projectCode,a.admin.id],
  );
  const initialStock=await testPool().query<{id:string}>(
    `INSERT INTO inventory_items(organization_id,sku,name,category,unit,reorder_point,created_by)
       VALUES($1,$2,'Org A Bolts','Electrical','ea',2,$3) RETURNING id`,
    [aOrg,sameSku,a.admin.id],
  );
  await testPool().query(
    `INSERT INTO inventory_stock(organization_id,item_id,location,bin,on_hand,updated_by)
       VALUES($1,$2,'Plant A','A-01',20,$3)`,
    [aOrg,initialStock.rows[0].id,a.admin.id],
  );

  // Rebind only the APPLICATION connection to the restricted role. The harness
  // adminPool is a separate disposable-database setup/assertion connection.
  await globalThis.cloudForgePool?.end();
  globalThis.cloudForgePool=undefined;
  process.env.DATABASE_URL=asAppRoleDatabaseUrl(safeUrl);
  process.env.LICENSE_PUBLIC_KEY=publicKey;
  process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED="true";
  process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED="true";

  const signedIn=await call(h.login.POST,{
    method:"POST",
    body:{email:"second-tenant-admin@example.test",password:STRONG_PASSWORD},
  });
  expect(signedIn.status,JSON.stringify(signedIn.body)).toBe(200);
  expect(signedIn.sessionCookie).toBeTruthy();
  bCookie=signedIn.sessionCookie!;
},90_000);

afterAll(async()=>{
  await closeDatabases();
  await new Promise<void>((resolve,reject)=>scanner.close(error=>error?reject(error):resolve()));
  if(originalFlags.scannerHost===undefined) delete process.env.CLOUDFORGE_CLAMAV_HOST;
  else process.env.CLOUDFORGE_CLAMAV_HOST=originalFlags.scannerHost;
  if(originalFlags.scannerPort===undefined) delete process.env.CLOUDFORGE_CLAMAV_PORT;
  else process.env.CLOUDFORGE_CLAMAV_PORT=originalFlags.scannerPort;
  if(originalDatabaseUrl===undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL=originalDatabaseUrl;
  if(originalPublicKey===undefined) delete process.env.LICENSE_PUBLIC_KEY;
  else process.env.LICENSE_PUBLIC_KEY=originalPublicKey;
  if(originalFlags.multi===undefined) delete process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED;
  else process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED=originalFlags.multi;
  if(originalFlags.license===undefined) delete process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED;
  else process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED=originalFlags.license;
});

it("keeps both organizations and memberships separate under the REAL restricted DB account",async()=>{
  const first=await call(organization.GET,{cookie:a.admin.cookie});
  const second=await call(organization.GET,{cookie:bCookie});
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(first.body.organizations.map((x:{id:string})=>x.id)).toEqual([aOrg]);
  expect(second.body.organizations.map((x:{id:string})=>x.id)).toEqual([bOrg]);
  expect(second.body.selectedOrganizationId).toBe(bOrg);
  const loginAudit=await testPool().query<{organization_id:string}>(
    "SELECT organization_id FROM audit_events WHERE actor_user_id=$1 AND action='auth.login' " +
      "ORDER BY occurred_at DESC LIMIT 1",
    [bUserId],
  );
  expect(loginAudit.rows[0]?.organization_id).toBe(bOrg);
});

it("permits identical customer SKUs, but filters stock and projects by signed-in organization",async()=>{
  const created=await call(inventory.POST,{
    method:"POST",cookie:bCookie,path:"/api/inventory",
    body:{
      sku:sameSku,name:"Org B Different Part",category:"Mechanical",unit:"ea",
      reorder:"2",onHand:"10",location:"Plant B",bin:"B-01",
    },
  });
  expect(created.status,JSON.stringify(created.body)).toBe(201);

  const first=await call(inventory.GET,{cookie:a.admin.cookie,path:"/api/inventory"});
  const second=await call(inventory.GET,{cookie:bCookie,path:"/api/inventory"});
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(JSON.stringify(first.body.items)).toContain("Org A Bolts");
  expect(JSON.stringify(second.body.items)).toContain("Org B Different Part");
  expect(JSON.stringify(second.body.items)).not.toContain("Org A Bolts");

  const projectA=await resourceGet("projects",a.admin.cookie);
  const projectB=await resourceGet("projects",bCookie);
  expect(projectA.status).toBe(200);
  expect(projectB.status).toBe(200);
  expect(projectA.body.records).toEqual(expect.arrayContaining([expect.objectContaining({code:projectCode})]));
  expect(projectB.body.records).toEqual([]);
});

it.each([
  ["/api/inventory", inventory.GET],
  [`/api/inventory/movements?sku=${sameSku}`, movements.GET],
] as const)("disallows caching %s for both organizations and unsigned requests", async (path, handler) => {
  for (const [cookie, status] of [[a.admin.cookie, 200], [bCookie, 200], [null, 401]] as const) {
    const headers = new Headers();
    if (cookie) headers.set("cookie", cookie);
    const response = await handler(new Request(ORIGIN + path, { headers }));
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control") ?? "").toContain("no-store");
  }
});

it("returns only licensed organization records through workspace overview",async()=>{
  const aResponse=await call(overview.GET,{cookie:a.admin.cookie,path:"/api/operations/overview"});
  const bResponse=await call(overview.GET,{cookie:bCookie,path:"/api/operations/overview"});
  expect(aResponse.status,JSON.stringify(aResponse.body)).toBe(200);
  expect(bResponse.status,JSON.stringify(bResponse.body)).toBe(200);
  expect(aResponse.body.projects).toHaveLength(1);
  expect(bResponse.body.projects).toHaveLength(0);
});

it("advertises only the active tenant's signed module selection without broadening operations access", async () => {
  const restricted = await license(aOrg, 3, ["inventory", "projects"], 5_000);
  try {
    const path = ORIGIN + "/api/operations/overview";
    const aOverview = await overview.GET(new Request(path, { headers: { cookie: a.admin.cookie } }));
    const bOverview = await overview.GET(new Request(path, { headers: { cookie: bCookie } }));
    expect(aOverview.status).toBe(200);
    expect(aOverview.headers.get("X-CloudForge-Licensed-Modules")).toBe("inventory,projects");
    expect(aOverview.headers.get("Cache-Control")).toBe("no-store");
    expect(await aOverview.json()).toMatchObject({ projects: [expect.objectContaining({ code: projectCode })], documents: [] });
    expect(bOverview.status).toBe(200);
    expect(bOverview.headers.get("X-CloudForge-Licensed-Modules")).toBe(allModules.join(","));
    expect((await bOverview.json()).projects).toEqual([]);
    expect(await resourceGet("documents", a.admin.cookie)).toMatchObject({ status: 403, body: { code: "MODULE_NOT_LICENSED" } });
    expect(await call(customers.GET,{cookie:a.admin.cookie,path:"/api/customers"})).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
    expect((await call(h.status.GET,{cookie:a.admin.cookie,path:"/api/auth/status"})).body.canOpenCustomers).toBeUndefined();
    expect((await call(h.status.GET,{cookie:bCookie,path:"/api/auth/status"})).body.canOpenCustomers).toBe(true);
    const unsigned = await overview.GET(new Request(path));
    expect(unsigned.status).toBe(401);
    expect(unsigned.headers.get("X-CloudForge-Licensed-Modules")).toBeNull();
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1", [restricted]);
  }
});

it("lists operational workspace options and work centers for the selected organization", async () => {
  const phasePath = "/api/operations/phase3/options";
  const phaseA = await call(phaseOptions.GET, { cookie: a.admin.cookie, path: phasePath });
  const phaseB = await call(phaseOptions.GET, { cookie: bCookie, path: phasePath });
  expect(phaseA.status).toBe(200);
  expect(phaseA.body.users).toEqual(expect.arrayContaining([expect.objectContaining({ id: a.admin.id })]));
  expect(phaseB.status).toBe(200);
  expect(phaseB.body.users).toEqual([{ id: bUserId, displayName: "Second Tenant Admin", role: "admin" }]);
  expect(phaseA.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Org A Bolts" })]));
  expect(phaseB.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Org B Different Part" })]));
  const projectOnly = await license(aOrg,3,["projects"],5_000);
  try {
    const [restricted,other] = await Promise.all([
      call(phaseOptions.GET,{cookie:a.admin.cookie,path:phasePath}),
      call(phaseOptions.GET,{cookie:bCookie,path:phasePath}),
    ]);
    expect(restricted).toMatchObject({status:200,body:{users:phaseA.body.users,items:[]}});
    expect(other).toMatchObject({status:200,body:phaseB.body});
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[projectOnly]);
  }

  const created = await call(workCenters.POST, {
    method: "POST", cookie: a.admin.cookie, path: "/api/operations/production/work-centers",
    body: { code: "QUALIFICATION-CENTER", name: "Production qualification center", location: "Plant A" },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const productionPath = "/api/operations/production/resources";
  const resourcesA = await call(productionResources.GET, { cookie: a.admin.cookie, path: productionPath });
  const resourcesB = await call(productionResources.GET, { cookie: bCookie, path: productionPath });
  expect(resourcesA.status).toBe(200);
  expect(resourcesA.body.workCenters).toEqual(expect.arrayContaining([expect.objectContaining({ id: created.body.id })]));
  expect(resourcesB.status).toBe(200);
  expect(resourcesB.body.workCenters).toEqual([]);
});

it("keeps planning and operations reads within one tenant-scoped business checkout", async () => {
  const { rows: [project] } = await testPool().query<{ id: string }>(
    "SELECT id FROM projects WHERE organization_id=$1 AND code=$2",
    [aOrg, projectCode],
  );
  const planning = (cookie: string) => call(req => projectPlanning.GET(req, { params: Promise.resolve({ id: project.id }) }), {
    path: `/api/operations/projects/${project.id}/planning`, cookie,
  });
  const checkouts = vi.spyOn(pg.Pool.prototype, "connect");
  try {
    expect(await planning(a.admin.cookie)).toMatchObject({ status: 200, body: { project: { id: project.id }, tasks: [] } });
    expect(checkouts.mock.calls.length).toBeLessThanOrEqual(3);
    checkouts.mockClear();
    expect((await planning(a.viewer.cookie)).status).toBe(403);
    expect((await planning(bCookie)).status).toBe(404);
    checkouts.mockClear();
    const resources = await call(productionResources.GET, { path: "/api/operations/production/resources", cookie: bCookie });
    expect(resources).toMatchObject({ status: 200, body: { workCenters: [], shifts: [], assignments: [], downtime: [] } });
    expect(checkouts.mock.calls.length).toBeLessThanOrEqual(3);
    checkouts.mockClear();
    const options = await call(maintenanceOptions.GET, { path: "/api/operations/maintenance/options", cookie: a.admin.cookie });
    expect(options.status).toBe(200);
    expect(options.body.projects).toContainEqual({ id: project.id, code: projectCode, name: "Sanding Robot" });
    expect(checkouts.mock.calls.length).toBeLessThanOrEqual(3);
  } finally {
    checkouts.mockRestore();
  }
});

it("restricts maintenance cost reports and exports to the entitled tenant and workforce roles", async () => {
  const asset = await call(request => resources.POST(request,{params:Promise.resolve({resource:"assets"})}), {
    path:"/api/operations/assets", method:"POST", cookie:a.admin.cookie,
    body:{asset_tag:"COST-REPORT-TENANT-FIXTURE",name:"Cost report equipment",customer_site:"Synthetic test plant"},
  });
  expect(asset.status).toBe(201);
  const day = new Date().toISOString().slice(0,10);
  const path = `/api/operations/analytics/maintenance-costs?assetId=${asset.body.id}&from=${day}&through=${day}`;
  const report = (cookie?: string) => call(maintenanceCostReport.GET,{path,cookie});
  expect(await report(a.admin.cookie)).toMatchObject({status:200,body:{ count:0,entries:[] }});
  expect((await report()).status).toBe(401);
  expect((await report(a.viewer.cookie)).status).toBe(403);
  for (const format of ["json", "csv"]) {
    expect((await call(maintenanceCostReport.GET,{path:`${path}&format=${format}`,cookie:bCookie})).status).toBe(404);
  }
  const limited = await license(aOrg,3,["inventory"],5_000);
  try {
    expect(await report(a.admin.cookie)).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[limited]);
  }
  expect((await testPool().query("SELECT 1 FROM audit_events WHERE entity_id=$1 AND action='maintenance.costs.exported'",[asset.body.id])).rowCount).toBe(0);
});

it("requires inventory entitlement before Production, Maintenance or Field Service can issue stock", async () => {
  const cookie = a.admin.cookie;
  const add = (resource: string, body: Record<string, unknown>) => call(
    request => resources.POST(request,{params:Promise.resolve({resource})}),
    {path:`/api/operations/${resource}`,method:"POST",cookie,body},
  );
  const asset = await add("assets",{asset_tag:"MODULE-STOCK-WORKCELL",name:"Stock entitlement fixture",customer_site:"Synthetic plant"});
  const projects = await resourceGet("projects",cookie);
  const project = projects.body.records.find((record: { code: string }) => record.code === projectCode);
  expect(asset.status).toBe(201);
  expect(project).toBeDefined();
  const sku = "MODULE-STOCK-PART";
  const stock = {sku,location:"Test warehouse",bin:"TEST-A01"};
  expect((await call(inventory.POST,{path:"/api/inventory",method:"POST",cookie,body:{
    ...stock,name:"Synthetic shared part",category:"Parts",unit:"ea",onHand:"10",reorder:"0",
  }})).status).toBe(201);
  const job = await add("production",{asset_id:asset.body.id,project_id:project.id,job_code:"MODULE-STOCK-JOB",title:"Entitlement job",planned_qty:"2"});
  const service = await add("service",{asset_id:asset.body.id,title:"Entitlement service job"});
  const maintenance = await call(workOrders.POST,{path:"/api/operations/maintenance/work-orders",method:"POST",cookie,body:{
    assetId:asset.body.id,title:"Entitlement maintenance job",workType:"corrective",
  }});
  expect([job.status,service.status,maintenance.status]).toEqual([201,201,201]);

  const production = (body: Record<string, unknown>) => call(request => productionEvents.POST(request, {params:Promise.resolve({id:job.body.id})}), {
    path:`/api/operations/production/${job.body.id}/events`,method:"POST",cookie,body,
  });
  const issueProduction = () => production({ ...stock, kind:"material", quantity:"1", idempotencyKey:"licensed-production-stock" });
  const issueService = () => call(request => fieldServiceParts.POST(request,{params:Promise.resolve({id:service.body.id})}), {
    path:`/api/operations/service/${service.body.id}/parts`,method:"POST",cookie,
    body:{...stock,action:"used",quantity:"1",idempotencyKey:"licensed-service-stock"},
  });
  const issueMaintenance = () => call(request => workOrderParts.POST(request,{params:Promise.resolve({id:maintenance.body.id})}), {
    path:`/api/operations/maintenance/work-orders/${maintenance.body.id}/parts`,method:"POST",cookie,
    body:{...stock,action:"used",quantity:"1",unitCost:"2",idempotencyKey:"licensed-maintenance-stock"},
  });
  const balance = () => testPool().query(`SELECT s.on_hand::text,(SELECT count(*)::int FROM inventory_movements m
    WHERE m.item_id=i.id AND movement_type='issue') AS issues FROM inventory_stock s JOIN inventory_items i ON i.id=s.item_id
    WHERE i.organization_id=$1 AND i.sku=$2`, [aOrg,sku]);
  const limited = await license(aOrg,3,["production","field_service","equipment"],5_000);
  try {
    expect((await production({kind:"start",idempotencyKey:"licensed-production-start"})).status).toBe(201);
    expect((await call(request => workOrder.PATCH(request,{params:Promise.resolve({id:maintenance.body.id})}), {
      path:`/api/operations/maintenance/work-orders/${maintenance.body.id}`,method:"PATCH",cookie,body:{action:"start"},
    })).status).toBe(200);
    for (const issue of [issueProduction,issueService,issueMaintenance]) {
      expect(await issue()).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
    }
    expect(await call(maintenanceOptions.GET,{path:"/api/operations/maintenance/options",cookie})).toMatchObject({
      status:200,body:{items:[],projects:[],equipment:expect.arrayContaining([expect.objectContaining({id:asset.body.id})])},
    });
    expect((await balance()).rows).toEqual([{on_hand:"10.000",issues:0}]);
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[limited]);
  }
  for (const issue of [issueProduction,issueService,issueMaintenance]) expect((await issue()).status).toBe(201);
  expect((await balance()).rows).toEqual([{on_hand:"7.000",issues:3}]);
});

it("qualifies maintenance assignee selection, plan reassignment and persisted state", async () => {
  const path = "/api/operations/maintenance/options";
  const optionsA = await call(maintenanceOptions.GET, { cookie: a.admin.cookie, path });
  const optionsB = await call(maintenanceOptions.GET, { cookie: bCookie, path });
  expect(optionsA.status).toBe(200);
  expect(optionsA.body.users.map((member: { id: string }) => member.id)).toContain(a.admin.id);
  expect(optionsA.body.users.map((member: { id: string }) => member.id)).not.toContain(bUserId);
  expect(optionsB.status).toBe(200);
  expect(optionsB.body.users).toEqual([{ id: bUserId, displayName: "Second Tenant Admin", role: "admin" }]);

  const asset = await call(request => resources.POST(request, { params: Promise.resolve({ resource: "assets" }) }), {
    method: "POST", cookie: a.admin.cookie, path: "/api/operations/assets",
    body: { asset_tag: "MAINTENANCE-SCOPE", name: "Maintenance scope fixture", customer_site: "Plant A" },
  });
  expect(asset.status, JSON.stringify(asset.body)).toBe(201);

  const created = await call(maintenancePlans.POST, {
    method: "POST", cookie: a.admin.cookie, path: "/api/operations/maintenance/plans",
    body: {
      assetId: asset.body.id, name: "Scoped maintenance plan", triggerType: "calendar",
      intervalDays: 7, nextDueAt: "2030-01-01T00:00:00Z", assignedTo: a.admin.id,
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = String(created.body.id);
  const change = (assignedTo: string) => call(request =>
    maintenancePlan.PATCH(request, { params: Promise.resolve({ id }) }), {
      method: "PATCH", cookie: a.admin.cookie, path: "/api/operations/maintenance/plans/" + id, body: { assignedTo },
    },
  );
  const denied = await change(bUserId);
  expect(denied.status).toBe(404);
  expect(denied.body.code).toBe("USER_NOT_FOUND");
  const persisted = await testPool().query("SELECT assigned_to FROM maintenance_plans WHERE id=$1", [id]);
  expect(persisted.rows).toEqual([{ assigned_to: a.admin.id }]);
  const disabled = await call(request => maintenancePlan.PATCH(request, { params: Promise.resolve({ id }) }), {
    method: "PATCH", cookie: a.admin.cookie, path: "/api/operations/maintenance/plans/" + id, body: { isActive: false },
  });
  expect(disabled.status).toBe(200);
  expect((await testPool().query("SELECT is_active FROM maintenance_plans WHERE id=$1", [id])).rows)
    .toEqual([{ is_active: false }]);
});

it("isolates equipment audit records when historical events have mismatched organization metadata",async()=>{
  const created=await call(request=>resources.POST(request,{params:Promise.resolve({resource:"assets"})}),{
    method:"POST",cookie:a.admin.cookie,path:"/api/operations/assets",
    body:{asset_tag:"AUDIT-ASSET",name:"Audit fixture",customer_site:"Plant A"},
  });
  expect(created.status).toBe(201);
  const assetId=created.body.id as string;
  await testPool().query(
    `INSERT INTO audit_events(actor_user_id,organization_id,action,entity_type,entity_id)
       VALUES($1,$2,'audit.fixture_own','engineering_asset',$3),
             ($4,$5,'audit.fixture_other','engineering_asset',$3)`,
    [a.admin.id,aOrg,assetId,bUserId,bOrg],
  );
  const read=(cookie?:string)=>call(request=>equipment.GET(request,{params:Promise.resolve({id:assetId})}),{
    cookie,path:"/api/operations/equipment/"+assetId,
  });
  const own=await read(a.admin.cookie);
  expect(own.status).toBe(200);
  expect(own.body.audit).toEqual(expect.arrayContaining([expect.objectContaining({action:"audit.fixture_own"})]));
  expect(own.body.audit).not.toEqual(expect.arrayContaining([expect.objectContaining({action:"audit.fixture_other"})]));
  expect((await read(bCookie)).status).toBe(404);
  expect((await read()).status).toBe(401);
  expect((await getPool().query("SELECT action FROM audit_events")).rows).toEqual([]);
  const flags=await getPool().query(
    "SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid='audit_events'::regclass",
  );
  expect(flags.rows).toEqual([{relrowsecurity:true,relforcerowsecurity:true}]);
  const failedSignIn=await call(h.login.POST,{
    method:"POST",body:{email:"second-tenant-admin@example.test",password:"Invalid staged password"},
  });
  expect(failedSignIn).toMatchObject({status:401,sessionCookie:null});
  const anonymousEvents=await testPool().query(
    "SELECT count(*)::int AS count FROM audit_events WHERE action='auth.login_failed' AND organization_id IS NULL",
  );
  expect(anonymousEvents.rows[0].count).toBeGreaterThan(0);
});

it("preserves tenant context across simultaneous pooled reads and aborted inventory writes",async()=>{
  const path="/api/inventory";
  const read=(cookie:string)=>call(inventory.GET,{cookie,path});
  const rejected=call(inventory.POST,{
    method:"POST",cookie:a.admin.cookie,path,body:{
      sku:sameSku,name:"Duplicate",category:"Mechanical",unit:"ea",
      reorder:"2",onHand:"10",location:"Plant A",bin:"A-01",
    },
  });
  const [duplicate,...reads]=await Promise.all([rejected,...Array.from({length:20},(_,index)=>
    read(index%2===0?a.admin.cookie:bCookie),
  )]);
  expect(duplicate.status).toBe(409);
  for(const [index,result] of reads.entries()) {
    expect(result.status).toBe(200);
    const item=result.body.items.find((candidate:{sku:string})=>candidate.sku===sameSku);
    expect(item?.name).toBe(index%2===0?"Org A Bolts":"Org B Different Part");
  }
  expect((await getPool().query("SELECT sku FROM inventory_items")).rows).toEqual([]);
});

it("blocks cross-organization engineering file downloads even when IDs are known",async()=>{
  const projects=await resourceGet("projects",a.admin.cookie);
  const projectId=String(projects.body.records[0].id);
  const form=new FormData();
  form.set("kind","electrical_schematic");
  form.set("projectId",projectId);
  form.set("title","Sanding Robot Electrical Schematics");
  form.set("notes","Controlled reference drawing");
  form.set("file",new File([new Uint8Array([0,1,2,3,0,255])],"sanding-robot.dwg"));
  const upload=await uploader.POST(new Request(ORIGIN+"/api/engineering/uploads",{
    method:"POST",headers:{origin:ORIGIN,cookie:a.admin.cookie},body:form,
  }));
  expect(upload.status).toBe(201);
  const data=await upload.json();
  const unauthorized=await revision.GET(new Request(ORIGIN+"/api/engineering/revisions/"+data.revisionId,{
    headers:{cookie:bCookie},
  }),{params:Promise.resolve({id:data.revisionId})});
  expect(unauthorized.status).toBe(404);
  const owner=await revision.GET(new Request(ORIGIN+"/api/engineering/revisions/"+data.revisionId,{
    headers:{cookie:a.admin.cookie},
  }),{params:Promise.resolve({id:data.revisionId})});
  expect(owner.status).toBe(200);
  expect(Array.from(new Uint8Array(await owner.arrayBuffer()))).toEqual([0,1,2,3,0,255]);
  const bReleases=await call(releases.GET,{
    cookie:bCookie,path:"/api/engineering/releases",
  });
  expect(bReleases.status).toBe(200);
  expect(bReleases.body.releases).toEqual([]);
});

it("withholds scanned engineering bytes if the technician is removed during the scan",async()=>{
  const { rows:[viewer] } = await testPool().query<{ id:string }>("SELECT id FROM users WHERE email=$1",[a.viewer.email]);
  const asset = await call(req=>resources.POST(req,{params:Promise.resolve({resource:"assets"})}),{
    path:"/api/operations/assets",method:"POST",cookie:a.admin.cookie,
    body:{asset_tag:"RELEASE-WORKLOG-SCOPE",name:"Synthetic release scope",customer_site:"Isolated fixture"},
  });
  expect(asset.status).toBe(201);
  const service = await call(req=>resources.POST(req,{params:Promise.resolve({resource:"service"})}),{
    path:"/api/operations/service",method:"POST",cookie:a.admin.cookie,
    body:{asset_id:asset.body.id,assigned_to:viewer.id,title:"Synthetic release inspection"},
  });
  expect(service.status,JSON.stringify(service.body)).toBe(201);
  const file = new Uint8Array([3,219,0,17]);
  function engineeringUpload(documentId?: string) {
    const data = new FormData();
    data.set("kind","plc");
    data.set("assetId",asset.body.id);
    data.set("title","Synthetic scoped release");
    data.set("file",new File([file],"scope-fixture.acd"));
    const target = documentId ? "/api/engineering/documents/"+documentId+"/revisions" : "/api/engineering/uploads";
    const request = new Request(ORIGIN+target,{method:"POST",headers:{origin:ORIGIN,cookie:a.operator.cookie},body:data});
    return documentId ? uploadRevision.POST(request,{params:Promise.resolve({id:documentId})}) : uploader.POST(request);
  }
  const uploaded = await engineeringUpload();
  expect(uploaded.status).toBe(201);
  const { revisionId:id, documentId } = await uploaded.json();
  const setOperatorRole = (role: string) => testPool().query(
    "UPDATE organization_memberships SET role=$1 WHERE organization_id=$2 AND user_id=(SELECT id FROM users WHERE email=$3)",
    [role,aOrg,a.operator.email],
  );
  for (const operation of [() => engineeringUpload(), () => engineeringUpload(documentId)]) {
    try {
      const rejected = await whileFileIsScanning(operation, () => setOperatorRole("viewer"));
      expect(rejected.status).toBe(403);
    } finally {
      await setOperatorRole("operator");
    }
  }
  expect((await testPool().query(
    `SELECT r.id FROM engineering_revisions r JOIN engineering_documents d ON d.id=r.document_id
    WHERE d.organization_id=$1 AND d.asset_id=$2`, [aOrg,asset.body.id],
  )).rows).toEqual([{id}]);
  const path="/api/engineering/revisions/"+id;
  const params = {params:Promise.resolve({id})};
  const approved = await call(req=>revision.PATCH(req,params),{path,method:"PATCH",cookie:a.admin.cookie});
  expect(approved.status).toBe(200);
  const download = (cookie: string) => revision.GET(new Request(ORIGIN+path,{headers:{cookie}}),params);
  const whileScanning = (changeAccess: () => Promise<unknown>) =>
    whileFileIsScanning(() => download(a.viewer.cookie), changeAccess);
  const assignmentChanged = await whileScanning(async ()=>{
    await testPool().query("UPDATE field_service_jobs SET assigned_to=$1 WHERE organization_id=$2 AND id=$3",
      [a.admin.id,aOrg,service.body.id]);
  });
  expect(assignmentChanged.status).toBe(403);
  expect(assignmentChanged.headers.get("content-disposition")).toBeNull();
  expect(await assignmentChanged.json()).toMatchObject({code:"FORBIDDEN"});
  const audited = () => testPool().query(
    "SELECT actor_user_id FROM audit_events WHERE organization_id=$1 AND action='engineering.revision_download' AND details->>'revisionId'=$2",
    [aOrg,id],
  );
  expect((await audited()).rows).toEqual([]);
  await testPool().query("UPDATE field_service_jobs SET assigned_to=$1 WHERE organization_id=$2 AND id=$3",
    [viewer.id,aOrg,service.body.id]);
  const token=hashToken(a.viewer.cookie.slice("cloudforge_session=".length));
  const {rows:[session]}=await testPool().query<{expires_at:Date}>("SELECT expires_at FROM sessions WHERE token_hash=$1",[token]);
  try {
    const expired = await whileScanning(async ()=>{
      await testPool().query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1",[token]);
    });
    expect(expired.status).toBe(401);
    expect(expired.headers.get("content-disposition")).toBeNull();
  } finally {
    await testPool().query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1",[token,session.expires_at]);
  }
  const servicePath="/api/operations/service/"+service.body.id;
  const worklogParams={params:Promise.resolve({id:service.body.id})};
  const worklog=()=>call(req=>fieldServiceWorklog.GET(req,worklogParams),{path:servicePath+"/worklog",cookie:a.viewer.cookie});
  const install=(key:string)=>call(req=>fieldServiceInstalls.POST(req,worklogParams),{
    path:servicePath+"/installs",method:"POST",cookie:a.viewer.cookie,
    body:{revisionId:id,result:"installed",notes:"Synthetic installation record",idempotencyKey:key},
  });
  expect((await install("licensed-install-record")).status).toBe(201);
  const licensed=await worklog();
  expect(licensed.body).toMatchObject({programsEnabled:true,approvedPrograms:[{revision_id:id}],installs:[{result:"installed"}]});
  let withoutEngineering:string|undefined;
  try {
    const licenseRemoved = await whileScanning(async ()=>{
      withoutEngineering=await license(aOrg,6,allModules.filter(module=>module!=="engineering"),0);
    });
    expect(licenseRemoved.status).toBe(403);
    expect(licenseRemoved.headers.get("content-disposition")).toBeNull();
    expect(await licenseRemoved.json()).toMatchObject({code:"MODULE_NOT_LICENSED"});
    expect(await worklog()).toMatchObject({status:200,body:{programsEnabled:false,approvedPrograms:[],installs:[]}});
    expect((await call(req=>fieldServiceInstalls.GET(req,worklogParams),{
      path:servicePath+"/installs",cookie:a.viewer.cookie,
    })).body).toMatchObject({code:"MODULE_NOT_LICENSED"});
    expect(await install("unlicensed-install-record")).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
    expect((await testPool().query("SELECT count(*)::int AS count FROM field_program_installs WHERE service_job_id=$1",[service.body.id])).rows)
      .toEqual([{count:1}]);
  } finally {
    if (withoutEngineering) await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutEngineering]);
  }
  expect((await audited()).rows).toEqual([]);
  const received = await download(a.viewer.cookie);
  expect(received.status).toBe(200);
  expect(new Uint8Array(await received.arrayBuffer())).toEqual(file);
  expect((await audited()).rows).toEqual([{actor_user_id:viewer.id}]);
});

it("keeps automatic replenishment requests separate under the restricted multi-company database role",async()=>{
  const path="/api/inventory/reorder";
  const enable=(cookie:string,qty:string)=>call(reorder.PATCH,{
    method:"PATCH",path,cookie,body:{
      sku:sameSku,enabled:true,reorderPoint:"25",replenishQuantity:qty,
    },
  });
  const forA=await enable(a.admin.cookie,"15");
  const forB=await enable(bCookie,"22");
  expect(forA.status,JSON.stringify(forA.body)).toBe(200);
  expect(forB.status,JSON.stringify(forB.body)).toBe(200);
  expect(forA.body.createdRequestId).toBeTruthy();
  expect(forB.body.createdRequestId).toBeTruthy();
  expect(forA.body.createdRequestId).not.toBe(forB.body.createdRequestId);

  const [aQueue,bQueue]=await Promise.all([
    call(reorder.GET,{cookie:a.admin.cookie,path}),
    call(reorder.GET,{cookie:bCookie,path}),
  ]);
  expect(aQueue.status).toBe(200);
  expect(bQueue.status).toBe(200);
  expect(aQueue.body.requests.map((row:{id:string})=>row.id)).toContain(forA.body.createdRequestId);
  expect(aQueue.body.requests.map((row:{id:string})=>row.id)).not.toContain(forB.body.createdRequestId);
  expect(bQueue.body.requests.map((row:{id:string})=>row.id)).toContain(forB.body.createdRequestId);
  expect(bQueue.body.requests.map((row:{id:string})=>row.id)).not.toContain(forA.body.createdRequestId);
  expect((await testPool().query("SELECT 1 FROM purchase_orders")).rowCount).toBe(0);
});

it("rejects a malware-positive PLC upload and never stores it",async()=>{
  const projects=await resourceGet("projects",a.admin.cookie);
  const form=new FormData();
  form.set("kind","plc");
  form.set("projectId",String(projects.body.records[0].id));
  form.set("title","Malware positive sample");
  form.set("file",new File([Buffer.from("EICAR-MARKER")],"suspected.plc"));
  const result=await uploader.POST(new Request(ORIGIN+"/api/engineering/uploads",{
    method:"POST",headers:{origin:ORIGIN,cookie:a.admin.cookie},body:form,
  }));
  expect(result.status).toBe(415);
  expect((await result.json()).code).toBe("ENGINEERING_FILE_REJECTED");
  const count=await testPool().query(
    "SELECT 1 FROM engineering_documents WHERE title='Malware positive sample'",
  );
  expect(count.rowCount).toBe(0);
});

const tenantLoadWindow = Number(process.env.CLOUDFORGE_TENANT_LOAD_SECONDS ?? 2);

it("reconciles concurrent receipts and isolates stock and reports across two licensed tenants", async () => {
  expect(Number.isInteger(tenantLoadWindow) && tenantLoadWindow > 0 && tenantLoadWindow <= 600).toBe(true);
  const sku = "TENANT-LOAD";
  const tenants = [
    { cookie: a.admin.cookie, name: "Load A", location: "Plant A", receipts: 0 },
    { cookie: bCookie, name: "Load B", location: "Plant B", receipts: 0 },
  ];
  for (const tenant of tenants) {
    const created = await call(inventory.POST, {
      method: "POST", cookie: tenant.cookie, path: "/api/inventory",
      body: { sku, name: tenant.name, category: "Parts", unit: "ea", reorder: "0", onHand: "0", location: tenant.location, bin: "Q" },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
  }
  const readStock = async (tenant: typeof tenants[number]) => {
    const result = await call(inventory.GET, { cookie: tenant.cookie, path: "/api/inventory" });
    expect(result.status).toBe(200);
    const matching = result.body.items.filter((item: {sku:string}) => item.sku === sku);
    expect(matching).toHaveLength(1);
    expect(matching[0]).toMatchObject({ name: tenant.name, location: tenant.location });
    return Number(matching[0].onHand);
  };
  for (const clients of [10, 25, 50]) {
    const samples: number[] = [];
    const failures: string[] = [];
    const start = performance.now();
    const startUsage = process.cpuUsage();
    const deadline = start + tenantLoadWindow * 1000;
    await Promise.all(Array.from({ length: clients }, async (_, index) => {
      const tenant = tenants[index % tenants.length];
      for (let round = 0; performance.now() < deadline; round++) {
        const began = performance.now();
        try {
          if (round % 12 === 0) {
            const response = await call(movements.POST, {
              method: "POST", cookie: tenant.cookie, path: "/api/inventory/movements",
              body: { sku, type: "receipt", quantity: "1", location: tenant.location, bin: "Q",
                idempotencyKey: `tenant-load-${clients}-${Math.floor(index / 2)}-${round}` },
            });
            expect(response.status, JSON.stringify(response.body)).toBe(200);
            tenant.receipts++;
          } else if (round % 12 === 1) {
            const result = await call(overview.GET, { cookie: tenant.cookie, path: "/api/operations/overview" });
            expect(result.status).toBe(200);
            expect(result.body.projects.map((project: {code:string}) => project.code)).toEqual(
              tenant === tenants[0] ? [projectCode] : [],
            );
          } else {
            await readStock(tenant);
          }
          samples.push(performance.now() - began);
        } catch (error) {
          failures.push(error instanceof Error ? error.message : String(error));
        }
      }
    }));
    samples.sort((left, right) => left - right);
    const at = (p: number) => samples[Math.ceil(p * samples.length) - 1] ?? null;
    console.log(JSON.stringify({
      fixture: "two licensed tenants, restricted PostgreSQL role, route handlers", clients,
      seconds: tenantLoadWindow, requests: samples.length + failures.length, errors: failures.length,
      requestsPerSecond: (samples.length + failures.length) / ((performance.now() - start) / 1000),
      p50Ms: at(0.50), p95Ms: at(0.95), p99Ms: at(0.99),
      rssMiB: process.memoryUsage().rss / 1024 / 1024, applicationCpuMicros: process.cpuUsage(startUsage),
    }));
    expect(failures.slice(0, 5)).toEqual([]);
  }
  for (const tenant of tenants) {
    const replay = await call(movements.POST, {
      method: "POST", cookie: tenant.cookie, path: "/api/inventory/movements",
      body: { sku, type: "receipt", quantity: "1", location: tenant.location, bin: "Q",
        idempotencyKey: "tenant-load-10-0-0" },
    });
    expect(replay).toMatchObject({status: 409, body: {code: "DUPLICATE_MOVEMENT"}});
    expect(tenant.receipts).toBeGreaterThan(0);
    expect(await readStock(tenant)).toBe(tenant.receipts);
  }
  console.log(JSON.stringify({ committedTenantReceipts: tenants.map(tenant => tenant.receipts) }));
}, Number.isFinite(tenantLoadWindow) ? 3 * tenantLoadWindow * 1000 + 30_000 : 30_000);

it("keeps purchase receipts and production event keys independent across organizations", async () => {
  const post = (handler: Parameters<typeof call>[0], cookie: string, path: string, body: object) =>
    call(handler, { method: "POST", cookie, path, body });
  const order = async (cookie: string) => {
    const supplier = await post(suppliers.POST, cookie, "/api/operations/suppliers", { code: "SHARED-SUP", name: "Fixture supplier" });
    expect(supplier.status, JSON.stringify(supplier.body)).toBe(201);
    const result = await post(purchaseOrders.POST, cookie, "/api/operations/purchase-orders", {
      poNumber: "SHARED-PO", supplierId: supplier.body.id,
      lines: [{ sku: sameSku, quantity: "1", unitPrice: "1" }],
    });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    const id = String(result.body.id);
    for (const status of ["submitted", "ordered"]) {
      const changed = await post(request => purchaseStatus.POST(request, { params: Promise.resolve({ id }) }),
        cookie, "/api/operations/purchase-orders/" + id + "/status", { status });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    }
    const line = await testPool().query<{id:string}>(
      "SELECT id FROM purchase_order_lines WHERE purchase_order_id=$1", [id],
    );
    return { id, lineId: line.rows[0].id, supplierId: String(supplier.body.id), cookie };
  };
  const orders = await Promise.all([order(a.admin.cookie), order(bCookie)]);
  for (const [index, own] of orders.entries()) {
    const foreign = orders[1 - index];
    const vendors = await call(suppliers.GET, { cookie: own.cookie, path: "/api/operations/suppliers" });
    expect(vendors.status).toBe(200);
    expect(vendors.body.suppliers.filter((row: { code: string }) => row.code === "SHARED-SUP")
      .map((row: { id: string }) => row.id)).toEqual([own.supplierId]);
    const listed = await call(purchaseOrders.GET, { cookie: own.cookie, path: "/api/operations/purchase-orders" });
    expect(listed.status).toBe(200);
    expect(listed.body.purchaseOrders.filter((row: { poNumber: string }) => row.poNumber === "SHARED-PO")
      .map((row: { id: string }) => row.id)).toEqual([own.id]);
    expect(await post(purchaseOrders.POST, own.cookie, "/api/operations/purchase-orders", {
      poNumber: "DENIED-FOREIGN-SUP", supplierId: foreign.supplierId,
      lines: [{ sku: sameSku, quantity: "1", unitPrice: "1" }],
    })).toMatchObject({ status: 404, body: { code: "SUPPLIER_NOT_FOUND" } });
    expect(await post(request => purchaseReceive.POST(request, { params: Promise.resolve({ id: foreign.id }) }),
      own.cookie, "/api/operations/purchase-orders/" + foreign.id + "/receive",
      { lineId: foreign.lineId, quantity: "1", location: "Shared receiving", bin: "A", idempotencyKey: "foreign-denied-receipt" },
    )).toMatchObject({ status: 404, body: { code: "LINE_NOT_FOUND" } });
  }
  const denied = await testPool().query(
    "SELECT (SELECT count(*)::int FROM purchase_orders WHERE po_number='DENIED-FOREIGN-SUP') AS orders, " +
      "(SELECT count(*)::int FROM purchase_receipts WHERE idempotency_key='foreign-denied-receipt') AS receipts",
  );
  expect(denied.rows).toEqual([{ orders: 0, receipts: 0 }]);
  const receipt = (row: typeof orders[number]) =>
    post(request => purchaseReceive.POST(request, { params: Promise.resolve({ id: row.id }) }),
      row.cookie, "/api/operations/purchase-orders/" + row.id + "/receive",
      { lineId: row.lineId, quantity: "1", location: "Shared receiving", bin: "A", idempotencyKey: "shared-receipt-key" });
  const receipts = await Promise.all(orders.map(receipt));
  expect(receipts.map(result => result.status), JSON.stringify(receipts.map(result => result.body))).toEqual([201, 201]);
  expect(receipts[0].body.id).not.toEqual(receipts[1].body.id);
  for (const row of orders) expect((await receipt(row)).status).toBe(200);

  const job = async (cookie: string) => {
    const project = await post(request => resources.POST(request, { params: Promise.resolve({ resource: "projects" }) }),
      cookie, "/api/operations/projects", { code: "SHARED-PROD", name: "Production fixture", customer: "Synthetic" });
    expect(project.status, JSON.stringify(project.body)).toBe(201);
    const result = await post(request => resources.POST(request, { params: Promise.resolve({ resource: "production" }) }),
      cookie, "/api/operations/production", { project_id: project.body.id, job_code: "SHARED-WO", title: "Fixture production job", planned_qty: "2" });
    expect(result.status, JSON.stringify(result.body)).toBe(201);
    return { id: String(result.body.id), cookie };
  };
  const jobs = await Promise.all([job(a.admin.cookie), job(bCookie)]);
  const event = (row: typeof jobs[number]) =>
    post(request => productionEvents.POST(request, { params: Promise.resolve({ id: row.id }) }),
      row.cookie, "/api/operations/production/" + row.id + "/events", { kind: "start", idempotencyKey: "shared-production-key" });
  const events = await Promise.all(jobs.map(event));
  expect(events.map(result => result.status), JSON.stringify(events.map(result => result.body))).toEqual([201, 201]);
  expect(events[0].body.id).not.toEqual(events[1].body.id);
  for (const row of jobs) expect((await event(row)).status).toBe(200);
});

it("qualifies the persisted SOP lifecycle, approval boundary and scanned files across licensed tenants", async () => {
  const seedOrder = async (organizationId: string, actorId: string, tag: string) => {
    const { rows: [asset] } = await testPool().query(
      "INSERT INTO engineering_assets (organization_id,asset_tag,name,customer_site,created_by) VALUES ($1,$2,'SOP fixture','Isolated test',$3) RETURNING id",
      [organizationId,tag,actorId],
    );
    const { rows: [order] } = await testPool().query(
      "INSERT INTO maintenance_work_orders (organization_id,asset_id,work_type,title,created_by) VALUES ($1,$2,'preventive','SOP fixture order',$3) RETURNING id",
      [organizationId,asset.id,actorId],
    );
    return { assetId: asset.id, maintenanceOrderId: order.id };
  };
  const owned = await seedOrder(aOrg,a.admin.id,"SOP-LINK-A");
  const foreign = await seedOrder(bOrg,bUserId,"SOP-LINK-B");
  const base = [aOrg,a.admin.id,owned.assetId];
  const {rows:[{id:projectId}]} = await testPool().query(
    "INSERT INTO projects (organization_id,created_by,code,name,customer) VALUES($1,$2,'SOP-CTX','Fixture project','Synthetic customer') RETURNING id", base.slice(0,2),
  );
  const {rows:[{id:productionJobId}]} = await testPool().query(
    `INSERT INTO production_jobs (organization_id,created_by,asset_id,project_id,job_code,title,planned_qty)
     VALUES ($1,$2,$3,$4,'SOP-CTX','Fixture job',1) RETURNING id`, [...base,projectId],
  );
  const {rows:[{id:engineeringDocumentId}]} = await testPool().query(
    "INSERT INTO engineering_documents (organization_id,created_by,asset_id,title,kind) VALUES ($1,$2,$3,'Fixture manual','manual') RETURNING id", base,
  );
  const {rows:[{id:serviceJobId}]} = await testPool().query(
    "INSERT INTO field_service_jobs (organization_id,created_by,asset_id,title) VALUES ($1,$2,$3,'Fixture service') RETURNING id", base,
  );
  const scoped = (kind: string, id: string) => "?"+new URLSearchParams({recordKind:kind,recordId:id});
  const maintenanceScope = scoped("maintenance", owned.maintenanceOrderId);
  const list = (cookie: string, query=maintenanceScope) => call(sop.GET, {path:"/api/sop"+query,cookie});
  expect((await list(a.viewer.cookie)).status).toBe(404);
  expect((await list(bCookie)).status).toBe(404);
  expect((await list(a.admin.cookie,"?recordKind=unsupported")).status).toBe(400);
  const workPath = `/api/operations/maintenance/work-orders/${owned.maintenanceOrderId}`;
  const maintenanceDetail = (cookie: string) => call(
    request => workOrder.GET(request,{params:Promise.resolve({id:owned.maintenanceOrderId})}),{cookie,path:workPath},
  );
  expect((await maintenanceDetail(a.viewer.cookie)).status).toBe(403);
  expect((await maintenanceDetail(bCookie)).status).toBe(404);
  await testPool().query(
    "UPDATE maintenance_work_orders SET assigned_to=(SELECT id FROM users WHERE email=$2) WHERE id=$1",
    [owned.maintenanceOrderId,a.viewer.email],
  );
  const content = { ...owned, projectId, productionJobId, engineeringDocumentId, serviceJobId,
    identifier: "SOP-CONCURRENT-01", title: "Fixture procedure", department: "QA",
    steps: [{ instruction: "Document the synthetic observation.", check: "Review the fixture record." }] };
  const deniedLink = await call(sop.POST, { path: "/api/sop", method: "POST", cookie: a.operator.cookie,
    body: { ...content, maintenanceOrderId: foreign.maintenanceOrderId } });
  expect(deniedLink.body.code, JSON.stringify(deniedLink.body)).toBe("INVALID_SOP_LINK");
  const created = await call(sop.POST, { path: "/api/sop", method: "POST", cookie: a.operator.cookie, body: content });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const id = String(created.body.revisionId);
  const path = "/api/sop/" + id;
  const params = { params: Promise.resolve({ id }) };
  const read = (cookie: string, query="") => call(request => sopRevision.GET(request, params), { path:path+query, cookie });
  const patch = (cookie: string, action: string, version: number, details = {}) => call(request => sopRevision.PATCH(request, params),
    { path, method: "PATCH", cookie, body: { action, editVersion: version, ...details } });
  expect((await read(a.viewer.cookie)).status).toBe(404);
  expect((await read(bCookie)).status).toBe(404);
  expect((await read(a.operator.cookie)).body.revision.maintenance_order_id).toBe(owned.maintenanceOrderId);
  expect((await read(a.admin.cookie,maintenanceScope)).status).toBe(404);
  expect((await list(a.admin.cookie)).body.procedures).toEqual([]);
  expect((await maintenanceDetail(a.viewer.cookie)).body.procedures).toEqual([]);
  const snapshots = await Promise.all([
    patch(a.operator.cookie, "save", 1, { ...content, title: "First change" }),
    patch(a.operator.cookie, "save", 1, { ...content, title: "Second change" }),
  ]);
  expect(snapshots.map(result => result.status).sort()).toEqual([200,409]);
  expect((await patch(a.viewer.cookie, "save", 2, content)).status).toBe(403);
  const upload = (name: string, bytes: string) => sopUpload.POST(new Request(ORIGIN + path + "/files", {
    method: "POST", headers: {
      origin: ORIGIN, cookie: a.operator.cookie, "x-file-name": encodeURIComponent(name), "x-edit-version": "2",
    }, body: bytes,
  }), params);
  const operatorToken = hashToken(a.operator.cookie.slice("cloudforge_session=".length));
  const { rows: [operatorSession] } = await testPool().query<{expires_at:Date}>(
    "SELECT expires_at FROM sessions WHERE token_hash=$1", [operatorToken],
  );
  try {
    const expired = await whileFileIsScanning(() => upload("interrupted.txt","Synthetic SOP material"), () =>
      testPool().query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1",[operatorToken]));
    expect(expired.status).toBe(401);
  } finally {
    await testPool().query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1",[operatorToken,operatorSession.expires_at]);
  }
  async function verifyUpload() {
    const eicar = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
    expect((await upload("probe.txt", eicar)).status).toBe(415);
    const file = await upload("procedure-notes.txt", "Evidence from synthetic records.");
    expect(file.status).toBe(201);
    return (await file.json()).id;
  }
  const fixtureScannerPort = process.env.CLOUDFORGE_CLAMAV_PORT;
  let fileId: string;
  try {
    if (process.env.CLOUDFORGE_CI_REAL_SCANNER === "true") process.env.CLOUDFORGE_CLAMAV_PORT = "3310";
    fileId = await verifyUpload();
  } finally {
    if (fixtureScannerPort) process.env.CLOUDFORGE_CLAMAV_PORT = fixtureScannerPort;
  }
  const download = (cookie: string, query="") => sopFile.GET(new Request(ORIGIN + "/api/sop/files/" + fileId + query,
    { headers: { cookie } }), { params: Promise.resolve({ id: fileId }) });
  expect((await download(a.viewer.cookie)).status).toBe(404);
  expect((await patch(a.operator.cookie, "submit", 3)).status).toBe(200);
  expect((await patch(a.operator.cookie, "approve", 4)).status).toBe(403);
  expect((await patch(bCookie, "approve", 4)).status).toBe(404);
  expect((await patch(a.admin.cookie, "approve", 4, { note: "Independent fixture review." })).status).toBe(200);
  expect((await patch(a.admin.cookie, "publish", 5)).status).toBe(200);
  try {
    const inFlight = await whileFileIsScanning(() => download(a.viewer.cookie,maintenanceScope), () =>
      testPool().query("UPDATE maintenance_work_orders SET assigned_to=NULL WHERE id=$1",[owned.maintenanceOrderId]));
    expect(inFlight.status).toBe(404);
    expect(inFlight.headers.get("content-disposition")).toBeNull();
    expect((await testPool().query(
      "SELECT 1 FROM audit_events WHERE action='sop.attachment_downloaded' AND details->>'fileId'=$1", [fileId],
    )).rowCount).toBe(0);
    expect((await list(a.viewer.cookie, "")).body.procedures).toEqual([]);
    expect((await list(a.viewer.cookie, scoped("production",productionJobId))).body.procedures).toEqual([]);
    for (const query of ["", "?export=true", scoped("production",productionJobId), scoped("engineering",engineeringDocumentId)]) {
      expect((await read(a.viewer.cookie,query)).status).toBe(404);
      expect((await download(a.viewer.cookie,query)).status).toBe(404);
    }
    expect((await patch(a.viewer.cookie, "acknowledge", 6)).status).toBe(404);
    expect((await testPool().query("SELECT 1 FROM sop_acknowledgements WHERE revision_id=$1",[id])).rowCount).toBe(0);
  } finally {
    await testPool().query(
      "UPDATE maintenance_work_orders SET assigned_to=(SELECT id FROM users WHERE email=$2) WHERE id=$1",
      [owned.maintenanceOrderId,a.viewer.email],
    );
  }
  expect((await maintenanceDetail(a.viewer.cookie)).body.procedures).toMatchObject([{id,identifier:content.identifier,revision:1}]);
  expect(await list(a.viewer.cookie)).toMatchObject({status:200,body:{
    operationalContext:"Maintenance work order", procedures:[{revision_id:id,revision:1,status:"published"}],
  }});
  expect((await list(a.admin.cookie, scoped("equipment",owned.assetId))).body.procedures).toEqual([]);
  expect((await list(a.admin.cookie, scoped("project",projectId))).body.procedures).toEqual([]);
  for (const [kind, record] of [["production",productionJobId],["engineering",engineeringDocumentId],["service",serviceJobId]]) {
    expect((await list(a.admin.cookie, scoped(kind,record))).body.procedures).toMatchObject([{revision_id:id}]);
    expect((await list(bCookie, scoped(kind,record))).status).toBe(404);
  }
  expect((await list(a.viewer.cookie, scoped("service",serviceJobId))).status).toBe(404);
  expect((await read(a.admin.cookie,scoped("equipment",owned.assetId))).status).toBe(404);
  expect(await read(a.admin.cookie,maintenanceScope)).toMatchObject({status:200,body:{
    revision:{status:"published"},canEdit:false,canApprove:false,history:[],approvals:[],
  }});
  const missingEquipment = await license(aOrg,3,["engineering"],4_000);
  try {
    expect((await list(a.viewer.cookie)).body.code).toBe("MODULE_NOT_LICENSED");
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[missingEquipment]);
  }
  const unavailableEngineering = await license(aOrg,3,["equipment"],5_000);
  try {
    expect(await maintenanceDetail(a.viewer.cookie)).toMatchObject({status:200,body:{procedures:[],proceduresAvailable:false}});
    expect((await read(a.viewer.cookie)).status).toBe(403);
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[unavailableEngineering]);
  }
  expect(await read(a.viewer.cookie)).toMatchObject({ status: 200, body: { revision: { status: "published" } } });
  expect((await download(bCookie)).status).toBe(404);
  expect(await (await download(a.viewer.cookie)).text()).toBe("Evidence from synthetic records.");
  expect((await download(a.admin.cookie,scoped("equipment",owned.assetId))).status).toBe(404);
  expect(await (await download(a.viewer.cookie,maintenanceScope)).text()).toBe("Evidence from synthetic records.");
  const exported = await sopRevision.GET(new Request(ORIGIN + path + "?export=true", { headers: { cookie: a.viewer.cookie } }), params);
  expect(exported.headers.get("content-disposition")).toContain("attachment");
  expect((await patch(a.viewer.cookie, "acknowledge", 6)).status).toBe(200);
  expect((await patch(a.viewer.cookie, "acknowledge", 6)).status).toBe(200);
  const assist = (cookie: string) => call(sopAssist.POST, { path: "/api/sop/assist", method: "POST", cookie,
    body: { sourceId: id, goal: "Select the fixture record review step." } });
  expect((await assist(a.operator.cookie)).body.code).toBe("SOP_ASSIST_UNAVAILABLE");
  let produced = 0;
  let validSelection = true;
  let changeProviderEntitlement: (() => Promise<void>) | undefined;
  const assistProvider = createHttpServer((request, response) => {
    request.resume();
    request.on("end", async () => {
      produced++;
      try {
        await changeProviderEntitlement?.();
      } catch {
        response.writeHead(500).end();
        return;
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ stepNumbers: [validSelection ? 1 : 2], instruction: "This provider text is never inserted." }));
    });
  });
  await new Promise<void>(resolve=>assistProvider.listen(0,"127.0.0.1",resolve));
  const providerKeys = ["CLOUDFORGE_SOP_DRAFT_PROVIDER_URL","CLOUDFORGE_SOP_DRAFT_PROVIDER_KEY"] as const;
  const previous = providerKeys.map(key=>process.env[key]);
  process.env.CLOUDFORGE_SOP_DRAFT_PROVIDER_URL = "http://127.0.0.1:"+(assistProvider.address() as AddressInfo).port;
  process.env.CLOUDFORGE_SOP_DRAFT_PROVIDER_KEY = randomUUID();
  let replacedDuringAssistance: string | undefined;
  try {
    expect((await assist(bCookie)).status).toBe(404);
    expect((await assist(a.viewer.cookie)).status).toBe(403);
    expect(produced).toBe(0);
    expect(await assist(a.operator.cookie)).toMatchObject({status:200,body:{
      source:{id,identifier:content.identifier,revision:1},suggestions:[{number:1,...content.steps[0]}],
    }});
    validSelection = false;
    expect((await assist(a.operator.cookie)).status).toBe(502);
    expect(produced).toBe(2);
    validSelection = true;
    changeProviderEntitlement = async () => {
      replacedDuringAssistance = await license(aOrg, 3, ["equipment"], 5_500);
    };
    expect(await assist(a.operator.cookie)).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
    expect(produced).toBe(3);
    const assistedAudits = await testPool().query(
      "SELECT id FROM audit_events WHERE entity_id=$1 AND action='sop.assisted_draft'", [created.body.id],
    );
    expect(assistedAudits.rows).toHaveLength(1);
  } finally {
    if (replacedDuringAssistance) {
      await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1", [replacedDuringAssistance]);
    }
    providerKeys.forEach((key,index)=>{ if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
    await new Promise<void>((resolve,reject)=>assistProvider.close(error=>error?reject(error):resolve()));
  }
  const revised = await patch(a.operator.cookie, "revise", 6);
  expect(revised.status).toBe(200);
  expect(revised.body.revisionId).not.toBe(id);
  const stored = await testPool().query("SELECT revision,status FROM sop_revisions WHERE procedure_id=$1 ORDER BY revision",[created.body.id]);
  expect(stored.rows).toEqual([{revision:1,status:"published"},{revision:2,status:"draft"}]);
  expect((await maintenanceDetail(a.operator.cookie)).body.procedures).toMatchObject([{id,revision:1}]);
  expect((await list(a.operator.cookie)).body.procedures).toMatchObject([{revision_id:id,revision:1}]);
  const secondId = String(revised.body.revisionId);
  const second = (action: string, version: number, cookie: string) => call(
    request => sopRevision.PATCH(request, {params:Promise.resolve({id:secondId})}),
    {path:"/api/sop/"+secondId,method:"PATCH",cookie,body:{action,editVersion:version}},
  );
  expect((await second("submit",1,a.operator.cookie)).status).toBe(200);
  expect((await second("reject",2,a.admin.cookie)).status).toBe(200);
  expect((await patch(a.admin.cookie,"archive",6)).status).toBe(200);
  expect((await maintenanceDetail(a.viewer.cookie)).body.procedures).toEqual([]);
  expect((await read(a.viewer.cookie)).status).toBe(404);
  expect((await download(a.viewer.cookie)).status).toBe(404);
  expect((await list(a.admin.cookie)).body.procedures).toEqual([]);
  expect((await read(a.admin.cookie,maintenanceScope)).status).toBe(404);
  expect((await download(a.admin.cookie,maintenanceScope)).status).toBe(404);
  const events = await testPool().query("SELECT action FROM audit_events WHERE entity_id=$1",[created.body.id]);
  expect(events.rows.map(row=>row.action)).toEqual(expect.arrayContaining(["sop.created","sop.approve","sop.publish","sop.acknowledged","sop.reject","sop.archive"]));
  expect(events.rows.filter(row=>row.action==="sop.acknowledged")).toHaveLength(1);
});

it("requires current staff authority and equipment entitlement before registry mutations", async () => {
  const db = testPool();
  const path = "/api/operations/equipment";
  const fixture = { assetTag: "EQUIPMENT-AUTHORITY", name: "Synthetic equipment", customerSite: "Qualification facility" };
  const { rows: [operator] } = await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [a.operator.email]);
  const setOperatorRole = (role: "operator" | "viewer") => db.query(
    "UPDATE organization_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2",
    [aOrg, operator.id, role],
  );
  try {
    const denied = await equipmentRegistry.POST(delayedRequest(path, "POST", a.operator.cookie, fixture, () => setOperatorRole("viewer")));
    expect(denied.status).toBe(403);
    expect((await db.query("SELECT id FROM engineering_assets WHERE organization_id=$1 AND asset_tag=$2",
      [aOrg, fixture.assetTag])).rows).toEqual([]);
  } finally {
    await setOperatorRole("operator");
  }
  const legacyPath = "/api/operations/assets";
  const legacyFixture = { asset_tag: fixture.assetTag, name: fixture.name, customer_site: fixture.customerSite };
  try {
    const denied = await resources.POST(
      delayedRequest(legacyPath, "POST", a.operator.cookie, legacyFixture, () => setOperatorRole("viewer")),
      { params: Promise.resolve({ resource: "assets" }) },
    );
    expect(denied.status).toBe(403);
    expect((await db.query("SELECT id FROM engineering_assets WHERE organization_id=$1 AND asset_tag=$2",
      [aOrg, fixture.assetTag])).rows).toEqual([]);
  } finally {
    await setOperatorRole("operator");
  }

  const registered = await call(equipmentRegistry.POST, { path, method: "POST", cookie: a.operator.cookie, body: fixture });
  expect(registered.status).toBe(201);
  const id = String(registered.body.id);
  const detailPath = path + "/" + id;
  const params = { params: Promise.resolve({ id }) };
  let replacement: string | undefined;
  try {
    const denied = await equipment.PATCH(delayedRequest(detailPath, "PATCH", a.operator.cookie,
      { name: "Update after withdrawal" }, async () => {
        replacement = await license(aOrg, 3, ["inventory"], 7_500);
      }), params);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "MODULE_NOT_LICENSED" });
  } finally {
    if (replacement) await db.query("DELETE FROM organization_licenses WHERE license_id=$1", [replacement]);
  }
  expect((await db.query("SELECT name,status FROM engineering_assets WHERE id=$1", [id])).rows)
    .toEqual([{ name: fixture.name, status: "active" }]);
  const modifications = () => db.query("SELECT action FROM audit_events WHERE entity_id=$1 AND action='equipment.updated'", [id]);
  expect((await modifications()).rows).toEqual([]);
  const updated = await call(request => equipment.PATCH(request, params), {
    path: detailPath, method: "PATCH", cookie: a.operator.cookie, body: { name: "Authorized registry update" },
  });
  expect(updated.status).toBe(200);
  const retired = await call(request => equipment.DELETE(request, params), {
    path: detailPath, method: "DELETE", cookie: a.operator.cookie,
  });
  expect(retired.body).toMatchObject({ id, status: "retired" });
  expect((await modifications()).rows).toHaveLength(2);
});

it("rechecks staff authority before generic operational status changes", async () => {
  const path = "/api/operations/projects";
  const project = await call(request => resources.POST(request,{params:Promise.resolve({resource:"projects"})}), {
    path, method: "POST", cookie: a.operator.cookie,
    body: { code: "CURRENT-PROJECT-AUTH", name: "Status fixture", customer: "Synthetic customer" },
  });
  expect(project.status).toBe(201);
  const id = String(project.body.id);
  const params = { params: Promise.resolve({ id, resource: "projects" }) };
  const db = testPool();
  const token = hashToken(a.operator.cookie.split("=")[1]);
  const { rows: [session] } = await db.query<{ expires_at: Date }>("SELECT expires_at FROM sessions WHERE token_hash=$1", [token]);
  try {
    const denied = await resourceStatus.PATCH(delayedRequest(path+"/"+id,"PATCH",a.operator.cookie,{status:"active"},
      () => db.query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1", [token])), params);
    expect(denied.status).toBe(401);
    expect((await db.query("SELECT status FROM projects WHERE id=$1", [id])).rows).toEqual([{ status: "planned" }]);
  } finally {
    await db.query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1", [token, session.expires_at]);
  }
  const authorized = await call(request => resourceStatus.PATCH(request,params), {
    path: path+"/"+id, method: "PATCH", cookie: a.operator.cookie, body: { status: "active" },
  });
  expect(authorized.body).toMatchObject({ id, status: "active" });
});

it("requires current authority to persist a reviewed maintenance request", async () => {
  const db = testPool();
  const asset = await call(equipmentRegistry.POST, {
    path: "/api/operations/equipment", method: "POST", cookie: a.admin.cookie,
    body: { assetTag: "MAINTENANCE-INTAKE-AUTH", name: "Maintenance intake fixture", customerSite: "Isolated facility" },
  });
  expect(asset.status).toBe(201);
  const path = "/api/operations/maintenance/work-orders";
  const draft = {
    assetId: asset.body.id, title: "Reviewed synthetic voice request", description: "Inspect the synthetic fixture.",
    controlledWorkflow: true, idempotencyKey: "reviewed-maintenance-request",
  };
  const { rows: [operator] } = await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [a.operator.email]);
  const changeRole = async (role: "operator" | "viewer") => {
    const changed = await db.query("UPDATE organization_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2",
      [aOrg, operator.id, role]);
    expect(changed.rowCount).toBe(1);
  };
  try {
    const refused = await workOrders.POST(delayedRequest(path,"POST",a.operator.cookie,draft,() => changeRole("viewer")));
    expect(refused.status).toBe(403);
  } finally {
    await changeRole("operator");
  }
  let replacement: string | undefined;
  try {
    const refused = await workOrders.POST(delayedRequest(path,"POST",a.operator.cookie,draft,async () => {
      replacement = await license(aOrg, 3, ["inventory"], 7_500);
    }));
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "MODULE_NOT_LICENSED" });
  } finally {
    if (replacement) await db.query("DELETE FROM organization_licenses WHERE license_id=$1", [replacement]);
  }
  const persisted = () => db.query(
    "SELECT id,status,description FROM maintenance_work_orders WHERE organization_id=$1 AND intake_key=$2",
    [aOrg, draft.idempotencyKey],
  );
  expect((await persisted()).rows).toEqual([]);
  const submit = () => call(workOrders.POST, { path, method: "POST", cookie: a.operator.cookie, body: draft });
  const created = await submit();
  expect(created.status).toBe(201);
  expect((await submit()).body.id).toBe(created.body.id);
  expect((await persisted()).rows).toEqual([
    { id: created.body.id, status: "requested", description: draft.description },
  ]);
});

it("requires current staff authority and entitlement when an SOP mutation starts", async () => {
  const db = testPool();
  const draft = {
    identifier: "SOP-CURRENT-AUTHORITY",
    title: "Synthetic review procedure",
    steps: [{ instruction: "Record the fixture result." }],
  };
  const { rows: [operator] } = await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [a.operator.email]);
  const setOperatorRole = async (role: "viewer" | "operator") => {
    const result = await db.query("UPDATE organization_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2", [aOrg, operator.id, role]);
    expect(result.rowCount).toBe(1);
  };
  try {
    const demoted = await sop.POST(delayedRequest("/api/sop", "POST", a.operator.cookie, draft, () => setOperatorRole("viewer")));
    expect(demoted.status).toBe(403);
    expect((await db.query("SELECT id FROM sop_procedures WHERE organization_id=$1 AND identifier=$2", [aOrg, draft.identifier])).rows).toEqual([]);
  } finally {
    await setOperatorRole("operator");
  }
  const created = await call(sop.POST, { path: "/api/sop", method: "POST", cookie: a.operator.cookie, body: draft });
  expect(created.status).toBe(201);
  const id = String(created.body.revisionId);
  const path = "/api/sop/" + id;
  const params = { params: Promise.resolve({ id }) };
  const transition = (cookie: string, action: string, editVersion: number) => call(
    request => sopRevision.PATCH(request, params), { path, method: "PATCH", cookie, body: { action, editVersion } },
  );
  expect((await transition(a.operator.cookie, "submit", 1)).status).toBe(200);
  const approval = { action: "approve", editVersion: 2 };
  const adminToken = hashToken(a.admin.cookie.split("=")[1]);
  const { rows: [adminSession] } = await db.query<{ expires_at: Date }>("SELECT expires_at FROM sessions WHERE token_hash=$1", [adminToken]);
  try {
    const expired = await sopRevision.PATCH(delayedRequest(path, "PATCH", a.admin.cookie, approval, () =>
      db.query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1", [adminToken])), params);
    expect(expired.status).toBe(401);
  } finally {
    await db.query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1", [adminToken, adminSession.expires_at]);
  }
  let replacement: string | undefined;
  try {
    const unlicensed = await sopRevision.PATCH(delayedRequest(path, "PATCH", a.admin.cookie, approval, async () => {
      replacement = await license(aOrg, 3, ["equipment"], 7_000);
    }), params);
    expect(unlicensed.status).toBe(403);
    expect(await unlicensed.json()).toMatchObject({ code: "MODULE_NOT_LICENSED" });
  } finally {
    if (replacement) await db.query("DELETE FROM organization_licenses WHERE license_id=$1", [replacement]);
  }
  expect((await db.query("SELECT status,edit_version FROM sop_revisions WHERE id=$1", [id])).rows)
    .toEqual([{ status: "review", edit_version: 2 }]);
  const approvals = () => db.query("SELECT actor_user_id FROM audit_events WHERE entity_id=$1 AND action='sop.approve'", [created.body.id]);
  expect((await approvals()).rows).toEqual([]);
  await db.query(`
    CREATE FUNCTION fixture_interrupt_sop_approval() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.action='sop.approve' AND NEW.entity_type='sop_procedure' THEN
        RAISE EXCEPTION 'Synthetic SOP audit write interruption';
      END IF;
      RETURN NEW;
    END; $$;
    CREATE TRIGGER fixture_interrupt_sop_approval BEFORE INSERT ON audit_events
      FOR EACH ROW EXECUTE FUNCTION fixture_interrupt_sop_approval();
  `);
  try {
    expect((await transition(a.admin.cookie, "approve", 2)).status).toBe(500);
    expect((await approvals()).rows).toEqual([]);
    expect((await db.query("SELECT status,edit_version FROM sop_revisions WHERE id=$1", [id])).rows)
      .toEqual([{ status: "review", edit_version: 2 }]);
  } finally {
    await db.query(`
      DROP TRIGGER fixture_interrupt_sop_approval ON audit_events;
      DROP FUNCTION fixture_interrupt_sop_approval();
    `);
  }
  const retries = await Promise.all([transition(a.admin.cookie, "approve", 2), transition(a.admin.cookie, "approve", 2)]);
  expect(retries.map(response => response.status).sort()).toEqual([200, 409]);
  expect((await transition(a.admin.cookie, "publish", 3)).status).toBe(200);
  expect((await approvals()).rows).toEqual([{ actor_user_id: a.admin.id }]);
  expect((await db.query("SELECT status,edit_version FROM sop_revisions WHERE id=$1", [id])).rows)
    .toEqual([{ status: "published", edit_version: 4 }]);
});

it("previews preventive maintenance checklist suggestions from effective equipment procedures and saves only after review", async () => {
  const createAsset = (tag: string) => call(request => resources.POST(request, { params: Promise.resolve({resource:"assets"}) }), {
    path:"/api/operations/assets", method:"POST", cookie:a.admin.cookie,
    body:{asset_tag:tag,name:"Draft assistance test fixture",customer_site:"Synthetic plant"},
  });
  const asset = await createAsset("MAINT-DRAFT-FIXTURE");
  const other = await createAsset("MAINT-DRAFT-OTHER");
  expect([asset.status, other.status]).toEqual([201,201]);
  const assetId = asset.body.id;
  const step = { instruction:"Record the fixture observation.", check:"Review the synthetic observation log." };
  const created = await call(sop.POST, { path:"/api/sop", method:"POST", cookie:a.operator.cookie,
    body:{ identifier:"MAINTENANCE-DRAFT-01", title:"Synthetic inspection checklist", assetId, steps:[step] },
  });
  expect(created.status).toBe(201);
  const sourceId = created.body.revisionId;
  const revise = (action: string, editVersion: number, cookie: string) => call(
    request => sopRevision.PATCH(request,{params:Promise.resolve({id:sourceId})}), {
      path:`/api/sop/${sourceId}`, method:"PATCH", cookie, body:{action,editVersion},
    },
  );
  expect((await revise("submit",1,a.operator.cookie)).status).toBe(200);
  expect((await revise("approve",2,a.admin.cookie)).status).toBe(200);
  expect((await revise("publish",3,a.admin.cookie)).status).toBe(200);
  const assist = (cookie: string, equipment = assetId) => call(maintenanceDraft.POST,{ path:"/api/operations/maintenance/plans/assist",
    method:"POST", cookie, body:{assetId:equipment,sourceId,goal:"Select the synthetic inspection check."},
  });
  expect((await assist(a.operator.cookie)).status).toBe(503);
  let providerCalls = 0;
  let archiveBeforeResponse = false;
  const server = createHttpServer((request, response) => {
    request.resume();
    request.once("end", async () => {
      providerCalls++;
      if (archiveBeforeResponse) {
        const archived = await revise("archive",4,a.admin.cookie);
        if (archived.status !== 200) { response.writeHead(500).end(); return; }
      }
      response.end(JSON.stringify({stepNumbers:[1], instructions:"Unexpected generation is ignored"}));
    });
  });
  await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
  const keys = ["CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_URL","CLOUDFORGE_MAINTENANCE_DRAFT_PROVIDER_KEY"] as const;
  const previous = keys.map(key=>process.env[key]);
  process.env[keys[0]] = "http://127.0.0.1:"+(server.address() as AddressInfo).port;
  process.env[keys[1]] = randomUUID();
  const name = "Synthetic reviewed plan";
  const newPlan = { assetId, name, triggerType:"calendar", intervalDays:90, nextDueAt:new Date(Date.now()-3_600_000).toISOString(),
    sourceSopRevisionId:sourceId, checklist:[{ label:step.check, required:true }],
  };
  const save = (body: Record<string,unknown>) => call(maintenancePlans.POST,{ path:"/api/operations/maintenance/plans",
    method:"POST", cookie:a.operator.cookie, body,
  });
  try {
    expect((await assist(a.viewer.cookie)).status).toBe(403);
    expect((await assist(bCookie)).status).toBe(404);
    expect((await assist(a.operator.cookie, other.body.id)).status).toBe(404);
    expect(providerCalls).toBe(0);
    expect(await assist(a.operator.cookie)).toMatchObject({status:200,body:{
      source:{id:sourceId,revision:1}, suggestions:[{...step,number:1}],
    }});
    expect((await testPool().query("SELECT count(*)::int AS count FROM maintenance_plans WHERE asset_id=$1",[assetId])).rows[0].count).toBe(0);
    expect(await save(newPlan)).toMatchObject({status:400,body:{code:"REVIEW_REQUIRED"}});
    expect(await save({...newPlan,assetId:other.body.id,reviewed:true})).toMatchObject({status:404,body:{code:"SOP_SOURCE_NOT_FOUND"}});
    const saved = await save({...newPlan, reviewed:true});
    expect(saved.status).toBe(201);
    expect((await testPool().query(`SELECT mp.source_sop_revision_id,mp.is_active,c.label,a.details->'reviewed' AS reviewed
      FROM maintenance_plans mp JOIN maintenance_plan_checklist c ON c.plan_id=mp.id
      JOIN audit_events a ON a.entity_id=mp.id AND a.action='maintenance.plan.created' WHERE mp.id=$1`,[saved.body.id])).rows)
      .toEqual([{source_sop_revision_id:sourceId,is_active:true,label:step.check,reviewed:true}]);
    const runScheduler = () => call(maintenanceScheduler.POST,{ path:"/api/operations/maintenance/scheduler", method:"POST", cookie:a.operator.cookie });
    const generated = () => testPool().query("SELECT id FROM maintenance_work_orders WHERE plan_id=$1",[saved.body.id]);
    expect((await runScheduler()).status).toBe(200);
    expect((await generated()).rows).toHaveLength(1);
    await testPool().query(`INSERT INTO audit_events(actor_user_id,organization_id,action,entity_type,entity_id)
      SELECT u.id,$1,'draft_assistance.requested','organization',$1 FROM users u
      CROSS JOIN generate_series(1,20) WHERE u.email=$2`, [aOrg,a.admin.email]);
    expect(await assist(a.admin.cookie)).toMatchObject({status:429,body:{code:"DRAFT_ASSISTANCE_LIMIT"}});
    expect(providerCalls).toBe(1);
    archiveBeforeResponse = true;
    expect(await assist(a.operator.cookie)).toMatchObject({status:404,body:{code:"SOP_SOURCE_NOT_FOUND"}});
    expect(await save({...newPlan,reviewed:true})).toMatchObject({status:404,body:{code:"SOP_SOURCE_NOT_FOUND"}});
    await testPool().query("UPDATE maintenance_plans SET next_due_at=now()-interval '1 day' WHERE id=$1",[saved.body.id]);
    expect(await runScheduler()).toMatchObject({status:200,body:{obsoleteSources:1}});
    expect((await generated()).rows).toHaveLength(1);
    expect(providerCalls).toBe(2);
    expect((await testPool().query("SELECT id FROM audit_events WHERE entity_id=$1 AND action='maintenance.assisted_draft'",[created.body.id])).rows)
      .toHaveLength(1);
  } finally {
    keys.forEach((key,index)=>{ if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  }
});

it("requires customer opt-in, MFA, a time-limited equipment grant and separate elevated approval", async () => {
  const asset = await call(request => resources.POST(request, {params:Promise.resolve({resource:"assets"})}), {
    path:"/api/operations/assets", method:"POST", cookie:a.admin.cookie,
    body:{asset_tag:"EMERGENCY-DIAG",name:"Diagnostics fixture",customer_site:"Isolated test"},
  });
  expect(asset.status).toBe(201);
  const assetId = String(asset.body.id);
  const act = (cookie: string, action: string, body = {}) => call(diagnostics.POST, {
    path:"/api/diagnostics",method:"POST",cookie,body:{action,...body},
  });
  const lookup = (cookie: string, id: string, report = "") => call(
    request=>diagnosticSnapshot.GET(request,{params:Promise.resolve({id})}),
    {path:"/api/diagnostics/"+id+report,cookie},
  );
  expect((await act(a.admin.cookie,"enable",{assetId})).body.code).toBe("DIAGNOSTICS_MFA_REQUIRED");
  const actors = [a.admin, a.operator, a.viewer, { email:"second-tenant-admin@example.test", cookie:bCookie }];
  await testPool().query(
    "UPDATE users SET mfa_enabled=true,mfa_secret_encrypted='synthetic-session-fixture' WHERE email=ANY($1)",
    [actors.map(actor=>actor.email)],
  );
  await testPool().query("UPDATE sessions SET mfa_verified=true WHERE token_hash=ANY($1)",
    [actors.map(actor=>hashToken(actor.cookie.split("=")[1]))]);
  try {
    const request = (scope: string) => act(a.operator.cookie,"request", {assetId,scope,purpose:"Review isolated equipment observations",durationMinutes:5});
    expect((await request("read_only")).status).toBe(404);
    expect((await act(a.operator.cookie,"enable",{assetId})).status).toBe(403);
    expect((await act(a.admin.cookie,"enable",{assetId})).status).toBe(200);
    expect((await act(bCookie,"enable",{assetId})).status).toBe(404);
    const pending=await request("read_only");
    expect(pending.status,JSON.stringify(pending.body)).toBe(201);
    const id=String(pending.body.id);
    expect((await request("read_only")).status).toBe(409);
    expect((await lookup(a.operator.cookie,id)).status).toBe(403);
    expect((await act(a.admin.cookie,"approve",{id})).status).toBe(200);
    const sample=await call(simulate.POST,{path:"/api/operations/telemetry/simulate",method:"POST",cookie:a.operator.cookie,body:{assetId,mode:"stopped"}});
    expect(sample.status,JSON.stringify(sample.body)).toBe(200);
    expect((await lookup(bCookie,id)).status).toBe(404);
    expect((await lookup(a.viewer.cookie,id)).status).toBe(404);
    const readings=await lookup(a.operator.cookie,id);
    expect(readings.status,JSON.stringify(readings.body)).toBe(200);
    expect(readings.body.equipment.asset_tag).toBe("EMERGENCY-DIAG");
    expect(readings.body.readings).toEqual(expect.arrayContaining([expect.objectContaining({provider:"simulated",quality:"good"})]));
    const note=await act(a.operator.cookie,"note",{id,notes:"Observed a synthetic machine stop."});
    expect(note.status,JSON.stringify(note.body)).toBe(200);
    expect((await lookup(a.operator.cookie,id,"?report=true")).body.notes).toHaveLength(1);
    await testPool().query(`
      CREATE FUNCTION test_delay_diagnostic_report() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action='diagnostics.report_exported' THEN PERFORM pg_sleep(2); END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER test_delay_diagnostic_report BEFORE INSERT ON audit_events
        FOR EACH ROW EXECUTE FUNCTION test_delay_diagnostic_report();
    `);
    try {
      await testPool().query("UPDATE diagnostic_requests SET expires_at=clock_timestamp()+interval '1.5 seconds' WHERE id=$1",[id]);
      const started = performance.now();
      const expiredReport = await lookup(a.operator.cookie,id,"?report=true");
      expect(performance.now() - started).toBeGreaterThanOrEqual(1900);
      expect(expiredReport).toMatchObject({status:403,body:{code:"DIAGNOSTICS_SESSION_DENIED"}});
      expect(expiredReport.body.equipment).toBeUndefined();
      expect((await testPool().query(`
        SELECT count(*)::int AS reports FROM audit_events WHERE entity_id=$1 AND action='diagnostics.report_exported'`,
        [id],
      )).rows).toEqual([{reports:1}]);
    } finally {
      await testPool().query("DROP TRIGGER test_delay_diagnostic_report ON audit_events; DROP FUNCTION test_delay_diagnostic_report()");
    }
    expect((await lookup(a.operator.cookie,id)).status).toBe(403);

    const elevated=await request("elevated");
    expect(elevated.status).toBe(201);
    const elevatedId=String(elevated.body.id);
    expect((await act(a.admin.cookie,"approve",{id:elevatedId})).status).toBe(400);
    expect((await act(a.admin.cookie,"approve",{id:elevatedId,confirmElevated:true,note:"Approved fixture review scope."})).status).toBe(200);
    expect((await lookup(a.operator.cookie,elevatedId)).status).toBe(403);
    expect((await act(a.operator.cookie,"write",{id:elevatedId})).status).toBe(403);

    const next=String((await request("read_only")).body.id);
    expect((await act(a.admin.cookie,"approve",{id:next})).status).toBe(200);
    const holding = await testPool().connect();
    const reads: Array<ReturnType<typeof lookup>> = [];
    let revoking: ReturnType<typeof act> | undefined;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await holding.query("BEGIN");
      const blocker = (await holding.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0].pid;
      await holding.query("SELECT asset_id FROM diagnostic_settings WHERE asset_id=$1 FOR SHARE", [assetId]);
      await holding.query("SELECT id FROM diagnostic_requests WHERE id=$1 FOR SHARE", [next]);
      reads.push(lookup(a.operator.cookie,next), lookup(a.operator.cookie,next));
      const passed = await Promise.race([
        Promise.all(reads).then(results => results.every(result => result.status === 200)),
        new Promise<false>(resolve => { deadline = setTimeout(() => resolve(false), 2_000); }),
      ]);
      expect(passed).toBe(true);
      revoking = act(a.admin.cookie,"revoke",{id:next});
      let waitsForReaders = false;
      for (let attempt = 0; !waitsForReaders && attempt < 40; attempt++) {
        waitsForReaders = !!(await testPool().query(
          "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND usename=$2", [blocker, APP_DB_ROLE],
        )).rowCount;
        if (!waitsForReaders) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waitsForReaders).toBe(true);
    } finally {
      clearTimeout(deadline);
      await holding.query("ROLLBACK");
      holding.release();
      await Promise.allSettled([...reads, revoking]);
    }
    expect((await revoking)?.status).toBe(200);
    expect((await lookup(a.operator.cookie,next)).status).toBe(403);

    const oldSession = String((await request("read_only")).body.id);
    expect((await act(a.admin.cookie,"approve",{id:oldSession})).status).toBe(200);
    expect((await lookup(a.operator.cookie,oldSession)).body.readings).not.toHaveLength(0);
    const pendingScope = (await testPool().query<{id:string}>(
      `INSERT INTO diagnostic_requests(organization_id,asset_id,requester_id,scope,purpose,duration_minutes,asset_scope_revision)
       VALUES ($1,$2,(SELECT id FROM users WHERE email=$3),'read_only','Another technician before ownership change',5,0) RETURNING id`,
      [aOrg,assetId,a.viewer.email],
    )).rows[0].id;
    const account = await call(customers.POST,{path:"/api/customers",method:"POST",cookie:a.admin.cookie,
      body:{code:"DIAGNOSTIC-CUTOVER",company_name:"Customer receiving equipment"}});
    expect(account.status).toBe(201);
    const accountId = String(account.body.id);
    const linked = await call(req => customerDetail.PATCH(req,{params:Promise.resolve({id:accountId})}),
      {path:"/api/customers/"+accountId,method:"PATCH",cookie:a.admin.cookie,body:{action:"link",resource:"equipment",id:assetId}});
    expect(linked.status).toBe(200);
    expect(await lookup(a.operator.cookie,oldSession)).toMatchObject({status:403,body:{code:"DIAGNOSTICS_SCOPE_CHANGED"}});
    expect((await act(a.operator.cookie,"note",{id:oldSession,notes:"Late note"})).status).toBe(403);
    expect(await act(a.admin.cookie,"approve",{id:pendingScope})).toMatchObject({status:409,body:{code:"DIAGNOSTICS_SCOPE_CHANGED"}});
    expect((await request("read_only")).status).toBe(404);
    expect((await call(diagnostics.GET,{path:"/api/diagnostics",cookie:a.operator.cookie})).body.requests)
      .toEqual(expect.arrayContaining([expect.objectContaining({id:oldSession,scope_changed:true})]));
    expect((await act(a.admin.cookie,"enable",{assetId})).status).toBe(200);
    const fresh = await request("read_only");
    expect(fresh.status).toBe(201);
    expect((await act(a.admin.cookie,"approve",{id:fresh.body.id})).status).toBe(200);
    const newScope = await lookup(a.operator.cookie,String(fresh.body.id));
    expect(newScope).toMatchObject({status:200,body:{readings:[],communication:[]}});
    // Simulation stamps readings at minute boundaries. Advance just the fixture clock across the cutover.
    vi.useFakeTimers({toFake:["Date"]});
    try {
      vi.setSystemTime(Math.floor(Date.now()/60_000)*60_000 + 60_000);
      expect((await call(simulate.POST,{path:"/api/operations/telemetry/simulate",method:"POST",cookie:a.operator.cookie,
        body:{assetId,mode:"normal"}})).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
    expect((await lookup(a.operator.cookie,String(fresh.body.id))).body.readings).not.toHaveLength(0);
    await expect(testPool().query("UPDATE diagnostic_requests SET asset_scope_revision=1 WHERE id=$1",[oldSession]))
      .rejects.toThrow("diagnostic approval scope is immutable");
    // A privileged restoration to the original ownership still requires a fresh grant.
    await testPool().query("UPDATE engineering_assets SET customer_id=NULL,customer_facility_id=NULL WHERE id=$1",[assetId]);
    expect((await act(a.admin.cookie,"enable",{assetId})).status).toBe(200);
    expect((await lookup(a.operator.cookie,oldSession)).status).toBe(403);
    expect((await lookup(a.operator.cookie,String(fresh.body.id))).status).toBe(403);
    expect((await testPool().query("SELECT diagnostic_scope_revision FROM engineering_assets WHERE id=$1",[assetId])).rows)
      .toEqual([{diagnostic_scope_revision:"2"}]);

    const rejected=String((await request("read_only")).body.id);
    expect((await act(a.admin.cookie,"reject",{id:rejected})).status).toBe(200);
    expect((await act(a.admin.cookie,"disable",{assetId})).status).toBe(200);
    expect((await request("read_only")).status).toBe(404);
    expect((await testPool().query("SELECT status FROM diagnostic_requests WHERE id=$1",[elevatedId])).rows).toEqual([{status:"revoked"}]);
    const events=await testPool().query("SELECT action FROM audit_events WHERE entity_id=$1",[id]);
    expect(events.rows.map(row=>row.action)).toEqual(expect.arrayContaining(["diagnostics.requested","diagnostics.approve","diagnostics.snapshot_read","diagnostics.report_exported","diagnostics.note"]));
  } finally {
    await testPool().query("UPDATE users SET mfa_enabled=false,mfa_secret_encrypted=NULL WHERE email=ANY($1)",[actors.map(actor=>actor.email)]);
    await testPool().query("UPDATE sessions SET mfa_verified=false WHERE token_hash=ANY($1)",[actors.map(actor=>hashToken(actor.cookie.split("=")[1]))]);
  }
});

if (process.env.CLOUDFORGE_ENDURANCE_SECONDS) {
  it("runs the dedicated production HTTP endurance workload", async () => {
    const { runEndurance } = await import("./endurance-load");
    await runEndurance(root, [aOrg, bOrg], a.admin.email, Number(process.env.CLOUDFORGE_ENDURANCE_SECONDS));
  }, 7_500_000);
}

it("persists the customer, facility, contact, opportunity and activity lifecycle under licensed tenant boundaries", async () => {
  const path = "/api/customers";
  const create = (cookie: string | undefined, code: string, company_name: string) =>
    call(customers.POST, { path, method: "POST", cookie, body: { code, company_name } });
  const list = (cookie?: string, query = "") => call(customers.GET, { path: path + query, cookie });
  const read = (id: string, cookie?: string) => call(
    request => customerDetail.GET(request, { params: Promise.resolve({ id }) }),
    { path: path + "/" + id, cookie },
  );
  const edit = (id: string, cookie: string, body: object) => call(
    request => customerDetail.PATCH(request, { params: Promise.resolve({ id }) }),
    { path: path + "/" + id, method: "PATCH", cookie, body },
  );

  expect((await list()).status).toBe(401);
  expect((await list(a.viewer.cookie)).status).toBe(403);
  const first = await create(a.operator.cookie, "CRM-TEST", "First tenant account");
  const other = await create(bCookie, "CRM-TEST", "Second tenant account");
  const unrelated = await create(a.admin.cookie, "CRM-SEPARATE", "Separate customer");
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  expect(other.status, JSON.stringify(other.body)).toBe(201);
  expect(unrelated.status, JSON.stringify(unrelated.body)).toBe(201);
  const id = first.body.id as string;
  expect((await create(a.admin.cookie, "crm-test", "Duplicate account")).status).toBe(409);
  expect((await read(id, bCookie)).status).toBe(404);
  expect((await edit(id, bCookie, { action: "archive", version: 1 })).status).toBe(404);
  const scoped = await list(a.admin.cookie, "?q=CRM-TEST");
  expect(scoped.body.customers.map((entry: { id: string }) => entry.id)).toEqual([id]);
  expect(scoped.cacheControl).toBe("private, no-store");

  const facilities = await Promise.all([
    edit(id, a.operator.cookie, { action: "facility", code: "PLANT-A", name: "Main facility" }),
    edit(id, a.operator.cookie, { action: "facility", code: "PLANT-B", name: "Service facility" }),
  ]);
  for (const result of facilities) expect(result.status, JSON.stringify(result.body)).toBe(200);
  const facilityId = facilities[0].body.id;
  const contact = { action: "contact", name: "Fixture Contact", email: "fixture@example.test", contact_role: "primary", facility_id: facilityId };
  expect((await edit(unrelated.body.id, a.admin.cookie, contact)).status).toBe(404);
  const saved = await edit(id, a.operator.cookie, contact);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect((await edit(id, a.operator.cookie, { ...contact, email: "FIXTURE@example.test" })).status).toBe(409);
  expect((await edit(id, a.operator.cookie, { action: "activity", kind: "meeting", contact_id: saved.body.id, summary: "Synthetic discovery meeting" })).status).toBe(200);

  const opportunity = await edit(id, a.operator.cookie, { action: "opportunity", title: "Fixture opportunity", currency: "USD", estimated_value: "123.45" });
  expect(opportunity.status, JSON.stringify(opportunity.body)).toBe(200);
  expect((await edit(id, a.operator.cookie, {
    action: "opportunity", id: opportunity.body.id, version: 1, title: "Fixture opportunity",
    stage: "won", currency: "USD", estimated_value: "999999999999.99", expected_close: "2027-06-30",
  })).status).toBe(200);

  const detail = await read(id, a.admin.cookie);
  expect(detail.status, JSON.stringify(detail.body)).toBe(200);
  expect(detail.body.customer).toMatchObject({ id, status: "active", version: 2 });
  expect(detail.body.facilities).toHaveLength(2);
  expect(detail.body.contacts).toHaveLength(1);
  expect(detail.body.opportunities).toMatchObject([
    { stage: "won", estimated_value: "999999999999.99", expected_close: "2027-06-30T00:00:00.000Z" },
  ]);
  expect(detail.body.activities).toMatchObject([{ kind: "meeting", contact_id: saved.body.id }]);
  expect(detail.body.activities[0].occurred_at).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  expect((await read(String(unrelated.body.id), a.admin.cookie)).body).toMatchObject({
    facilities: [], contacts: [], opportunities: [], activities: [],
  });

  const updated = await Promise.all([
    edit(id, a.operator.cookie, { action: "update", version: 2, company_name: "Updated account one", status: "active" }),
    edit(id, a.operator.cookie, { action: "update", version: 2, company_name: "Updated account two", status: "active" }),
  ]);
  expect(updated.map(result => result.status).sort()).toEqual([200, 409]);
  expect((await edit(id, a.operator.cookie, { action: "archive", version: 3 })).status).toBe(403);
  expect((await edit(id, a.admin.cookie, { action: "archive", version: 3 })).status).toBe(200);
  expect((await edit(id, a.admin.cookie, { ...contact, name: "Post-archive write" })).status).toBe(409);
  expect((await list(a.admin.cookie, "?status=archived")).body.customers).toMatchObject([{ id, status: "archived" }]);
  expect((await read(id, a.admin.cookie)).body.history.map((event: { action: string }) => event.action)).toContain("customer.archived");
  expect((await testPool().query("SELECT status,version FROM customers WHERE organization_id=$1 AND id=$2", [aOrg,id])).rows).toEqual([{status:"archived",version:4}]);
});

it("requires current staff authority and entitlement when a customer management mutation starts", async () => {
  const db = testPool();
  const path = "/api/customers";
  const customer = { code: "CRM-CURRENT-AUTHORITY", company_name: "Synthetic customer", status: "active" };
  const { rows: [operator] } = await db.query<{ id: string }>("SELECT id FROM users WHERE email=$1", [a.operator.email]);
  const setRole = async (role: "viewer" | "operator") => {
    const result = await db.query("UPDATE organization_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2", [aOrg, operator.id, role]);
    expect(result.rowCount).toBe(1);
  };
  try {
    const denied = await customers.POST(delayedRequest(path, "POST", a.operator.cookie, customer, () => setRole("viewer")));
    expect(denied.status).toBe(403);
    expect((await db.query("SELECT id FROM customers WHERE organization_id=$1 AND code=$2", [aOrg, customer.code])).rowCount).toBe(0);
  } finally {
    await setRole("operator");
  }
  const created = await call(customers.POST, { path, method: "POST", cookie: a.operator.cookie, body: customer });
  expect(created.status).toBe(201);
  const id = String(created.body.id);
  const customerPath = path + "/" + id;
  const params = { params: Promise.resolve({ id }) };
  const archive = { action: "archive", version: 1 };
  let replacement: string | undefined;
  try {
    const denied = await customerDetail.PATCH(delayedRequest(customerPath, "PATCH", a.admin.cookie, archive, async () => {
      replacement = await license(aOrg, 3, ["equipment"], 7_000);
    }), params);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "MODULE_NOT_LICENSED" });
  } finally {
    if (replacement) await db.query("DELETE FROM organization_licenses WHERE license_id=$1", [replacement]);
  }
  const currentState = () => db.query("SELECT status,version FROM customers WHERE id=$1", [id]);
  expect((await currentState()).rows).toEqual([{ status: "active", version: 1 }]);
  const portalEmails = ["authority-portal-a@example.test", "authority-portal-b@example.test"];
  const setAdminRole = (role: "admin" | "operator") =>
    db.query("UPDATE organization_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2", [aOrg, a.admin.id, role]);
  const portalInvite = (email: string) => ({ action: "portal_invite", email });
  const invitations = () => db.query("SELECT email FROM organization_invitations WHERE organization_id=$1 AND email=ANY($2::text[])", [aOrg, portalEmails]);
  const singleAvailableSeat = await license(aOrg, 4, undefined, 8000);
  try {
    const denied = await customerDetail.PATCH(
      delayedRequest(customerPath, "PATCH", a.admin.cookie, portalInvite(portalEmails[0]), () => setAdminRole("operator")), params,
    );
    expect(denied.status).toBe(403);
    expect((await invitations()).rowCount).toBe(0);
    await setAdminRole("admin");
    const attempts = await Promise.all(portalEmails.map(email => call(request => customerDetail.PATCH(request, params), {
      path: customerPath, method: "PATCH", cookie: a.admin.cookie, body: portalInvite(email),
    })));
    expect(attempts.map(attempt => attempt.status).sort()).toEqual([201, 409]);
    expect(attempts.find(attempt => attempt.status === 409)?.body.code).toBe("SEAT_CAPACITY_RESERVED");
    expect((await invitations()).rowCount).toBe(1);
  } finally {
    await setAdminRole("admin");
    await db.query("UPDATE organization_invitations SET revoked_at=now() WHERE organization_id=$1 AND email=ANY($2::text[])", [aOrg, portalEmails]);
    await db.query("DELETE FROM organization_licenses WHERE license_id=$1", [singleAvailableSeat]);
  }
  const archives = () => db.query("SELECT actor_user_id FROM audit_events WHERE entity_id=$1 AND action='customer.archived'", [id]);
  expect((await archives()).rows).toEqual([]);
  expect((await call(request => customerDetail.PATCH(request, params), {
    path: customerPath, method: "PATCH", cookie: a.admin.cookie, body: archive,
  })).status).toBe(200);
  expect((await currentState()).rows).toEqual([{ status: "archived", version: 2 }]);
  expect((await archives()).rows).toEqual([{ actor_user_id: a.admin.id }]);
});

it("validates, imports and exports customer master records without overwriting or crossing tenant boundaries", async () => {
  const path = "/api/customers";
  const heading = "code,company_name,status,notes\n";
  const first = "CRM-TRANSFER-FORMULA,=FIXTURE,active,Testing formula protection\n";
  const second = 'CRM-TRANSFER-SERVICE,"Fixture, Service",inactive,"Separate customer"\n';
  const importFile = (cookie: string, csv: string, preview = false) =>
    call(customers.POST, { path, method: "POST", cookie, body: { action: "import", csv, preview } });
  const exportFile = (cookie: string, filter = "") =>
    customers.GET(new Request(ORIGIN + path + "?format=csv&q=CRM-TRANSFER" + filter, { headers: { cookie } }));
  const rows = () => testPool().query("SELECT organization_id,code,company_name FROM customers WHERE code LIKE 'CRM-TRANSFER-%' ORDER BY organization_id,code");

  expect((await importFile(a.operator.cookie, heading + first)).status).toBe(403);
  expect((await exportFile(a.operator.cookie)).status).toBe(403);
  expect((await importFile(a.admin.cookie, heading + first + first.toLowerCase())).body.code).toBe("DUPLICATE_CUSTOMER_CODE");
  expect((await importFile(a.admin.cookie, heading + "x".repeat(24 * 1024))).status).toBe(413);
  expect(await importFile(a.admin.cookie, heading + first + second, true)).toMatchObject({
    status: 200, body: { newCustomers: 2, existingCustomers: 0 },
  });
  expect((await rows()).rowCount).toBe(0);

  const competing = await Promise.all([
    importFile(a.admin.cookie, heading + first + second),
    importFile(a.admin.cookie, heading + second + first),
  ]);
  expect(competing.map(result => result.status)).toEqual([200, 200]);
  expect(competing.map(result => result.body.newCustomers).sort()).toEqual([0, 2]);
  expect(competing.map(result => result.body.existingCustomers).sort()).toEqual([0, 2]);
  const conflict = await importFile(a.admin.cookie, heading
    + "CRM-TRANSFER-AAA,Must roll back,active,Temporary\n"
    + "CRM-TRANSFER-SERVICE,Conflicting company name,inactive,Changed notes\n");
  expect(conflict).toMatchObject({ status: 409, body: { code: "CUSTOMER_IMPORT_CONFLICT" } });
  expect((await rows()).rows).toEqual([
    { organization_id: aOrg, code: "CRM-TRANSFER-FORMULA", company_name: "=FIXTURE" },
    { organization_id: aOrg, code: "CRM-TRANSFER-SERVICE", company_name: "Fixture, Service" },
  ]);
  expect((await testPool().query(
    "SELECT count(*)::int AS count FROM audit_events WHERE organization_id=$1 AND action='customer.created' AND details->>'source'='csv_import'", [aOrg],
  )).rows).toEqual([{ count: 2 }]);
  expect(await importFile(bCookie, heading + "CRM-TRANSFER-FORMULA,Second organization,active,Same code\n"))
    .toMatchObject({ status: 200, body: { newCustomers: 1, existingCustomers: 0 } });

  const exported = await exportFile(a.admin.cookie, "&status=active");
  expect(exported.status).toBe(200);
  expect(exported.headers.get("content-disposition")).toBe('attachment; filename="cloudforge-customers.csv"');
  expect(exported.headers.get("cache-control")).toBe("private, no-store");
  expect((await exported.text()).split("\r\n").slice(1)).toEqual([
    '"CRM-TRANSFER-FORMULA","\'=FIXTURE","","","","","","active","Testing formula protection"', "",
  ]);
  expect(await (await exportFile(bCookie)).text()).toContain("Second organization");
  expect((await testPool().query(
    "SELECT details->>'count' AS count FROM audit_events WHERE organization_id=$1 AND action='customer.directory_exported'", [aOrg],
  )).rows).toEqual([{ count: "1" }]);
  const noCrm = await license(aOrg, 3, ["equipment"], 7_000);
  try {
    expect((await importFile(a.admin.cookie, heading + first)).body.code).toBe("MODULE_NOT_LICENSED");
    expect((await exportFile(a.admin.cookie)).status).toBe(403);
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1", [noCrm]);
  }
});

it("links CRM to existing equipment and projects without assigning an asset to another customer's project", async () => {
  const path = "/api/customers";
  const create = (code: string) => call(customers.POST, {
    path, cookie: a.admin.cookie, method: "POST", body: { code, company_name: code, status: "active" },
  });
  const one = await create("CRM-OWNER");
  const two = await create("CRM-FOREIGN");
  expect(one.status).toBe(201);
  expect(two.status).toBe(201);
  const project = await testPool().query<{ id: string }>(
    "INSERT INTO projects(organization_id,code,name,customer,created_by) VALUES($1,'CRM-LINK','CRM project','Historical name',$2) RETURNING id",
    [aOrg,a.admin.id],
  );
  const asset = await testPool().query<{ id: string }>(
    "INSERT INTO engineering_assets(organization_id,asset_tag,name,project_id,customer_site,created_by) VALUES($1,'CRM-ASSET','CRM asset',$2,'Historical site',$3) RETURNING id",
    [aOrg,project.rows[0].id,a.admin.id],
  );
  const assetId = asset.rows[0].id;
  const projectId = project.rows[0].id;
  const link = (id: string, resource: string, recordId: string, cookie = a.admin.cookie) => call(
    request => customerDetail.PATCH(request, { params: Promise.resolve({ id }) }),
    { path: path + "/" + id, cookie, method: "PATCH", body: { action: "link", resource, id: recordId } },
  );
  expect((await link(one.body.id, "project", projectId, a.operator.cookie)).status).toBe(403);
  expect((await link(one.body.id, "project", projectId)).status).toBe(200);
  expect((await link(two.body.id, "equipment", assetId)).status).toBe(409);
  expect((await link(one.body.id, "equipment", assetId)).status).toBe(200);
  const read = (id: string, cookie: string) => call(
    request => customerDetail.GET(request, { params: Promise.resolve({ id }) }), { path: path + "/" + id, cookie },
  );
  const result = await read(one.body.id,a.admin.cookie);
  expect(result.status,JSON.stringify(result.body)).toBe(200);
  expect(result.body.projects).toMatchObject([{ id: projectId, code: "CRM-LINK" }]);
  expect(result.body.equipment).toMatchObject([{ id: assetId, code: "CRM-ASSET" }]);
  expect((await read(two.body.id,a.admin.cookie)).body).toMatchObject({ projects:[], equipment:[], maintenance:[], service:[] });
  expect((await read(one.body.id,a.operator.cookie)).body).toMatchObject({ unlinkedProjects:[], unlinkedEquipment:[] });
  const crmOnly = await license(aOrg,3,["crm"],5_000);
  try {
    expect((await read(one.body.id,a.admin.cookie)).body).toMatchObject({
      projects:[], equipment:[], maintenance:[], service:[], unlinkedProjects:[], unlinkedEquipment:[],
      canLinkProjects:false, canLinkEquipment:false, canCreateQuoteService:false,
    });
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[crmOnly]);
  }
  expect((await testPool().query("SELECT customer,customer_id FROM projects WHERE id=$1", [projectId])).rows)
    .toEqual([{ customer: "Historical name", customer_id: one.body.id }]);
});

it("qualifies controlled maintenance intake, scheduling, completion and independent closure", async () => {
  const address = "/api/operations/maintenance/work-orders";
  const tech = await testPool().query<{ id: string }>("SELECT id FROM users WHERE email=$1", [a.viewer.email]);
  const asset = await testPool().query<{ id: string }>(
    "INSERT INTO engineering_assets(organization_id,asset_tag,name,customer_site,created_by) VALUES($1,'CMMS-TEST','CMMS asset','Fixture site',$2) RETURNING id",
    [aOrg,a.admin.id],
  );
  const payload = {
    assetId: asset.rows[0].id, title: "Isolated calibration", workType: "calibration", controlledWorkflow: true,
    idempotencyKey: "fixture-cmms-calibration", checklist: [{ label: "Document calibration result" }],
  };
  const create = (body = payload, cookie = a.operator.cookie) => call(workOrders.POST, { path: address, method: "POST", cookie, body });
  expect((await create(payload, a.viewer.cookie)).status).toBe(403);
  const submissions = await Promise.all([create(), create()]);
  for (const result of submissions) expect(result.status, JSON.stringify(result.body)).toBe(201);
  const id = submissions[0].body.id;
  expect(submissions[1].body.id).toBe(id);
  expect((await create({ ...payload, title: "Different work" })).status).toBe(409);
  const patch = (action: string, cookie: string, fields: object = {}, workOrderId = id) => call(
    request => workOrder.PATCH(request, { params: Promise.resolve({ id: workOrderId }) }),
    { path: address + "/" + workOrderId, method: "PATCH", cookie, body: { action, ...fields } },
  );
  const read = (cookie: string) => call(request => workOrder.GET(request, { params: Promise.resolve({ id }) }), {
    path: address + "/" + id, cookie,
  });
  expect((await read(bCookie)).status).toBe(404);
  expect((await patch("start", a.operator.cookie)).status).toBe(409);
  expect((await patch("review", a.operator.cookie)).body.status).toBe("under_review");
  expect((await patch("request_approval", a.operator.cookie)).body.status).toBe("awaiting_approval");
  expect((await patch("approve", a.operator.cookie)).status).toBe(403);
  expect((await patch("approve", a.admin.cookie)).body.status).toBe("approved");
  expect((await patch("plan", a.operator.cookie)).body.status).toBe("planned");
  const window = { scheduledStartAt: "2027-02-01T14:00:00.000Z", scheduledEndAt: "2027-02-01T15:00:00.000Z" };
  expect((await patch("schedule", a.operator.cookie, { ...window, scheduledEndAt: window.scheduledStartAt })).status).toBe(400);
  expect((await patch("schedule", a.operator.cookie, window)).body.status).toBe("scheduled");
  const alternate = await create({ ...payload, idempotencyKey: "fixture-cmms-overlap" });
  expect(alternate.status).toBe(201);
  expect((await patch("review", a.operator.cookie, {}, alternate.body.id)).status).toBe(200);
  expect((await patch("approve", a.admin.cookie, {}, alternate.body.id)).status).toBe(200);
  expect((await patch("plan", a.operator.cookie, {}, alternate.body.id)).status).toBe(200);
  expect((await patch("schedule", a.operator.cookie, window, alternate.body.id)).status).toBe(409);
  expect((await patch("cancel", a.operator.cookie, {}, alternate.body.id)).body.status).toBe("cancelled");

  expect((await patch("assign", a.operator.cookie, { assignedTo: bUserId })).status).toBe(404);
  const upload = (cookie: string, content: string, name = "calibration.txt") => workOrderAttachments.POST(new Request(
    ORIGIN+address+"/"+id+"/attachments",{method:"POST",headers:{cookie,origin:ORIGIN,"x-file-name":name},body:content},
  ),{params:Promise.resolve({id})});
  expect((await upload(a.viewer.cookie,"Before assignment")).status).toBe(403);
  expect((await upload(bCookie,"Unrelated organization")).status).toBe(404);
  expect((await patch("assign", a.operator.cookie, { assignedTo: tech.rows[0].id })).body.status).toBe("assigned");
  expect((await patch("start", a.viewer.cookie)).body.status).toBe("in_progress");
  expect((await upload(a.viewer.cookie,"EICAR qualification fixture")).status).toBe(415);
  const content = "Synthetic calibration evidence";
  const uploads = await Promise.all([upload(a.viewer.cookie,content),upload(a.viewer.cookie,content)]);
  expect(uploads.map(response=>response.status).sort()).toEqual([200,201]);
  const [firstFile,secondFile] = await Promise.all(uploads.map(response=>response.json()));
  expect(firstFile.id).toBe(secondFile.id);
  const fileId = String(firstFile.id);
  expect((await upload(a.viewer.cookie,"Changed content")).status).toBe(409);
  const download = (cookie: string, orderId = id) => workOrderAttachment.GET(new Request(
    ORIGIN+address+"/"+orderId+"/attachments/"+fileId,{headers:{cookie}},
  ),{params:Promise.resolve({id:orderId,fileId})});
  expect((await download(bCookie)).status).toBe(404);
  expect((await download(a.admin.cookie,alternate.body.id)).status).toBe(404);
  const token = hashToken(a.viewer.cookie.slice("cloudforge_session=".length));
  const { rows: [session] } = await testPool().query<{expires_at:Date}>("SELECT expires_at FROM sessions WHERE token_hash=$1",[token]);
  async function expireViewer() {
    await testPool().query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1",[token]);
  }
  for (const operation of [
    () => download(a.viewer.cookie),
    () => upload(a.viewer.cookie, "Synthetic file awaiting the scanner", "interrupted-calibration.txt"),
  ]) {
    try {
      const expired = await whileFileIsScanning(operation, expireViewer);
      expect(expired.status).toBe(401);
      expect(expired.headers.get("content-disposition")).toBeNull();
    } finally {
      await testPool().query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1",[token,session.expires_at]);
    }
  }
  const evidence = await download(a.admin.cookie);
  expect(evidence.status).toBe(200);
  expect(evidence.headers.get("content-disposition")).toContain("attachment;");
  expect(evidence.headers.get("cache-control")).toBe("private, no-store");
  expect(await evidence.text()).toBe(content);
  expect((await patch("wait_parts", a.viewer.cookie)).body.status).toBe("awaiting_parts");
  expect((await patch("start", a.viewer.cookie)).body.status).toBe("in_progress");
  expect((await patch("complete", a.viewer.cookie, { notes: "Performed the test calibration" })).status).toBe(409);
  const pending = await read(a.viewer.cookie);
  const checklistId = pending.body.checklist[0].id;
  expect((await call(request => workOrderChecklist.PATCH(request, { params: Promise.resolve({ id, checklistId }) }), {
    path: address + "/" + id + "/checklist/" + checklistId, method: "PATCH", cookie: a.viewer.cookie, body: { result: "pass" },
  })).status).toBe(200);
  expect((await patch("complete", a.viewer.cookie, { notes: "Performed the test calibration" })).body.status).toBe("completed");
  expect((await patch("close", a.operator.cookie)).status).toBe(409);
  expect((await patch("verify", a.viewer.cookie)).status).toBe(403);
  expect((await patch("verify", a.admin.cookie)).body.status).toBe("verified");
  expect((await patch("close", a.operator.cookie)).body.status).toBe("closed");
  expect((await upload(a.admin.cookie,"After closure","late.txt")).status).toBe(409);
  expect((await read(a.viewer.cookie)).body).toMatchObject({
    workOrder:{id, status: "closed", completed_by: tech.rows[0].id, verified_by: a.admin.id, completion_notes: "Performed the test calibration"},
    attachments:[{id:fileId,fileName:"calibration.txt",bytes:Buffer.byteLength(content)}],
  });
  expect((await testPool().query("SELECT uploaded_by,file_data FROM maintenance_work_order_attachments WHERE work_order_id=$1",[id])).rows)
    .toEqual([{uploaded_by:tech.rows[0].id,file_data:Buffer.from(content)}]);
  expect((await testPool().query("SELECT action FROM audit_events WHERE entity_id=$1 AND action LIKE 'maintenance.attachment_%' ORDER BY action",[id])).rows)
    .toEqual([{action:"maintenance.attachment_added"},{action:"maintenance.attachment_downloaded"}]);
  await expect(testPool().query("DELETE FROM maintenance_work_order_attachments WHERE id=$1",[fileId])).rejects.toThrow();
  const persisted = await testPool().query("SELECT status,controlled_workflow FROM maintenance_work_orders WHERE organization_id=$1 AND id=$2", [aOrg,id]);
  expect(persisted.rows).toEqual([{ status: "closed", controlled_workflow: true }]);
  const recorded = await testPool().query<{ event_type: string }>("SELECT event_type FROM maintenance_work_order_events WHERE work_order_id=$1 ORDER BY created_at", [id]);
  expect(recorded.rows.map(row => row.event_type)).toEqual([
    "created","reviewed","awaiting_approval","approved","planned","scheduled","assigned","started","awaiting_parts","started",
    "checklist_updated","completed","verified","closed",
  ]);
});

it("reserves, issues and reconciles maintenance parts without sharing stock claims between work orders", async () => {
  const path = "/api/operations/maintenance/work-orders";
  const sku = "CMMS-RESERVE";
  const source = { sku,location:"Reserve warehouse",bin:"Reserve bin" };
  const item = await call(inventory.POST,{path:"/api/inventory",method:"POST",cookie:a.admin.cookie,body:{
    ...source,name:"Fixture spare part",category:"Mechanical",unit:"ea",onHand:"5",reorder:"0",
  }});
  expect(item.status,JSON.stringify(item.body)).toBe(201);
  const { rows: [project] } = await testPool().query<{ id: string }>(
    "INSERT INTO projects(organization_id,code,name,customer,created_by) VALUES($1,'CMMS-RESERVATION-JOB','Maintenance project','Fixture customer',$2) RETURNING id",
    [aOrg,a.admin.id],
  );
  const { rows: [asset] } = await testPool().query<{ id: string }>(
    "INSERT INTO engineering_assets(organization_id,asset_tag,name,customer_site,created_by) VALUES($1,'CMMS-RESERVE-ASSET','Isolated parts fixture','Fixture',$2) RETURNING id",
    [aOrg,a.admin.id],
  );
  const { rows: [technician] } = await testPool().query<{ id: string }>("SELECT id FROM users WHERE email=$1",[a.viewer.email]);
  const { rows: [order, cancelled] } = await testPool().query<{ id: string }>(
    `INSERT INTO maintenance_work_orders(organization_id,asset_id,work_type,title,assigned_to,created_by,project_id)
     VALUES($1,$2,'corrective','Parts issue and return',$3,$4,$5),($1,$2,'corrective','Cancellation releases stock',$3,$4,$5) RETURNING id`,
    [aOrg,asset.id,technician.id,a.admin.id,project.id],
  );
  const part = (body: object, cookie: string | undefined = a.admin.cookie, id = order.id) =>
    call(req=>workOrderParts.POST(req,{params:Promise.resolve({id})}),{path:`${path}/${id}/parts`,method:"POST",cookie,body});
  const advance = (action: string, id = order.id, cookie = a.admin.cookie) =>
    call(req=>workOrder.PATCH(req,{params:Promise.resolve({id})}),{path:`${path}/${id}`,method:"PATCH",cookie,body:{action}});
  const reserve = {...source,action:"reserve",quantity:"4",idempotencyKey:"cmms-part-reserve-once"};
  expect((await part(reserve,bCookie)).status).toBe(404);
  expect((await part(reserve,a.viewer.cookie)).status).toBe(403);
  const withoutInventory = await license(aOrg,6,allModules.filter(module=>module!=="inventory"),1_000);
  try { expect((await part(reserve)).body.code).toBe("MODULE_NOT_LICENSED"); }
  finally { await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutInventory]); }
  const attempts = await Promise.all([part(reserve),part(reserve)]);
  expect(attempts.map(result=>result.status).sort()).toEqual([200,201]);
  const reservationId = attempts[0].body.id;
  expect(attempts[1].body.id).toBe(reservationId);
  expect((await part({...reserve,quantity:"3"})).body.code).toBe("KEY_REUSED");
  expect((await part({...reserve,idempotencyKey:"cancelled-order-first"},a.admin.cookie,cancelled.id)).body.code)
    .toBe("INSUFFICIENT_AVAILABLE_STOCK");
  expect((await part({action:"release",reservationId},a.admin.cookie,cancelled.id)).status).toBe(404);
  expect((await call(req=>inventoryReservation.DELETE(req,{params:Promise.resolve({id:reservationId})}),{
    path:`/api/operations/reservations/${reservationId}`,method:"DELETE",cookie:a.admin.cookie,
  })).status).toBe(404);
  const other = await part({...reserve,quantity:"1",idempotencyKey:"cancelled-order-reserve"},a.admin.cookie,cancelled.id);
  expect(other.status,JSON.stringify(other.body)).toBe(201);
  expect((await advance("cancel",cancelled.id)).body.status).toBe("cancelled");
  expect((await part({action:"release",reservationId:other.body.id},a.admin.cookie,cancelled.id)).body.replayed).toBe(true);
  const requisition = { action:"request_purchase",sku,quantity:"1.500",neededBy:"2027-02-01",idempotencyKey:"cmms-requisition-once" };
  expect((await part(requisition,bCookie)).status).toBe(404);
  const reqs = await Promise.all([part(requisition),part(requisition)]);
  expect(reqs.map(result=>result.status).sort()).toEqual([200,201]);
  const purchaseRequestId = reqs[0].body.id;
  expect(reqs[1].body.id).toBe(purchaseRequestId);
  const newSupplier = await call(suppliers.POST,{
    path:"/api/operations/suppliers",method:"POST",cookie:a.admin.cookie,body:{code:"CMMS-REQ-SUPPLIER",name:"Isolated parts supplier"},
  });
  expect(newSupplier.status).toBe(201);
  const supplierId = String(newSupplier.body.id);
  const supplierPath = "/api/operations/suppliers/" + supplierId;
  const supplierList = await call(suppliers.GET,{path:"/api/operations/suppliers",cookie:a.admin.cookie});
  const initialSupplier = supplierList.body.suppliers.find((row: { id: string }) => row.id === supplierId);
  const updateSupplier = (cookie: string) => call(req=>supplier.PUT(req,{params:Promise.resolve({id:supplierId})}),{
    path:supplierPath,method:"PUT",cookie,body:{name:"Unauthorized change",revision:initialSupplier.revision,isActive:false},
  });
  expect((await updateSupplier(bCookie)).status).toBe(404);
  expect((await updateSupplier(a.viewer.cookie)).status).toBe(403);
  const unavailablePurchasing = await license(aOrg,6,["inventory"],1_000);
  try { expect((await updateSupplier(a.admin.cookie)).body.code).toBe("MODULE_NOT_LICENSED"); }
  finally { await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[unavailablePurchasing]); }
  expect((await testPool().query("SELECT name,is_active FROM suppliers WHERE id=$1",[supplierId])).rows)
    .toEqual([{name:"Isolated parts supplier",is_active:true}]);
  const po = (poNumber: string, cookie = a.admin.cookie) => call(purchaseOrders.POST,{
    path:"/api/operations/purchase-orders",method:"POST",cookie,body:{poNumber,purchaseRequestId,supplierId:newSupplier.body.id,unitPrice:"2.1250"},
  });
  const poStatus = (id: string, status: string, cookie = a.admin.cookie) => call(req=>purchaseStatus.POST(req,{params:Promise.resolve({id})}),{
    path:`/api/operations/purchase-orders/${id}/status`,method:"POST",cookie,body:{status},
  });
  const listOrders = (cookie?: string, search = "") => call(purchaseOrders.GET,{path:"/api/operations/purchase-orders" + search,cookie});
  expect((await listOrders()).status).toBe(401);
  expect((await po("CMMS-VIEWER-DENIED",a.viewer.cookie)).status).toBe(403);
  expect((await po("CMMS-FOREIGN-REQ",bCookie)).body.code).toBe("REQUISITION_NOT_FOUND");
  const firstOrder = await po("CMMS-REQ-PREVIEW");
  expect(firstOrder.status,JSON.stringify(firstOrder.body)).toBe(201);
  expect((await poStatus(firstOrder.body.id,"cancelled")).body.status).toBe("cancelled");
  expect((await po("CMMS-REQ-PREVIEW")).status).toBe(200);
  const conversions = await Promise.all([po("CMMS-REQ-FINAL"),po("CMMS-REQ-FINAL")]);
  expect(conversions.map(result=>result.status).sort()).toEqual([200,201]);
  const poId = conversions[0].body.id;
  expect(conversions[1].body.id).toBe(poId);
  expect((await listOrders(a.viewer.cookie)).body.purchaseOrders).toEqual(expect.arrayContaining([
    expect.objectContaining({id:poId,purchaseRequestId,status:"draft"}),
  ]));
  expect((await listOrders(bCookie)).body.purchaseOrders).not.toEqual(expect.arrayContaining([expect.objectContaining({id:poId})]));
  expect((await listOrders(bCookie,"?before=" + poId)).body).toEqual({purchaseOrders:[],nextCursor:null});
  expect((await listOrders(bCookie,"?number=CMMS-REQ")).body.purchaseOrders).toEqual([]);
  expect((await po("CMMS-REQ-DUPLICATE")).body.code).toBe("REQUISITION_ORDER_EXISTS");
  expect((await poStatus(poId,"submitted",a.viewer.cookie)).status).toBe(403);
  expect((await poStatus(poId,"submitted",bCookie)).status).toBe(404);
  expect((await poStatus(poId,"ordered")).status).toBe(409);
  expect((await poStatus(poId,"submitted")).body.status).toBe("submitted");
  expect((await poStatus(poId,"ordered")).body.status).toBe("ordered");
  const { rows: [line] } = await testPool().query<{ id: string; ordered: string; price: string }>(
    "SELECT id,ordered_qty::text AS ordered,unit_price::text AS price FROM purchase_order_lines WHERE purchase_order_id=$1",[poId],
  );
  expect(line).toMatchObject({ordered:"1.500",price:"2.1250"});
  const receive = (quantity: string, cookie = a.admin.cookie, extra: object = {}) => call(req=>purchaseReceive.POST(req,{params:Promise.resolve({id:poId})}),{
    path:`/api/operations/purchase-orders/${poId}/receive`,method:"POST",cookie,body:{
      lineId:line.id,quantity,location:source.location,bin:source.bin,idempotencyKey:`maintenance-receipt-${quantity}`,...extra,
    },
  });
  expect((await receive("0.500",a.viewer.cookie)).status).toBe(403);
  expect((await receive("0.500",bCookie)).status).toBe(404);
  expect((await receive("0.0001")).status).toBe(400);
  const purchasingOnly = await license(aOrg,6,["purchasing"],1_000);
  try {
    expect((await listOrders(a.admin.cookie)).status).toBe(200);
    expect((await po("CMMS-NO-INVENTORY")).body.code).toBe("MODULE_NOT_LICENSED");
    expect((await receive("0.500")).body.code).toBe("MODULE_NOT_LICENSED");
  } finally { await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[purchasingOnly]); }
  const inventoryOnly = await license(aOrg,6,["inventory"],1_000);
  try {
    expect((await listOrders(a.admin.cookie)).body.code).toBe("MODULE_NOT_LICENSED");
    expect((await po("CMMS-NO-PURCHASING")).body.code).toBe("MODULE_NOT_LICENSED");
    expect((await poStatus(poId,"cancelled")).body.code).toBe("MODULE_NOT_LICENSED");
    expect((await receive("0.500")).body.code).toBe("MODULE_NOT_LICENSED");
  } finally { await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[inventoryOnly]); }
  const receiptPath = `/api/operations/purchase-orders/${poId}/receive`;
  const receiptParams = { params: Promise.resolve({ id: poId }) };
  const deniedReceipt = {
    lineId: line.id, quantity: "2.000", location: source.location, bin: source.bin,
    idempotencyKey: "maintenance-receipt-outdated-authority",
  };
  const db = testPool();
  const readStock = () => db.query(
    `SELECT s.on_hand::text AS on_hand
       FROM inventory_stock s JOIN purchase_order_lines l
         ON l.organization_id=s.organization_id AND l.item_id=s.item_id
      WHERE l.id=$1 AND s.location=$2 AND s.bin=$3`,
    [line.id, source.location, source.bin],
  );
  const initialStock = (await readStock()).rows;
  expect(initialStock).toHaveLength(1);
  const setReceiptRole = (role: "admin" | "operator") => db.query(
    "UPDATE organization_memberships SET role=$3 WHERE organization_id=$1 AND user_id=$2",
    [aOrg, a.admin.id, role],
  );
  try {
    const downgraded = await purchaseReceive.POST(delayedRequest(receiptPath, "POST", a.admin.cookie,
      { ...deniedReceipt, authorizeOverage: true }, () => setReceiptRole("operator")), receiptParams);
    expect(downgraded.status).toBe(403);
    expect(await downgraded.json()).toMatchObject({ code: "FORBIDDEN" });
  } finally {
    await setReceiptRole("admin");
  }
  for (const remainingModule of ["inventory", "purchasing"]) {
    let replacement: string | undefined;
    try {
      const revoked = await purchaseReceive.POST(delayedRequest(receiptPath, "POST", a.admin.cookie,
        { ...deniedReceipt, quantity: "0.250" }, async () => {
          replacement = await license(aOrg, 6, [remainingModule], 8_000);
        }), receiptParams);
      expect(revoked.status).toBe(403);
      expect(await revoked.json()).toMatchObject({ code: "MODULE_NOT_LICENSED" });
    } finally {
      if (replacement) await db.query("DELETE FROM organization_licenses WHERE license_id=$1", [replacement]);
    }
  }
  expect((await db.query(`
    SELECT l.received_qty::text AS received,
      (SELECT count(*)::int FROM purchase_receipts r WHERE r.purchase_order_line_id=l.id) AS receipts,
      (SELECT count(*)::int FROM inventory_movements m
        WHERE m.organization_id=l.organization_id AND m.idempotency_key=$2) AS movements
    FROM purchase_order_lines l WHERE l.id=$1`,
    [line.id, "po-receipt:" + deniedReceipt.idempotencyKey])).rows)
    .toEqual([{ received: "0.000", receipts: 0, movements: 0 }]);
  expect((await readStock()).rows).toEqual(initialStock);
  expect((await receive("0.500")).body.status).toBe("partially_received");
  expect((await receive("0.500")).status).toBe(200);
  expect((await receive("0.500",a.admin.cookie,{authorizeOverage:true})).body.code).toBe("KEY_REUSED");
  expect((await poStatus(poId,"cancelled")).status).toBe(409);
  expect((await receive("2.000")).body.code).toBe("RECEIPT_OVERAGE");
  await testPool().query("ALTER TABLE audit_events ADD CONSTRAINT test_linked_receipt_audit_rollback CHECK (action <> 'purchase_request.order_status_changed') NOT VALID");
  try { expect((await receive("1.000")).status).toBe(400); }
  finally { await testPool().query("ALTER TABLE audit_events DROP CONSTRAINT test_linked_receipt_audit_rollback"); }
  expect((await testPool().query(
    `SELECT po.status AS order_status, r.status AS request_status, l.received_qty::text,
            (SELECT count(*)::int FROM purchase_receipts pr WHERE pr.purchase_order_line_id=l.id) AS receipts
       FROM purchase_orders po JOIN purchase_requests r ON r.id=po.purchase_request_id
       JOIN purchase_order_lines l ON l.purchase_order_id=po.id WHERE po.id=$1`, [poId],
  )).rows).toEqual([{order_status:"partially_received",request_status:"ordered",received_qty:"0.500",receipts:1}]);
  expect((await receive("1.000")).body.status).toBe("received");
  expect((await testPool().query("SELECT id FROM project_cost_entries WHERE project_id=$1",[project.id])).rows).toEqual([]);
  expect((await advance("start",order.id,a.viewer.cookie)).status).toBe(200);
  const issued = {...source,action:"used",quantity:"1.005",unitCost:"0.01",idempotencyKey:"cmms-reserved-issue"};
  const issue = await part(issued,a.viewer.cookie);
  expect(issue,JSON.stringify(issue.body)).toMatchObject({status:201,body:{amount:"0.0101"}});
  expect((await part(issued,a.viewer.cookie)).status).toBe(200);
  const beforeReturn = await testPool().query("SELECT consumed_qty::text,status FROM inventory_reservations WHERE id=$1",[reservationId]);
  expect(beforeReturn.rows).toEqual([{consumed_qty:"1.005",status:"reserved"}]);
  for (const [quantity,amount] of [["0.502","-0.0050"],["0.503","-0.0051"]]) {
    expect(await part({...source,action:"returned",quantity,idempotencyKey:`cmms-return-${quantity}`},a.viewer.cookie))
      .toMatchObject({status:201,body:{amount}});
  }
  expect((await part({...source,action:"returned",quantity:"0.001",idempotencyKey:"cmms-unbacked-return"},a.viewer.cookie)).body.code)
    .toBe("RETURN_EXCEEDS_USAGE");
  expect((await advance("complete",order.id,a.viewer.cookie)).body.status).toBe("completed");
  expect((await advance("close")).body.status).toBe("closed");
  const detail = await call(req=>workOrder.GET(req,{params:Promise.resolve({id:order.id})}),{
    path:`${path}/${order.id}`,cookie:a.viewer.cookie,
  });
  expect(detail.body).toMatchObject({workOrder:{totalCost:"0.0000"},canReserveParts:false,
    reservations:[{id:reservationId,status:"released",consumedQty:"1.005"}],
    purchaseRequests:[{id:purchaseRequestId,status:"received",poNumber:"CMMS-REQ-FINAL",orderStatus:"received"}],
  });
  const reconciled = await testPool().query(
    `SELECT s.on_hand::text,(SELECT count(*)::int FROM inventory_movements m WHERE m.item_id=i.id) AS movements
       FROM inventory_stock s JOIN inventory_items i ON i.id=s.item_id WHERE s.organization_id=$1 AND i.sku=$2`,[aOrg,sku],
  );
  // Opening stock, two purchase receipts, one issue and two returns reconcile.
  expect(reconciled.rows).toEqual([{on_hand:"6.500",movements:6}]);
});

it("calculates exact quote revisions and converts accepted quotes into scoped project and service records", async () => {
  const create = (code: string, cookie: string) => call(customers.POST,{
    method:"POST",path:"/api/customers",cookie,body:{code,company_name:"Synthetic Quote Customer",status:"active"},
  });
  const account = await create("CRM-QUOTE",a.operator.cookie);
  const secondAccount = await create("CRM-OTHER-QUOTE",a.operator.cookie);
  expect(account.status).toBe(201);
  expect(secondAccount.status).toBe(201);
  const customerId = account.body.id;
  const path = "/api/customers/" + customerId;
  const equipment = async (code: string, cookie: string, owner?: string) => {
    const asset = await call(request=>resources.POST(request,{params:Promise.resolve({resource:"assets"})}),{
      method:"POST",path:"/api/operations/assets",cookie,body:{asset_tag:code,name:code,customer_site:"Synthetic quote site"},
    });
    expect(asset.status,JSON.stringify(asset.body)).toBe(201);
    if (owner) {
      const link = await call(request=>customerDetail.PATCH(request,{params:Promise.resolve({id:owner})}),{
        method:"PATCH",path:"/api/customers/"+owner,cookie:a.admin.cookie,body:{action:"link",resource:"equipment",id:asset.body.id},
      });
      expect(link.status,JSON.stringify(link.body)).toBe(200);
    }
    return asset.body.id;
  };
  const assetId = await equipment("QUOTE-SERVICE-ASSET",a.operator.cookie,customerId);
  const alternateAssetId = await equipment("QUOTE-ALTERNATE-ASSET",a.operator.cookie,customerId);
  const unrelatedAssetId = await equipment("QUOTE-UNRELATED-ASSET",a.operator.cookie,secondAccount.body.id);
  const foreignAssetId = await equipment("QUOTE-FOREIGN-ASSET",bCookie);
  const change = (cookie: string, payload: object, id = customerId) => call(
    request => customerDetail.PATCH(request,{params:Promise.resolve({id})}),
    { method:"PATCH",path:"/api/customers/"+id,cookie,body:{action:"quote",...payload} },
  );
  const read = (cookie: string, suffix = "") => call(
    request => customerDetail.GET(request,{params:Promise.resolve({id:customerId})}),{path:path+suffix,cookie},
  );
  const validUntil = new Date(Date.now() + 7*86400_000).toISOString().slice(0,10);
  const first = {
    quote_action:"create",quote_number:"FIXTURE-Q01",title:"Service proposal",currency:"USD",valid_until:validUntil,
    lines:[
      {description:"Synthetic service",quantity:"3",unit_price:"19.95",discount_percent:"10"},
      {description:"Synthetic component",quantity:"0.125",unit_price:"80.00",discount_percent:"0"},
    ],
  };
  expect((await change(a.operator.cookie,{...first,lines:[{...first.lines[0],discount_percent:"100.01"}]})).status).toBe(400);
  const draft = await change(a.operator.cookie,first);
  expect(draft.status, JSON.stringify(draft.body)).toBe(200);
  const quote = draft.body.id;
  const initial = await read(a.operator.cookie);
  expect(initial.status, JSON.stringify(initial.body)).toBe(200);
  expect(initial.body.quotes).toMatchObject([{id:quote,status:"draft",revisions:[{revision:1,total:"63.87"}]}]);
  const transition = (name: string, actor: string, revision = 1, fields: object = {}, owner = customerId) =>
    change(actor,{quote_action:name,id:quote,revision,...fields},owner);
  expect((await transition("approve",a.operator.cookie)).status).toBe(403);
  expect((await transition("approve",a.admin.cookie,1,{},secondAccount.body.id)).status).toBe(404);
  expect((await read(bCookie,"?quote="+quote+"&revision=1")).status).toBe(404);
  expect((await transition("approve",a.admin.cookie)).status).toBe(200);
  const updated = await transition("revise",a.admin.cookie,1,{
    title:first.title,currency:first.currency,valid_until:validUntil,lines:[{...first.lines[0],unit_price:"20.00"}],
  });
  expect(updated.status, JSON.stringify(updated.body)).toBe(200);
  expect((await transition("approve",a.admin.cookie,2)).status).toBe(403);
  expect((await transition("approve",a.admin.cookie,1)).status).toBe(409);
  expect((await read(a.operator.cookie,"?quote="+quote+"&revision=1")).body.lines[0].line_total).toBe("53.87");
  const revision3 = await transition("revise",a.operator.cookie,2,{
    title:first.title,currency:first.currency,valid_until:validUntil,lines:[{...first.lines[0],unit_price:"20.00"}],
  });
  expect(revision3.status).toBe(200);
  expect((await transition("approve",a.admin.cookie,3)).status).toBe(200);
  expect((await transition("convert",a.admin.cookie,3,{project_code:"CRM-Q-PROJECT",project_name:"Accepted quote project"})).status).toBe(409);
  const service = (actor: string, asset_id = assetId) => transition("convert_service",actor,3,{asset_id});
  expect((await service(a.admin.cookie)).status).toBe(409);
  expect((await transition("accept",a.admin.cookie,3,{decision_reference:"Synthetic approval reference"})).status).toBe(200);
  const conversion = await Promise.all([
    transition("convert",a.admin.cookie,3,{project_code:"CRM-Q-PROJECT",project_name:"Accepted quote project"}),
    transition("convert",a.admin.cookie,3,{project_code:"CRM-Q-PROJECT",project_name:"Accepted quote project"}),
  ]);
  expect(conversion.map(result=>result.status)).toEqual([200,200]);
  expect(conversion[0].body.projectId).toBe(conversion[1].body.projectId);
  expect((await testPool().query("SELECT customer_id FROM projects WHERE organization_id=$1 AND code='CRM-Q-PROJECT'",[aOrg])).rows)
    .toEqual([{customer_id:customerId}]);
  expect((await read(a.admin.cookie)).body.quotes).toMatchObject([{
    id:quote,status:"accepted",project_id:conversion[0].body.projectId,decision_reference:"Synthetic approval reference",
  }]);
  expect((await service(a.operator.cookie)).status).toBe(403);
  expect((await service(bCookie)).status).toBe(404);
  expect((await service(a.admin.cookie,unrelatedAssetId)).status).toBe(404);
  expect((await service(a.admin.cookie,foreignAssetId)).status).toBe(404);
  const serviceConversions = await Promise.all([service(a.admin.cookie),service(a.admin.cookie)]);
  expect(serviceConversions.map(result=>result.status),JSON.stringify(serviceConversions)).toEqual([200,200]);
  const serviceJobId = serviceConversions[0].body.serviceJobId;
  expect(serviceConversions[1].body.serviceJobId).toBe(serviceJobId);
  expect((await service(a.admin.cookie,alternateAssetId)).status).toBe(409);
  const records = await testPool().query("SELECT id,asset_id,title,status FROM field_service_jobs WHERE organization_id=$1 AND title='Service proposal'",[aOrg]);
  expect(records.rows).toEqual([{id:serviceJobId,asset_id:assetId,title:"Service proposal",status:"open"}]);
  const updatedAccount = (await read(a.admin.cookie)).body;
  expect(updatedAccount.quotes).toMatchObject([{id:quote,service_job_id:serviceJobId}]);
  expect(updatedAccount.service).toMatchObject([{id:serviceJobId,status:"open",equipment:"QUOTE-SERVICE-ASSET"}]);
  expect(updatedAccount.history.filter((entry:{action:string})=>entry.action==="customer.quote.converted_to_service")).toHaveLength(1);
  const serviceLicenseRestricted = await license(aOrg,3,["crm","equipment"],5_000);
  try {
    expect(await service(a.admin.cookie)).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
    expect((await read(a.admin.cookie)).body).toMatchObject({quotes:[{service_job_id:null}],service:[],canCreateQuoteService:false});
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[serviceLicenseRestricted]);
  }
  const updateService = (cookie: string,status: string) => call(
    request=>fieldServiceUpdate.POST(request,{params:Promise.resolve({id:serviceJobId})}),{
      method:"POST",path:`/api/operations/service/${serviceJobId}/updates`,cookie,
      body:{updateType:"status",status,notes:"Synthetic quote-to-service lifecycle verification"},
    },
  );
  expect((await updateService(a.operator.cookie,"completed")).status).toBe(409);
  expect((await updateService(bCookie,"scheduled")).status).toBe(404);
  for (const status of ["scheduled","in_progress","completed"]) {
    expect((await updateService(a.operator.cookie,status)).status).toBe(201);
  }
  expect((await read(a.admin.cookie)).body.service).toMatchObject([{id:serviceJobId,status:"completed"}]);
  await expect(testPool().query("UPDATE customer_quotes SET service_asset_id=$2 WHERE id=$1",[quote,unrelatedAssetId])).rejects.toThrow();
  await expect(testPool().query("UPDATE customer_quote_lines SET unit_price=99 WHERE quote_id=$1 AND revision=1",[quote])).rejects.toThrow();
});

it("links one controlled maintenance request to a persisted simulated equipment alarm", async () => {
  const asset = await call(request => resources.POST(request,{ params:Promise.resolve({resource:"assets"}) }),{
    method:"POST",cookie:a.operator.cookie,path:"/api/operations/assets",
    body:{asset_tag:"CMMS-ALARM",name:"Condition fixture asset",customer_site:"Fixture site"},
  });
  expect(asset.status,JSON.stringify(asset.body)).toBe(201);
  const assetId = asset.body.id;
  const { rows } = await testPool().query("SELECT id FROM asset_telemetry_tags WHERE asset_id=$1 AND tag_name='machine_state'", [assetId]);
  const alarmPath = "/api/operations/equipment/" + assetId + "/alarms";
  const rule = await call(request => alarms.POST(request,{params:Promise.resolve({id:assetId})}),{
    method:"POST",path:alarmPath,cookie:a.operator.cookie,
    body:{name:"Fixture stop threshold",tagId:rows[0].id,condition:"equals",threshold:"stopped",severity:"high"},
  });
  expect(rule.status,JSON.stringify(rule.body)).toBe(201);
  const sample = await call(simulate.POST,{
    path:"/api/operations/telemetry/simulate",method:"POST",cookie:a.operator.cookie,body:{assetId,mode:"stopped"},
  });
  expect(sample.status,JSON.stringify(sample.body)).toBe(200);
  const active = await call(request => alarms.GET(request,{params:Promise.resolve({id:assetId})}),{path:alarmPath,cookie:a.operator.cookie});
  expect(active.body.alarms).toMatchObject([{name:"Fixture stop threshold",provider:"simulated",clearedAt:null}]);
  const sourceAlarmId = active.body.alarms[0].id;
  const create = (cookie: string, idempotencyKey: string, extra: object = {}) => call(workOrders.POST,{
    method:"POST",path:"/api/operations/maintenance/work-orders",cookie,body:{
      assetId,sourceAlarmId,idempotencyKey,controlledWorkflow:true,workType:"condition",title:"Review fixture alarm",...extra,
    },
  });
  expect((await create(bCookie,"foreign-alarm-request")).status).toBe(404);
  expect((await create(a.operator.cookie,"wrong-type-request",{workType:"corrective"})).status).toBe(400);
  const requests = await Promise.all([create(a.operator.cookie,"first-alarm-request"),create(a.admin.cookie,"second-alarm-request")]);
  expect(requests.map(result=>result.status)).toEqual([201,201]);
  expect(requests[0].body.id).toBe(requests[1].body.id);
  expect((await testPool().query("SELECT id,status,source_alarm_id FROM maintenance_work_orders WHERE organization_id=$1 AND asset_id=$2",[aOrg,assetId])).rows)
    .toEqual([{id:requests[0].body.id,status:"requested",source_alarm_id:sourceAlarmId}]);
});

it("shows approved CRM deadlines and acknowledges a revision once for the active staff member", async () => {
  const path = "/api/customers/agreements/deadlines";
  const read = (cookie?: string, query = "") => call(customerDeadlines.GET,{path:path+query,cookie});
  const acknowledge = (cookie: string, body: object) => call(customerDeadlines.PATCH,{path,cookie,method:"PATCH",body});
  const customer = await call(customers.POST,{path:"/api/customers",method:"POST",cookie:a.admin.cookie,
    body:{code:"DEADLINE-CUSTOMER",company_name:"Deadline fixture",status:"active"}});
  expect(customer.status).toBe(201);
  const customerId = String(customer.body.id);
  const change = (cookie: string, body: object) => call(
    req => customerAgreements.PATCH(req,{params:Promise.resolve({id:customerId})}),
    {path:`/api/customers/${customerId}/agreements`,method:"PATCH",cookie,body},
  );
  const { rows:[dates] } = await testPool().query(`
    SELECT (d-20)::text AS effective_on,(d-2)::text AS renew_on,(d+12)::text AS expires_on,(d+20)::text AS replacement
    FROM (SELECT (now() AT TIME ZONE 'UTC')::date AS d) AS clock`);
  const terms = { code:"WARRANTY-DEADLINE",kind:"warranty",title:"Approved coverage",coverage:"Fixture terms",
    effective_on:dates.effective_on,renew_on:dates.renew_on,expires_on:dates.expires_on };
  const draft = await change(a.operator.cookie,{action:"create",...terms});
  expect(draft.status,JSON.stringify(draft.body)).toBe(201);
  const agreementId = String(draft.body.id);
  const matching = async (cookie: string, query = "") => {
    const response = await read(cookie,query);
    expect(response.status,JSON.stringify(response.body)).toBe(200);
    expect(response.cacheControl).toBe("private, no-store");
    return response.body.reminders.filter((row:{agreementId:string}) => row.agreementId===agreementId);
  };
  expect(await matching(a.operator.cookie)).toEqual([]);
  expect((await read()).status).toBe(401);
  expect((await read(a.viewer.cookie)).status).toBe(403);
  expect((await read(a.admin.cookie,"?days=365")).status).toBe(400);
  expect((await read(a.admin.cookie,"?after=invalid")).status).toBe(400);
  expect((await change(a.admin.cookie,{action:"approve",id:agreementId,version:1})).status).toBe(200);
  expect(await matching(bCookie)).toEqual([]);
  expect(await matching(a.operator.cookie,"?days=7")).toEqual([expect.objectContaining({
    customerId,agreementId,kind:"renewal",dueOn:dates.renew_on,overdue:true,revision:1,
  })]);
  expect(await matching(a.operator.cookie)).toEqual([
    expect.objectContaining({kind:"renewal",overdue:true}),
    expect.objectContaining({kind:"expiration",dueOn:dates.expires_on,overdue:false}),
  ]);
  const body = {customerId,agreementId,kind:"renewal",revision:1};
  expect((await acknowledge(bCookie,body)).status).toBe(404);
  expect((await acknowledge(a.viewer.cookie,body)).status).toBe(403);
  expect((await acknowledge(a.operator.cookie,{...body,revision:2})).status).toBe(409);
  const withoutCrm = await license(aOrg,6,allModules.filter(module=>module!=="crm"),60);
  try {
    expect((await read(a.operator.cookie)).body.code).toBe("MODULE_NOT_LICENSED");
    expect((await acknowledge(a.operator.cookie,body)).body.code).toBe("MODULE_NOT_LICENSED");
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutCrm]);
  }
  const simultaneous = await Promise.all([acknowledge(a.operator.cookie,body),acknowledge(a.operator.cookie,body)]);
  expect(simultaneous.map(response=>response.status)).toEqual([200,200]);
  expect(await matching(a.operator.cookie)).toEqual([expect.objectContaining({kind:"expiration"})]);
  expect(await matching(a.admin.cookie)).toHaveLength(2);
  const records = await testPool().query(`
    SELECT a.user_id,a.revision,a.kind
    FROM customer_agreement_deadline_acknowledgements a JOIN users u ON u.id=a.user_id
    WHERE a.organization_id=$1 AND a.agreement_id=$2 AND u.email=$3`,[aOrg,agreementId,a.operator.email]);
  expect(records.rows).toEqual([{user_id:expect.any(String),revision:1,kind:"renewal"}]);
  await expect(testPool().query(
    "UPDATE customer_agreement_deadline_acknowledgements SET acknowledged_at=clock_timestamp() WHERE agreement_id=$1",
    [agreementId],
  )).rejects.toThrow();
  expect((await testPool().query(`
    SELECT action FROM audit_events WHERE organization_id=$1 AND entity_id=$2 AND action='customer.agreement.deadline_acknowledged'`,
    [aOrg,customerId])).rows).toHaveLength(1);
  expect((await change(a.operator.cookie,{...terms,action:"revise",id:agreementId,version:2,
    expires_on:dates.replacement,title:"Replacement coverage"})).status).toBe(200);
  expect(await matching(a.operator.cookie)).toEqual([expect.objectContaining({kind:"expiration",revision:1})]);
  expect((await change(a.admin.cookie,{action:"approve",id:agreementId,version:3})).status).toBe(200);
  expect((await acknowledge(a.operator.cookie,body)).status).toBe(409);
  expect(await matching(a.operator.cookie)).toEqual([
    expect.objectContaining({kind:"renewal",revision:2,title:"Replacement coverage"}),
    expect.objectContaining({kind:"expiration",revision:2,dueOn:dates.replacement}),
  ]);
  expect((await change(a.admin.cookie,{action:"archive",id:agreementId,version:4})).status).toBe(200);
  expect(await matching(a.operator.cookie)).toEqual([]);
});

it("keeps a customer invitation and authenticator session confined to the granted customer", async () => {
  const portalLicense = await license(aOrg,6,allModules,1_000);
  const originalKey = process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
  process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY = "94".repeat(32);
  const customer = async (code: string, cookie: string) => {
    const result = await call(customers.POST,{
      path:"/api/customers",method:"POST",cookie,body:{code,company_name:code,status:"active",notes:"Internal account detail"},
    });
    expect(result.status,JSON.stringify(result.body)).toBe(201);
    return result.body.id as string;
  };
  let portalUserId: string | null = null;
  try {
    const mine = await customer("PORTAL-OWN-SITE",a.admin.cookie);
    const other = await customer("PORTAL-OTHER-SITE",a.admin.cookie);
    const foreign = await customer("PORTAL-FOREIGN-SITE",bCookie);
    const addAsset = async (org: string, account: string, code: string) => {
      const {rows} = await testPool().query<{id:string}>(
        "INSERT INTO engineering_assets(organization_id,customer_id,asset_tag,name,customer_site,notes,created_by) VALUES($1,$2,$3,$3,'Fixture','Private diagnostic notes',$4) RETURNING id",
        [org,account,code,a.admin.id],
      );
      return rows[0].id;
    };
    const mineAsset = await addAsset(aOrg,mine,"PORTAL-OWN-EQUIPMENT");
    const otherAsset = await addAsset(aOrg,other,"PORTAL-OTHER-EQUIPMENT");
    const foreignAsset = await addAsset(bOrg,foreign,"PORTAL-FOREIGN-EQUIPMENT");
    await testPool().query(
      `INSERT INTO diagnostic_settings(organization_id,asset_id,enabled,asset_scope_revision)
       SELECT organization_id,id,true,diagnostic_scope_revision FROM engineering_assets WHERE id=ANY($1::uuid[])`,
      [[mineAsset,otherAsset,foreignAsset]],
    );
    const scopedDiagnostics = await testPool().query<{id:string;asset_id:string}>(
      `INSERT INTO diagnostic_requests(organization_id,asset_id,requester_id,scope,purpose,duration_minutes,asset_scope_revision,customer_id_at_request)
       SELECT organization_id,id,CASE WHEN id=$2 THEN $4::uuid ELSE $3::uuid END,
         'read_only','Confidential technician purpose',5,diagnostic_scope_revision,customer_id
       FROM engineering_assets WHERE id=ANY($1::uuid[]) RETURNING id,asset_id`,[[mineAsset,otherAsset,foreignAsset],foreignAsset,a.admin.id,bUserId],
    );
    const portalDiagnostic = scopedDiagnostics.rows.find(row => row.asset_id===mineAsset)!.id;
    await testPool().query(
      `INSERT INTO diagnostic_requests(organization_id,asset_id,requester_id,scope,purpose,duration_minutes)
       VALUES($1,$2,$3,'read_only','Legacy fixture has no customer approval scope',5)`,[aOrg,mineAsset,a.admin.id],
    );
    const agreementsPath = `/api/customers/${mine}/agreements`;
    const changeAgreement = (account: string, cookie: string, body: object) => call(
      req => customerAgreements.PATCH(req,{params:Promise.resolve({id:account})}),
      {path:`/api/customers/${account}/agreements`,cookie,method:"PATCH",body},
    );
    const agreementTerms = {
      action:"create",kind:"warranty",title:"Staff-only warranty notes",coverage:"Internal pricing reference",
      effective_on:"2025-01-01",expires_on:"2099-12-31",
    };
    const internalAgreement = await call(req => customerAgreements.PATCH(req,{params:Promise.resolve({id:mine})}),{
      path:agreementsPath,cookie:a.operator.cookie,method:"PATCH",body:{
        action:"create",code:"PORTAL-PRIVATE-WARRANTY",kind:"warranty",title:"Private warranty",coverage:"Internal pricing reference",
        effective_on:"2025-01-01",expires_on:"2099-12-31",asset_ids:[mineAsset],
      },
    });
    expect(internalAgreement.status,JSON.stringify(internalAgreement.body)).toBe(201);
    const privateParams = { id: mine, agreementId: internalAgreement.body.id as string, revision: "1" };
    const privatePath = `${agreementsPath}/${privateParams.agreementId}/revisions/1/files`;
    const privateUpload = await agreementUpload.POST(new Request(ORIGIN + privatePath, {
      method: "POST",
      headers: { cookie: a.operator.cookie, origin: ORIGIN, "x-file-name": "staff-warranty.txt", "x-agreement-version": "1" },
      body: "Staff-only warranty attachment",
    }), { params: Promise.resolve(privateParams) });
    expect(privateUpload.status).toBe(201);
    const privateFile = await privateUpload.json();
    const ownSummary = await changeAgreement(mine,a.operator.cookie,{...agreementTerms,code:"OWN-COVERAGE"});
    const otherSummary = await changeAgreement(other,a.operator.cookie,{...agreementTerms,code:"OTHER-COVERAGE"});
    expect(ownSummary.status).toBe(201);
    expect(otherSummary.status).toBe(201);
    const uploadForPublication = (name: string, version: number, body: string) => agreementUpload.POST(new Request(
      ORIGIN + `${agreementsPath}/${ownSummary.body.id}/revisions/1/files`, { method: "POST", body,
        headers: { cookie: a.operator.cookie, origin: ORIGIN, "x-file-name": name, "x-agreement-version": String(version) },
      },
    ), { params: Promise.resolve({ id: mine, agreementId: ownSummary.body.id, revision: "1" }) });
    const sharedContent = "Approved customer warranty attachment.\n";
    const uploadShared = await uploadForPublication("customer-coverage.txt", 1, sharedContent);
    expect(uploadShared.status).toBe(201);
    const sharedFile = await uploadShared.json();
    const uploadHidden = await uploadForPublication("internal-calculation.txt", 2, "Unpublished staff calculation");
    expect(uploadHidden.status).toBe(201);
    const hiddenFile = await uploadHidden.json();
    const publication = {action:"publish",id:ownSummary.body.id,version:4,revision:1,
      summary:"Customer-approved coverage summary",attachment_ids:[sharedFile.id]};
    expect((await changeAgreement(mine,a.admin.cookie,{...publication,version:1})).status).toBe(409);
    expect((await changeAgreement(mine,a.admin.cookie,{action:"approve",id:ownSummary.body.id,version:3})).status).toBe(200);
    expect((await changeAgreement(other,a.admin.cookie,{action:"approve",id:otherSummary.body.id,version:1})).status).toBe(200);
    expect((await changeAgreement(other,a.admin.cookie,{...publication,id:otherSummary.body.id,version:2,attachment_ids:[],
      summary:"Other customer coverage summary"})).status).toBe(200);
    expect((await changeAgreement(mine,a.operator.cookie,publication)).status).toBe(403);
    expect((await changeAgreement(mine,bCookie,publication)).status).toBe(404);
    expect((await changeAgreement(other,a.admin.cookie,publication)).status).toBe(404);
    expect((await changeAgreement(mine,a.admin.cookie,{...publication,revision:2})).status).toBe(409);
    expect((await changeAgreement(mine,a.admin.cookie,{...publication,summary:" "})).status).toBe(400);
    expect((await changeAgreement(mine,a.admin.cookie,{...publication,attachment_ids:[privateFile.id]})).status).toBe(404);
    const competing = await Promise.all([changeAgreement(mine,a.admin.cookie,publication),changeAgreement(mine,a.admin.cookie,publication)]);
    expect(competing.map(r=>r.status).sort()).toEqual([200,409]);
    const change = (cookie: string, body: object, id=mine) => call(
      req=>customerDetail.PATCH(req,{params:Promise.resolve({id})}),
      {path:"/api/customers/"+id,method:"PATCH",cookie,body},
    );
    const quoteDate = new Date(Date.now()+7*86_400_000).toISOString().slice(0,10);
    const quoteFields = {
      title:"Synthetic replacement work",currency:"USD",valid_until:quoteDate,
      notes:"Private staff margin fixture",portal_terms:"Includes bench testing.",
      lines:[{description:"Replacement service",quantity:"3.125",unit_price:"49.91",discount_percent:"12.50"}],
    };
    const quoteChange = (quote_action: string, id: string, revision: number, staff=a.admin.cookie, account=mine) =>
      change(staff,{action:"quote",quote_action,id,revision},account);
    async function createQuote(code: string, account=mine, maker=a.operator.cookie) {
      const draft = await change(maker,{action:"quote",quote_action:"create",quote_number:code,...quoteFields},account);
      expect(draft.status,JSON.stringify(draft.body)).toBe(200);
      return draft.body.id as string;
    }
    const sharedQuote = await createQuote("PORTAL-QUOTE");
    const otherQuote = await createQuote("OTHER-PRIVATE-QUOTE",other);
    const foreignQuote = await createQuote("FOREIGN-PRIVATE-QUOTE",foreign,bCookie);
    expect((await quoteChange("publish_portal",sharedQuote,1)).status).toBe(409);
    expect((await quoteChange("approve",sharedQuote,1)).status).toBe(200);
    expect((await quoteChange("approve",otherQuote,1,a.admin.cookie,other)).status).toBe(200);
    expect((await quoteChange("publish_portal",otherQuote,1,a.admin.cookie,other)).status).toBe(200);
    expect((await quoteChange("publish_portal",sharedQuote,1,a.operator.cookie)).status).toBe(403);
    const firstPublications = await Promise.all([quoteChange("publish_portal",sharedQuote,1),quoteChange("publish_portal",sharedQuote,1)]);
    expect(firstPublications.map(result=>result.status)).toEqual([200,200]);
    const inviteBody = {action:"portal_invite",email:"portal-fixture@example.test"};
    expect((await change(a.operator.cookie,inviteBody)).status).toBe(403);
    expect((await change(bCookie,inviteBody)).status).toBe(404);
    expect((await change(a.admin.cookie,{...inviteBody,email:a.admin.email})).status).toBe(409);
    const invite = await change(a.admin.cookie,inviteBody);
    expect(invite.status,JSON.stringify(invite.body)).toBe(201);
    expect(invite.cacheControl).toBe("private, no-store");
    const token = new URLSearchParams(new URL(invite.body.inviteLink).hash.slice(1)).get("token");
    const accept = () => call(inviteAccept.POST,{
      path:"/api/organization-invitations/accept",method:"POST",body:{token,password:STRONG_PASSWORD,displayName:"Portal Fixture Contact"},
    });
    expect((await accept()).status).toBe(201);
    expect((await accept()).status).toBe(400);

    const login = (mfaCode?: string) => call(h.login.POST,{
      path:"/api/auth/login",method:"POST",body:{email:inviteBody.email,password:STRONG_PASSWORD,mfaCode},
    });
    const signedIn = await login();
    expect(signedIn.status,JSON.stringify(signedIn.body)).toBe(200);
    expect(signedIn.body.user.customerPortal).toBe(true);
    portalUserId = signedIn.body.user.id as string;
    const read = (cookie: string) => call(customerPortal.GET,{path:"/api/customer-portal",cookie});
    const quotePath = "/api/customer-portal/quotes";
    const sharedQuotes = (cookie: string, suffix="") => call(portalQuotes.GET,{path:quotePath+suffix,cookie});
    const decide = (cookie: string, quoteId: string, revision: number, outcome="accepted") =>
      call(portalQuotes.POST,{path:quotePath,method:"POST",cookie,body:{quoteId,revision,outcome}});
    const initialCookie = signedIn.sessionCookie!;
    const publicationNumber = "5";
    const portalPath = (fileId: string, agreementId = ownSummary.body.id as string, published = publicationNumber) =>
      `/api/customer-portal/agreements/${agreementId}/publications/${published}/files/${fileId}`;
    const downloadPublication = (cookie: string, fileId: string, agreementId = ownSummary.body.id as string, published = publicationNumber) =>
      portalDocument.GET(new Request(ORIGIN + portalPath(fileId,agreementId,published), { headers: { cookie } }), {
        params: Promise.resolve({ agreementId, publication: published, fileId }),
      });
    expect((await read(a.admin.cookie)).status).toBe(401);
    expect((await call(inventory.GET,{path:"/api/inventory",cookie:initialCookie})).status).toBe(401);
    expect((await call(organization.GET,{path:"/api/auth/organization",cookie:initialCookie})).status).toBe(401);
    expect((await read(initialCookie)).body.code).toBe("PORTAL_AUTHENTICATOR_REQUIRED");
    expect((await sharedQuotes(initialCookie)).body.code).toBe("PORTAL_AUTHENTICATOR_REQUIRED");
    expect((await downloadPublication(initialCookie,sharedFile.id)).status).toBe(403);
    const enrolled = await call(portalMfaSetup.POST,{
      path:"/api/auth/mfa/setup",method:"POST",cookie:initialCookie,body:{password:STRONG_PASSWORD},
    });
    expect(enrolled.status,JSON.stringify(enrolled.body)).toBe(200);
    const counter = Math.floor(Date.now()/30_000);
    const verified = await call(portalMfaVerify.POST,{
      path:"/api/auth/mfa/verify",method:"POST",cookie:initialCookie,body:{code:totpAt(enrolled.body.secret,counter)},
    });
    expect(verified.status).toBe(200);
    expect((await read(initialCookie)).status).toBe(401);
    const auth = await login(totpAt(enrolled.body.secret,counter+1));
    expect(auth.status,JSON.stringify(auth.body)).toBe(200);
    const cookie = auth.sessionCookie!;
    const operationalOptions=await call(phaseOptions.GET,{path:"/api/operations/phase3/options",cookie:a.admin.cookie});
    expect(operationalOptions.status).toBe(200);
    expect(operationalOptions.body.users.some((entry:{id:string})=>entry.id===portalUserId)).toBe(false);
    expect(await call(req=>resources.POST(req,{params:Promise.resolve({resource:"service"})}),{
      path:"/api/operations/service",method:"POST",cookie:a.admin.cookie,
      body:{asset_id:mineAsset,assigned_to:portalUserId,title:"Customer account cannot be a technician"},
    })).toMatchObject({status:400,body:{code:"INVALID_REFERENCE"}});
    expect((await sharedQuotes(a.admin.cookie)).status).toBe(401);
    const listed = await sharedQuotes(cookie);
    expect(listed.status,JSON.stringify(listed.body)).toBe(200);
    expect(listed.cacheControl).toBe("private, no-store");
    expect(listed.body).toEqual({nextQuote:null,quotes:[{
      id:sharedQuote,quote_number:"PORTAL-QUOTE",revision:1,title:quoteFields.title,currency:"USD",valid_until:quoteDate,
      terms:quoteFields.portal_terms,status:"approved",total:"136.47",lines:[{
        position:1,description:"Replacement service",quantity:"3.125",unit_price:"49.91",discount_percent:"12.50",line_total:"136.47",
      }],
    }]});
    expect((await sharedQuotes(cookie,"?after=PORTAL-QUOTE")).body.quotes).toEqual([]);
    expect((await sharedQuotes(cookie,"?after=invalid")).status).toBe(400);
    expect((await decide(cookie,otherQuote,1)).status).toBe(404);
    expect((await decide(cookie,foreignQuote,1)).status).toBe(404);
    expect((await decide(cookie,sharedQuote,0)).status).toBe(400);
    expect((await call(portalQuotes.POST,{path:quotePath,method:"POST",cookie,
      origin:"https://unrelated.example.test",body:{quoteId:sharedQuote,revision:1,outcome:"accepted"}})).status).toBe(403);
    expect((await quoteChange("withdraw_portal",sharedQuote,1)).status).toBe(200);
    expect((await decide(cookie,sharedQuote,1)).status).toBe(404);
    expect((await quoteChange("publish_portal",sharedQuote,1)).status).toBe(409);
    expect((await change(a.operator.cookie,{action:"quote",quote_action:"revise",id:sharedQuote,revision:1,...quoteFields})).status).toBe(200);
    expect((await quoteChange("approve",sharedQuote,2)).status).toBe(200);
    expect((await quoteChange("publish_portal",sharedQuote,2)).status).toBe(200);
    const noCrmForQuote = await license(aOrg,6,allModules.filter(module=>module!=="crm"),60);
    try {
      expect((await sharedQuotes(cookie)).body.code).toBe("MODULE_NOT_LICENSED");
      expect((await decide(cookie,sharedQuote,2)).body.code).toBe("MODULE_NOT_LICENSED");
    } finally {
      await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[noCrmForQuote]);
    }
    let changedDuringDecision: string | undefined;
    try {
      const pendingDecision = await portalQuotes.POST(delayedRequest(quotePath, "POST", cookie,
        { quoteId: sharedQuote, revision: 2, outcome: "accepted" }, async () => {
          changedDuringDecision = await license(aOrg, 6, allModules.filter(module => module !== "crm"), 60);
        }));
      expect(pendingDecision.status).toBe(403);
      expect(await pendingDecision.json()).toMatchObject({ code: "MODULE_NOT_LICENSED" });
      expect((await testPool().query("SELECT id FROM customer_quote_portal_decisions WHERE quote_id=$1", [sharedQuote])).rowCount).toBe(0);
    } finally {
      if (changedDuringDecision) {
        await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1", [changedDuringDecision]);
      }
    }
    const simultaneous = await Promise.all([decide(cookie,sharedQuote,2),decide(cookie,sharedQuote,2)]);
    expect(simultaneous.map(result=>result.status),JSON.stringify(simultaneous)).toEqual([200,200]);
    const receipt = simultaneous[0].body.id;
    expect(simultaneous[1].body.id).toBe(receipt);
    expect((await decide(cookie,sharedQuote,2,"rejected")).status).toBe(409);
    expect((await quoteChange("convert_service",sharedQuote,2)).status).toBe(400);
    const fromQuote = await change(a.admin.cookie,
      {action:"quote",quote_action:"convert_service",id:sharedQuote,revision:2,asset_id:mineAsset});
    expect(fromQuote.status,JSON.stringify(fromQuote.body)).toBe(200);
    expect((await sharedQuotes(cookie)).body.quotes).toMatchObject([{id:sharedQuote,revision:2,status:"accepted"}]);
    const savedDecision = await testPool().query(
      `SELECT d.actor_id,d.receipt_id,d.outcome,q.status,q.service_job_id FROM
         (SELECT actor_id,id AS receipt_id,outcome,quote_id,organization_id,customer_id FROM customer_quote_portal_decisions WHERE quote_id=$1) d
       JOIN customer_quotes q ON (q.organization_id,q.customer_id,q.id)=(d.organization_id,d.customer_id,d.quote_id)`,[sharedQuote],
    );
    expect(savedDecision.rows).toEqual([{
      actor_id:portalUserId,receipt_id:receipt,outcome:"accepted",status:"accepted",service_job_id:fromQuote.body.serviceJobId,
    }]);
    expect((await testPool().query(`SELECT action FROM audit_events
      WHERE organization_id=$1 AND details->>'receiptId'=$2`,[aOrg,receipt])).rows).toEqual([{action:"customer.quote.accepted"}]);
    await expect(testPool().query("UPDATE customer_quote_portal_decisions SET outcome='rejected' WHERE id=$1",[receipt])).rejects.toThrow();
    const rejectedQuote = await createQuote("PORTAL-QUOTE-REJECTION");
    expect((await quoteChange("approve",rejectedQuote,1)).status).toBe(200);
    expect((await quoteChange("publish_portal",rejectedQuote,1)).status).toBe(200);
    await testPool().query(`
      CREATE FUNCTION fixture_interrupt_portal_quote_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action='customer.quote.rejected' AND NEW.details->>'source'='customer_portal' THEN
          RAISE EXCEPTION 'fixture quote interruption';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER fixture_interrupt_portal_quote_audit BEFORE INSERT ON audit_events
        FOR EACH ROW EXECUTE FUNCTION fixture_interrupt_portal_quote_audit();
    `);
    try {
      const failed = await decide(cookie,rejectedQuote,1,"rejected");
      expect(failed.status).toBe(500);
      expect(JSON.stringify(failed.body)).not.toContain("fixture quote interruption");
      expect((await testPool().query(
        `SELECT q.status,d.id FROM customer_quotes q LEFT JOIN customer_quote_portal_decisions d
         ON (d.organization_id,d.customer_id,d.quote_id,d.revision)=(q.organization_id,q.customer_id,q.id,q.portal_revision)
         WHERE q.id=$1`,[rejectedQuote],
      )).rows).toEqual([{status:"approved",id:null}]);
    } finally {
      await testPool().query(`DROP TRIGGER fixture_interrupt_portal_quote_audit ON audit_events;
        DROP FUNCTION fixture_interrupt_portal_quote_audit();`);
    }
    expect((await decide(cookie,rejectedQuote,1,"rejected")).body).toMatchObject({outcome:"rejected",id:expect.any(String)});
    expect((await decide(cookie,rejectedQuote,1,"accepted")).status).toBe(409);
    expect((await sharedQuotes(cookie)).body.quotes).toMatchObject([
      {id:sharedQuote,revision:2,status:"accepted"},{id:rejectedQuote,revision:1,status:"rejected"},
    ]);
    expect((await call(customerDeadlines.GET,{path:"/api/customers/agreements/deadlines",cookie})).status).toBe(401);
    const portal = await read(cookie);
    expect(portal.status,JSON.stringify(portal.body)).toBe(200);
    expect(portal.body.account).toEqual({id:mine,company_name:"PORTAL-OWN-SITE",code:"PORTAL-OWN-SITE"});
    expect(portal.body.equipment.map((item:{id:string})=>item.id)).toEqual([mineAsset]);
    expect(portal.body.diagnosticsEnabled).toBe(true);
    expect(portal.body.diagnostics).toEqual([{id:portalDiagnostic,asset_tag:"PORTAL-OWN-EQUIPMENT",scope:"read_only",
      status:"pending",expires_at:null,created_at:expect.any(String)}]);
    expect(JSON.stringify(portal.body)).not.toContain("Confidential technician purpose");
    expect((await call(req=>diagnosticSnapshot.GET(req,{params:Promise.resolve({id:portalDiagnostic})}),
      {path:"/api/diagnostics/"+portalDiagnostic,cookie})).status).toBe(401);
    const withoutTelemetry = await license(aOrg,6,allModules.filter(module=>module!=="telemetry"),60);
    try {
      expect((await read(cookie)).body).toMatchObject({diagnosticsEnabled:false,diagnostics:[]});
    } finally {
      await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutTelemetry]);
    }
    expect(portal.cacheControl).toBe("private, no-store");
    expect(JSON.stringify(portal.body)).not.toMatch(/Internal account detail|Private diagnostic notes|Internal pricing reference|Staff-only warranty notes|Other customer coverage summary|PORTAL-OTHER|PORTAL-FOREIGN|PORTAL-PRIVATE-WARRANTY|staff-warranty.txt|internal-calculation.txt/);
    expect((await agreementDownload.GET(new Request(ORIGIN + privatePath + "/" + privateFile.id, {
      headers: { cookie },
    }), { params: Promise.resolve({ ...privateParams, fileId: privateFile.id }) })).status).toBe(401);
    expect(portal.body.agreements).toEqual([{code:"OWN-COVERAGE",kind:"warranty",revision:1,summary:publication.summary,
      effective_on:"2025-01-01",expires_on:"2099-12-31",renew_on:null,status:"active",
      documents:[{name:"customer-coverage.txt",path:portalPath(sharedFile.id)}]}]);
    expect((await downloadPublication(a.admin.cookie,sharedFile.id)).status).toBe(401);
    expect((await downloadPublication(cookie,hiddenFile.id)).status).toBe(404);
    expect((await downloadPublication(cookie,sharedFile.id,otherSummary.body.id,"3")).status).toBe(404);
    const withoutCrm = await license(aOrg,6,allModules.filter(module=>module!=="crm"),60);
    try {
      const denied = await downloadPublication(cookie,sharedFile.id);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({code:"MODULE_NOT_LICENSED"});
    } finally {
      await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutCrm]);
    }
    const availableScannerPort = process.env.CLOUDFORGE_CLAMAV_PORT;
    if (!availableScannerPort) throw new Error("The portal document test requires a fixture scanner.");
    process.env.CLOUDFORGE_CLAMAV_PORT = "0";
    try {
      const unavailable = await downloadPublication(cookie,sharedFile.id);
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toMatchObject({code:"ENGINEERING_SCANNER_UNAVAILABLE"});
    } finally {
      process.env.CLOUDFORGE_CLAMAV_PORT = availableScannerPort;
    }
    const downloaded = await downloadPublication(cookie,sharedFile.id);
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("cache-control")).toBe("private, no-store");
    expect(await downloaded.text()).toBe(sharedContent);
    const portalToken = hashToken(cookie.slice("cloudforge_session=".length));
    const { rows: [portalSession] } = await testPool().query<{expires_at:Date}>(
      "SELECT expires_at FROM sessions WHERE token_hash=$1", [portalToken],
    );
    try {
      const expired = await whileFileIsScanning(() => downloadPublication(cookie,sharedFile.id), () =>
        testPool().query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1",[portalToken]));
      expect(expired.status).toBe(401);
      expect(expired.headers.get("content-disposition")).toBeNull();
    } finally {
      await testPool().query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1",[portalToken,portalSession.expires_at]);
    }
    expect((await call(customerPortal.GET,{path:`/api/customer-portal?agreementsAfter=OWN-COVERAGE&customerId=${other}`,cookie})).body.agreements).toEqual([]);
    expect((await changeAgreement(mine,cookie,{...publication,version:5})).status).toBe(401);
    expect((await changeAgreement(mine,a.operator.cookie,{...agreementTerms,action:"revise",id:ownSummary.body.id,version:5})).status).toBe(200);
    expect((await read(cookie)).body.agreements[0].revision).toBe(1);
    expect((await changeAgreement(mine,a.admin.cookie,{action:"approve",id:ownSummary.body.id,version:6})).status).toBe(200);
    expect((await read(cookie)).body.agreements[0].revision).toBe(1);
    const replacement = {...publication,version:7,revision:2,summary:"Replacement coverage"};
    expect((await changeAgreement(mine,a.admin.cookie,replacement)).status).toBe(404);
    const replacedDocument = await whileFileIsScanning(() => downloadPublication(cookie,sharedFile.id), async () => {
      expect((await changeAgreement(mine,a.admin.cookie,{...replacement,attachment_ids:[]})).status).toBe(200);
    });
    expect(replacedDocument.status).toBe(404);
    expect(replacedDocument.headers.get("content-disposition")).toBeNull();
    expect((await downloadPublication(cookie,sharedFile.id)).status).toBe(404);
    expect((await read(cookie)).body.agreements).toMatchObject([{revision:2,summary:"Replacement coverage"}]);
    expect((await changeAgreement(mine,a.admin.cookie,{action:"withdraw",id:ownSummary.body.id,version:8})).status).toBe(200);
    expect((await read(cookie)).body.agreements).toEqual([]);
    expect((await changeAgreement(mine,a.admin.cookie,{...replacement,version:9,attachment_ids:[]})).status).toBe(200);
    expect((await changeAgreement(mine,a.admin.cookie,{action:"archive",id:ownSummary.body.id,version:10})).status).toBe(200);
    expect((await read(cookie)).body.agreements).toEqual([]);
    expect((await testPool().query("SELECT publication,revision FROM customer_agreement_publications WHERE agreement_id=$1 ORDER BY publication",[ownSummary.body.id])).rows)
      .toEqual([{publication:5,revision:1},{publication:8,revision:2},{publication:10,revision:2}]);
    expect((await testPool().query(`SELECT publication,revision,attachment_id FROM customer_agreement_portal_files
      WHERE organization_id=$1 AND customer_id=$2 AND agreement_id=$3`,[aOrg,mine,ownSummary.body.id])).rows)
      .toEqual([{publication:5,revision:1,attachment_id:sharedFile.id}]);
    await expect(testPool().query(`INSERT INTO customer_agreement_portal_files
      (organization_id,customer_id,agreement_id,publication,revision,attachment_id) VALUES($1,$2,$3,5,1,$4)`,
    [aOrg,mine,ownSummary.body.id,hiddenFile.id])).rejects.toThrow("during agreement publication");
    expect((await testPool().query(`SELECT count(*)::int AS count FROM audit_events
      WHERE details->>'fileId'=$1 AND action='customer_portal.agreement_document_downloaded'`,[sharedFile.id])).rows[0].count).toBe(1);
    await expect(testPool().query("UPDATE customer_agreement_publications SET summary='overwritten' WHERE agreement_id=$1",[ownSummary.body.id])).rejects.toThrow();
    expect((await testPool().query("SELECT count(*)::int AS count FROM audit_events WHERE details->>'agreementId'=$1 AND action='customer.agreement.published'",[ownSummary.body.id])).rows[0].count).toBe(3);
    expect((await call(req => customerAgreements.GET(req,{params:Promise.resolve({id:mine})}),{
      path:`${agreementsPath}?agreement=${internalAgreement.body.id}`,cookie,
    })).status).toBe(401);
    const portalSubmit = (assetId: string, title="Fixture portal request") => call(customerPortal.POST,{
      path:"/api/customer-portal",method:"POST",cookie,body:{assetId,title,description:"Synthetic service description",idempotencyKey:"portal-request-fixture"},
    });
    const expiredRequestKey = "fixture-expired-portal-session";
    try {
      const expiredRequest = await customerPortal.POST(delayedRequest("/api/customer-portal", "POST", cookie, {
        assetId: mineAsset, title: "Synthetic request with expired authorization", idempotencyKey: expiredRequestKey,
      }, () => testPool().query("UPDATE sessions SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1", [portalToken])));
      expect(expiredRequest.status).toBe(401);
      expect((await testPool().query("SELECT id FROM field_service_jobs WHERE organization_id=$1 AND portal_request_key=$2",
        [aOrg, expiredRequestKey])).rowCount).toBe(0);
    } finally {
      await testPool().query("UPDATE sessions SET expires_at=$2 WHERE token_hash=$1", [portalToken, portalSession.expires_at]);
    }
    expect((await portalSubmit(otherAsset)).status).toBe(404);
    expect((await portalSubmit(foreignAsset)).status).toBe(404);
    const duplicate = await Promise.all([portalSubmit(mineAsset),portalSubmit(mineAsset)]);
    expect(duplicate.map(response=>response.status)).toEqual([201,201]);
    expect(duplicate[0].body.id).toBe(duplicate[1].body.id);
    expect((await portalSubmit(mineAsset,"Changed payload")).status).toBe(409);
    expect((await read(cookie)).body.requests).toMatchObject([{id:duplicate[0].body.id,status:"open",title:"Fixture portal request"}]);
    expect((await testPool().query(
      "SELECT organization_id,portal_customer_id,created_by,title,notes FROM field_service_jobs WHERE portal_request_key='portal-request-fixture'",
    )).rows).toEqual([{organization_id:aOrg,portal_customer_id:mine,created_by:portalUserId,title:"Fixture portal request",notes:"Synthetic service description"}]);
    expect((await call(organizationInvitations.POST,{
      path:"/api/organizations/invitations",method:"POST",cookie:bCookie,body:{email:inviteBody.email,role:"admin"},
    })).status).toBe(409);
    const recovery = await login(verified.body.recoveryCodes[0]);
    expect(recovery.status).toBe(200);
    expect((await read(recovery.sessionCookie!)).body.code).toBe("PORTAL_AUTHENTICATOR_REQUIRED");
    expect((await sharedQuotes(recovery.sessionCookie!)).body.code).toBe("PORTAL_AUTHENTICATOR_REQUIRED");
    expect((await change(a.admin.cookie,{action:"portal_access",userId:portalUserId,enabled:false},other)).status).toBe(409);
    expect((await change(a.admin.cookie,{action:"portal_access",userId:portalUserId,enabled:false})).status).toBe(200);
    expect((await read(cookie)).status).toBe(401);
    expect((await decide(cookie,sharedQuote,2)).status).toBe(401);
    expect((await read(recovery.sessionCookie!)).status).toBe(401);
    expect((await testPool().query("SELECT action FROM audit_events WHERE organization_id=$1 AND entity_id=$2 AND action='customer_portal.revoked'",[aOrg,mine])).rows).toHaveLength(1);
  } finally {
    if (originalKey === undefined) delete process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
    else process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY = originalKey;
    if (portalUserId) await testPool().query("UPDATE users SET is_active=false WHERE id=$1",[portalUserId]);
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[portalLicense]);
  }
});

it("retains the offline clock observation across failed authorization and rejects clock rollback", async () => {
  vi.stubEnv("CLOUDFORGE_OFFLINE_LICENSE_CLOCK_REQUIRED","true");
  const read = () => call(inventory.GET,{path:"/api/inventory",cookie:a.admin.cookie});
  async function checkReady() {
    const required = process.env.CLOUDFORGE_MFA_REQUIRED;
    const key = process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
    try {
      process.env.CLOUDFORGE_MFA_REQUIRED = "true";
      process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY = "17".repeat(32);
      return await call(h.ready.GET);
    } finally {
      if (required === undefined) delete process.env.CLOUDFORGE_MFA_REQUIRED;
      else process.env.CLOUDFORGE_MFA_REQUIRED = required;
      if (key === undefined) delete process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY;
      else process.env.CLOUDFORGE_MFA_ENCRYPTION_KEY = key;
    }
  }
  const before = await testPool().query("SELECT observed_through FROM offline_license_clock");
  expect(before.rowCount).toBe(0);
  try {
    expect(await read()).toMatchObject({status:200});
    const observed = await testPool().query<{observed_through:Date}>("SELECT observed_through FROM offline_license_clock");
    expect(observed.rowCount).toBe(1);
    const observationLock = await testPool().connect();
    let queued: ReturnType<typeof read> | undefined;
    try {
      await observationLock.query("BEGIN; SELECT singleton FROM offline_license_clock FOR UPDATE");
      const {rows:[{pid}]} = await observationLock.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
      queued = read();
      let blocked = false;
      for (let attempt=0;attempt<50 && !blocked;attempt++) {
        blocked = Boolean((await testPool().query(
          "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))",[pid],
        )).rowCount);
        if (!blocked) await new Promise(resolve=>setTimeout(resolve,20));
      }
      expect(blocked).toBe(true);
      await new Promise(resolve=>setTimeout(resolve,2_100));
      await observationLock.query("UPDATE offline_license_clock SET observed_through=clock_timestamp()");
      await observationLock.query("COMMIT");
      expect(await queued).toMatchObject({status:200});
    } finally {
      await observationLock.query("ROLLBACK");
      observationLock.release();
      await queued;
    }
    const noInventory = await license(aOrg,6,allModules.filter(module=>module!=="inventory"),40);
    try {
      await new Promise(resolve=>setTimeout(resolve,20));
      expect(await read()).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
      const afterDenial = await testPool().query<{observed_through:Date}>("SELECT observed_through FROM offline_license_clock");
      expect(afterDenial.rows[0].observed_through.getTime()).toBeGreaterThan(observed.rows[0].observed_through.getTime());
    } finally {
      await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[noInventory]);
    }
    const { rows:[checkpoint] } = await testPool().query<{observed_through:Date}>(
      "UPDATE offline_license_clock SET observed_through=clock_timestamp()+interval '1 hour' RETURNING observed_through",
    );
    globalThis.cloudForgeOfflineClockAnchor = undefined;
    expect(await read()).toMatchObject({status:503,body:{code:"LICENSE_CLOCK_ROLLBACK"}});
    expect(await checkReady()).toMatchObject({status:503,body:{status:"not_ready"}});
    expect((await testPool().query("SELECT observed_through FROM offline_license_clock")).rows).toEqual([checkpoint]);
    expect((await getPool().query("UPDATE offline_license_clock SET observed_through=clock_timestamp()")).rowCount).toBe(0);
    expect((await getPool().query("DELETE FROM offline_license_clock")).rowCount).toBe(0);
    await expect(getPool().query("TRUNCATE offline_license_clock")).rejects.toMatchObject({code:"42501"});
    expect((await testPool().query("SELECT observed_through FROM offline_license_clock")).rows).toEqual([checkpoint]);
    await testPool().query("UPDATE offline_license_clock SET observed_through=clock_timestamp()");
    expect(await read()).toMatchObject({status:200});
    expect(await checkReady()).toMatchObject({status:200,body:{status:"ready"}});
    expect((await getPool().query("SELECT 1 FROM platform_commercial_activations")).rowCount).toBe(1);
    await expect(getPool().query(
      `INSERT INTO platform_commercial_activations(approved_by,original_organization_id,protected_tables) VALUES ($1,$2,35)`,
      [a.admin.id,aOrg],
    )).rejects.toMatchObject({code:"42501"});
  } finally {
    await testPool().query("DELETE FROM offline_license_clock");
    globalThis.cloudForgeOfflineClockAnchor = undefined;
    vi.unstubAllEnvs();
  }
});

it("scans and preserves staff-only agreement attachments on the exact reviewed revision", async () => {
  const worker = a.operator.cookie;
  const admin = a.admin.cookie;
  const createCustomer = async (code: string) => {
    const result = await call(customers.POST, {
      path: "/api/customers", cookie: admin, method: "POST", body: { code, company_name: code, status: "active" },
    });
    expect(result.status).toBe(201);
    return result.body.id as string;
  };
  const id = await createCustomer("ATTACHMENT-CUSTOMER");
  const other = await createCustomer("ATTACHMENT-OTHER");
  const agreementsPath = `/api/customers/${id}/agreements`;
  const change = (body: object, cookie = worker) =>
    call(req => customerAgreements.PATCH(req, { params: Promise.resolve({ id }) }), {
      path: agreementsPath, cookie, method: "PATCH", body,
    });
  const terms = {
    code: "DOC-WARRANTY", kind: "warranty", title: "Signed component warranty", coverage: "Fixture part replacement",
    effective_on: "2025-01-01", expires_on: "2099-12-31",
  };
  const result = await change({ action: "create", ...terms });
  expect(result.status).toBe(201);
  const agreementId = result.body.id as string;
  const fileName = "warranty terms.txt";
  const bytes = "Component warranty attachment for the synthetic customer.\n";
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const path = (customerId: string, revision: string) => `/api/customers/${customerId}/agreements/${agreementId}/revisions/${revision}/files`;
  const upload = (cookie: string, { name = fileName, data = bytes, customer = id, revision = "1", version = "1" } = {}) =>
    agreementUpload.POST(new Request(ORIGIN + path(customer, revision), {
      method: "POST", headers: { cookie, origin: ORIGIN, "x-file-name": encodeURIComponent(name), "x-agreement-version": version },
      body: data,
    }), { params: Promise.resolve({ id: customer, agreementId, revision }) });
  const download = (cookie: string, fileId: string, customer = id, revision = "1") =>
    agreementDownload.GET(new Request(ORIGIN + path(customer, revision) + "/" + fileId, { headers: { cookie } }),
      { params: Promise.resolve({ id: customer, agreementId, revision, fileId }) });
  const count = async () => (await testPool().query(
    "SELECT count(*)::int AS count FROM customer_agreement_attachments WHERE agreement_id=$1", [agreementId],
  )).rows[0].count;
  const scannerPort = process.env.CLOUDFORGE_CLAMAV_PORT;
  if (!scannerPort) throw new Error("The agreement attachment test requires a fixture scanner.");
  const activeScannerPort = process.env.CLOUDFORGE_CI_REAL_SCANNER === "true" ? "3310" : scannerPort;
  try {
    expect((await upload(a.viewer.cookie)).status).toBe(403);
    expect((await upload(bCookie)).status).toBe(404);
    expect((await upload(worker, { customer: other })).status).toBe(404);
    expect((await upload(worker, { revision: "1e0" })).status).toBe(400);
    process.env.CLOUDFORGE_CLAMAV_PORT = "0";
    expect((await upload(worker)).status).toBe(503);
    process.env.CLOUDFORGE_CLAMAV_PORT = activeScannerPort;
    const eicar = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
    expect((await upload(worker, { name: "eicar.txt", data: eicar })).status).toBe(415);
    expect(await count()).toBe(0);
    const changeOperatorRole = (role: string) => testPool().query(
      `UPDATE organization_memberships SET role=$1
       WHERE organization_id=$2 AND user_id=(SELECT id FROM users WHERE email=$3)`, [role,aOrg,a.operator.email],
    );
    try {
      const downgraded = await whileFileIsScanning(() => upload(worker), () => changeOperatorRole("viewer"));
      expect(downgraded.status).toBe(403);
      expect(await count()).toBe(0);
    } finally {
      await changeOperatorRole("operator");
    }
    const uploads = await Promise.all([upload(worker), upload(worker)]);
    expect(uploads.map(response => response.status).sort()).toEqual([200, 201]);
    const [first, second] = await Promise.all(uploads.map(response => response.json()));
    expect(first).toMatchObject({ id: second.id, version: 2 });
    expect(second.version).toBe(2);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(await count()).toBe(1);
    const fileId = first.id as string;
    expect((await upload(worker, { data: "different bytes", version: "2" })).status).toBe(409);
    expect((await change({ action: "approve", id: agreementId, version: 1 }, admin)).status).toBe(409);
    expect((await change({ action: "approve", id: agreementId, version: 2 }, admin)).status).toBe(200);
    expect((await upload(worker, { name: "late.txt", version: "3" })).status).toBe(409);
    expect((await change({ action: "revise", ...terms, id: agreementId, version: 3 })).status).toBe(200);
    const revision = (number: number) => call(req => customerAgreements.GET(req, { params: Promise.resolve({ id }) }), {
      path: agreementsPath + `?agreement=${agreementId}&revision=${number}`, cookie: admin,
    });
    expect((await revision(1)).body.detail.files).toMatchObject([{ id: fileId, file_name: fileName, bytes: Buffer.byteLength(bytes) }]);
    expect((await revision(2)).body.detail.files).toEqual([]);
    expect((await download(admin, fileId, id, "2")).status).toBe(404);
    expect((await download(admin, fileId, other)).status).toBe(404);
    expect((await download(bCookie, fileId)).status).toBe(404);
    expect((await download(a.viewer.cookie, fileId)).status).toBe(403);
    let withoutCrm: string | undefined;
    try {
      const licenseRemoved = await whileFileIsScanning(() => download(admin,fileId), async () => {
        withoutCrm = await license(aOrg,6,allModules.filter(module=>module!=="crm"),0);
      });
      expect(licenseRemoved.status).toBe(403);
      expect(licenseRemoved.headers.get("content-disposition")).toBeNull();
      expect(await licenseRemoved.json()).toMatchObject({code:"MODULE_NOT_LICENSED"});
    } finally {
      if (withoutCrm) await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutCrm]);
    }
    const clean = await download(admin, fileId);
    expect(clean.status).toBe(200);
    expect(clean.headers.get("x-file-sha256")).toBe(sha256);
    expect(clean.headers.get("cache-control")).toBe("private, no-store");
    expect(await clean.text()).toBe(bytes);
    process.env.CLOUDFORGE_CLAMAV_PORT = "0";
    expect((await download(admin, fileId)).status).toBe(503);
    expect((await testPool().query(
      "SELECT revision, file_data, sha256 FROM customer_agreement_attachments WHERE id=$1", [fileId],
    )).rows).toEqual([{ revision: 1, file_data: Buffer.from(bytes), sha256 }]);
    expect((await testPool().query(
      "SELECT action FROM audit_events WHERE details->>'fileId'=$1 ORDER BY occurred_at", [fileId],
    )).rows.map(row => row.action)).toEqual(["customer.agreement.attachment_added", "customer.agreement.attachment_downloaded"]);
    await expect(testPool().query("DELETE FROM customer_agreement_attachments WHERE id=$1", [fileId])).rejects.toThrow();

    process.env.CLOUDFORGE_CLAMAV_PORT = activeScannerPort;
    expect((await upload(admin, { name: "renewal terms.txt", revision: "2", version: "4" })).status).toBe(201);
    const deniedApproval = await change({ action: "approve", id: agreementId, version: 5 }, admin);
    expect(deniedApproval).toMatchObject({ status: 403, body: { code: "INDEPENDENT_APPROVAL_REQUIRED" } });
    const list = await call(req => customerAgreements.GET(req, { params: Promise.resolve({ id }) }), {
      path: agreementsPath, cookie: admin,
    });
    expect(list.body.agreements).toMatchObject([{ id: agreementId, contributed: true, current_revision: 2, approved_revision: 1, version: 5 }]);
    const changeReviewerRole = (role: string) => testPool().query(
      `UPDATE organization_memberships SET role=$1
       WHERE organization_id=$2 AND user_id=(SELECT id FROM users WHERE email=$3)`, [role, aOrg, a.viewer.email],
    );
    await changeReviewerRole("admin");
    try {
      expect((await change({ action: "approve", id: agreementId, version: 5 }, a.viewer.cookie)).status).toBe(200);
    } finally {
      await changeReviewerRole("viewer");
    }
    expect((await revision(2)).body.detail).toMatchObject({ approved_revision: 2, version: 6 });
  } finally {
    process.env.CLOUDFORGE_CLAMAV_PORT = scannerPort;
  }
});

it("preserves independently approved customer agreement revisions and scoped equipment coverage", async () => {
  async function customer(code: string, cookie: string) {
    const result = await call(customers.POST, { path:"/api/customers",method:"POST",cookie,body:{code,company_name:code,status:"active"} });
    expect(result.status,JSON.stringify(result.body)).toBe(201);
    return result.body.id as string;
  }
  async function facility(customerId: string) {
    const { rows } = await testPool().query<{ id: string }>(
      "INSERT INTO customer_facilities(organization_id,customer_id,code,name) VALUES($1,$2,'AGREEMENT-SITE','Agreement site') RETURNING id", [aOrg,customerId],
    );
    return rows[0].id;
  }
  const own = await customer("AGREEMENT-OWN",a.admin.cookie);
  const other = await customer("AGREEMENT-OTHER",a.admin.cookie);
  const foreign = await customer("AGREEMENT-FOREIGN",bCookie);
  const ownFacility = await facility(own);
  const otherFacility = await facility(other);
  const { rows: [asset] } = await testPool().query<{ id: string }>(
    "INSERT INTO engineering_assets(organization_id,customer_id,asset_tag,name,customer_site,created_by) VALUES($1,$2,'WARRANTY-ASSET','Warranty equipment','Fixture site',$3) RETURNING id", [aOrg,own,a.admin.id],
  );
  const path = (id: string) => `/api/customers/${id}/agreements`;
  const read = (cookie?: string, query = "", id = own) => call(req => customerAgreements.GET(req,{params:Promise.resolve({id})}),{
    path:path(id)+query,cookie,
  });
  const write = (cookie: string, body: object, id = own) => call(req => customerAgreements.PATCH(req,{params:Promise.resolve({id})}),{
    path:path(id),cookie,method:"PATCH",body,
  });
  const terms = {
    code:"WARRANTY-01",kind:"warranty",title:"Isolated maintenance warranty",coverage:"Validated component coverage",
    response_commitment:"Contracted next business day",effective_on:"2025-01-01",expires_on:"2099-12-31",renew_on:"2099-11-01",
    facility_ids:[ownFacility],asset_ids:[asset.id],
  };
  const create = { action:"create", ...terms };
  expect((await read()).status).toBe(401);
  expect((await write(a.viewer.cookie,create)).status).toBe(403);
  expect((await read(bCookie)).status).toBe(404);
  expect((await write(a.operator.cookie,create,foreign)).status).toBe(404);
  expect((await write(a.operator.cookie,{...create,expires_on:"2023-05-01"})).status).toBe(400);
  expect((await write(a.operator.cookie,{...create,facility_ids:[otherFacility]})).status).toBe(404);
  expect((await write(a.operator.cookie,{...create,facility_ids:[ownFacility,ownFacility]})).status).toBe(400);
  expect((await read(a.admin.cookie)).body.agreements).toEqual([]);
  const created = await write(a.operator.cookie,create);
  expect(created.status,JSON.stringify(created.body)).toBe(201);
  const { id } = created.body;
  expect((await write(a.operator.cookie,create)).status).toBe(409);
  const list = await read(a.admin.cookie);
  expect(list.cacheControl).toBe("private, no-store");
  expect(list.body.agreements).toMatchObject([{ id, current_revision:1, approved_revision:null, status:"draft", version:1 }]);
  expect((await read(a.admin.cookie,`?agreement=${id}`,other)).status).toBe(404);
  expect((await write(a.admin.cookie,{action:"approve",id,version:1},other)).status).toBe(404);
  expect((await read(a.admin.cookie,`?agreement=${id}&revision=1`)).body.detail).toMatchObject({
    revision:1,facility_ids:[ownFacility],asset_ids:[asset.id],response_commitment:terms.response_commitment,
  });
  expect((await write(a.operator.cookie,{action:"approve",id,version:1})).status).toBe(403);
  const approval = await write(a.admin.cookie,{action:"approve",id,version:1});
  expect(approval.status,JSON.stringify(approval.body)).toBe(200);
  const revise = { ...terms,action:"revise",id,version:2,coverage:"Renewed component and labor coverage" };
  const competing = await Promise.all([write(a.operator.cookie,revise),write(a.operator.cookie,revise)]);
  expect(competing.map(value => value.status).sort()).toEqual([200,409]);
  expect((await read(a.admin.cookie)).body.agreements).toMatchObject([{ approved_revision:1,current_revision:2,status:"active",version:3 }]);
  expect((await read(a.admin.cookie,`?agreement=${id}&revision=1`)).body.detail.coverage).toBe(terms.coverage);
  expect((await read(a.admin.cookie,`?agreement=${id}&revision=2`)).body.detail.coverage).toBe(revise.coverage);
  await expect(testPool().query("UPDATE customer_agreement_revisions SET coverage='overwritten' WHERE agreement_id=$1",[id])).rejects.toThrow();
  const narrowed = await license(aOrg,6,allModules.filter(module=>module!=="equipment"),1_000);
  try {
    expect((await read(a.admin.cookie,`?agreement=${id}`)).body.detail).toMatchObject({ asset_ids:[], equipment_coverage_locked:true });
    expect((await write(a.admin.cookie,{action:"approve",id,version:3})).body.code).toBe("MODULE_NOT_LICENSED");
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[narrowed]);
  }
  expect((await write(a.admin.cookie,{action:"approve",id,version:3})).status).toBe(200);
  expect((await write(a.operator.cookie,{action:"archive",id,version:4})).status).toBe(403);
  expect((await write(a.admin.cookie,{action:"archive",id,version:4})).status).toBe(200);
  expect((await write(a.operator.cookie,{...revise,version:5})).status).toBe(409);
  expect((await read(a.admin.cookie)).body.agreements).toMatchObject([{ approved_revision:2,status:"archived",version:5 }]);
  const events = await testPool().query(
    "SELECT action FROM audit_events WHERE organization_id=$1 AND entity_id=$2 AND details->>'agreementId'=$3 ORDER BY occurred_at,id",[aOrg,own,id],
  );
  expect(events.rows.map(event=>event.action)).toEqual([
    "customer.agreement.revised","customer.agreement.approved","customer.agreement.revised","customer.agreement.approved","customer.agreement.archived",
  ]);
  const adminDraft = await write(a.admin.cookie,{...create,code:"ADMIN-DRAFT"});
  expect(adminDraft.status).toBe(201);
  expect((await write(a.admin.cookie,{action:"approve",id:adminDraft.body.id,version:1})).body.code).toBe("INDEPENDENT_APPROVAL_REQUIRED");
});

it("keeps an interrupted worklog read private and restores access for the assigned technician", async () => {
  const asset = await call(req => resources.POST(req,{params:Promise.resolve({resource:"assets"})}),{
    path:"/api/operations/assets",method:"POST",cookie:a.admin.cookie,body:{
      asset_tag:"WORKLOG-RECOVERY",name:"Field service recovery fixture",customer_site:"Synthetic facility",
    },
  });
  expect(asset.status,JSON.stringify(asset.body)).toBe(201);
  const { rows: [viewer] } = await testPool().query<{id:string}>("SELECT id FROM users WHERE email=$1",[a.viewer.email]);
  const service = await call(req => resources.POST(req,{params:Promise.resolve({resource:"service"})}),{
    path:"/api/operations/service",method:"POST",cookie:a.admin.cookie,body:{
      asset_id:asset.body.id,title:"Interrupted worklog fixture",assigned_to:viewer.id,
    },
  });
  expect(service.status,JSON.stringify(service.body)).toBe(201);
  const id = String(service.body.id);
  const path = "/api/operations/service/"+id;
  const notes = "Synthetic worklog recovery observation";
  expect((await call(req=>fieldServiceUpdate.POST(req,{params:Promise.resolve({id})}),{
    path:path+"/updates",method:"POST",cookie:a.viewer.cookie,body:{updateType:"note",notes,idempotencyKey:"worklog-recovery-note"},
  })).status).toBe(201);
  const read = (cookie?: string, workOrder = id) => call(
    req=>fieldServiceWorklog.GET(req,{params:Promise.resolve({id:workOrder})}),
    {path:"/api/operations/service/"+workOrder+"/worklog",cookie},
  );
  expect((await read()).status).toBe(401);
  expect((await read(bCookie)).status).toBe(404);
  expect((await read(a.operator.cookie,"invalid-work-order")).status).toBe(400);
  const narrowed = await license(aOrg,6,allModules.filter(module=>module!=="field_service"),0);
  try {
    expect(await read(a.viewer.cookie)).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[narrowed]);
  }
  vi.useFakeTimers({toFake:["Date"]});
  try {
    vi.setSystemTime(Date.now()+90*86_400_000);
    expect(await read(a.viewer.cookie)).toMatchObject({status:402,body:{code:"LICENSE_NOT_ACTIVE"}});
  } finally {
    vi.useRealTimers();
  }
  await testPool().query("UPDATE users SET is_active=false WHERE id=$1",[viewer.id]);
  try {
    expect((await read(a.viewer.cookie)).status).toBe(401);
  } finally {
    await testPool().query("UPDATE users SET is_active=true WHERE id=$1",[viewer.id]);
  }
  const barrier = await testPool().connect();
  let reading: ReturnType<typeof read> | undefined;
  try {
    const { rows: [{pid}] } = await barrier.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
    await barrier.query("BEGIN; LOCK TABLE field_service_updates IN ACCESS EXCLUSIVE MODE");
    reading = read(a.viewer.cookie);
    let leasedPid: number | undefined;
    for (let attempt=0; attempt<60 && leasedPid===undefined; attempt++) {
      const blocked = await testPool().query<{pid:number}>(
        "SELECT pid FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND usename=$2",[pid,APP_DB_ROLE],
      );
      leasedPid = blocked.rows[0]?.pid;
      if (leasedPid === undefined) await new Promise(resolve=>setTimeout(resolve,20));
    }
    expect(leasedPid).toBeDefined();
    const disconnected = await testPool().query("SELECT pg_terminate_backend($1) AS disconnected",[leasedPid]);
    expect(disconnected.rows).toEqual([{disconnected:true}]);
    const failed = await reading;
    expect(failed.status).toBe(500);
    expect(failed.body).not.toHaveProperty("updates");
    expect(JSON.stringify(failed.body)).not.toContain(notes);
  } finally {
    await barrier.query("ROLLBACK");
    barrier.release();
    await reading;
  }
  const recovered = await read(a.viewer.cookie);
  expect(recovered).toMatchObject({status:200,body:{job:{id},updates:[expect.objectContaining({notes})]}});
  expect(recovered.cacheControl).toBe("no-store");
  expect(await read(a.operator.cookie)).toMatchObject({status:200,body:{job:{id}}});
  expect((await testPool().query(
    "SELECT notes FROM field_service_updates WHERE organization_id=$1 AND service_job_id=$2",[aOrg,id],
  )).rows).toEqual([{notes}]);
});

it("records exact Field Service labor, scopes technician visibility and reconciles corrections",async()=>{
  const {rows:[viewer]}=await testPool().query<{id:string}>("SELECT id FROM users WHERE email=$1",[a.viewer.email]);
  const add=(resource:string,body:Record<string,unknown>)=>call(req=>resources.POST(req,{params:Promise.resolve({resource})}),{
    path:"/api/operations/"+resource,method:"POST",cookie:a.admin.cookie,body,
  });
  const asset=await add("assets",{asset_tag:"FIELD-LABOR",name:"Synthetic service labor fixture",customer_site:"Fixture site"});
  expect(asset.status).toBe(201);
  const service=await add("service",{asset_id:asset.body.id,assigned_to:viewer.id,title:"Synthetic labor job"});
  expect(service.status).toBe(201);
  const id=String(service.body.id);
  const path="/api/operations/service/"+id;
  const params={params:Promise.resolve({id})};
  const update=(status:string)=>call(req=>fieldServiceUpdate.POST(req,params),{
    method:"POST",path:path+"/updates",cookie:a.admin.cookie,body:{updateType:"status",status,notes:"Fixture transition"},
  });
  const post=(body:Record<string,unknown>,cookie=a.admin.cookie)=>call(req=>fieldServiceLabor.POST(req,params),{
    method:"POST",path:path+"/labor",cookie,body,
  });
  const get=(cookie:string,after="")=>call(req=>fieldServiceLabor.GET(req,params),{
    path:path+"/labor"+(after?"?after="+after:""),cookie,
  });
  const minutes={action:"record",workedOn:new Date().toISOString().slice(0,10),minutes:"17",description:"Inspect cabinet",
    idempotencyKey:"field-labor-technician-minutes"};
  expect((await post(minutes,a.viewer.cookie)).status).toBe(409);
  expect((await update("in_progress")).status).toBe(201);
  expect((await post({...minutes,minutes:true},a.viewer.cookie)).status).toBe(400);
  expect((await post({...minutes,hourlyRate:"20",currency:"USD"},a.viewer.cookie)).status).toBe(403);
  expect((await post({...minutes,technicianId:bUserId},a.viewer.cookie)).status).toBe(403);
  expect((await post({...minutes,technicianId:bUserId})).status).toBe(404);
  expect((await post({...minutes,workedOn:"2099-01-01"})).status).toBe(400);
  expect((await get("")).status).toBe(401);
  expect((await get(bCookie)).status).toBe(404);
  const fieldServiceDenied=await license(aOrg,6,allModules.filter(module=>module!=="field_service"),0);
  try {
    expect(await get(a.viewer.cookie)).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
    expect(await post(minutes,a.viewer.cookie)).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[fieldServiceDenied]);
  }
  const own=await post(minutes,a.viewer.cookie);
  expect(own.status,JSON.stringify(own.body)).toBe(201);
  expect(await post({...minutes,minutes:17},a.viewer.cookie)).toMatchObject({status:200,body:{id:own.body.id,replayed:true}});

  const cost={...minutes,minutes:75,technicianId:viewer.id,hourlyRate:"91.1251",currency:"usd",description:"Replace components",
    idempotencyKey:"field-labor-staff-cost"};
  await testPool().query("ALTER TABLE audit_events ADD CONSTRAINT fail_field_labor_audit CHECK (action<>'field_service.labor.recorded') NOT VALID");
  try {
    expect((await post(cost)).status).toBe(500);
    expect((await testPool().query("SELECT count(*)::int AS count FROM field_service_labor_events WHERE service_job_id=$1",[id])).rows)
      .toEqual([{count:1}]);
  } finally {
    await testPool().query("ALTER TABLE audit_events DROP CONSTRAINT fail_field_labor_audit");
  }
  const concurrent=await Promise.all([post(cost),post({...cost,currency:"USD"})]);
  expect(concurrent.map(result=>result.status).sort()).toEqual([200,201]);
  const costId=concurrent[0].body.id;
  expect(concurrent[1].body.id).toBe(costId);
  expect((await post({...cost,minutes:76})).status).toBe(409);
  expect((await post({...cost,technicianId:a.admin.id,hourlyRate:"71.35",currency:"EUR",minutes:60,
    description:"Private staff labor",idempotencyKey:"field-labor-other-technician"})).status).toBe(201);
  const operatorPage=await get(a.operator.cookie);
  expect(operatorPage.body).toMatchObject({minutes:"152",showCosts:true,totals:[
    {currency:"EUR",amount:"71.3500",minutes:"60"},
    {currency:"USD",amount:"113.9064",minutes:"75"},
    {currency:null,amount:null,minutes:"17"},
  ]});
  const viewerPage=await get(a.viewer.cookie);
  expect(viewerPage.body).toMatchObject({minutes:"92",showCosts:false,totals:[],entries:[
    {id:costId,hourlyRate:null,currency:null,amount:null},
    {id:own.body.id,hourlyRate:null,currency:null,amount:null},
  ]});
  expect(JSON.stringify(viewerPage.body)).not.toContain("Private staff labor");
  expect((await get(a.viewer.cookie,"invalid-cursor")).status).toBe(400);

  expect((await update("completed")).status).toBe(201);
  expect((await post({...minutes,idempotencyKey:"completed-labor-record"},a.viewer.cookie)).status).toBe(409);
  const correction={action:"reverse",reversesId:costId,description:"Correct the duplicate time allocation",idempotencyKey:"labour-cost-reversal"};
  expect((await post(correction,a.viewer.cookie)).status).toBe(403);
  const reversed=await post(correction);
  expect(reversed.status,JSON.stringify(reversed.body)).toBe(201);
  expect(await post(correction)).toMatchObject({status:200,body:{id:reversed.body.id,replayed:true}});
  expect((await post({...correction,idempotencyKey:"labour-other-reversal"})).status).toBe(409);
  expect((await get(a.admin.cookie)).body).toMatchObject({minutes:"77",totals:[
    {currency:"EUR",amount:"71.3500",minutes:"60"},
    {currency:"USD",amount:"0.0000",minutes:"0"},
    {currency:null,amount:null,minutes:"17"},
  ]});
  const raw=await testPool().query(
    `SELECT amount::text,minutes,reverses_id FROM field_service_labor_events WHERE organization_id=$1 AND service_job_id=$2 AND id=$3`,
    [aOrg,id,reversed.body.id],
  );
  expect(raw.rows).toEqual([{amount:"113.9064",minutes:75,reverses_id:costId}]);
  expect((await testPool().query(`
    SELECT action FROM audit_events WHERE organization_id=$1 AND entity_id=$2 AND action LIKE 'field_service.labor.%'
    ORDER BY occurred_at,id`,[aOrg,id])).rows.map(row=>row.action))
    .toEqual(["field_service.labor.recorded","field_service.labor.recorded","field_service.labor.recorded","field_service.labor.reversed"]);
});

it("keeps prepared business projections tenant-scoped under skewed record counts",async()=>{
  const preparedSku = "PREPARED-SHARED-SKU";
  const localItemName = "Prepared local inventory fixture";
  const foreignItemName = "Prepared foreign inventory fixture";
  for (const [cookie, name] of [[a.admin.cookie, localItemName], [bCookie, foreignItemName]]) {
    const item = await call(inventory.POST, {
      path: "/api/inventory", cookie, method: "POST", body: itemBody({ sku: preparedSku, name }),
    });
    expect(item.status).toBe(201);
  }
  const local=await call(customers.POST,{cookie:a.admin.cookie,path:"/api/customers",method:"POST",
    body:{code:"PREPARED-LOCAL",company_name:"Larger CRM fixture",status:"active"}});
  const foreign=await call(customers.POST,{cookie:bCookie,path:"/api/customers",method:"POST",
    body:{code:"PREPARED-FOREIGN",company_name:"Small CRM fixture",status:"active"}});
  expect([local.status,foreign.status]).toEqual([201,201]);
  await testPool().query(`
    INSERT INTO customer_facilities(organization_id,customer_id,code,name)
    SELECT $1,$2,'L-'||lpad(n::text,4,'0'),'Large facility '||n
      FROM generate_series(1,350) n
    UNION ALL SELECT $3::uuid,$4::uuid,'BCF-NORTH','Small fixture facility'`,[aOrg,local.body.id,bOrg,foreign.body.id]);
  const {rows:[localAsset]}=await testPool().query<{id:string}>(`
    INSERT INTO engineering_assets(organization_id,customer_id,asset_tag,name,customer_site,created_by)
     VALUES($1,$2,'PREPARED-LOCAL-UNIT','Larger test unit','Local fixture',$3) RETURNING id`,[aOrg,local.body.id,a.admin.id]);
  const {rows:[foreignAsset]}=await testPool().query<{id:string}>(`
    INSERT INTO engineering_assets(organization_id,customer_id,asset_tag,name,customer_site,created_by)
     VALUES($1,$2,'PREPARED-FOREIGN-UNIT','Smaller test unit','Foreign fixture',$3) RETURNING id`,[bOrg,foreign.body.id,bUserId]);
  await testPool().query(`
    INSERT INTO field_service_jobs(organization_id,asset_id,title,created_by)
    SELECT $1,$2,'Large service job '||n,$3 FROM generate_series(1,230) n
    UNION ALL SELECT $4::uuid,$5::uuid,'Small tenant job',$6::uuid`,[aOrg,localAsset.id,a.admin.id,bOrg,foreignAsset.id,bUserId]);
  const inspect=(cookie:string,id:string)=>call(req=>customerDetail.GET(req,{params:Promise.resolve({id})}),{
    path:"/api/customers/"+id,cookie,
  });
  const prepared=process.env.DATABASE_PREPARE_READS;
  try {
    for(const setting of ["false","true"]) {
      process.env.DATABASE_PREPARE_READS=setting;
      for(let attempt=0;attempt<8;attempt++) {
        const big=await inspect(a.admin.cookie,local.body.id);
        const small=await inspect(bCookie,foreign.body.id);
        expect(big.status).toBe(200);
        expect(small.status).toBe(200);
        expect(big.body.facilities.map((facility:{code:string})=>facility.code)).toHaveLength(200);
        expect(big.body.facilities[0].code).toBe("L-0001");
        expect(big.body.facilities.at(-1).code).toBe("L-0200");
        expect(big.body.service).toHaveLength(100);
        expect(small.body.facilities.map((facility:{code:string})=>facility.code)).toEqual(["BCF-NORTH"]);
        expect(small.body.service.map((job:{title:string})=>job.title)).toEqual(["Small tenant job"]);
        expect((await resourceGet("service",a.admin.cookie)).body.records).toHaveLength(200);
        const smallJobs=(await resourceGet("service",bCookie)).body.records;
        expect(smallJobs.every((job:{organization_id:string})=>job.organization_id===bOrg)).toBe(true);
        expect(smallJobs.filter((job:{asset_id:string})=>job.asset_id===foreignAsset.id))
          .toEqual([expect.objectContaining({title:"Small tenant job"})]);
        expect((await inspect(bCookie,local.body.id)).status).toBe(404);
        const [localInventory,foreignInventory,localDirectory,foreignDirectory]=await Promise.all([
          call(inventory.GET,{path:"/api/inventory",cookie:a.admin.cookie}),
          call(inventory.GET,{path:"/api/inventory",cookie:bCookie}),
          call(customers.GET,{path:"/api/customers?q=PREPARED-",cookie:a.admin.cookie}),
          call(customers.GET,{path:"/api/customers?q=PREPARED-",cookie:bCookie}),
        ]);
        expect([localInventory.status,foreignInventory.status,localDirectory.status,foreignDirectory.status])
          .toEqual([200,200,200,200]);
        expect(localInventory.body.items.find((item:{sku:string})=>item.sku===preparedSku)?.name).toBe(localItemName);
        expect(foreignInventory.body.items.find((item:{sku:string})=>item.sku===preparedSku)?.name).toBe(foreignItemName);
        expect(localDirectory.body.customers.map((row:{code:string})=>row.code)).toEqual(["PREPARED-LOCAL"]);
        expect(foreignDirectory.body.customers.map((row:{code:string})=>row.code)).toEqual(["PREPARED-FOREIGN"]);
        expect((await getPool().query("SELECT sku FROM inventory_items")).rows).toEqual([]);
      }
    }
  } finally {
    if(prepared===undefined)delete process.env.DATABASE_PREPARE_READS;
    else process.env.DATABASE_PREPARE_READS=prepared;
  }
});

it("retrieves only authorized published equipment procedures and approved manual revisions", async () => {
  const cookie = a.operator.cookie;
  const admin = a.admin.cookie;
  const createEquipment = (assetTag: string) => call(equipmentRegistry.POST, {
    path: "/api/operations/equipment", method: "POST", cookie: admin,
    body: { assetTag, name: "Reference fixture equipment", customerSite: "Fixture" },
  });
  const [asset, otherAsset] = await Promise.all([createEquipment("REFERENCE-CITED"), createEquipment("REFERENCE-OTHER")]);
  expect([asset.status, otherAsset.status]).toEqual([201, 201]);
  const assetId = String(asset.body.id);
  const listPath = "/api/sop?" + new URLSearchParams({ recordKind: "equipment", recordId: assetId });
  const search = (term: string, session = cookie) => call(sop.GET, { path: listPath + "&q=" + encodeURIComponent(term), cookie: session });
  const instruction = "Document the synthetic fixture interlock inspection result.";
  async function createProcedure(identifier: string, target: string, publish: boolean) {
    const created = await call(sop.POST, { path: "/api/sop", method: "POST", cookie,
      body: { assetId: target, identifier, title: "Equipment fixture procedure", steps: [{ instruction }] },
    });
    expect(created.status).toBe(201);
    const id = String(created.body.revisionId);
    const change = (action: string, editVersion: number, session: string) => call(
      req => sopRevision.PATCH(req, { params: Promise.resolve({ id }) }),
      { path: "/api/sop/" + id, method: "PATCH", cookie: session, body: { action, editVersion } },
    );
    if (publish) {
      expect((await change("submit", 1, cookie)).status).toBe(200);
      expect((await change("approve", 2, admin)).status).toBe(200);
      expect((await change("publish", 3, admin)).status).toBe(200);
    }
    return id;
  }
  const effective = await createProcedure("REFERENCE-EFFECTIVE", assetId, true);
  await createProcedure("REFERENCE-DRAFT", assetId, false);
  await createProcedure("REFERENCE-OTHER-SOP", String(otherAsset.body.id), true);

  const manual = new FormData();
  const content = "Synthetic equipment reference document.";
  manual.set("kind", "manual");
  manual.set("title", "Authorized fixture manual");
  manual.set("assetId", assetId);
  manual.set("file", new File([content], "fixture-manual.txt"));
  const upload = await uploader.POST(new Request(ORIGIN + "/api/engineering/uploads", { method: "POST", headers: { origin: ORIGIN, cookie }, body: manual }));
  expect(upload.status).toBe(201);
  const { documentId, revisionId } = await upload.json();
  const approve = (id: string) => call(req => revision.PATCH(req, { params: Promise.resolve({ id }) }),
    { path: "/api/engineering/revisions/" + id, method: "PATCH", cookie: admin, body: {} });
  expect((await search("manual")).body.manuals).toEqual([]);
  expect((await approve(revisionId)).status).toBe(200);
  const nextManual = new FormData();
  nextManual.set("file", new File([content + " Revised."], "fixture-manual-revised.txt"));
  const updated = await uploadRevision.POST(new Request(ORIGIN + "/api/engineering/documents/" + documentId + "/revisions",
    { method: "POST", headers: { origin: ORIGIN, cookie }, body: nextManual }), { params: Promise.resolve({ id: documentId }) });
  expect(updated.status).toBe(201);
  const nextId = String((await updated.json()).id);
  expect((await approve(nextId)).status).toBe(200);
  expect(await search("INTERLOCK INSPECTION")).toMatchObject({ status: 200, body: {
    procedures: [{ revision_id: effective, revision: 1, step_number: 1, instruction }], manuals: [],
  } });
  const procedureScope = new URLSearchParams({ recordKind: "equipment", recordId: assetId });
  expect(await call(req => sopRevision.PATCH(req, { params: Promise.resolve({ id: effective }) }),
    { path: `/api/sop/${effective}?${procedureScope}`, method: "PATCH", cookie: admin, body: { action: "archive", editVersion: 4 } },
  )).toMatchObject({ status: 403, body: { code: "SOP_OPERATIONAL_READ_ONLY" } });
  expect(await search("fixture-manual")).toMatchObject({ status: 200, body: {
    procedures: [], manuals: [{ revision_id: nextId, revision: 2, file_name: "fixture-manual-revised.txt" }],
  } });
  const path = "/api/engineering/revisions/" + nextId;
  const bytes = await revision.GET(new Request(ORIGIN + path, { headers: { cookie } }), { params: Promise.resolve({ id: nextId }) });
  expect(bytes.status).toBe(200);
  expect(await bytes.text()).toBe(content + " Revised.");
  expect((await search("manual", bCookie)).status).toBe(404);
  expect((await search("manual", a.viewer.cookie)).status).toBe(403);
  const { rows: [technician] } = await testPool().query<{id: string}>("SELECT id FROM users WHERE email=$1", [a.viewer.email]);
  expect((await call(workOrders.POST, { path: "/api/operations/maintenance/work-orders", method: "POST", cookie,
    body: { assetId, assignedTo: technician.id, workType: "corrective", title: "Reference assignment fixture" },
  })).status).toBe(201);
  const assigned = await search("interlock inspection", a.viewer.cookie);
  expect(assigned).toMatchObject({ status: 200, body: { procedures: [{ revision_id: effective, instruction }] } });
  expect(assigned.body).not.toHaveProperty("manuals");
  expect((await revision.GET(new Request(ORIGIN + path, { headers: { cookie: a.viewer.cookie } }),
    { params: Promise.resolve({ id: nextId }) })).status).toBe(403);
  const nextLicense = await license(aOrg, 6, allModules.filter(module => module !== "engineering"), 0);
  try {
    expect(await search("manual")).toMatchObject({ status: 403, body: { code: "MODULE_NOT_LICENSED" } });
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1", [nextLicense]);
  }
});

it("runs calendar maintenance while counter plans wait for the Telemetry entitlement", async () => {
  const cookie = a.admin.cookie;
  const asset = await call(equipmentRegistry.POST, {
    path: "/api/operations/equipment", method: "POST", cookie,
    body: { assetTag: "METER-LICENSE-FIXTURE", name: "Synthetic counter equipment", customerSite: "Fixture" },
  });
  expect(asset.status).toBe(201);
  const assetId = String(asset.body.id);
  await testPool().query("UPDATE engineering_assets SET created_at=now()-interval '4 minutes' WHERE id=$1", [assetId]);
  expect((await call(simulate.POST, { path: "/api/operations/telemetry/simulate", method: "POST", cookie,
    body: { assetId, mode: "normal" },
  })).status).toBe(200);
  const plansPath = "/api/operations/maintenance/plans";
  const create = (body: Record<string, unknown>) => call(maintenancePlans.POST, { path: plansPath, method: "POST", cookie, body });
  const change = (id: string, isActive: boolean) => call(req => maintenancePlan.PATCH(req, { params: Promise.resolve({ id }) }),
    { path: `${plansPath}/${id}`, method: "PATCH", cookie, body: { isActive } });
  const generate = () => call(maintenanceScheduler.POST, { path: "/api/operations/maintenance/scheduler", method: "POST", cookie });
  const meter = { assetId, name: "Counter maintenance", triggerType: "cycle", intervalValue: "1000", nextDueValue: "1" };
  const counter = await create(meter);
  expect(counter.status).toBe(201);
  const counterId = String(counter.body.id);
  const withoutTelemetry = await license(aOrg, 6, allModules.filter(module => module !== "telemetry"), 0);
  try {
    expect(await create(meter)).toMatchObject({ status: 403, body: { code: "MODULE_NOT_LICENSED" } });
    const calendar = await create({ assetId, name: "Calendar maintenance", triggerType: "calendar", intervalDays: 30,
      nextDueAt: new Date(Date.now() - 60_000).toISOString() });
    expect(calendar.status).toBe(201);
    expect((await generate()).status).toBe(200);
    const due = await testPool().query("SELECT plan_id FROM maintenance_work_orders WHERE asset_id=$1", [assetId]);
    expect(due.rows).toEqual([{ plan_id: calendar.body.id }]);
    expect((await testPool().query("SELECT next_due_value FROM maintenance_plans WHERE id=$1", [counterId])).rows)
      .toEqual([{ next_due_value: "1.000" }]);
    expect((await change(counterId, false)).status).toBe(200);
    expect(await change(counterId, true)).toMatchObject({ status: 403, body: { code: "MODULE_NOT_LICENSED" } });
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1", [withoutTelemetry]);
  }
  expect((await change(counterId, true)).status).toBe(200);
  const runs = await Promise.all([generate(), generate()]);
  expect(runs.map(run => run.status)).toEqual([200, 200]);
  expect((await testPool().query("SELECT due_instance FROM maintenance_work_orders WHERE plan_id=$1", [counterId])).rows)
    .toEqual([{ due_instance: "cycle:1.000" }]);
});

it("projects only approved effective customer agreement coverage into licensed operational work orders",async()=>{
  const addCustomer=(code:string,cookie:string)=>call(customers.POST,{
    path:"/api/customers",method:"POST",cookie,body:{code,company_name:code,status:"active"},
  });
  const mine=await addCustomer("OPERATIONS-COVERAGE",a.admin.cookie);
  const unrelated=await addCustomer("UNRELATED-COVERAGE",a.admin.cookie);
  const otherTenant=await addCustomer("FOREIGN-COVERAGE",bCookie);
  expect([mine.status,unrelated.status,otherTenant.status]).toEqual([201,201,201]);
  const customerId=String(mine.body.id);
  const change=(id:string,payload:object)=>call(req=>customerDetail.PATCH(req,{params:Promise.resolve({id})}),{
    path:"/api/customers/"+id,method:"PATCH",cookie:a.admin.cookie,body:payload,
  });
  const facility=await change(customerId,{action:"facility",code:"AGREEMENT-FLOOR",name:"Authorized facility"});
  expect(facility.status).toBe(200);
  const {rows:[viewer]}=await testPool().query<{id:string}>("SELECT id FROM users WHERE email=$1",[a.viewer.email]);
  const registered=await call(equipmentRegistry.POST,{
    path:"/api/operations/equipment",method:"POST",cookie:a.admin.cookie,
    body:{assetTag:"COVERED-FIXTURE",name:"Covered synthetic workcell",customerSite:"Fixture"},
  });
  expect(registered.status).toBe(201);
  const asset={id:String(registered.body.id)};
  expect((await change(customerId,{action:"link",resource:"equipment",id:asset.id,facility_id:facility.body.id})).status).toBe(200);
  const service=await call(req=>resources.POST(req,{params:Promise.resolve({resource:"service"})}),{
    path:"/api/operations/service",method:"POST",cookie:a.admin.cookie,
    body:{asset_id:asset.id,assigned_to:viewer.id,title:"Agreement-scoped service"},
  });
  const maintenance=await call(workOrders.POST,{
    path:"/api/operations/maintenance/work-orders",method:"POST",cookie:a.admin.cookie,
    body:{assetId:asset.id,assignedTo:viewer.id,title:"Agreement-scoped maintenance",workType:"corrective"},
  });
  expect([service.status,maintenance.status]).toEqual([201,201]);
  const agreementChange=(id:string,cookie:string,body:object)=>call(
    req=>customerAgreements.PATCH(req,{params:Promise.resolve({id})}),{
      path:"/api/customers/"+id+"/agreements",method:"PATCH",cookie,body,
    },
  );
  const common={title:"Private contract title",kind:"service",coverage:"Internal rate schedule",response_commitment:"Private response term",
    effective_on:"2020-01-01",expires_on:"2099-12-31"};
  async function create(code:string,candidate:object={},options:{approve?:boolean;account?:string;author?:string}={}) {
    const id=options.account??customerId;
    const result=await agreementChange(id,options.author??a.operator.cookie,{action:"create",code,...common,...candidate});
    expect(result.status,JSON.stringify(result.body)).toBe(201);
    if(options.approve!==false) {
      const resultApproval=await agreementChange(id,a.admin.cookie,{action:"approve",id:result.body.id,version:1});
      expect(resultApproval.status,JSON.stringify(resultApproval.body)).toBe(200);
    }
    return result.body.id as string;
  }
  const matched=await create("SERVICE-WORKCELL",{asset_ids:[asset.id],facility_ids:[facility.body.id]});
  const facilityMatch=await create("FACILITY-WARRANTY",{kind:"warranty",facility_ids:[facility.body.id]});
  await create("EXPIRED-COVERAGE",{expires_on:"2021-01-01",asset_ids:[asset.id]});
  await create("FUTURE-COVERAGE",{effective_on:"2098-01-01",asset_ids:[asset.id]});
  await create("UNAPPROVED-COVERAGE",{asset_ids:[asset.id]},{approve:false});
  await create("NO-EQUIPMENT-LINK",{});
  await create("IRRELEVANT-CUSTOMER",{}, {account:unrelated.body.id});
  await create("IRRELEVANT-TENANT",{}, {account:otherTenant.body.id,author:bCookie,approve:false});
  const readService=(cookie:string)=>call(req=>fieldServiceWorklog.GET(req,{params:Promise.resolve({id:service.body.id})}),{
    path:"/api/operations/service/"+service.body.id+"/worklog",cookie,
  });
  const readMaintenance=(cookie:string)=>call(req=>workOrder.GET(req,{params:Promise.resolve({id:maintenance.body.id})}),{
    path:"/api/operations/maintenance/work-orders/"+maintenance.body.id,cookie,
  });
  for(const read of [readService,readMaintenance]) {
    const detail=await read(a.operator.cookie);
    expect(detail.status,JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.agreementCoverage).toEqual([
      {id:matched,code:"SERVICE-WORKCELL",kind:"service",revision:1,effectiveOn:"2020-01-01",expiresOn:"2099-12-31",scope:"equipment"},
      {id:facilityMatch,code:"FACILITY-WARRANTY",kind:"warranty",revision:1,effectiveOn:"2020-01-01",expiresOn:"2099-12-31",scope:"facility"},
    ]);
    expect(JSON.stringify(detail.body.agreementCoverage)).not.toMatch(/Internal rate|Private response|Private contract/);
    expect((await read(a.viewer.cookie)).body.agreementCoverage).toBeNull();
    expect((await read(bCookie)).status).toBe(404);
  }
  const draft=await agreementChange(customerId,a.operator.cookie,{action:"revise",id:matched,version:2,
    ...common,facility_ids:[facility.body.id]});
  expect(draft.status,JSON.stringify(draft.body)).toBe(200);
  expect((await readMaintenance(a.admin.cookie)).body.agreementCoverage[0]).toMatchObject({revision:1,scope:"equipment"});
  expect((await agreementChange(customerId,a.admin.cookie,{action:"approve",id:matched,version:3})).status).toBe(200);
  expect((await readService(a.admin.cookie)).body.agreementCoverage[0]).toMatchObject({revision:2,scope:"facility"});
  expect((await agreementChange(customerId,a.admin.cookie,{action:"archive",id:matched,version:4})).status).toBe(200);
  expect((await readMaintenance(a.admin.cookie)).body.agreementCoverage.map((entry:{id:string})=>entry.id)).toEqual([facilityMatch]);
  const withoutCrm=await license(aOrg,6,allModules.filter(module=>module!=="crm"),0);
  try {
    for(const read of [readService,readMaintenance]) {
      expect(await read(a.admin.cookie)).toMatchObject({status:200,body:{agreementCoverage:null}});
    }
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutCrm]);
  }
  const assetPath="/api/operations/equipment/"+asset.id;
  const params={params:Promise.resolve({id:asset.id})};
  const readAsset=(cookie:string)=>call(req=>equipment.GET(req,params),{path:assetPath,cookie});
  expect((await call(simulate.POST,{path:"/api/operations/telemetry/simulate",method:"POST",cookie:a.admin.cookie,
    body:{assetId:asset.id,mode:"stopped"},
  })).status).toBe(200);
  expect(await readAsset(a.admin.cookie)).toMatchObject({
    status:200,body:{
      telemetry:expect.arrayContaining([expect.objectContaining({value:"stopped"})]),
      audit:expect.arrayContaining([expect.objectContaining({action:"telemetry.simulation.ingested"})]),
    },
  });
  const withoutTelemetry=await license(aOrg,6,allModules.filter(module=>module!=="telemetry"),0);
  try {
    const cookie=a.admin.cookie;
    expect(await call(equipmentRegistry.GET,{path:"/api/operations/equipment",cookie})).toMatchObject({
      status:200,body:{telemetryAvailable:false,equipment:expect.arrayContaining([expect.objectContaining({
        id:asset.id,connectionState:null,lastSeenAt:null,machineState:null,stateQuality:null,stateObservedAt:null,
      })])},
    });
    expect((await readMaintenance(cookie)).body.agreementCoverage.map((entry:{id:string})=>entry.id)).toEqual([facilityMatch]);
    const assetWithoutTelemetry=await readAsset(cookie);
    expect(assetWithoutTelemetry).toMatchObject({status:200,body:{telemetry:[]}});
    expect(assetWithoutTelemetry.body.audit.map((entry:{action:string})=>entry.action)).not.toContain("telemetry.simulation.ingested");
    expect((await call(req=>equipmentDowntime.GET(req,params),{path:assetPath+"/downtime",cookie})).status).toBe(200);
    for (const [suffix,get] of [
      ["/telemetry",equipmentTelemetry.GET],["/telemetry/history",equipmentTelemetryHistory.GET],["/alarms",alarms.GET],
    ] as const) {
      expect(await call(req=>get(req,params),{path:assetPath+suffix,cookie})).toMatchObject({
        status:403,body:{code:"MODULE_NOT_LICENSED"},
      });
    }
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[withoutTelemetry]);
  }
  expect(await call(equipmentRegistry.GET,{path:"/api/operations/equipment",cookie:a.admin.cookie})).toMatchObject({
    status:200,body:{telemetryAvailable:true,equipment:expect.arrayContaining([expect.objectContaining({id:asset.id,machineState:"stopped"})])},
  });
  const checklistBarrier=await testPool().connect();
  const reassignment=await testPool().connect();
  let reading:ReturnType<typeof readMaintenance>|undefined;
  let changing:Promise<unknown>|undefined;
  try {
    await checklistBarrier.query("BEGIN; LOCK TABLE maintenance_work_order_checklist IN ACCESS EXCLUSIVE MODE");
    const {rows:[{pid:barrierPid}]}=await checklistBarrier.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
    const {rows:[{pid:reassignmentPid}]}=await reassignment.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
    reading=readMaintenance(a.viewer.cookie);
    let blocked=false;
    for(let attempt=0;attempt<60&&!blocked;attempt++) {
      blocked=Boolean((await testPool().query(
        "SELECT 1 FROM pg_stat_activity WHERE usename=$1 AND $2=ANY(pg_blocking_pids(pid))",[APP_DB_ROLE,barrierPid],
      )).rowCount);
      if(!blocked)await new Promise(resolve=>setTimeout(resolve,20));
    }
    expect(blocked).toBe(true);
    changing=reassignment.query("UPDATE maintenance_work_orders SET assigned_to=$1 WHERE organization_id=$2 AND id=$3",
      [a.admin.id,aOrg,maintenance.body.id]);
    let reassignmentWaits=false;
    for(let attempt=0;attempt<50&&!reassignmentWaits;attempt++) {
      reassignmentWaits=Boolean((await testPool().query(
        "SELECT 1 WHERE cardinality(pg_blocking_pids($1))>0",[reassignmentPid],
      )).rowCount);
      if(!reassignmentWaits)await new Promise(resolve=>setTimeout(resolve,20));
    }
    expect(reassignmentWaits).toBe(true);
    await checklistBarrier.query("COMMIT");
    expect(await reading).toMatchObject({status:200,body:{agreementCoverage:null}});
    await changing;
    expect((await readMaintenance(a.viewer.cookie)).status).toBe(403);
  } finally {
    await checklistBarrier.query("ROLLBACK");
    await reading;
    await changing;
    checklistBarrier.release();
    reassignment.release();
  }
});

it("reconciles retired parts and closes Field Service work orders once under staff authority", async () => {
  const admin = a.admin.cookie;
  const viewer = a.viewer.cookie;
  const { rows: [technician] } = await testPool().query<{id:string}>("SELECT id FROM users WHERE email=$1",[a.viewer.email]);
  const asset = await call(equipmentRegistry.POST,{
    path:"/api/operations/equipment",method:"POST",cookie:admin,
    body:{assetTag:"FS-CLOSURE",name:"Closure equipment",customerSite:"Synthetic site"},
  });
  expect(asset.status).toBe(201);
  const job = await call(req => resources.POST(req,{params:Promise.resolve({resource:"service"})}),{
    path:"/api/operations/service",method:"POST",cookie:admin,
    body:{asset_id:asset.body.id,title:"Reconcile and close service work",assigned_to:technician.id},
  });
  expect(job.status).toBe(201);
  const id = String(job.body.id);
  const handlerArgs = {params:Promise.resolve({id})};
  const path = "/api/operations/service/"+id;
  const status = (next:string, key:string, cookie=viewer) => call(req=>fieldServiceUpdate.POST(req,handlerArgs),{
    path:path+"/updates",method:"POST",cookie,body:{updateType:"status",status:next,notes:"Synthetic approval "+next,idempotencyKey:key},
  });
  expect((await status("closed","before-complete",admin)).status).toBe(409);
  expect((await status("in_progress","start-closure-fixture")).status).toBe(201);
  const item = await call(inventory.POST,{path:"/api/inventory",method:"POST",cookie:admin,
    body:itemBody({sku:"RETIRED-FS-FIXTURE",name:"Discontinued repair component",onHand:"5",reorder:"0"})});
  expect(item.status).toBe(201);
  const part = (action:string, quantity:string, key:string) => call(req=>fieldServiceParts.POST(req,handlerArgs),{
    path:path+"/parts",method:"POST",cookie:viewer,
    body:{action,sku:"RETIRED-FS-FIXTURE",quantity,location:"Main warehouse",bin:"A-01",idempotencyKey:key},
  });
  expect((await part("used","2","issued-service-part")).status).toBe(201);
  await testPool().query("UPDATE inventory_items SET is_active=false WHERE organization_id=$1 AND sku=$2",[aOrg,"RETIRED-FS-FIXTURE"]);
  expect((await part("used","1","inactive-service-issue")).status).toBe(404);
  const returned = await Promise.all([part("returned","0.750","return-retired"),part("returned","0.75","return-retired")]);
  expect(returned.map(entry=>entry.status).sort()).toEqual([200,201]);
  expect(returned[0].body.id).toEqual(returned[1].body.id);
  expect((await part("returned","1.251","excess-retired-return")).status).toBe(409);
  const ledgerBody = {action:"record",workedOn:new Date().toISOString().slice(0,10),minutes:30,
    description:"Reconciled time",hourlyRate:"93.2468",currency:"USD",idempotencyKey:"time-before-closure"};
  const labor = (body:object) => call(req=>fieldServiceLabor.POST(req,handlerArgs),{
    path:path+"/labor",method:"POST",cookie:admin,body,
  });
  const laborRecord = await labor(ledgerBody);
  expect(laborRecord.status).toBe(201);

  expect((await status("completed","complete-closure-fixture")).status).toBe(201);
  expect((await status("closed","viewer-cannot-close")).status).toBe(403);
  expect((await status("closed","foreign-cannot-close",bCookie)).status).toBe(404);
  const closes=await Promise.all([status("closed","close-service-job",admin),status("closed","close-service-job",admin)]);
  expect(closes.map(entry=>entry.status).sort()).toEqual([200,201]);
  expect(closes[0].body.id).toBe(closes[1].body.id);
  expect((await status("closed","new-closure",admin)).status).toBe(409);
  expect((await part("returned","1","after-closure")).status).toBe(409);
  expect(await labor(ledgerBody)).toMatchObject({status:200,body:{id:laborRecord.body.id,replayed:true}});
  expect((await labor({...ledgerBody,idempotencyKey:"after-closure-labor"})).status).toBe(409);
  expect((await call(req=>fieldServiceInstalls.POST(req,handlerArgs),{
    path:path+"/installs",method:"POST",cookie:viewer,body:{revisionId:randomUUID(),result:"installed",idempotencyKey:"after-closure-install"},
  })).status).toBe(409);
  expect((await call(req=>resourceStatus.PATCH(req,{params:Promise.resolve({id,resource:"service"})}),{
    path,method:"PATCH",cookie:admin,body:{status:"in_progress"},
  })).status).toBe(409);
  const work = await call(req=>fieldServiceWorklog.GET(req,handlerArgs),{path:path+"/worklog",cookie:admin});
  expect(work.body.job).toMatchObject({status:"closed",closed_at:expect.any(String),closed_by:a.admin.id});
  expect(work.body.updates.filter((entry:{status:string})=>entry.status==="closed")).toEqual([
    expect.objectContaining({id:closes[0].body.id,notes:"Synthetic approval closed"}),
  ]);
  expect((await testPool().query(
    "SELECT on_hand::text,is_active FROM inventory_stock s JOIN inventory_items i ON i.id=s.item_id WHERE i.organization_id=$1 AND i.sku=$2",
    [aOrg,"RETIRED-FS-FIXTURE"],
  )).rows).toEqual([{on_hand:"3.750",is_active:false}]);
  expect((await testPool().query(
    "SELECT 1 FROM audit_events WHERE organization_id=$1 AND action='field_service.status' AND entity_id=$2 AND details->>'status'='closed'",
    [aOrg,id],
  )).rowCount).toBe(1);
});

it("answers only licensed operational questions with reconciled counts and tenant-specific audit history", async () => {
  const path="/api/operations/analytics/questions";
  const ask=(question:string,cookie=a.admin.cookie)=>call(operationalQuestions.POST,{path,cookie,method:"POST",body:{question}});
  const list=(cookie?:string)=>call(operationalQuestions.GET,{path,cookie});
  expect((await list()).status).toBe(401);
  expect((await list(a.viewer.cookie)).status).toBe(403);
  expect((await ask("Show maintenance work orders by status",a.viewer.cookie)).status).toBe(403);
  expect((await ask("Show maintenance work orders by status for another organization")).status).toBe(422);
  expect((await ask("x".repeat(241))).status).toBe(400);

  const fixture = "REPORT-LOW-INVENTORY";
  for(const cookie of [a.admin.cookie,bCookie]) {
    const item=await call(inventory.POST,{path:"/api/inventory",method:"POST",cookie,
      body:itemBody({sku:fixture,onHand:cookie===bCookie?"7":"0.5",reorder:"2"})});
    expect(item.status).toBe(201);
  }
  async function directInventory(org:string) {
    const {rows:[data]}=await testPool().query<{count:string}>(`SELECT count(*)::text
      FROM inventory_items i WHERE i.organization_id=$1 AND i.is_active AND
        (SELECT COALESCE(sum(s.on_hand),0) FROM inventory_stock s WHERE (s.organization_id,s.item_id)=(i.organization_id,i.id))<=i.reorder_point`,[org]);
    return data.count==="0"?[]:[{category:"At or below reorder point",count:data.count}];
  }
  for (const [organizationId,cookie] of [[aOrg,a.operator.cookie],[bOrg,bCookie]]) {
    const counted=await ask("How many inventory items are at or below their reorder point?",cookie);
    expect(counted.status,JSON.stringify(counted.body)).toBe(200);
    expect(counted.body).toMatchObject({report:"inventory-reorder",counts:await directInventory(organizationId),source:{path:"/"}});
    const maintenance=await ask("Show maintenance work orders by status",cookie);
    const expected=await testPool().query("SELECT status AS category,count(*)::text AS count FROM maintenance_work_orders WHERE organization_id=$1 GROUP BY status ORDER BY status",[organizationId]);
    expect(maintenance.body).toMatchObject({report:"maintenance-status",counts:expected.rows});
    expect(counted.cacheControl).toBe("private, no-store");
  }

  const limited=await license(aOrg,6,["inventory"],0);
  try {
    expect(await list(a.admin.cookie)).toMatchObject({status:200,body:{questions:[{id:"inventory-reorder"}]}});
    expect((await ask("How many inventory items are at or below their reorder point?")).status).toBe(200);
    expect(await ask("Show purchase orders by status")).toMatchObject({status:403,body:{code:"MODULE_NOT_LICENSED"}});
  } finally {
    await testPool().query("DELETE FROM organization_licenses WHERE license_id=$1",[limited]);
  }
  const lock=await testPool().connect();
  try {
    await lock.query("BEGIN; LOCK TABLE maintenance_work_orders IN ACCESS EXCLUSIVE MODE");
    expect(await ask("How many maintenance work orders are overdue?")).toMatchObject({status:503,body:{code:"REPORT_QUERY_TIMEOUT"}});
  } finally {
    await lock.query("ROLLBACK");
    lock.release();
  }
  const audited=await testPool().query(
    `SELECT organization_id,details->>'report' AS report FROM audit_events
      WHERE action='operations.report_question_viewed' ORDER BY occurred_at`);
  expect(audited.rows).toEqual([
    {organization_id:aOrg,report:"inventory-reorder"},
    {organization_id:aOrg,report:"maintenance-status"},
    {organization_id:bOrg,report:"inventory-reorder"},
    {organization_id:bOrg,report:"maintenance-status"},
    {organization_id:aOrg,report:"inventory-reorder"},
  ]);
});
