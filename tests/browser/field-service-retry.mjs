import assert from "node:assert/strict";

export async function verifyFieldServiceRetry(page, origin, title, capture) {
  const selectJob = async () => {
    await page.getByRole("button", { name: "Field Service", exact: true }).click();
    const jobs = page.getByRole("combobox", { name: "Field-service work order", exact: true });
    const option = jobs.getByRole("option").filter({ hasText: title });
    await option.waitFor({ state: "attached" });
    const id = await option.getAttribute("value");
    await jobs.selectOption(id);
    return id;
  };
  const id = await selectJob();
  const updates = origin + `/api/operations/service/${id}/updates`;
  const submit = page.getByRole("button", { name: "Add update", exact: true });
  const form = page.locator("form").filter({ has: submit });
  const note = "Technician recorded the synthetic inspection.";
  const enterUpdate = async (kind, notes, status) => {
    await form.getByLabel(/Update type/).selectOption(kind);
    if (status) await form.getByRole("combobox", { name: /^New status/ }).selectOption(status);
    await form.getByLabel(/Work notes/).fill(notes);
  };
  const waitForUpdate = () => page.waitForResponse(result => result.url() === updates && result.request().method() === "POST");
  const committed = Promise.withResolvers();
  await page.route(updates, async route => {
    try {
      const response = await route.fetch({ timeout: 15_000 });
      await route.abort("failed");
      committed.resolve(response.status());
    } catch (error) {
      committed.reject(error);
    }
  }, { times: 1 });
  await enterUpdate("note", note);
  await submit.click();
  assert.equal(await committed.promise, 201);
  await page.getByRole("alert").filter({ hasText: "Failed to fetch" }).waitFor();

  await page.reload();
  assert.equal(await selectJob(), id);
  const noteEntry = page.getByRole("cell", { name: note, exact: true });
  await noteEntry.waitFor();
  await enterUpdate("note", note);
  const replay = waitForUpdate();
  await submit.click();
  assert.equal((await replay).status(), 200);
  await page.getByRole("status").filter({ hasText: "Service update recorded." }).waitFor();
  assert.equal(await noteEntry.count(), 1);
  await capture?.(submit);

  for (const status of ["scheduled", "in_progress", "completed"]) {
    await enterUpdate("status", `Synthetic work order ${status}.`, status);
    const saved = waitForUpdate();
    await submit.click();
    assert.equal((await saved).status(), 201);
    await page.getByRole("cell", { name: `Synthetic work order ${status}.`, exact: true }).waitFor();
  }
  await submit.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("button", { name: "Record part transaction", exact: true }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Record installation", exact: true }).count(), 0);
  console.log("Field Service UI verified persisted work after a lost response, one replay and completed work order controls.");
}
