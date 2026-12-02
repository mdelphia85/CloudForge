import { spawnSync } from "node:child_process";
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { assertSafeTestDatabaseUrl } from "./database-guard";
import {
  call, closeDatabases, loadHandlers, ORIGIN, resetDatabase,
  seedActors, STRONG_PASSWORD, testPool, type Actors, type Handlers,
} from "./harness";
import { hashPassword } from "@/server/password";
import * as inventory from "@/app/api/inventory/route";
import * as movements from "@/app/api/inventory/movements/route";
import * as reorder from "@/app/api/inventory/reorder/route";
import * as resources from "@/app/api/operations/[resource]/route";
import * as overview from "@/app/api/operations/overview/route";
import * as uploader from "@/app/api/engineering/uploads/route";
import * as revision from "@/app/api/engineering/revisions/[id]/route";
import * as releases from "@/app/api/engineering/releases/route";
import * as organization from "@/app/api/auth/organization/route";
import * as maintenanceOptions from "@/app/api/operations/maintenance/options/route";
import * as maintenancePlans from "@/app/api/operations/maintenance/plans/route";
import * as maintenancePlan from "@/app/api/operations/maintenance/plans/[id]/route";
import * as equipment from "@/app/api/operations/equipment/[id]/route";
import * as suppliers from "@/app/api/operations/suppliers/route";
import * as purchaseOrders from "@/app/api/operations/purchase-orders/route";
import * as purchaseStatus from "@/app/api/operations/purchase-orders/[id]/status/route";
import * as purchaseReceive from "@/app/api/operations/purchase-orders/[id]/receive/route";
import * as phaseOptions from "@/app/api/operations/phase3/options/route";
import * as productionResources from "@/app/api/operations/production/resources/route";
import * as workCenters from "@/app/api/operations/production/work-centers/route";
import * as productionEvents from "@/app/api/operations/production/[id]/events/route";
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
const allModules = ["inventory","projects","engineering","production","purchasing","field_service","equipment","telemetry"];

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

beforeAll(async()=>{
  scanner=createServer(socket=>{
    let buffer=Buffer.alloc(0);
    let command=false;
    let pending=-1;
    const chunks:Buffer[]=[];
    socket.on("data",(received:Buffer)=>{
      buffer=Buffer.concat([buffer,received]);
      if(!command) {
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

// Registered only in the dedicated endurance workflow or an explicit isolated pilot.
if (process.env.CLOUDFORGE_ENDURANCE_SECONDS) {
  it("runs the dedicated production HTTP endurance workload", async () => {
    const { runEndurance } = await import("./endurance-load");
    await runEndurance(root, [aOrg, bOrg], a.admin.email, Number(process.env.CLOUDFORGE_ENDURANCE_SECONDS));
  }, 7_500_000);
}
