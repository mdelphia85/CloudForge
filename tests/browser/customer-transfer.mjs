import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

export async function verifyCustomerQuoteControls(page) {
  assert.equal(await page.getByRole("heading", { name: "Quotes", exact: true }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "New quote", exact: true }).count(), 1);
  assert.equal(await page.getByRole("heading", { name: "Contracts and warranties", exact: true }).count(), 1);
}

export async function verifyCustomerTransfer(page, capture) {
  const directory = page.getByRole("region", { name: "Customer directory" });
  const controls = directory.getByText("Import and export customers", { exact: true });
  const customer = directory.getByRole("button", { name: "Browser transfer customer", exact: true });
  const input = directory.getByLabel("Customer CSV file");
  await controls.focus();
  await page.keyboard.press("Enter");
  await input.waitFor();
  await input.setInputFiles({
    name: "synthetic-customer-transfer.csv",
    mimeType: "text/csv",
    buffer: Buffer.from('code,company_name,status,notes\r\nBROWSER-TRANSFER,"Browser transfer customer",active,"A synthetic, auditable record"\r\n'),
  });
  await directory.getByRole("button", { name: "Validate customer file" }).click();
  await directory.getByRole("status").filter({ hasText: "Ready to import 1. Already present 0." }).waitFor();
  assert.equal(await customer.count(), 0);
  const confirm = directory.getByRole("button", { name: "Import validated customers" });
  await capture?.(confirm);
  await confirm.click();
  await page.getByRole("status").filter({ hasText: "Customer import complete. 1 imported, 0 already present." }).waitFor();
  await customer.waitFor();
  await customer.click();
  await page.getByRole("heading", { name: "Browser transfer customer", exact: true }).waitFor();
  await page.getByText("A synthetic, auditable record", { exact: true }).waitFor();
  await verifyCustomerQuoteControls(page);

  await directory.getByRole("searchbox", { name: "Search customers" }).fill("BROWSER-TRANSFER");
  await directory.getByRole("button", { name: "Search", exact: true }).click();
  await customer.waitFor();
  const downloaded = page.waitForEvent("download");
  await directory.getByRole("button", { name: "Export filtered customers" }).click();
  const download = await downloaded;
  assert.equal(download.suggestedFilename(), "cloudforge-customers.csv");
  const csv = await readFile(await download.path(), "utf8");
  assert.deepEqual(csv.trimEnd().split("\r\n").slice(1), [
    '"BROWSER-TRANSFER","Browser transfer customer","","","","","","active","A synthetic, auditable record"',
  ]);
  console.log("Validated an administrative CSV preview, confirmed persisted customer import and downloaded its filtered export.");
}
