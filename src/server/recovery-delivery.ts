import "server-only";

export type RecoveryNotice =
  | { kind: "password-recovery"; recipient: string; url: string }
  | { kind: "password-recovered"; recipient: string };

export function configuredRecoveryDelivery() {
  if (process.env.CLOUDFORGE_PASSWORD_RECOVERY_ENABLED !== "true") return null;
  const key = process.env.CLOUDFORGE_RECOVERY_DELIVERY_KEY;
  const endpoint = new URL(process.env.CLOUDFORGE_RECOVERY_DELIVERY_URL ?? "");
  const origin = new URL(process.env.APP_ORIGIN ?? "");
  const testReceiver = process.env.NODE_ENV === "test" && endpoint.hostname === "127.0.0.1";
  if (!key || key.length < 32 || endpoint.username || endpoint.password || endpoint.hash ||
      origin.origin !== process.env.APP_ORIGIN ||
      (!testReceiver && (endpoint.protocol !== "https:" || origin.protocol !== "https:"))) {
    throw new Error("Password recovery delivery configuration is invalid.");
  }
  return {
    origin: origin.origin,
    async deliver(notice: RecoveryNotice) {
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", authorization: "Bearer " + key },
        body: JSON.stringify(notice),
        signal: AbortSignal.timeout(5_000),
        cache: "no-store",
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error("Password recovery delivery failed.");
    },
  };
}
