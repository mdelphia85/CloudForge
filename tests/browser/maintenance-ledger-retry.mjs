import assert from "node:assert/strict";

export async function verifyMaintenanceLedgerRetry(page, origin, workOrderId, inventorySku, location, bin) {
  const root = origin + `/api/operations/maintenance/work-orders/${workOrderId}`;
  const open = async () => {
    const picker = page.getByRole("combobox", { name: /^Open a work order/ });
    await picker.selectOption(workOrderId);
    await page.getByRole("heading", { name: "Parts issued / returned", exact: true }).waitFor();
  };
  const costButton = page.getByRole("button", { name: "Add cost", exact: true });
  const partButton = page.getByRole("button", { name: "Record inventory movement", exact: true });
  const reserveButton = page.getByRole("button", { name: "Reserve parts", exact: true });
  const requestButton = page.getByRole("button", { name: "Request purchase", exact: true });
  const costForm = page.locator("form").filter({ has: costButton });
  const partForm = page.locator("form").filter({ has: partButton });
  const reserveForm = page.locator("form").filter({ has: reserveButton });
  const requestForm = page.locator("form").filter({ has: requestButton });
  const enterCost = async (amount, description) => {
    await costForm.locator('select[name="costType"]').selectOption("labor");
    await costForm.locator('input[name="amount"]').fill(amount);
    await costForm.locator('input[name="description"]').fill(description);
  };
  const enterPart = async (action, quantity, unitCost = "") => {
    await partForm.locator('select[name="action"]').selectOption(action);
    await partForm.locator('select[name="sku"]').selectOption(inventorySku);
    await partForm.locator('input[name="quantity"]').fill(quantity);
    await partForm.locator('input[name="unitCost"]').fill(unitCost);
    await partForm.locator('input[name="location"]').fill(location);
    await partForm.locator('input[name="bin"]').fill(bin);
  };
  const enterReservation = async quantity => {
    await reserveForm.locator('select[name="sku"]').selectOption(inventorySku);
    await reserveForm.locator('input[name="quantity"]').fill(quantity);
    await reserveForm.locator('input[name="location"]').fill(location);
    await reserveForm.locator('input[name="bin"]').fill(bin);
  };
  const enterRequisition = async quantity => {
    await requestForm.locator('select[name="sku"]').selectOption(inventorySku);
    await requestForm.locator('input[name="quantity"]').fill(quantity);
  };

  async function dropResponseAndRetry(url, submit, fill, fillRetry, success) {
    await fill();
    const committed = Promise.withResolvers();
    await page.route(url, async route => {
      try {
        const response = await route.fetch({ timeout: 15_000 });
        await route.abort("failed");
        committed.resolve(response.status());
      } catch (error) {
        committed.reject(error);
      }
    }, { times: 1 });
    await submit.click();
    assert.equal(await committed.promise, 201);
    await page.getByRole("alert").filter({ hasText: "Failed to fetch" }).waitFor();
    await page.reload();
    await open();
    await fillRetry();
    const repeated = page.waitForResponse(response => response.url() === url && response.request().method() === "POST");
    await submit.click();
    assert.equal((await repeated).status(), 200, `A committed ${url.split("/").at(-1)} entry must replay`);
    await page.getByRole("status").filter({ hasText: success }).waitFor();
  }

  await open();
  await dropResponseAndRetry(root + "/costs", costButton, () => enterCost("12.34", "Synthetic labor recorded once"),
    () => enterCost("12.3400", " Synthetic labor recorded once "), "Maintenance cost entry recorded.");
  await dropResponseAndRetry(root + "/parts", reserveButton, () => enterReservation("2"),
    () => enterReservation("2.000"), "Parts reserved for this work order.");
  await dropResponseAndRetry(root + "/parts", partButton, () => enterPart("used", "1.25", "3.25"),
    () => enterPart("used", "1.250", "3.2500"), "Inventory and maintenance part history updated.");
  await dropResponseAndRetry(root + "/parts", partButton, () => enterPart("returned", "0.25"),
    () => enterPart("returned", "0.250"), "Inventory and maintenance part history updated.");
  await dropResponseAndRetry(root + "/parts", requestButton, () => enterRequisition("1.5"),
    () => enterRequisition("1.500"), "Purchase requisition saved for this work order.");
  const response = await page.request.get(root);
  assert.equal(response.status(), 200);
  const detail = await response.json();
  assert.deepEqual(detail.parts.map(part => `${part.action}:${part.quantity}`).sort(), ["returned:0.250", "used:1.250"]);
  assert.equal(detail.costs.length, 3);
  assert.equal(detail.workOrder.totalCost, "15.5900");
  assert.equal(detail.reservations.length, 1);
  assert.equal(detail.purchaseRequests.length, 1);
  assert.equal(detail.purchaseRequests[0].quantity, "1.500");
  console.log("Maintenance UI reconciled one reservation, issue, return, cost and requisition after lost responses and reloads.");
  return detail.purchaseRequests[0].id;
}

export async function verifyMaintenancePurchaseConversion(page, origin, purchaseRequestId, workOrderId, location, bin) {
  const supplier = await page.request.post(origin + "/api/operations/suppliers", {
    headers:{Origin:origin}, data:{code:"BROWSER-CMMS-SUP",name:"Synthetic maintenance supplier"},
  });
  assert.equal(supplier.status(), 201);
  const { id: supplierId } = await supplier.json();
  await page.goto(origin + "/operations/phase3");
  const convert = page.getByRole("button", { name:"Create order from requisition", exact:true });
  const request = page.locator("form").filter({has:convert});
  await request.getByLabel(/Pending requisition/).selectOption(purchaseRequestId);
  await request.getByLabel(/Requisition PO number/).fill("BROWSER-CMMS-CONVERSION");
  await request.getByLabel(/Requisition supplier/).selectOption(supplierId);
  await request.getByLabel(/Requisition unit price/).fill("2.125");
  await convert.click();
  const order = page.getByText("BROWSER-CMMS-CONVERSION · Synthetic maintenance supplier", {exact:true}).locator("xpath=../..");
  await order.getByRole("button",{name:"Submit",exact:true}).click();
  await order.getByRole("button",{name:"Mark ordered",exact:true}).click();
  const receive = order.getByRole("button",{name:"Receive",exact:true});
  const receipt = order.locator("form").filter({has:page.getByRole("button",{name:"Receive",exact:true})});
  for (const [quantity, received] of [["0.500","0.500"],["1.000","1.500"]]) {
    await receipt.getByPlaceholder("Receive qty",{exact:true}).fill(quantity);
    await receipt.getByPlaceholder("Location",{exact:true}).fill(location);
    await receipt.getByPlaceholder("Bin",{exact:true}).fill(bin);
    await receive.click();
    await order.getByText(`Received ${received}`,{exact:true}).waitFor();
  }
  await receive.waitFor({state:"hidden"});
  await page.goto(origin + "/operations/equipment");
  await page.getByRole("combobox",{name:/^Open a work order/}).selectOption(workOrderId);
  await page.getByText(/PO BROWSER-CMMS-CONVERSION · Received/i).waitFor();
  const details = await page.request.get(origin + `/api/operations/maintenance/work-orders/${workOrderId}`);
  assert.equal(details.status(),200);
  const { purchaseRequests } = await details.json();
  assert.deepEqual(purchaseRequests.map(({id, status, orderStatus}) => ({id,status,orderStatus})),
    [{id:purchaseRequestId,status:"received",orderStatus:"received"}]);
  console.log("Maintenance requisition converted in Purchasing, accepted partial and final receipts, and reconciled back to the work order.");
}
