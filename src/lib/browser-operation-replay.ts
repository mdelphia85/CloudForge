export function normalizeOperationDecimal(value: string, scale: number) {
  if (!/^\d+(\.\d+)?$/.test(value)) return value;
  const [whole, fraction = ""] = value.split(".");
  return `${whole.replace(/^0+(?=\d)/, "")}.${fraction.padEnd(scale, "0")}`;
}

export async function prepareBrowserReplay(keys: Map<string, string>, namespace: string, fingerprint: string) {
  let storageKey: string | undefined;
  let stored: string | null = null;
  // A reload can recover the key without storing business record content.
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
    storageKey = namespace + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    stored = sessionStorage.getItem(storageKey);
  } catch { /* The open workspace retains the key if storage is restricted. */ }
  const key = keys.get(fingerprint) ?? stored ?? crypto.randomUUID();
  keys.set(fingerprint, key);
  if (storageKey) {
    try { sessionStorage.setItem(storageKey, key); } catch { /* The in-memory key remains available. */ }
  }
  return {
    key,
    acknowledge() {
      keys.delete(fingerprint);
      if (storageKey) {
        try { sessionStorage.removeItem(storageKey); } catch { /* Browser storage may be disabled. */ }
      }
    },
  };
}
