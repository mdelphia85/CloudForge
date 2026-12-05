import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  call, closeDatabases, loadHandlers, ORIGIN, resetDatabase, seedActors, testPool,
  type Actors, type Handlers,
} from "./harness";
import * as resources from "@/app/api/operations/[resource]/route";
import * as upload from "@/app/api/engineering/uploads/route";
import * as revisions from "@/app/api/engineering/documents/[id]/revisions/route";
import * as revision from "@/app/api/engineering/revisions/[id]/route";
import * as fieldSchematics from "@/app/api/engineering/field-schematics/route";
import * as workOrders from "@/app/api/operations/maintenance/work-orders/route";
import * as workOrderAttachments from "@/app/api/operations/maintenance/work-orders/[id]/attachments/route";
import * as workOrderAttachment from "@/app/api/operations/maintenance/work-orders/[id]/attachments/[fileId]/route";
import { MAX_ENGINEERING_FILE_BYTES } from "@/server/engineering-file-security";

let h: Handlers;
let actors: Actors;
let projectId: string;
let assetId: string;
let serviceId: string;
const bytes = new Uint8Array([0, 255, 1, 20, 10, 0, 42, 99]);

const resource = (name: string, body: Record<string, unknown>, cookie: string) =>
  call((request) => resources.POST(request, { params: Promise.resolve({ resource: name }) }), {
    method: "POST", cookie, body,
  });

async function directUpload(
  kind: string, cookie: string,
  options: { projectId?: string | null; assetId?: string | null; fileName?: string; fileBytes?: Uint8Array } = {},
) {
  const form = new FormData();
  form.set("kind", kind);
  form.set("title", "Sanding Robot " + kind + " engineering file");
  form.set("notes", "Initial engineering draft");
  if (options.projectId !== null) form.set("projectId", options.projectId ?? projectId);
  if (options.assetId !== null) form.set("assetId", options.assetId ?? assetId);
  form.set("file", new File([new Uint8Array(options.fileBytes ?? bytes)], options.fileName ?? "native-project.bin"));
  return upload.POST(new Request(ORIGIN + "/api/engineering/uploads", {
    method: "POST", headers: { origin: ORIGIN, cookie }, body: form,
  }));
}

beforeAll(async () => {
  await resetDatabase();
  h = await loadHandlers();
  actors = await seedActors(h);
  const project = await resource("projects", {
    code: "SAND-ROBOT", name: "Sanding Robot", customer: "Example manufacturer",
  }, actors.admin.cookie);
  expect(project.status).toBe(201);
  projectId = String(project.body.id);

  const equipment = await resource("assets", {
    project_id: projectId, asset_tag: "TEST-SAND-001", name: "Sanding Robot",
    customer_site: "Example manufacturer site", plc_make: "Test Vendor",
  }, actors.operator.cookie);
  expect(equipment.status).toBe(201);
  assetId = String(equipment.body.id);

  const viewerId = (await testPool().query<{ id: string }>("SELECT id FROM users WHERE email=$1", [
    actors.viewer.email,
  ])).rows[0].id;
  const service = await resource("service", {
    project_id: projectId, asset_id: assetId, title: "Commission robot", assigned_to: viewerId,
  }, actors.admin.cookie);
  expect(service.status).toBe(201);
  serviceId = String(service.body.id);
});
afterAll(closeDatabases);

it.skipIf(process.env.CLOUDFORGE_CI_REAL_SCANNER !== "true")("scans direct and revision uploads with real ClamAV", async () => {
  vi.stubEnv("CLOUDFORGE_ENGINEERING_MALWARE_SCAN_REQUIRED", "true");
  vi.stubEnv("CLOUDFORGE_CLAMAV_HOST", "127.0.0.1");
  vi.stubEnv("CLOUDFORGE_CLAMAV_PORT", "3310");
  const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
  try {
    const before = await testPool().query("SELECT count(*)::int AS count FROM engineering_documents");
    const rejected = await directUpload("plc", actors.operator.cookie, { fileName: "rejected.acd", fileBytes: eicar });
    expect(rejected.status).toBe(415);
    expect(await rejected.json()).toMatchObject({ code: "ENGINEERING_FILE_REJECTED" });
    vi.stubEnv("CLOUDFORGE_CLAMAV_PORT", "1");
    const unavailable = await directUpload("plc", actors.operator.cookie);
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toMatchObject({ code: "ENGINEERING_SCANNER_UNAVAILABLE" });
    vi.stubEnv("CLOUDFORGE_CLAMAV_PORT", "3310");
    const after = await testPool().query("SELECT count(*)::int AS count FROM engineering_documents");
    expect(after.rows).toEqual(before.rows);

    const maximum = await directUpload("plc", actors.operator.cookie, {
      fileName: "supported-size.acd", fileBytes: new Uint8Array(MAX_ENGINEERING_FILE_BYTES),
    });
    expect(maximum.status).toBe(201);
    const { documentId } = await maximum.json();
    const form = new FormData();
    form.set("file", new File([eicar], "revision.acd"));
    const rejectedRevision = await revisions.POST(new Request(ORIGIN + "/api/engineering/documents/" + documentId + "/revisions", {
      method: "POST", headers: { origin: ORIGIN, cookie: actors.operator.cookie }, body: form,
    }), { params: Promise.resolve({ id: documentId }) });
    expect(rejectedRevision.status).toBe(415);
    expect(await rejectedRevision.json()).toMatchObject({ code: "ENGINEERING_FILE_REJECTED" });
    const persisted = await testPool().query(
      "SELECT revision, octet_length(file_data) AS bytes FROM engineering_revisions WHERE document_id=$1",
      [documentId],
    );
    expect(persisted.rows).toEqual([{ revision: 1, bytes: MAX_ENGINEERING_FILE_BYTES }]);
  } finally {
    vi.unstubAllEnvs();
  }
}, 65_000);

it.skipIf(process.env.CLOUDFORGE_CI_REAL_SCANNER !== "true")("fails closed for maintenance attachments and rescans downloads with real ClamAV", async () => {
  const work = await call(workOrders.POST,{cookie:actors.operator.cookie,method:"POST",body:{assetId,title:"Inspect hydraulic pump"}});
  expect(work.status).toBe(201);
  const id = String(work.body.id);
  const path = `${ORIGIN}/api/operations/maintenance/work-orders/${id}/attachments`;
  const attach = (payload: Uint8Array, file: string) => workOrderAttachments.POST(new Request(path,{
    method:"POST",headers:{origin:ORIGIN,cookie:actors.operator.cookie,"x-file-name":file},body:new Uint8Array(payload),
  }),{params:Promise.resolve({id})});
  const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
  vi.stubEnv("CLOUDFORGE_ENGINEERING_MALWARE_SCAN_REQUIRED","true");
  vi.stubEnv("CLOUDFORGE_CLAMAV_HOST","127.0.0.1");
  vi.stubEnv("CLOUDFORGE_CLAMAV_PORT","3310");
  try {
    expect((await attach(eicar,"rejected.txt")).status).toBe(415);
    const retained = await attach(new TextEncoder().encode("Field inspection passed."),"clean.txt");
    expect(retained.status).toBe(201);
    const {id:fileId} = await retained.json();
    const download = () => workOrderAttachment.GET(new Request(path+"/"+fileId,{headers:{cookie:actors.operator.cookie}}),{
      params:Promise.resolve({id,fileId}),
    });
    expect(await (await download()).text()).toBe("Field inspection passed.");
    vi.stubEnv("CLOUDFORGE_CLAMAV_PORT","1");
    expect((await attach(new TextEncoder().encode("No scanner"),"outage.txt")).status).toBe(503);
    expect((await download()).status).toBe(503);
    expect((await testPool().query("SELECT file_name FROM maintenance_work_order_attachments WHERE work_order_id=$1",[id])).rows)
      .toEqual([{file_name:"clean.txt"}]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  ["plc", "controller.acd"],
  ["hmi", "operator-interface.mer"],
  ["electrical_schematic", "control-panel.dwg"],
  ["mechanical_schematic", "assembly.sldasm"],
])("uploads original %s file as atomic document and revision", async (kind, fileName) => {
  const response = await directUpload(kind, actors.operator.cookie, { fileName });
  expect(response.status).toBe(201);
  const data = await response.json();
  expect(data).toMatchObject({ kind, revision: 1, status: "draft" });

  const persisted = await testPool().query<{
    kind: string; status: string; revision: number; file_data: Buffer; file_name: string;
    project_id: string; asset_id: string;
  }>(
    "SELECT d.kind,d.project_id,d.asset_id,r.status,r.revision,r.file_data,r.file_name " +
      "FROM engineering_documents d JOIN engineering_revisions r ON r.document_id=d.id WHERE d.id=$1",
    [data.documentId],
  );
  expect(persisted.rows).toHaveLength(1);
  expect(persisted.rows[0]).toMatchObject({
    kind, project_id: projectId, asset_id: assetId, revision: 1, status: "draft", file_name: fileName,
  });
  expect(Array.from(persisted.rows[0].file_data)).toEqual(Array.from(bytes));

  const list = await revisions.GET(new Request(ORIGIN, { headers: { cookie: actors.admin.cookie } }), {
    params: Promise.resolve({ id: data.documentId }),
  });
  expect(list.status).toBe(200);
  const shown = await list.json();
  expect(shown.revisions).toHaveLength(1);

  const approve = await revision.PATCH(new Request(ORIGIN, {
    method: "PATCH", headers: { origin: ORIGIN, cookie: actors.admin.cookie },
  }), { params: Promise.resolve({ id: data.revisionId }) });
  expect(approve.status).toBe(200);

  const downloaded = await revision.GET(new Request(ORIGIN, {
    headers: { cookie: actors.viewer.cookie },
  }), { params: Promise.resolve({ id: data.revisionId }) });
  expect(downloaded.status).toBe(200);
  expect(Array.from(new Uint8Array(await downloaded.arrayBuffer()))).toEqual(Array.from(bytes));

  const actions = await testPool().query<{ action: string }>(
    "SELECT action FROM audit_events WHERE entity_id=$1", [data.documentId],
  );
  expect(actions.rows.map((row) => row.action)).toEqual(expect.arrayContaining([
    "engineering.document_created", "engineering.revision_uploaded", "engineering.revision_approved",
    "engineering.revision_download",
  ]));
});

it("allows project-only schematic uploads without an equipment record", async () => {
  const response = await directUpload("electrical_schematic", actors.operator.cookie, { assetId: null });
  expect(response.status).toBe(201);
  const body = await response.json();
  const row = await testPool().query("SELECT asset_id, project_id FROM engineering_documents WHERE id=$1", [body.documentId]);
  expect(row.rows[0]).toMatchObject({ asset_id: null, project_id: projectId });
});

it("prevents viewer uploads and invalid file types without creating orphan records", async () => {
  const before = await testPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM engineering_documents");
  expect((await directUpload("plc", actors.viewer.cookie)).status).toBe(403);
  expect((await directUpload("plc", actors.operator.cookie, { fileName: "installer.exe" })).status).toBe(415);
  expect((await directUpload("not_a_type", actors.operator.cookie)).status).toBe(400);
  expect((await directUpload("plc", actors.operator.cookie, { projectId: null, assetId: null })).status).toBe(400);
  const after = await testPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM engineering_documents");
  expect(after.rows[0].count).toBe(before.rows[0].count);
});

it("rejects mismatched equipment and project references without partial document creation", async () => {
  const another = await resource("projects", {
    code: "OTHER-PROJECT", name: "Other Project", customer: "Other manufacturer",
  }, actors.admin.cookie);
  expect(another.status).toBe(201);
  const before = await testPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM engineering_documents");
  const response = await directUpload("mechanical_schematic", actors.operator.cookie, {
    projectId: String(another.body.id), assetId,
  });
  expect(response.status).toBe(400);
  const body = await response.json();
  expect(body.code).toBe("PROJECT_EQUIPMENT_MISMATCH");
  const after = await testPool().query<{ count: number }>("SELECT COUNT(*)::int AS count FROM engineering_documents");
  expect(after.rows[0].count).toBe(before.rows[0].count);
});

it("keeps technician release access tied to assigned open service work", async () => {
  expect(serviceId).toMatch(/^[a-f0-9-]{36}$/i);
  const created = await directUpload("hmi", actors.admin.cookie);
  expect(created.status).toBe(201);
  const data = await created.json();
  const unapproved = await revision.GET(new Request(ORIGIN, { headers: { cookie: actors.viewer.cookie } }), {
    params: Promise.resolve({ id: data.revisionId }),
  });
  expect(unapproved.status).toBe(403);
});

it("lists only assigned approved electrical and mechanical drawings for field service", async () => {
  const published = await fieldSchematics.GET(new Request(ORIGIN, {
    headers: { cookie: actors.viewer.cookie },
  }));
  expect(published.status).toBe(200);
  const list = await published.json();
  expect(list.files).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "electrical_schematic", asset_id: assetId }),
    expect.objectContaining({ kind: "mechanical_schematic", asset_id: assetId }),
  ]));

  const otherProject = await resource("projects", {
    code: "UNASSIGNED-SITE", name: "Unassigned Site", customer: "Another customer",
  }, actors.admin.cookie);
  expect(otherProject.status).toBe(201);
  const unrelated = await directUpload("mechanical_schematic", actors.admin.cookie, {
    projectId: String(otherProject.body.id), assetId: null,
  });
  expect(unrelated.status).toBe(201);
  const document = await unrelated.json();
  expect((await revision.PATCH(new Request(ORIGIN, {
    method: "PATCH", headers: { origin: ORIGIN, cookie: actors.admin.cookie },
  }), { params: Promise.resolve({ id: document.revisionId }) })).status).toBe(200);

  const filtered = await fieldSchematics.GET(new Request(ORIGIN, {
    headers: { cookie: actors.viewer.cookie },
  }));
  expect(filtered.status).toBe(200);
  const fileList = (await filtered.json()).files;
  expect(fileList.some((row: { id: string }) => row.id === document.revisionId)).toBe(false);

  const unauthorizedDownload = await revision.GET(new Request(ORIGIN, {
    headers: { cookie: actors.viewer.cookie },
  }), { params: Promise.resolve({ id: document.revisionId }) });
  expect(unauthorizedDownload.status).toBe(403);
});
