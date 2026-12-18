import assert from "node:assert/strict";

export async function verifyEffectiveProjectProcedure(page, origin, reviewerPage, projectName, capture) {
  const header = { Origin: origin };
  await page.goto(origin + "/operations");
  const project = page.getByRole("row").filter({ hasText: projectName });
  const link = project.getByRole("link", { name: "Published procedures", exact: true });
  const scope = new URL(await link.getAttribute("href"), origin).searchParams;
  assert.equal(scope.get("recordKind"), "project");
  const create = await page.request.post(origin + "/api/sop", {
    headers: header,
    data: { identifier: "BROWSER-PROJECT-PROCEDURE", title: "Published fixture procedure", projectId: scope.get("recordId"),
      steps: [{ instruction: "Record a synthetic observation.", check: "Confirm the test record." }] },
  });
  assert.equal(create.status(), 201, await create.text());
  const { revisionId } = await create.json();
  const list = page.getByRole("region", { name: "Procedures", exact: true });
  const procedure = list.getByRole("button", { name: /BROWSER-PROJECT-PROCEDURE/ });
  const step = page.getByRole("listitem").filter({ hasText: "Record a synthetic observation." });
  await link.click();
  await page.getByRole("heading", { name: "Published procedures", exact: true }).waitFor();
  await list.getByText("No matching procedures.", { exact: true }).waitFor();
  assert.equal(await procedure.count(), 0);

  const api = origin + "/api/sop/" + revisionId;
  const change = async (client, action, editVersion) => {
    const response = await client.patch(api, { headers: header, data: { action, editVersion } });
    assert.equal(response.status(), 200, await response.text());
  };
  await change(page.request, "submit", 1);
  await change(reviewerPage.request, "approve", 2);
  await change(reviewerPage.request, "publish", 3);
  const reviewScope = new URLSearchParams(scope);
  reviewScope.set("revision", revisionId);
  await reviewerPage.goto(`${origin}/operations/sop?${reviewScope}`);
  const manage = reviewerPage.getByRole("link", { name: "Manage revision in SOP Builder", exact: true });
  await manage.waitFor();
  const archive = reviewerPage.getByRole("button", { name: "Archive revision", exact: true });
  assert.equal(await archive.count(), 0);
  await manage.click();
  await reviewerPage.getByRole("heading", { name: "SOP Builder", exact: true }).waitFor();
  await archive.waitFor();
  await page.reload();
  await procedure.click();
  await step.waitFor();
  assert.equal(await page.getByRole("button", { name: "New procedure", exact: true }).count(), 0);
  assert.equal(await page.getByRole("heading", { name: "Revision history", exact: true }).count(), 0);
  const download = page.getByRole("link", { name: "Export procedure", exact: true });
  const exportResponse = await page.request.get(new URL(await download.getAttribute("href"), origin).href);
  assert.equal(exportResponse.status(), 200);
  assert.equal((await exportResponse.json()).revision.id, revisionId);

  await change(page.request, "revise", 4);
  await page.reload();
  await procedure.click();
  await step.waitFor();
  await capture?.(procedure);
  await change(reviewerPage.request, "archive", 4);
  assert.equal((await page.request.get(api + "?" + scope)).status(), 404);
  await page.reload();
  await list.getByText("No matching procedures.", { exact: true }).waitFor();
  console.log("Project navigation showed only the effective published SOP and rejected the archived revision.");
}
