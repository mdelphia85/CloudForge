import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const { chromium } = await import(process.env.CLOUDFORGE_PLAYWRIGHT);
const origin = "http://localhost:3000";
const password = "Browser9!" + randomUUID();
const adminEmail = "ci-owner@example.test";
const adminPassword = "Strong-CI-Account-2026!";
const roles = ["admin", "operator", "viewer"];
const tabs = [
  "Projects", "Tasks & milestones", "Equipment & engineering", "Engineering BOM",
  "Drawing & PLC/HMI Library", "Production floor", "Purchasing", "Field service",
];
const browser = await chromium.launch();
try {
  for (const role of roles) {
    const context = await browser.newContext({
      viewport: role === "viewer" ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(origin);
      await page.getByRole("heading", { name: "Sign in to CloudForge" }).waitFor();
      await page.getByLabel("Email", { exact: true }).fill(role === "admin" ? adminEmail : role + "@browser.example.test");
      await page.getByLabel("Password", { exact: true }).fill(role === "admin" ? adminPassword : password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      await nav.waitFor();
      const add = page.getByRole("button", { name: "Add item", exact: true });
      assert.equal(await add.count(), role === "viewer" ? 0 : 1);
      assert.equal(await page.getByRole("button", { name: "Add user", exact: true }).count(), role === "admin" ? 1 : 0);

      if (role === "admin") {
        for (const accountRole of ["operator", "viewer"]) {
          const response = await context.request.post(origin + "/api/users", {
            headers: { Origin: origin },
            data: { email: accountRole + "@browser.example.test", displayName: "Browser " + accountRole, role: accountRole, password },
          });
          assert.equal(response.status(), 201, "Create synthetic " + accountRole);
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
      }
      if (role === "viewer") {
        await page.getByText("Browser test stock", { exact: true }).waitFor();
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
      }
      await page.goto(origin + "/operations/phase3");
      await page.getByRole("heading", { name: "Phase 3 Operations" }).waitFor();
      await page.goto(origin + "/operations/equipment");
      await page.getByRole("heading", { name: "Equipment, maintenance & monitoring" }).waitFor();
      assert.deepEqual(errors, [], role + " browser exceptions");
      console.log("Browser module navigation and controls verified for " + role);
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
