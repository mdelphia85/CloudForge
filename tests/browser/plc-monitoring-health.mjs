import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

export async function verifyMonitoringHealth(page, origin, admin) {
  const headers = { Origin: origin };
  const created = await admin.post(origin + "/api/operations/equipment", {
    headers, data: { assetTag: "BROWSER-TELEMETRY", name: "Synthetic browser gateway asset", customerSite: "Synthetic plant" },
  });
  assert.equal(created.status(), 201, await created.text());
  const { id: assetId } = await created.json();
  const state = await admin.get(origin + "/api/operations/equipment/" + assetId + "/telemetry");
  assert.equal(state.status(), 200, await state.text());
  const tag = (await state.json()).tags.find(item => item.tagName === "temperature_c");
  assert.ok(tag);

  const keys = generateKeyPairSync("ed25519");
  const enrollment = await admin.post(origin + "/api/gateways", {
    headers, data: { name: "Synthetic browser gateway", publicKey: keys.publicKey.export({ type: "spki", format: "pem" }),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(), tagIds: [tag.id] },
  });
  assert.equal(enrollment.status(), 201, await enrollment.text());
  const { id: gatewayId } = await enrollment.json();
  const deliver = async (sequence, payload) => {
    const capturedAt = new Date().toISOString();
    const data = JSON.stringify({ sequence, assetId, capturedAt, ...payload });
    const hash = createHash("sha256").update(data).digest("hex");
    const signature = sign(null, Buffer.from(`cloudforge-gateway-v1\n${gatewayId}\n${capturedAt}\n${hash}`), keys.privateKey).toString("base64url");
    const response = await admin.post(origin + "/api/gateways/ingest", {
      headers: { "Content-Type": "application/json", "x-cloudforge-gateway": gatewayId,
        "x-cloudforge-timestamp": capturedAt, "x-cloudforge-signature": signature }, data,
    });
    assert.equal(response.status(), 200, await response.text());
  };
  const now = Date.now();
  const reading = (offset, value, quality = "good") => ({
    tagName: tag.tagName, value, quality, observedAt: new Date(now - offset).toISOString(),
  });
  const samples = [
    reading(60_000, 15), reading(50_000, 20), reading(40_000, 24, "uncertain"),
    reading(30_000, 999), reading(10_000, 25),
  ];
  for (const [index, sample] of samples.entries()) {
    await deliver(index + 1, { connected: true, readings: [sample] });
  }
  await page.goto(origin + "/operations/plc-monitoring");
  await page.getByRole("combobox", { name: /Selected equipment/ }).selectOption(assetId);
  const connection = page.getByRole("status", { name: "Equipment connection state" });
  await connection.filter({ hasText: /^connected$/ }).waitFor();
  await page.getByRole("combobox", { name: /Trend/ }).selectOption(tag.id);
  const trend = page.getByRole("img", { name: tag.label + " numeric trend", exact: true });
  assert.equal(await trend.locator("polyline").getAttribute("points"), "10,110 66,65 290,20");
  await page.getByText("3 of 5 samples eligible for the trend.", { exact: true }).waitFor();

  await deliver(6, { connected: false, diagnostic: "invalid_reading", readings: [] });
  await connection.filter({ hasText: /^faulted$/ }).waitFor({ timeout: 25_000 });
  await page.getByText(/provider returned an invalid value or timestamp/).waitFor();
  await deliver(7, { connected: true, readings: [reading(1_000, 26)] });
  await connection.filter({ hasText: /^connected$/ }).waitFor({ timeout: 25_000 });
  console.log("PLC monitoring plotted three eligible signed samples at actual time offsets and updated through fault and reconnect.");
}
