import assert from "node:assert/strict";

export async function verifyPurchaseReceiptRetry(page, origin) {
  async function post(path, data) {
    const response = await page.request.post(origin + path, {
      headers: { Origin: origin }, data,
    });
    assert.equal(response.status(), 201, path);
    return response.json();
  }

  const supplier = await post("/api/operations/suppliers", {
    code: "BROWSER-RETRY-SUP", name: "Browser retry supplier",
  });
  const order = number => post("/api/operations/purchase-orders", {
    poNumber: number, supplierId: supplier.id,
    lines: [{ sku: "BROWSER-STOCK", quantity: "8", unitPrice: "2.5" }],
  });
  const receiptOrder = await order("BROWSER-RECEIPT-RETRY");
  await order("BROWSER-CANCEL");
  await page.reload();

  const card = number => page.getByText(number + " · Browser retry supplier", { exact: true }).locator("xpath=../..");
  const receiptCard = card("BROWSER-RECEIPT-RETRY");
  await receiptCard.getByRole("button", { name: "Submit", exact: true }).click();
  await receiptCard.getByRole("button", { name: "Mark ordered", exact: true }).click();
  const receiptForm = receiptCard.locator("form").filter({ has: page.getByRole("button", { name: "Receive", exact: true }) });
  await receiptForm.getByPlaceholder("Receive qty", { exact: true }).fill("2");
  await receiptForm.getByPlaceholder("Location", { exact: true }).fill("Warehouse");
  await receiptForm.getByPlaceholder("Bin", { exact: true }).fill("B01");

  const receiptURL = origin + "/api/operations/purchase-orders/" + receiptOrder.id + "/receive";
  const committed = Promise.withResolvers();
  await page.route(receiptURL, async route => {
    try {
      const response = await route.fetch();
      committed.resolve(response.status());
      await route.abort("failed");
    } catch (error) {
      committed.reject(error);
    }
  }, { times: 1 });
  const receive = receiptForm.getByRole("button", { name: "Receive", exact: true });
  await receive.click();
  assert.equal(await committed.promise, 201);
  await page.getByRole("alert").filter({ hasText: "Failed to fetch" }).waitFor();

  const response = page.waitForResponse(result => result.url() === receiptURL && result.request().method() === "POST");
  await receive.click();
  assert.equal((await response).status(), 200);
  await receiptCard.getByText("Received 2.000", { exact: true }).waitFor();

  const cancelled = card("BROWSER-CANCEL");
  const cancel = cancelled.getByRole("button", { name: "Cancel order", exact: true });
  page.once("dialog", dialog => dialog.dismiss());
  await cancel.click();
  await cancelled.getByText("draft", { exact: true }).waitFor();
  page.once("dialog", dialog => dialog.accept());
  await cancel.click();
  await cancelled.getByText("cancelled", { exact: true }).waitFor();
  await page.reload();
  await cancelled.getByText("cancelled", { exact: true }).waitFor();
  assert.equal(await cancelled.getByRole("button", { name: "Receive", exact: true }).count(), 0);
  console.log("Purchasing UI replayed a lost receipt response and persisted confirmed cancellation.");
}
