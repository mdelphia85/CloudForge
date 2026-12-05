import assert from "node:assert/strict";

export async function verifyPurchaseReceiptRetry(page, origin, capture, captureSupplier) {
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
  const requisition = await post("/api/operations/purchasing", { sku: "BROWSER-STOCK", quantity: "8" });
  await order("BROWSER-CANCEL");
  await page.reload();

  const conversion = page.locator("form").filter({ has: page.getByRole("button", { name: "Create order from requisition", exact: true }) });
  await conversion.getByLabel(/Pending requisition/).selectOption(requisition.id);
  await conversion.getByLabel(/Requisition PO number/).fill("BROWSER-RECEIPT-RETRY");
  await conversion.getByLabel(/Requisition supplier/).selectOption(supplier.id);
  await conversion.getByLabel(/Requisition unit price/).fill("2.5");
  const created = page.waitForResponse(response => response.url() === origin + "/api/operations/purchase-orders" && response.request().method() === "POST");
  await conversion.getByRole("button", { name: "Create order from requisition", exact: true }).click();
  const receiptOrderResponse = await created;
  assert.equal(receiptOrderResponse.status(), 201);
  const receiptOrder = await receiptOrderResponse.json();
  const card = number => page.getByText(number + " · Browser retry supplier", { exact: true }).locator("xpath=../..");
  const receiptCard = card("BROWSER-RECEIPT-RETRY");
  await receiptCard.getByRole("button", { name: "Submit", exact: true }).click();
  await receiptCard.getByRole("button", { name: "Mark ordered", exact: true }).click();
  const receiptForm = receiptCard.locator("form").filter({ has: page.getByRole("button", { name: "Receive", exact: true }) });
  const enterReceipt = async (quantity, location = "Warehouse") => {
    await receiptForm.getByPlaceholder("Receive qty", { exact: true }).fill(quantity);
    await receiptForm.getByPlaceholder("Location", { exact: true }).fill(location);
    await receiptForm.getByPlaceholder("Bin", { exact: true }).fill("B01");
  };
  await enterReceipt("2");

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

  await page.reload();
  await receiptCard.getByText("Received 2.000", { exact: true }).waitFor();
  await enterReceipt("2.000", " Warehouse ");
  const response = page.waitForResponse(result => result.url() === receiptURL && result.request().method() === "POST");
  await receive.click();
  assert.equal((await response).status(), 200);
  await receiptCard.getByText("Received 2.000", { exact: true }).waitFor();
  await page.getByRole("status").filter({ hasText: "Receipt posted to inventory." }).waitFor();
  await enterReceipt("6");
  await receive.click();
  await receiptCard.getByText("Received 8.000", { exact: true }).waitFor();
  assert.equal(await receive.count(), 0);
  await page.getByRole("row").filter({ hasText: "BROWSER-RECEIPT-RETRY" }).getByRole("cell", { name: "received", exact: true }).waitFor();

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

  for (let index = 0; index < 20; index++) await order("BROWSER-PAGE-" + index);
  await page.reload();
  const pages = page.getByRole("navigation", { name: "Purchase order pages" });
  await pages.getByText("Page 1", { exact: true }).waitFor();
  assert.equal(await cancelled.count(), 0);
  await pages.getByRole("button", { name: "Next", exact: true }).click();
  await pages.getByText("Page 2", { exact: true }).waitFor();
  await cancelled.getByText("cancelled", { exact: true }).waitFor();
  await pages.getByRole("button", { name: "Previous", exact: true }).click();
  await pages.getByText("Page 1", { exact: true }).waitFor();
  await page.getByLabel("Find by purchase-order number", { exact: true }).fill("browser-cancel");
  await page.getByRole("combobox", { name: /Filter order status/ }).selectOption("cancelled");
  await page.getByRole("button", { name: "Find purchase orders", exact: true }).click();
  await cancelled.getByText("cancelled", { exact: true }).waitFor();
  assert.equal(await page.getByText("BROWSER-PAGE-0 · Browser retry supplier", { exact: true }).count(), 0);
  await capture?.();
  console.log("Purchasing UI verified requisition conversion, lost receipt retry, full receipt, cancellation, pagination and search.");

  const edit = page.getByRole("button", { name: "Edit supplier BROWSER-RETRY-SUP", exact: true });
  const supplierForm = page.getByRole("form", { name: "Edit supplier BROWSER-RETRY-SUP", exact: true });
  const orderForm = page.locator("form").filter({
    has: page.getByRole("button", { name: "Create purchase order", exact: true }),
  });
  const supplierOption = orderForm.locator(`select[name="supplierId"] option[value="${supplier.id}"]`);
  await edit.click();
  await supplierForm.getByRole("textbox", { name: /Supplier name/ }).fill("Updated browser supplier");
  await captureSupplier?.(supplierForm);
  await supplierForm.getByRole("checkbox", { name: "Available for new orders", exact: true }).uncheck();
  await supplierForm.getByRole("button", { name: "Save supplier", exact: true }).click();
  await supplierForm.waitFor({ state: "hidden" });
  assert.equal(await supplierOption.count(), 0);
  await page.getByText("BROWSER-CANCEL · Updated browser supplier", { exact: true }).waitFor();

  await page.reload();
  await edit.click();
  assert.equal(await supplierForm.getByRole("checkbox", { name: "Available for new orders", exact: true }).isChecked(), false);
  await supplierForm.getByRole("checkbox", { name: "Available for new orders", exact: true }).check();
  await supplierForm.getByRole("button", { name: "Save supplier", exact: true }).click();
  await supplierForm.waitFor({ state: "hidden" });
  assert.equal(await supplierOption.count(), 1);
  console.log("Purchasing UI verified supplier edits, new order availability, and preservation of historical orders.");
}
