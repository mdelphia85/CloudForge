import assert from "node:assert/strict";

export async function verifyEquipmentEditSelection(page, origin, capture) {
  const path = origin + "/api/operations/equipment";
  const headers = { Origin: origin };
  async function register(assetTag, name, location) {
    const response = await page.request.post(path, {
      headers, data: { assetTag, name, location, customerSite: "Synthetic selection facility" },
    });
    assert.equal(response.status(), 201);
    return (await response.json()).id;
  }

  const first = await register("EDIT-SELECTION-A", "Selection fixture A", "Line A");
  const second = await register("EDIT-SELECTION-B", "Selection fixture B", "Line B");
  await page.goto(origin + "/operations/equipment");
  const equipment = page.getByRole("combobox", { name: "Selected equipment" });
  await equipment.locator(`option[value="${first}"]`).waitFor({ state: "attached" });
  await equipment.selectOption(first);
  const save = page.getByRole("button", { name: "Save equipment", exact: true });
  const form = page.locator("form").filter({ has: save });
  const edit = page.getByText("Edit equipment details", { exact: true });
  await edit.click();
  const name = form.getByLabel("Equipment name");
  const tag = form.getByLabel("Asset tag");
  const location = form.getByLabel("Location / line");
  assert.equal(await name.inputValue(), "Selection fixture A");
  await name.fill("Draft belonging to fixture A");

  await equipment.selectOption(second);
  assert.equal(await name.inputValue(), "Selection fixture B");
  assert.equal(await tag.inputValue(), "EDIT-SELECTION-B");
  assert.equal(await location.inputValue(), "Line B");
  await location.fill("Line B updated");
  const saved = page.waitForResponse(response =>
    response.url() === path + "/" + second && response.request().method() === "PATCH");
  await save.click();
  assert.equal((await saved).status(), 200);
  await page.getByRole("status").filter({ hasText: "Equipment details updated." }).waitFor();
  const firstRecord = await page.request.get(path + "/" + first);
  const secondRecord = await page.request.get(path + "/" + second);
  assert.equal(firstRecord.status(), 200);
  assert.equal(secondRecord.status(), 200);
  assert.equal((await firstRecord.json()).equipment.name, "Selection fixture A");
  const { equipment: savedEquipment, audit } = await secondRecord.json();
  assert.equal(savedEquipment.name, "Selection fixture B");
  assert.equal(savedEquipment.location, "Line B updated");
  assert.ok(audit.some(event => event.action === "equipment.updated" && event.details.fields.includes("location")));
  await capture?.(save);
  console.log("Switching equipment discarded the previous record's draft and persisted only the second asset's audited edit.");
}
