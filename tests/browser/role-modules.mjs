import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { verifyPurchaseReceiptRetry } from "./purchasing-retry.mjs";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const { chromium } = await import(process.env.CLOUDFORGE_PLAYWRIGHT);
const origin = "http://localhost:3000";
const password = "Browser9!" + randomUUID();
const adminEmail = "ci-owner@example.test";
const adminPassword = "Strong-CI-Account-2026!";
const roles = ["admin", "operator", "viewer"];
const program = Buffer.from([1, 2, 3, 254]);
const tabs = [
  "Projects", "Tasks & milestones", "Equipment & engineering", "Engineering BOM",
  "Drawing & PLC/HMI Library", "Production floor", "Purchasing", "Field service",
];
const projectLabel = "BROWSER · Browser integration project";
const assetLabel = "BROWSER-ASSET · Browser workcell";
const stockLabel = "BROWSER-STOCK · Browser test stock";
const records = new Map([
  ["Projects", { text: "Browser integration project", values: { code: "BROWSER", name: "Browser integration project", customer: "Synthetic customer" } }],
  ["Tasks & milestones", { text: "Browser handoff task", values: { title: "Browser handoff task" }, selects: { project_id: projectLabel, discipline: "Engineering" } }],
  ["Equipment & engineering", { text: "Browser workcell", values: { asset_tag: "BROWSER-ASSET", name: "Browser workcell", customer_site: "Synthetic plant" }, selects: { project_id: projectLabel } }],
  ["Engineering BOM", { text: "BROWSER-STOCK", values: { required_qty: "2" }, selects: { project_id: projectLabel, sku: stockLabel } }],
  ["Production floor", { text: "Browser production job", values: { job_code: "BROWSER-JOB", title: "Browser production job", planned_qty: "5" }, selects: { project_id: projectLabel, asset_id: assetLabel } }],
  ["Purchasing", { text: "Browser test stock", values: { quantity: "2" }, selects: { project_id: projectLabel, sku: stockLabel } }],
  ["Field service", { text: "Browser field service job", values: { title: "Browser field service job" }, selects: { project_id: projectLabel, asset_id: assetLabel } }],
]);
function authenticatorCode(uri) {
  const secret = new URL(uri).searchParams.get("secret");
  assert.match(secret, /^[A-Z2-7]+$/);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map(character => alphabet.indexOf(character).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  return String((hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

async function signIn(page, email, accountPassword) {
  await page.goto(origin);
  await page.getByRole("heading", { name: "Sign in to CloudForge" }).waitFor();
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(accountPassword);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await navigation.waitFor();
  return navigation;
}

async function verifyWorkspaceWidth(page, surface) {
  const viewport = page.viewportSize();
  try {
    for (const width of [320, 375, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: viewport.height });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(scrollWidth, width, `${surface} must fit the ${width}px viewport`);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

const browser = await chromium.launch();
let viewerId;
try {
  const recoveryPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await recoveryPage.goto(origin + "/recover");
    await recoveryPage.getByLabel("Email", { exact: true }).fill("isolated-recovery@example.test");
    await recoveryPage.keyboard.press("Tab");
    assert.ok(await recoveryPage.getByRole("button", { name: "Send recovery link" })
      .evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
    await recoveryPage.keyboard.press("Enter");
    await recoveryPage.getByRole("status").filter({ hasText: "If a verified recovery address is available" }).waitFor();
    await recoveryPage.getByRole("link", { name: "Return to sign in" }).click();
    await recoveryPage.getByRole("heading", { name: "Sign in to CloudForge" }).waitFor();
    console.log("Password recovery request and generic confirmation verified by keyboard.");
  } finally {
    await recoveryPage.close();
  }
  for (const role of roles) {
    const context = await browser.newContext({
      viewport: role === "viewer" ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const nav = await signIn(page, role === "admin" ? adminEmail : role + "@browser.example.test",
        role === "admin" ? adminPassword : password);
      const add = page.getByRole("button", { name: "Add item", exact: true });
      assert.equal(await add.count(), role === "viewer" ? 0 : 1);
      assert.equal(await page.getByRole("button", { name: "Add user", exact: true }).count(), role === "admin" ? 1 : 0);

      if (role === "admin") {
        for (const accountRole of ["operator", "viewer"]) {
          await page.getByRole("button", { name: "Add user", exact: true }).click();
          const accountForm = page.getByRole("dialog");
          await accountForm.locator('input[name="displayName"]').fill("Browser " + accountRole);
          await accountForm.locator('input[name="email"]').fill(accountRole + "@browser.example.test");
          await accountForm.locator('select[name="role"]').selectOption(accountRole);
          await accountForm.locator('input[name="password"]').fill(password);
          const created = page.waitForResponse(response => response.url() === origin + "/api/users" && response.request().method() === "POST");
          await accountForm.getByRole("button", { name: "Save", exact: true }).click();
          const response = await created;
          assert.equal(response.status(), 201, "Create synthetic " + accountRole);
          const { user } = await response.json();
          await accountForm.waitFor({ state: "hidden" });
          if (accountRole === "viewer") viewerId = user.id;
        }
      }
      if (role === "operator") {
        await add.click();
        const form = page.getByRole("dialog");
        const save = form.getByRole("button", { name: "Save", exact: true });
        await save.click();
        assert.equal(await form.locator("input:invalid").count() > 0, true);
        for (const [label, value] of Object.entries({
          "Item name": "Browser test stock", SKU: "BROWSER-STOCK", Category: "Parts",
          Unit: "ea", Location: "Warehouse", Bin: "B01",
        })) await form.getByLabel(label, { exact: true }).fill(value);
        await save.click();
        await page.getByText("Browser test stock", { exact: true }).waitFor();
        await page.reload();
        await page.getByText("Browser test stock", { exact: true }).waitFor();
        const secondBin = await context.request.post(origin + "/api/inventory/movements", {
          headers: { Origin: origin },
          data: { sku: "BROWSER-STOCK", type: "receipt", quantity: "2", location: "Browser staging",
            bin: "B02", idempotencyKey: randomUUID() },
        });
        assert.equal(secondBin.status(), 200);
        await page.reload();
        const openStock = page.getByRole("button", { name: "Open Browser test stock, Browser staging, bin B02", exact: true });
        await openStock.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        assert.ok(await openStock.evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
        await page.keyboard.press("Enter");
        const details = page.getByRole("complementary", { name: "Inventory item details" });
        await details.getByRole("button", { name: "Record movement", exact: true }).click();
        const movement = page.getByRole("dialog", { name: "Record stock movement" });
        assert.equal(await movement.getByLabel("Location", { exact: true }).inputValue(), "Browser staging");
        assert.equal(await movement.getByLabel("Bin", { exact: true }).inputValue(), "B02");
        await movement.getByRole("button", { name: "Cancel", exact: true }).click();
        await details.getByRole("button", { name: "Close item details", exact: true }).click();
      }
      if (role === "viewer") {
        const warehouseStock = page.getByRole("button", { name: "Open Browser test stock, Warehouse, bin B01", exact: true });
        const stagingStock = page.getByRole("button", { name: "Open Browser test stock, Browser staging, bin B02", exact: true });
        await warehouseStock.waitFor();
        await stagingStock.waitFor();
        const search = page.getByRole("textbox", { name: "Search inventory" });
        await search.fill("NO-MATCH-BROWSER");
        await page.getByText("No items found", { exact: true }).waitFor();
        await search.fill("BROWSER-STOCK");
        await warehouseStock.waitFor();
        await stagingStock.waitFor();
        await page.getByRole("combobox", { name: "Filter by location" }).selectOption("Warehouse");
        await warehouseStock.waitFor();
        await stagingStock.waitFor({ state: "hidden" });
        const blocked = await context.request.post(origin + "/api/inventory", { headers: { Origin: origin }, data: {} });
        assert.equal(blocked.status(), 403);
      }
      assert.equal((await context.request.get(origin + "/api/users")).status(), role === "admin" ? 200 : 403);

      await nav.getByRole("link", { name: "Operations", exact: true }).click();
      const modules = page.getByRole("navigation", { name: "Operations modules" });
      for (const name of tabs) {
        await modules.getByRole("button", { name, exact: true }).click();
        await page.getByRole("heading", { name, exact: true }).waitFor();
        const control = name === "Drawing & PLC/HMI Library" ? "Other Document Record" : "New record";
        assert.equal(await page.getByRole("button", { name: control, exact: true }).count(), role === "viewer" ? 0 : 1, role + " " + name);
        const fixture = records.get(name);
        if (role === "operator" && fixture) {
          await page.getByRole("button", { name: control, exact: true }).click();
          const save = page.getByRole("button", { name: "Save record", exact: true });
          const form = page.locator("form").filter({ has: save });
          for (const [field, value] of Object.entries(fixture.values)) {
            await form.locator(`input[name="${field}"]`).fill(value);
          }
          for (const [field, label] of Object.entries(fixture.selects ?? {})) {
            await form.locator(`select[name="${field}"]`).selectOption({ label });
          }
          await save.click();
          const row = page.getByRole("row").filter({ hasText: fixture.text });
          await row.waitFor();
          if (name === "Projects") {
            await row.getByRole("button", { name: "Active", exact: true }).click();
            await row.getByRole("cell", { name: "active", exact: true }).waitFor();
          }
        }
        if (role === "operator" && name === "Drawing & PLC/HMI Library") {
          await page.getByRole("button", { name: "Upload PLC Code", exact: true }).click();
          await page.getByRole("combobox", { name: "Engineering upload project", exact: true }).selectOption({ label: projectLabel });
          await page.getByLabel(/Program \/ Drawing Title/).fill("Browser PLC program");
          await page.getByLabel(/Actual Engineering File/).setInputFiles({
            name: "browser-program.acd", mimeType: "application/octet-stream", buffer: program,
          });
          await page.getByRole("button", { name: "Upload Engineering File", exact: true }).click();
          await page.getByRole("heading", { name: "Browser PLC program · revisions", exact: true }).waitFor();
          assert.equal(await page.getByRole("button", { name: "Approve release", exact: true }).count(), 0);
          assert.equal(await page.getByRole("link", { name: "Download", exact: true }).count(), 0);

          await page.getByRole("button", { name: "Other Document Record", exact: true }).click();
          const saveProcedure = page.getByRole("button", { name: "Save record", exact: true });
          const procedure = page.locator("form").filter({ has: saveProcedure });
          await procedure.locator('select[name="project_id"]').selectOption({ label: projectLabel });
          await procedure.locator('input[name="title"]').fill("Browser operating procedure");
          await procedure.locator('select[name="kind"]').selectOption("sop");
          await saveProcedure.click();
          await page.getByRole("row").filter({ hasText: "Browser operating procedure" }).waitFor();
        }
        if (role === "operator" && name === "Field service") {
          const equipment = await context.request.get(origin + "/api/operations/assets");
          assert.equal(equipment.status(), 200);
          const { records: assets } = await equipment.json();
          const asset = assets.find(row => row.asset_tag === "BROWSER-ASSET");
          assert.ok(asset && viewerId);
          const assigned = await context.request.post(origin + "/api/operations/service", {
            headers: { Origin: origin },
            data: { title: "Browser assigned field service job", asset_id: asset.id, assigned_to: viewerId },
          });
          assert.equal(assigned.status(), 201);
        }
        if (role === "viewer") {
          if (name === "Field service") {
            await page.getByRole("row").filter({ hasText: "Browser assigned field service job" }).waitFor();
            assert.equal(await page.getByRole("row").filter({ hasText: "Browser field service job" }).count(), 0);
          } else if (fixture) {
            await page.getByRole("row").filter({ hasText: fixture.text }).waitFor();
          }
          if (name === "Drawing & PLC/HMI Library") {
            await page.getByRole("row").filter({ hasText: "Browser PLC program" }).waitFor();
            await page.getByRole("row").filter({ hasText: "Browser operating procedure" }).waitFor();
            assert.equal(await page.getByRole("button", { name: "Upload PLC Code", exact: true }).count(), 0);
          }
        }
      }
      await page.goto(origin + "/operations/phase3");
      await page.getByRole("heading", { name: "Phase 3 Operations" }).waitFor();
      if (role === "operator") await verifyPurchaseReceiptRetry(page, origin);
      if (role === "viewer") {
        await page.getByRole("heading", { name: "Material availability and shortages", exact: true }).waitFor();
        await verifyWorkspaceWidth(page, "Phase 3 operations");
      }
      if (role === "operator") {
        await page.goto(origin);
        await page.getByRole("link", { name: "SOP Builder", exact: true }).click();
        await page.getByRole("button", { name: "New procedure", exact: true }).click();
        await page.getByRole("heading", { name: "New procedure", exact: true }).waitFor();
        await verifyWorkspaceWidth(page, "SOP Builder draft");
        await page.getByRole("link", { name: "PLC Live Monitoring", exact: true }).click();
        await page.getByRole("heading", { name: "PLC Live Monitoring", exact: true }).waitFor();
        await page.getByRole("heading", { name: "Machine monitoring" }).waitFor();
        await verifyWorkspaceWidth(page, "PLC Live Monitoring");
        await page.goto(origin);
        await page.getByRole("link", { name: "Remote Diagnostics", exact: true }).click();
        await page.getByRole("heading", { name: "Remote Diagnostics", exact: true }).waitFor();
        await page.getByRole("alert").filter({ hasText: "Use the configured secure CloudForge address" }).waitFor();
        await verifyWorkspaceWidth(page, "Remote Diagnostics TLS-required state");
      }
      await page.goto(origin + "/operations/equipment");
      await page.getByRole("heading", { name: "Equipment, maintenance & monitoring" }).waitFor();
      const createWork = page.getByRole("button", { name: "Create work order", exact: true });
      assert.equal(await createWork.count(), role === "viewer" ? 0 : 1);
      await page.getByRole("heading", { name: "Reliability and failure history" }).waitFor();
      const simulate = page.getByRole("button", { name: "Generate simulated sample", exact: true });
      if (role !== "admin") {
        await page.getByRole("combobox", { name: /^Selected equipment/ }).selectOption({ label: assetLabel });
        await page.getByRole("combobox", { name: /^Window/ }).selectOption("7");
        await page.getByText(/started in the 7-day window/).waitFor();
        assert.equal(await simulate.count(), role === "viewer" ? 0 : 1);
      }
      if (role === "viewer") {
        const assigned = page.getByRole("combobox", { name: /^Open a work order/ });
        assert.equal(await assigned.locator("option").filter({ hasText: "Browser corrective work" }).count(), 0);
        await assigned.locator("option").filter({ hasText: "Browser assigned maintenance" }).waitFor({ state: "attached" });
        await verifyWorkspaceWidth(page, "Equipment operations");
        await assigned.selectOption({ label: "BROWSER-ASSET · Browser assigned maintenance · scheduled" });
        await page.getByRole("heading", { name: "Work order · Browser assigned maintenance", exact: true }).waitFor();
        await page.getByRole("button", { name: "Start", exact: true }).click();
        await page.getByRole("button", { name: "Complete", exact: true }).click();
        await page.getByRole("alert").filter({ hasText: "Complete every required checklist item" }).waitFor();
        await page.getByRole("combobox", { name: "Result for Inspect assigned fixture", exact: true }).selectOption("pass");
        await page.getByRole("status").filter({ hasText: "Checklist result saved." }).waitFor();
        await page.getByRole("button", { name: "Complete", exact: true }).click();
        await page.getByRole("status").filter({ hasText: "Maintenance work order completed." }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Close work order", exact: true }).count(), 0);
      }
      if (role === "operator") {
        await page.getByRole("combobox", { name: /^Simulated scenario/ }).selectOption("stopped");
        await simulate.click();
        await page.getByText("Simulated stopped telemetry recorded.", { exact: true }).waitFor();
        const form = page.locator("form").filter({ has: createWork });
        await form.locator('select[name="assetId"]').selectOption({ label: assetLabel });
        await form.locator('input[name="title"]').fill("Browser corrective work");
        await form.locator('select[name="workType"]').selectOption("corrective");
        await form.locator('textarea[name="checklist"]').fill("Inspect isolated fixture");
        await createWork.click();
        await page.getByText("Browser corrective work", { exact: true }).waitFor();
        const equipment = await context.request.get(origin + "/api/operations/equipment");
        assert.equal(equipment.status(), 200);
        const { equipment: assets } = await equipment.json();
        const assignedAsset = assets.find(asset => asset.assetTag === "BROWSER-ASSET");
        assert.ok(assignedAsset && viewerId);
        const task = await context.request.post(origin + "/api/operations/maintenance/work-orders", {
          headers: { Origin: origin },
          data: { assetId: assignedAsset.id, title: "Browser assigned maintenance", workType: "preventive",
            assignedTo: viewerId, checklist: [{ label: "Inspect assigned fixture", required: true }] },
        });
        assert.equal(task.status(), 201);

        await page.goto(origin);
        await page.getByRole("button", { name: "Enable MFA", exact: true }).click();
        await page.getByLabel("Confirm your password", { exact: true }).fill(password);
        await page.getByRole("button", { name: "Start authenticator setup", exact: true }).click();
        const uri = await page.getByRole("textbox", { name: "Authenticator setup URI", exact: true }).inputValue();
        await page.getByLabel("Six-digit code from your authenticator", { exact: true }).fill(authenticatorCode(uri));
        await page.getByRole("button", { name: "Verify and enable MFA", exact: true }).click();
        const recovery = (await page.getByRole("textbox", { name: "One-time recovery codes", exact: true }).inputValue()).split("\n")[0];
        assert.ok(recovery);
        await page.getByRole("button", { name: "I saved my codes — sign in again", exact: true }).click();
        await page.getByLabel("Email", { exact: true }).fill("operator@browser.example.test");
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByPlaceholder("6-digit code or recovery code").fill(recovery);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.getByRole("button", { name: "Replace lost authenticator", exact: true }).waitFor();
        const replay = await context.request.post(origin + "/api/auth/login", {
          headers: { Origin: origin },
          data: { email: "operator@browser.example.test", password, mfaCode: recovery },
        });
        assert.equal(replay.status(), 401);
      }
      assert.deepEqual(errors, [], role + " browser exceptions");
      console.log("Browser module navigation and controls verified for " + role);
    } finally {
      await context.close();
    }
  }
  const adminContext = await browser.newContext({ acceptDownloads: true });
  try {
    const page = await adminContext.newPage();
    const navigation = await signIn(page, adminEmail, adminPassword);
    await navigation.getByRole("link", { name: "Operations", exact: true }).click();
    await page.getByRole("button", { name: "Drawing & PLC/HMI Library", exact: true }).click();
    const document = page.getByRole("row").filter({ hasText: "Browser PLC program" });
    await document.getByRole("button", { name: "Revisions", exact: true }).click();
    await page.getByRole("button", { name: "Approve release", exact: true }).click();
    await page.getByText(/Revision 1 · Approved/).waitFor();
    const expected = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download", exact: true }).click();
    const download = await expected;
    assert.equal(download.suggestedFilename(), "browser-program.acd");
    assert.deepEqual(await readFile(await download.path()), program);
    console.log("Browser administrator approved a PLC revision and downloaded the exact uploaded bytes.");
  } finally {
    await adminContext.close();
  }
} finally {
  await browser.close();
}
