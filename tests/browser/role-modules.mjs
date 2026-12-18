import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { join } from "node:path";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { verifyPurchaseReceiptRetry } from "./purchasing-retry.mjs";
import { verifyFieldServiceRetry } from "./field-service-retry.mjs";
import { verifyMaintenanceLedgerRetry, verifyMaintenancePurchaseConversion } from "./maintenance-ledger-retry.mjs";
import { verifyEffectiveProjectProcedure } from "./sop-effective.mjs";
import { verifyMonitoringHealth } from "./plc-monitoring-health.mjs";
import { verifyCustomerQuoteControls, verifyCustomerTransfer } from "./customer-transfer.mjs";
import { verifyEquipmentEditSelection } from "./equipment-selection.mjs";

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
  ["Purchasing", { text: "Browser test stock", projectCode: "BROWSER", values: { quantity: "2" }, selects: { project_id: projectLabel, sku: stockLabel } }],
  ["Field service", { text: "Browser field service job", values: { title: "Browser field service job" }, selects: { project_id: projectLabel, asset_id: assetLabel } }],
]);
function authenticatorCode(uri, offset = 0) {
  const secret = new URL(uri).searchParams.get("secret");
  assert.match(secret, /^[A-Z2-7]+$/);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map(character => alphabet.indexOf(character).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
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

async function verifyWorkspaceWidth(page, surface, verifyContent) {
  const viewport = page.viewportSize();
  try {
    for (const width of [320, 375, 390, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: viewport.height });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(scrollWidth, width, `${surface} must fit the ${width}px viewport`);
      await verifyContent?.(width);
    }
  } finally {
    await page.setViewportSize(viewport);
  }
}

const browser = await chromium.launch();
let viewerId;
const screenshots = process.env.CLOUDFORGE_BRANDING_SCREENSHOTS;
const widths = [320, 375, 390, 768, 1024, 1440, 1920];

async function captureBrandScreenshot(page, file, surface, variant, expected, observed, mask = []) {
  await page.screenshot({ path: join(screenshots, file), fullPage: true, mask });
  const { width, height } = page.viewportSize();
  const fields = [file, surface, `${width}x${height}`, process.env.CANDIDATE_SHA, variant, expected, observed];
  const row = fields.map(field => `"${String(field).replaceAll('"', '""')}"`).join(",");
  await appendFile(join(screenshots, "screenshot-index.csv"), row + "\n");
}

async function verifyFooter(page) {
  const footer = page.getByRole("contentinfo");
  await footer.getByText("Built to Connect. Engineered to Perform.", { exact: true }).waitFor();
  await footer.getByText("Developed by Delphia Designs.", { exact: true }).waitFor();
}

async function verifyBrand(page, width, variant) {
  const logo = page.locator(`img[src="/branding/${variant}.webp"]`).first();
  await logo.waitFor();
  const dimensions = await logo.evaluate(async image => {
    await image.decode();
    const { x, width, height } = image.getBoundingClientRect();
    return { x, width, height, ratio: image.naturalWidth / image.naturalHeight };
  });
  assert.ok(dimensions.x >= 0 && dimensions.x + dimensions.width <= width + 1);
  assert.ok(Math.abs(dimensions.width / dimensions.height - dimensions.ratio) < 0.05);
  assert.match(await logo.getAttribute("alt"), /CloudForge/);
}


async function captureCompactBrand(page, surface, heading, control, mask = []) {
  const viewport = page.viewportSize();
  try {
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1000 });
      await verifyBrand(page, width, "cloudforge-wordmark");
      await verifyFooter(page);
      const bounds = await control.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, surface);
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(scrollWidth, width, `${surface} must fit the ${width}px viewport`);
      await captureBrandScreenshot(page, `${surface}-${width}.png`, surface, "compact wordmark",
        "Approved compact artwork, footer, primary control and document fit the viewport",
        "Artwork decoded and fit, footer matched, control fit, and document did not overflow", mask);
    }
    console.log(surface + " branding verified at all seven widths.");
  } finally {
    await page.setViewportSize(viewport);
  }
}

async function auditBrandControls(page, root) {
  assert.ok(process.env.CLOUDFORGE_AXE, "Expected the hosted accessibility test library");
  await page.addScriptTag({ path: process.env.CLOUDFORGE_AXE });
  const violations = await root.evaluate(async element => {
    const result = await window.axe.run(element, {
      runOnly: { type: "rule", values: ["color-contrast", "link-name", "button-name", "image-alt"] },
    });
    return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }));
  });
  assert.deepEqual(violations, []);
  console.log("Scoped axe checks passed for " + await page.getByRole("heading", { level: 1 }).innerText());
}

async function verifyCustomerAgreementBrand(adminContext) {
  const writerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const approver = await adminContext.newPage();
  writerContext.setDefaultTimeout(30_000);
  approver.setDefaultTimeout(30_000);
  try {
    const writer = await writerContext.newPage();
    await signIn(writer, "operator@browser.example.test", password);
    for (const page of [writer, approver]) {
      await page.goto(origin + "/operations/customers");
      await page.getByRole("button", { name: "Browser qualification customer", exact: true }).click();
    }
    const draft = writer.getByRole("region", { name: "Contracts and warranties" });
    await draft.getByRole("button", { name: "Load agreements", exact: true }).focus();
    await writer.keyboard.press("Tab");
    const startDraft = draft.getByRole("button", { name: "New agreement", exact: true });
    assert.ok(await startDraft.evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
    await writer.keyboard.press("Enter");
    await draft.getByLabel("Agreement code", { exact: true }).fill("BROWSER-WARRANTY");
    await draft.getByRole("combobox", { name: "Agreement type", exact: true }).selectOption("warranty");
    await draft.getByLabel("Agreement title", { exact: true }).fill("Synthetic equipment warranty");
    const dateAt = days => new Date(Date.now() + days * 86_400_000).toISOString().slice(0,10);
    await draft.getByLabel("Effective date (UTC)", { exact: true }).fill(dateAt(-10));
    await draft.getByLabel("Expiry date (UTC)", { exact: true }).fill(dateAt(20));
    await draft.getByLabel("Renewal date (UTC)", { exact: true }).fill(dateAt(10));
    await draft.getByLabel("Coverage terms", { exact: true }).fill("Synthetic replacement-part terms");
    const save = draft.getByRole("button", { name: "Save agreement draft", exact: true });
    await auditBrandControls(writer, draft);
    await captureCompactBrand(writer, "customer-agreement-draft", "Customers & CRM", save);
    const draftSaved = writer.waitForResponse(response => response.request().method() === "PATCH"
      && new URL(response.url()).pathname.endsWith("/agreements")
      && response.request().postDataJSON()?.action === "create", { timeout: 30_000 });
    await save.click();
    const created = await draftSaved;
    assert.equal(created.status(), 201, "Agreement draft request");
    console.log("Agreement draft persisted.");
    await draft.getByRole("heading", { name: /BROWSER-WARRANTY/ }).waitFor();
    assert.equal(await draft.getByRole("button", { name: "Approve agreement revision", exact: true }).count(), 0);
    await draft.getByRole("button", { name: "View latest agreement revision", exact: true }).click();
    const attachment = draft.getByLabel("Attach an agreement document", { exact: true });
    await attachment.setInputFiles({
      name: "browser warranty.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic browser warranty file."),
    });
    const uploaded = writer.waitForResponse(response => response.request().method() === "POST"
      && new URL(response.url()).pathname.endsWith("/revisions/1/files"), { timeout: 40_000 });
    await draft.getByRole("button", { name: "Upload agreement document", exact: true }).click();
    const uploadResponse = await uploaded;
    assert.equal(uploadResponse.status(), 201, "Agreement attachment request");
    console.log("Agreement attachment uploaded and scanned.");
    const uploadedDocument = draft.getByRole("link", { name: "browser warranty.txt", exact: true });
    const uploadedPath = await uploadedDocument.getAttribute("href");
    assert.match(uploadedPath, /\/revisions\/1\/files\/[0-9a-f-]{36}$/);
    const uploadedDocumentId = new URL(uploadedPath, origin).pathname.split("/").at(-1);

    const approved = approver.getByRole("region", { name: "Contracts and warranties" });
    await approved.getByRole("button", { name: "Load agreements", exact: true }).click();
    await approved.getByRole("button", { name: "Approve agreement revision", exact: true }).click();
    await approved.getByText(/Approved revision 1/).waitFor();
    const deadlines = writer.getByRole("region", { name: "Agreement deadlines" });
    await deadlines.getByRole("button", { name: "Refresh deadlines", exact: true }).click();
    const acknowledgeRenewal = deadlines.getByRole("button", {
      name: "Acknowledge renewal for Browser qualification customer BROWSER-WARRANTY", exact: true,
    });
    await acknowledgeRenewal.waitFor();
    await auditBrandControls(writer, deadlines);
    await captureCompactBrand(writer, "customer-agreement-deadlines", "Customers & CRM", acknowledgeRenewal);
    await writer.keyboard.press("Tab");
    await acknowledgeRenewal.focus();
    await writer.keyboard.press("Enter");
    await deadlines.getByText("Agreement deadline acknowledged.", { exact: true }).waitFor();
    await acknowledgeRenewal.waitFor({ state: "hidden" });
    const persistedDeadlines = await writerContext.request.get(origin + "/api/customers/agreements/deadlines");
    assert.equal(persistedDeadlines.status(), 200);
    assert.deepEqual((await persistedDeadlines.json()).reminders.filter(entry => entry.code === "BROWSER-WARRANTY")
      .map(entry => [entry.kind,entry.revision]), [["expiration",1]]);
    const view = approved.getByRole("button", { name: "View latest agreement revision", exact: true });
    await view.click();
    await approved.getByText("Synthetic replacement-part terms", { exact: true }).waitFor();
    await approved.getByRole("link", { name: "browser warranty.txt", exact: true }).waitFor();
    const href = await approved.getByRole("link", { name: "browser warranty.txt", exact: true }).getAttribute("href");
    const file = await adminContext.request.get(new URL(href, origin).href, { timeout: 40_000 });
    assert.equal(file.status(), 200);
    assert.equal(await file.text(), "Synthetic browser warranty file.");
    assert.equal(await approved.getByLabel("Attach an agreement document", { exact: true }).count(), 0);
    await auditBrandControls(approver, approved);
    await captureCompactBrand(approver, "customer-agreement-approved", "Customers & CRM", view);
    await approved.getByRole("button", { name: "Share on customer portal", exact: true }).click();
    const summary = approved.getByLabel("Customer-facing summary", { exact: true });
    await summary.fill("Synthetic scheduled inspection coverage");
    const documentChoice = approved.getByRole("checkbox", { name: "browser warranty.txt", exact: true });
    assert.equal(await documentChoice.isChecked(), false);
    await documentChoice.check();
    await auditBrandControls(approver, approved);
    await captureCompactBrand(approver, "customer-agreement-publication", "Customers & CRM", summary);
    const publication = approver.waitForResponse(response => response.request().method() === "PATCH"
      && response.url().endsWith("/agreements") && response.request().postDataJSON()?.action === "publish");
    await approved.getByRole("button", { name: "Publish agreement summary", exact: true }).click();
    const published = await publication;
    assert.equal(published.status(), 200, "Agreement publication request");
    assert.deepEqual(published.request().postDataJSON().attachment_ids, [uploadedDocumentId]);
    await approved.getByText("Portal publication · Revision 1", { exact: true }).waitFor();
    approver.once("dialog", dialog => dialog.accept());
    await approved.getByRole("button", { name: "Withdraw portal summary", exact: true }).click();
    await approved.getByRole("status").filter({ hasText: "Agreement withdrawn from the portal." }).waitFor();
  } finally {
    await approver.close();
    await writerContext.close();
  }
}

async function verifyCustomerQuotePortal(adminContext) {
  const writerContext = await browser.newContext({ viewport: { width:1280,height:900 } });
  const customerContext = await browser.newContext({ viewport: { width:390,height:844 } });
  const approver = await adminContext.newPage();
  try {
    const writer = await writerContext.newPage();
    await signIn(writer,"operator@browser.example.test",password);
    await writer.goto(origin+"/operations/customers");
    await writer.getByRole("button",{name:"Browser qualification customer",exact:true}).click();
    await writer.getByRole("button",{name:"New quote",exact:true}).click();
    await writer.getByLabel("Quote number",{exact:true}).fill("BROWSER-PUBLIC-QUOTE");
    await writer.getByLabel("Quote title",{exact:true}).fill("Synthetic service quote");
    await writer.getByLabel("Currency code",{exact:true}).fill("USD");
    await writer.getByLabel("Valid through (UTC)",{exact:true}).fill(new Date(Date.now()+7*86_400_000).toISOString().slice(0,10));
    await writer.getByLabel("Internal quote notes",{exact:true}).fill("Fixture staff-only margin");
    await writer.getByLabel("Customer-facing quote terms",{exact:true}).fill("Synthetic scope and equipment inspection.");
    await writer.getByLabel("Description",{exact:true}).fill("Inspection");
    await writer.getByLabel("Quantity",{exact:true}).fill("3");
    await writer.getByLabel("Unit price",{exact:true}).fill("10.25");
    await writer.getByRole("button",{name:"Save draft",exact:true}).click();
    await writer.getByRole("heading",{name:"BROWSER-PUBLIC-QUOTE · Synthetic service quote",exact:true}).waitFor();

    await approver.goto(origin+"/operations/customers");
    await approver.getByRole("button",{name:"Browser qualification customer",exact:true}).click();
    await approver.getByRole("button",{name:"Approve quote",exact:true}).click();
    await approver.getByRole("button",{name:"Share quote with customer",exact:true}).click();
    await approver.getByRole("button",{name:"Publish quote",exact:true}).click();
    await approver.getByText("Revision 1 shared in the customer portal.",{exact:true}).waitFor();
    const email = "quote-recipient@browser.example.test";
    await approver.getByLabel("Dedicated customer email",{exact:true}).fill(email);
    const invitationResponse = approver.waitForResponse(response => response.request().method()==="PATCH"
      && response.request().postDataJSON()?.action==="portal_invite");
    await approver.getByRole("button",{name:"Create portal invitation",exact:true}).click();
    assert.equal((await invitationResponse).status(),201,"Create the synthetic portal account invitation");
    const inviteLink = await approver.getByLabel("One-time invitation link",{exact:true}).inputValue();
    assert.ok(inviteLink);
    const token = new URLSearchParams(new URL(inviteLink).hash.slice(1)).get("token");
    const send = (path,data) => customerContext.request.post(origin+path,{data,headers:{Origin:origin}});
    assert.equal((await send("/api/organization-invitations/accept",{token,password,displayName:"Quote recipient fixture"})).status(),201);
    assert.equal((await send("/api/auth/login",{email,password})).status(),200);
    const setup = await send("/api/auth/mfa/setup",{password});
    assert.equal(setup.status(),200);
    const { otpauthUrl } = await setup.json();
    assert.equal((await send("/api/auth/mfa/verify",{code:authenticatorCode(otpauthUrl)})).status(),200);
    assert.equal((await send("/api/auth/login",{email,password,mfaCode:authenticatorCode(otpauthUrl,1)})).status(),200);

    const portal = await customerContext.newPage();
    await portal.goto(origin+"/portal");
    const quotes = portal.getByRole("region",{name:"Shared quotes"});
    await quotes.getByText("Total USD 30.75",{exact:true}).waitFor();
    await quotes.getByText("Synthetic scope and equipment inspection.",{exact:true}).waitFor();
    assert.equal(await quotes.getByText("Fixture staff-only margin",{exact:true}).count(),0);
    const accept = quotes.getByRole("button",{name:"Accept quote",exact:true});
    await auditBrandControls(portal,quotes);
    await captureCompactBrand(portal,"customer-portal-shared-quote","CloudForge Customer Portal",accept);
    const reject = quotes.getByRole("button",{name:"Reject quote",exact:true});
    await accept.focus();
    await portal.keyboard.press("Tab");
    assert.ok(await reject.evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
    await portal.keyboard.press("Shift+Tab");
    await portal.keyboard.press("Enter");
    const confirmDecision = quotes.getByRole("button",{name:"Confirm acceptance",exact:true});
    let receipt;
    await portal.route("**/api/customer-portal/quotes",async route => {
      if (route.request().method() !== "POST") return route.continue();
      const sent = await route.fetch();
      assert.equal(sent.status(),200);
      receipt = await sent.json();
      await route.abort();
    },{times:1});
    await confirmDecision.click();
    await quotes.getByRole("alert").waitFor();
    const replay = portal.waitForResponse(response => response.url().endsWith("/api/customer-portal/quotes") &&
      response.request().method()==="POST");
    await confirmDecision.click();
    assert.deepEqual(await (await replay).json(),receipt);
    await quotes.getByRole("status").filter({hasText:"Quote BROWSER-PUBLIC-QUOTE accepted."}).waitFor();
    await portal.reload();
    await quotes.getByText("Revision 1 · accepted",{exact:true}).waitFor();
    assert.equal(await quotes.getByRole("button",{name:"Accept quote",exact:true}).count(),0);
  } finally {
    await approver.close();
    await writerContext.close();
    await customerContext.close();
  }
}

async function completeAuthenticatorSetup(page, surface, heading) {
  await page.getByLabel("Confirm your password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Start authenticator setup", exact: true }).click();
  const uri = await page.getByRole("textbox", { name: "Authenticator setup URI", exact: true }).inputValue();
  await page.getByLabel("Six-digit code from your authenticator", { exact: true }).fill(authenticatorCode(uri));
  await page.getByRole("button", { name: "Verify and enable MFA", exact: true }).click();
  const codes = page.getByRole("textbox", { name: "One-time recovery codes", exact: true });
  const firstCode = (await codes.inputValue()).split("\n")[0];
  assert.ok(firstCode);
  if (screenshots) await captureCompactBrand(page, surface, heading,
    page.getByRole("button", { name: "I saved my codes — sign in again", exact: true }), [codes]);
  return firstCode;
}

try {
  if (screenshots) {
    assert.match(process.env.CANDIDATE_SHA ?? "", /^[a-f0-9]{40}$/);
    await mkdir(screenshots, { recursive: true });
    await writeFile(join(screenshots, "screenshot-index.csv"),
      "file,screen,viewport,tested_sha,logo_variant,expected_appearance,observed_result\n");
    const page = await browser.newPage();
    try {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 1000 });
        await page.goto(origin);
        await page.getByRole("heading", { name: "Sign in to CloudForge" }).waitFor();
        await verifyBrand(page, width, "cloudforge");
        await verifyFooter(page);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await captureBrandScreenshot(page, `login-${width}.png`, "public landing and sign-in", "full artwork",
          "Full approved artwork and footer without horizontal overflow",
          "Full artwork decoded and fit, footer matched, and page had no horizontal overflow");
      }
      assert.equal(await page.title(), "CloudForge | Built to Connect. Engineered to Perform.");
      assert.equal(await page.locator('meta[property="og:title"]').getAttribute("content"), await page.title());
      assert.equal(new URL(await page.locator('meta[property="og:image"]').getAttribute("content"), origin).pathname,
        "/branding/cloudforge-social.jpg");
      assert.equal(new URL(await page.locator('link[rel="icon"]').first().getAttribute("href"), origin).pathname,
        "/favicon.ico");
      await page.route("**/branding/cloudforge.webp", route => route.abort());
      for (const width of widths) {
        await page.setViewportSize({ width, height: 1000 });
        const failedLogo = page.waitForEvent("requestfailed", request => request.url().endsWith("/branding/cloudforge.webp"));
        await page.reload();
        await failedLogo;
        await verifyFooter(page);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await captureBrandScreenshot(page, `login-image-unavailable-${width}.png`, "sign-in image unavailable", "none",
          "Text tagline and credit remain visible without horizontal overflow if artwork fails",
          "Image request failed, footer text remained visible, and document fit the viewport");
      }
      for (const path of ["/favicon.ico", "/branding/cloudforge-icon.png", "/branding/cloudforge-social.jpg"]) {
        const response = await page.request.get(origin + path);
        assert.equal(response.status(), 200, path);
        assert.match(response.headers()["content-type"], /^image\//);
      }
      console.log("Official artwork verified at all seven login viewport widths.");
      await page.goto(origin + "/join");
      const passwordInput = page.getByLabel("Account password", { exact: true });
      await page.getByRole("alert").filter({ hasText: /invitation token is missing/ }).waitFor();
      assert.ok(await page.getByRole("button", { name: "Accept Invitation", exact: true }).isDisabled());
      await page.getByLabel("Display name (new accounts)", { exact: true }).focus();
      await page.keyboard.press("Tab");
      assert.ok(await passwordInput.evaluate(input => input === document.activeElement &&
        input.matches(":focus-visible")));
      await captureCompactBrand(page, "invitation-entry", "Join a CloudForge Organization", passwordInput);
      const denied = page.waitForResponse(response => response.url() === origin + "/api/platform/organizations");
      await page.goto(origin + "/platform");
      assert.equal((await denied).status(), 401);
      await page.getByRole("alert").filter({ hasText: "Sign in to continue." }).waitFor();
      await captureCompactBrand(page, "platform-sign-in-required", "Platform license administration",
        page.getByRole("link", { name: "Back to CloudForge", exact: true }));
      for (const [path, surface, heading] of [
        ["/operations", "operations-sign-in-required", "CloudForge Operations"],
        ["/operations/phase3", "phase3-sign-in-required", "CloudForge Phase 3"],
        ["/operations/equipment", "equipment-sign-in-required", "Sign in required"],
      ]) {
        await page.goto(origin + path);
        await captureCompactBrand(page, surface, heading, page.getByRole("link", { name: "Go to sign in" }));
      }
      await page.goto(origin + "/portal");
      await captureCompactBrand(page,"customer-portal-sign-in","CloudForge Customer Portal",
        page.getByRole("link",{ name:"Return to CloudForge sign-in" }));
      const missingPage = await page.goto(origin + "/cloudforge-missing-page-fixture");
      assert.equal(missingPage.status(), 404);
      await captureCompactBrand(page, "not-found", "Page not found", page.getByRole("link", { name: "Return to CloudForge" }));
    } finally {
      await page.close();
    }
  }
  const recoveryPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await recoveryPage.goto(origin + "/recover");
    if (screenshots) {
      await auditBrandControls(recoveryPage, recoveryPage.getByRole("main"));
      await captureCompactBrand(recoveryPage, "password-recovery-request", "Recover your password",
        recoveryPage.getByRole("button", { name: "Send recovery link" }));
    }
    await recoveryPage.getByLabel("Email", { exact: true }).fill("isolated-recovery@example.test");
    await recoveryPage.keyboard.press("Tab");
    assert.ok(await recoveryPage.getByRole("button", { name: "Send recovery link" })
      .evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
    await recoveryPage.keyboard.press("Enter");
    await recoveryPage.getByRole("status").filter({ hasText: "If a verified recovery address is available" }).waitFor();
    await recoveryPage.getByRole("link", { name: "Return to sign in" }).click();
    await recoveryPage.getByRole("heading", { name: "Sign in to CloudForge" }).waitFor();
    console.log("Password recovery request and generic confirmation verified by keyboard.");
    if (screenshots) {
      await recoveryPage.goto(origin + "/recover#token=fixture-only");
      await recoveryPage.getByLabel("New password", { exact: true }).waitFor();
      assert.equal(new URL(recoveryPage.url()).hash, "");
      await auditBrandControls(recoveryPage, recoveryPage.getByRole("main"));
      await captureCompactBrand(recoveryPage, "password-recovery-replacement", "Choose a new password",
        recoveryPage.getByRole("button", { name: "Change password" }));
    }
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
      if (screenshots && (role === "admin" || role === "viewer")) {
        const customerPage = await context.newPage();
        try {
          const customerLink = nav.getByRole("link", { name: "Customers & CRM", exact: true });
          if (role === "viewer") assert.equal(await customerLink.count(), 0);
          else await customerLink.waitFor();
          await customerPage.goto(origin + "/operations/customers");
          if (role === "admin") {
            await customerPage.getByRole("button", { name: "New customer", exact: true }).click();
            await customerPage.getByLabel("Record code", { exact: true }).fill("BROWSER-CUSTOMER");
            await customerPage.getByLabel("Company name", { exact: true }).fill("Browser qualification customer");
            await customerPage.getByRole("combobox", { name: "Status", exact: true }).selectOption("active");
            await customerPage.getByRole("button", { name: "Save customer", exact: true }).click();
            await customerPage.getByRole("heading", { name: "Browser qualification customer", exact: true }).waitFor();
            await verifyCustomerQuoteControls(customerPage);
            await auditBrandControls(customerPage, customerPage.getByRole("main"));
            await captureCompactBrand(customerPage, "customer-record", "Customers & CRM",
              customerPage.getByRole("button", { name: "Edit customer", exact: true }));
            await verifyCustomerTransfer(customerPage, async control => {
              await captureCompactBrand(customerPage, "customer-import-preview", "Customers & CRM", control);
              await auditBrandControls(customerPage, customerPage.locator("main"));
            });
          } else {
            await customerPage.getByRole("alert").filter({ hasText: "You do not have permission to perform this action." }).waitFor();
            await captureCompactBrand(customerPage, "customer-access-restricted", "Customers & CRM",
              customerPage.getByRole("link", { name: "Inventory", exact: true }));
          }
        } finally {
          await customerPage.close();
        }
      }
      if (screenshots && role === "admin") {
        for (const width of widths) {
          await page.setViewportSize({ width, height: 1000 });
          await nav.getByRole("link", { name: "Operations", exact: true }).waitFor();
          await verifyBrand(page, width, "cloudforge-wordmark");
          await verifyFooter(page);
          await page.getByLabel("Active Organization", { exact: true }).waitFor();
          const accountControls = await page.getByRole("button", { name: "Manage accounts", exact: true }).boundingBox();
          assert.ok(accountControls && accountControls.x >= 0 && accountControls.x + accountControls.width <= width + 1);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
          await captureBrandScreenshot(page, `dashboard-${width}.png`, "authenticated dashboard", "compact wordmark",
            "Approved compact artwork, footer, operations navigation, and account controls within viewport",
            "Artwork decoded and fit, footer matched, account controls fit, and page had no horizontal overflow");
        }
        await page.setViewportSize({ width: 1280, height: 900 });
        await auditBrandControls(page, page.locator(".sidebar"));
        console.log("Dashboard logo and operations navigation verified at all seven widths.");
      }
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
        if (screenshots) {
          await verifyCustomerAgreementBrand(context);
          await verifyCustomerQuotePortal(context);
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
      if (screenshots && role === "viewer") {
        const projects = modules.getByRole("button", { name: "Projects", exact: true });
        const tasks = modules.getByRole("button", { name: "Tasks & milestones", exact: true });
        await projects.focus();
        await page.keyboard.press("Tab");
        assert.ok(await tasks.evaluate(button => button === document.activeElement &&
          button.matches(":focus-visible")));
        await captureCompactBrand(page, "operations-navigation", "Projects", projects);
        await auditBrandControls(page, page.locator("aside"));
      }
      for (const name of tabs) {
        await modules.getByRole("button", { name, exact: true }).click();
        await page.getByRole("heading", { name, exact: true }).waitFor();
        const control = name === "Drawing & PLC/HMI Library" ? "Other Document Record" : "New record";
        assert.equal(await page.getByRole("button", { name: control, exact: true }).count(), role === "viewer" ? 0 : 1, role + " " + name);
        const fixture = records.get(name);
        const fixtureRow = fixture && page.getByRole("row").filter({
          hasText: fixture.text,
          ...(fixture.projectCode ? { has: page.getByRole("cell", { name: fixture.projectCode, exact: true }) } : {}),
        });
        // The receipt retry creates another requisition for the same project and SKU.
        // Keep the original requested fixture distinct from the received requisition.
        const expectedFixtureRow = name === "Purchasing" && fixtureRow
          ? fixtureRow.filter({ has: page.getByRole("cell", { name: "requested", exact: true }) })
          : fixtureRow;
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
          const row = expectedFixtureRow;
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
          } else if (fixtureRow) {
            await expectedFixtureRow.waitFor();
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
      if (screenshots && role === "viewer") {
        await captureCompactBrand(page, "phase3-navigation", "Phase 3 Operations",
          page.getByRole("link", { name: "Phase 1/2 workspace", exact: true }));
        await auditBrandControls(page, page.locator("main > header"));
      }
      if (role === "operator") {
        await verifyPurchaseReceiptRetry(page, origin, async () => {
          await verifyWorkspaceWidth(page, "Purchase order search");
          if (screenshots) {
            const orderSection = page.locator("section").filter({
              has: page.getByRole("heading", { name: "Purchase orders and receiving", exact: true }),
            });
            await auditBrandControls(page, orderSection);
            await captureCompactBrand(page, "purchase-order-search", "Phase 3 Operations",
              page.getByRole("button", { name: "Find purchase orders", exact: true }));
          }
        }, async supplierForm => {
          await verifyWorkspaceWidth(page, "Supplier maintenance");
          if (screenshots) {
            await auditBrandControls(page, supplierForm);
            await captureCompactBrand(page, "supplier-edit", "Phase 3 Operations",
              supplierForm.getByRole("button", { name: "Save supplier", exact: true }));
          }
        });
        if (screenshots) {
          const viewport = page.viewportSize();
          await page.setViewportSize({ width: 390, height: 844 });
          const requisitions = page.locator("section").filter({
            has: page.getByRole("heading", { name: "Purchase requisitions", exact: true }),
          });
          const scroller = requisitions.locator("div[tabindex='0']");
          await scroller.focus();
          await page.keyboard.press("ArrowRight");
          await page.waitForFunction(element => element.scrollLeft > 0, await scroller.elementHandle());
          await auditBrandControls(page, requisitions);
          await page.setViewportSize(viewport);
          await captureCompactBrand(page, "purchasing-requisitions", "Phase 3 Operations",
            page.getByRole("link", { name: "Phase 1/2 workspace", exact: true }));
        }
      }
      if (role === "viewer") {
        await page.getByRole("heading", { name: "Material availability and shortages", exact: true }).waitFor();
        await verifyWorkspaceWidth(page, "Phase 3 operations");
        await verifyFieldServiceRetry(page, origin, "Browser assigned field service job", async control => {
          if (screenshots) {
            await captureCompactBrand(page, "field-service-work-order", "Phase 3 Operations", control);
          }
        });
      }
      if (role === "operator") {
        const reviewer = await browser.newContext();
        try {
          const reviewerPage = await reviewer.newPage();
          await signIn(reviewerPage, adminEmail, adminPassword);
          await verifyEffectiveProjectProcedure(page, origin, reviewerPage, "Browser integration project", async control => {
            await verifyWorkspaceWidth(page, "Published procedures");
            if (screenshots) {
              await captureCompactBrand(page, "published-procedures", "Published procedures", control);
              await auditBrandControls(page, page.locator("main"));
            }
          });
          await verifyMonitoringHealth(page, origin, reviewer.request);
        } finally {
          await reviewer.close();
        }
        await page.goto(origin);
        await page.getByRole("link", { name: "SOP Builder", exact: true }).click();
        await page.getByRole("button", { name: "New procedure", exact: true }).click();
        await page.getByRole("heading", { name: "New procedure", exact: true }).waitFor();
        await verifyWorkspaceWidth(page, "SOP Builder draft");
        if (screenshots) {
          await page.getByLabel("Category", { exact: true }).first().focus();
          await page.keyboard.press("Tab");
          const search = page.getByRole("button", { name: "Search", exact: true });
          assert.ok(await search.evaluate(button => button === document.activeElement && button.matches(":focus-visible")));
          await captureCompactBrand(page, "sop-builder-draft", "SOP Builder", page.getByLabel("Procedure identifier"));
          await auditBrandControls(page, page.locator("main"));
        }
        await page.getByRole("link", { name: "PLC Live Monitoring", exact: true }).click();
        await page.getByRole("heading", { name: "PLC Live Monitoring", exact: true }).waitFor();
        await page.getByRole("heading", { name: "Machine monitoring" }).waitFor();
        await verifyWorkspaceWidth(page, "PLC Live Monitoring", async width => {
          const connection = page.getByRole("status", { name: "Equipment connection state", exact: true });
          assert.ok(await connection.evaluate(element => {
            const label = document.createRange();
            label.selectNodeContents(element);
            return label.getBoundingClientRect().right <= element.getBoundingClientRect().right + 1;
          }), `Connection status text must fit its panel at ${width}px`);
        });
        if (screenshots) {
          await captureCompactBrand(page, "plc-live-monitoring", "PLC Live Monitoring", page.getByRole("link", { name: "Integrated operations", exact: true }));
          await auditBrandControls(page, page.locator("main > header"));
        }
        await page.goto(origin);
        await page.getByRole("link", { name: "Remote Diagnostics", exact: true }).click();
        await page.getByRole("heading", { name: "Remote Diagnostics", exact: true }).waitFor();
        await page.getByRole("alert").filter({ hasText: "Use the configured secure CloudForge address" }).waitFor();
        await verifyWorkspaceWidth(page, "Remote Diagnostics TLS-required state");
        if (screenshots) {
          await captureCompactBrand(page, "remote-diagnostics-secure-address-required", "Remote Diagnostics", page.getByRole("link", { name: "SOP Builder", exact: true }));
          await auditBrandControls(page, page.locator("main"));
        }
      }
      await page.goto(origin + "/operations/equipment");
      await page.getByRole("heading", { name: "Equipment, maintenance & monitoring" }).waitFor();
      if (screenshots && role === "viewer") {
        await captureCompactBrand(page, "equipment-navigation", "Equipment, maintenance & monitoring",
          page.getByRole("link", { name: "Integrated operations", exact: true }));
        await auditBrandControls(page, page.locator("main > header"));
      }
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
        assert.equal(await page.getByRole("heading", { name: "Equipment maintenance costs", exact: true }).count(), 0);
        const assigned = page.getByRole("combobox", { name: /^Open a work order/ });
        assert.equal(await assigned.locator("option").filter({ hasText: "Browser corrective work" }).count(), 0);
        await assigned.locator("option").filter({ hasText: "Browser assigned maintenance" }).waitFor({ state: "attached" });
        await verifyWorkspaceWidth(page, "Equipment operations");
        await assigned.selectOption({ label: "BROWSER-ASSET · Browser assigned maintenance · scheduled" });
        await page.getByRole("heading", { name: "Work order · Browser assigned maintenance", exact: true }).waitFor();
        await page.getByRole("button", { name: "Start", exact: true }).click();
        const recordPart = page.getByRole("button", { name:"Record inventory movement", exact:true });
        const issuedPart = page.locator("form").filter({has:recordPart});
        await issuedPart.locator('select[name="action"]').selectOption("used");
        await issuedPart.locator('input[name="sku"]').fill("BROWSER-STOCK");
        await issuedPart.locator('input[name="quantity"]').fill("1");
        await issuedPart.locator('input[name="unitCost"]').fill("2.5");
        await issuedPart.locator('input[name="location"]').fill("Warehouse");
        await issuedPart.locator('input[name="bin"]').fill("B01");
        await recordPart.click();
        await page.getByRole("status").filter({hasText:"Inventory and maintenance part history updated."}).waitFor();
        await page.getByText(/used 1\.000 ea BROWSER-STOCK/).waitFor();
        await page.getByRole("button", { name: "Complete", exact: true }).click();
        await page.getByRole("alert").filter({ hasText: "Complete every required checklist item" }).waitFor();
        await page.getByRole("combobox", { name: "Result for Inspect assigned fixture", exact: true }).selectOption("pass");
        await page.getByRole("status").filter({ hasText: "Checklist result saved." }).waitFor();
        await page.getByRole("button", { name: "Complete", exact: true }).click();
        await page.getByRole("status").filter({ hasText: "Maintenance work order completed." }).waitFor();
        assert.equal(await issuedPart.getByRole("option", {name:"Issue part",exact:true}).count(), 0);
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
        const description = form.locator('textarea[name="description"]');
        await description.fill("Typed fixture observation.");
        await page.evaluate(() => {
          class LocalRecognitionFixture {
            static async available(options) { return options.processLocally ? "available" : "unavailable"; }
            processLocally = false;
            start() {
              if (!this.processLocally) throw new Error("The fixture requires on-device recognition.");
              window.completeSpeechFixture = text => {
                this.onresult?.({ results: [[{ transcript: text }]] });
                this.onend?.();
              };
            }
            abort() {}
          }
          Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: LocalRecognitionFixture });
        });
        const dictate = form.getByRole("button", { name:"Dictate description", exact: true });
        const cancelDictation = form.getByRole("button", { name:"Cancel dictation", exact: true });
        await dictate.press("Enter");
        await form.getByText("Listening on this device.", { exact: true }).waitFor();
        assert.equal(await createWork.isEnabled(), false);
        await cancelDictation.press("Enter");
        await page.evaluate(() => window.completeSpeechFixture("Canceled synthetic transcription."));
        assert.equal(await description.inputValue(), "Typed fixture observation.");
        await dictate.press("Enter");
        await form.getByText("Listening on this device.", { exact: true }).waitFor();
        await page.evaluate(() => window.completeSpeechFixture("Reviewed synthetic transcription."));
        await form.getByRole("status").filter({ hasText:"Review the transcription" }).waitFor();
        assert.equal(await description.inputValue(), "Typed fixture observation. Reviewed synthetic transcription.");
        const beforeRequest = await context.request.get(origin + "/api/operations/maintenance/work-orders");
        assert.equal(beforeRequest.status(), 200);
        assert.equal((await beforeRequest.json()).workOrders.some(order => order.title === "Browser corrective work"), false);
        await createWork.click();
        await page.getByText("Browser corrective work", { exact: true }).waitFor();
        const workOrders = await context.request.get(origin + "/api/operations/maintenance/work-orders");
        assert.equal(workOrders.status(), 200);
        const recorded = (await workOrders.json()).workOrders.find(order => order.title === "Browser corrective work");
        assert.equal(recorded?.description, "Typed fixture observation. Reviewed synthetic transcription.");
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
        const costJob = await context.request.post(origin + "/api/operations/maintenance/work-orders", {
          headers: { Origin: origin }, data: { assetId: assignedAsset.id, title: "Browser cost ledger work order", workType: "corrective" },
        });
        assert.equal(costJob.status(), 201);
        const { id: costJobId } = await costJob.json();
        const workOrderPath = origin + "/api/operations/maintenance/work-orders/" + costJobId;
        assert.equal((await context.request.patch(workOrderPath, { headers:{ Origin:origin }, data:{action:"start"} })).status(), 200);
        const cost = await context.request.post(workOrderPath + "/costs", { headers:{ Origin:origin }, data:{
          costType:"labor", description:"Synthetic browser technician labor", amount:"12.3456", idempotencyKey:"browser-cost-report-labor",
        }});
        assert.equal(cost.status(), 201);
        const report = page.getByRole("region", { name: "Equipment maintenance costs", exact: true });
        const runCosts = report.getByRole("button", { name: "Run cost report", exact: true });
        await runCosts.focus();
        await page.keyboard.press("Enter");
        await report.getByRole("cell", { name: "Synthetic browser technician labor", exact: true }).waitFor();
        await report.getByRole("cell", { name: "12.3456", exact: true }).waitFor();
        const href = await report.getByRole("link", { name: "Export cost ledger CSV", exact: true }).getAttribute("href");
        const exported = await context.request.get(new URL(href, origin).href);
        assert.equal(exported.status(), 200);
        assert.match(await exported.text(), /Synthetic browser technician labor",12\.3456,/);
        await verifyWorkspaceWidth(page, "Maintenance cost report");
        if (screenshots) {
          await auditBrandControls(page, report);
          await captureCompactBrand(page, "maintenance-cost-report", "Equipment, maintenance & monitoring", runCosts);
        }
        const retryJob = await context.request.post(origin + "/api/operations/maintenance/work-orders", {
          headers: { Origin: origin }, data: { assetId: assignedAsset.id, title: "Browser ledger retry work order", workType: "corrective" },
        });
        assert.equal(retryJob.status(), 201);
        const { id: retryJobId } = await retryJob.json();
        assert.equal((await context.request.patch(origin + "/api/operations/maintenance/work-orders/" + retryJobId, {
          headers:{ Origin:origin }, data:{action:"start"},
        })).status(), 200);
        await page.reload();
        const requisition = await verifyMaintenanceLedgerRetry(page, origin, retryJobId, "BROWSER-STOCK", "Warehouse", "B01");
        await verifyMaintenancePurchaseConversion(page, origin, requisition, retryJobId, "Warehouse", "B01");
        await verifyEquipmentEditSelection(page, origin, screenshots
          ? control => captureCompactBrand(page, "equipment-edit-selection", "Equipment, maintenance & monitoring", control)
          : undefined);

        await page.goto(origin + "/operations");
        await page.getByRole("link", { name: "Operational reports", exact: true }).click();
        await page.getByRole("button", { name: "Show maintenance work orders by status", exact: true }).press("Enter");
        const runQuestion = page.getByRole("button", { name: "Run report", exact: true });
        await runQuestion.press("Enter");
        const answer = page.getByRole("region", { name: "Maintenance work orders by status", exact: true });
        await answer.getByRole("table").waitFor();
        await answer.getByRole("rowheader", { name: "In Progress", exact: true }).waitFor();
        assert.equal(await answer.getByRole("link", { name: "View source in Maintenance work orders" }).getAttribute("href"),
          "/operations/equipment");
        await verifyWorkspaceWidth(page, "Operational reports");
        if (screenshots) {
          await auditBrandControls(page, answer);
          await captureCompactBrand(page, "operational-reports", "Operational reports", runQuestion);
        }

        await page.goto(origin);
        await page.getByRole("button", { name: "Enable MFA", exact: true }).click();
        if (screenshots) await captureCompactBrand(page, "mfa-enrollment", "Set up multi-factor authentication",
          page.getByRole("button", { name: "Start authenticator setup", exact: true }));
        const recovery = await completeAuthenticatorSetup(page, "mfa-enrollment-completed",
          "Set up multi-factor authentication");
        await page.getByRole("button", { name: "I saved my codes — sign in again", exact: true }).click();
        await page.getByLabel("Email", { exact: true }).fill("operator@browser.example.test");
        await page.getByLabel("Password", { exact: true }).fill(password);
        await page.getByPlaceholder("6-digit code or recovery code").fill(recovery);
        await page.getByRole("button", { name: "Sign in", exact: true }).click();
        await page.getByRole("button", { name: "Replace lost authenticator", exact: true }).click();
        if (screenshots) await captureCompactBrand(page, "mfa-recovery", "Replace lost authenticator",
          page.getByRole("button", { name: "Start authenticator setup", exact: true }));
        const replay = await context.request.post(origin + "/api/auth/login", {
          headers: { Origin: origin },
          data: { email: "operator@browser.example.test", password, mfaCode: recovery },
        });
        assert.equal(replay.status(), 401);
        const rotated = await completeAuthenticatorSetup(page, "mfa-recovery-completed",
          "Replace lost authenticator");
        assert.notEqual(rotated, recovery);
        const stale = await context.request.get(origin + "/api/auth/status");
        assert.equal(stale.status(), 200);
        assert.equal((await stale.json()).user, null);
        console.log("MFA replacement completed and the prior browser session was revoked.");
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

    const invitedEmail = "browser-invitation-" + randomUUID() + "@example.test";
    const invitation = await page.request.post(origin + "/api/organizations/invitations", {
      headers: { Origin: origin },
      data: { email: invitedEmail, role: "viewer" },
    });
    assert.equal(invitation.status(), 201);
    const { inviteLink } = await invitation.json();
    const invitedContext = await browser.newContext();
    try {
      const invitedPage = await invitedContext.newPage();
      await invitedPage.goto(inviteLink);
      await invitedPage.getByLabel("Display name (new accounts)", { exact: true }).fill("Browser invited viewer");
      await invitedPage.getByLabel("Account password", { exact: true }).fill(password);
      const submit = invitedPage.getByRole("button", { name: "Accept Invitation", exact: true });
      await submit.click();
      await invitedPage.getByRole("status").filter({ hasText: "Invitation accepted." }).waitFor();
      if (screenshots) await captureCompactBrand(invitedPage, "invitation-accepted", "Join a CloudForge Organization",
        invitedPage.getByRole("link", { name: "Return to sign in", exact: true }));
      await signIn(invitedPage, invitedEmail, password);
      assert.equal(await invitedPage.getByRole("button", { name: "Add user", exact: true }).count(), 0);
      console.log("Invitation accepted in browser and invited viewer signed in.");
      if (screenshots) {
        // A separate browser session exercises the consumed invitation state.
        const usedInviteContext = await browser.newContext();
        try {
          const usedInvitePage = await usedInviteContext.newPage();
          await usedInvitePage.goto(inviteLink);
          const invitePassword = usedInvitePage.getByLabel("Account password", { exact: true });
          await invitePassword.fill(password);
          const rejected = usedInvitePage.waitForResponse(response =>
            response.url() === origin + "/api/organization-invitations/accept");
          const accept = usedInvitePage.getByRole("button", { name: "Accept Invitation", exact: true });
          await accept.click();
          assert.equal((await rejected).status(), 400);
          await usedInvitePage.getByRole("alert").filter({ hasText: "Invitation is invalid or expired." }).waitFor();
          await auditBrandControls(usedInvitePage, usedInvitePage.getByRole("main"));
          await captureCompactBrand(usedInvitePage, "invitation-used", "Join a CloudForge Organization",
            accept, [invitePassword]);
        } finally {
          await usedInviteContext.close();
        }
      }
    } finally {
      await invitedContext.close();
    }
    if (screenshots) {
      await page.goto(origin + "/organization/members");
      await captureCompactBrand(page, "member-administration", "Organization Members",
        page.getByRole("link", { name: "Back to CloudForge", exact: true }));
      await page.goto(origin);
    }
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
