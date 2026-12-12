"use client";

import Link from "next/link";
import CloudForgeBrand from "@/components/cloudforge-brand";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type Asset = { id: string; asset_tag: string; name: string; enabled: boolean };
type AccessRequest = {
  id: string; asset_id: string; asset_tag: string; requester_id: string; requester: string; purpose: string;
  scope: "read_only" | "elevated"; status: string; duration_minutes: number; expires_at: string | null; expired: boolean; scope_changed: boolean; decision_note: string;
};
type Value = string | number | boolean | null;
type Snapshot = {
  equipment: Record<string, Value>; expiresAt: string; communication: Record<string, Value>[];
  readings: Record<string, Value>[]; alarms: Record<string, Value>[]; downtime: Record<string, Value>[];
  maintenance: Record<string, Value>[]; service: Record<string, Value>[]; engineering: Record<string, Value>[]; notes: Record<string, Value>[];
};
type Listing = { assets: Asset[]; requests: AccessRequest[]; userId: string; role: string };
const control = "mt-1 w-full rounded border border-slate-400 bg-white p-2 text-sm";
const button = "rounded border border-teal-800 bg-white px-3 py-2 font-semibold text-teal-900 disabled:opacity-50";
const panel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";
const sections = [
  ["communication","Communications"], ["readings","Stored telemetry"], ["alarms","Alarm and fault history"],
  ["downtime","Downtime"], ["maintenance","Maintenance history"], ["service","Field service"],
  ["engineering","Approved engineering revisions"], ["notes","Session findings"],
] as const;

async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, {
    cache: "no-store", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "The request failed.");
  return data;
}
function label(key: string) { return key.replaceAll("_", " "); }
function value(entry: Value) { return entry === null ? "Unavailable" : typeof entry === "boolean" ? (entry ? "Yes" : "No") : String(entry); }

export default function DiagnosticsWorkspace() {
  const [listing, setListing] = useState<Listing>();
  const [asset, setAsset] = useState("");
  const [scope, setScope] = useState<"read_only" | "elevated">("read_only");
  const [session, setSession] = useState("");
  const [snapshot, setSnapshot] = useState<{ id: string; data: Snapshot }>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const current = snapshot?.id === session ? snapshot.data : undefined;
  const admin = listing?.role === "admin";
  const selectedAsset = listing?.assets.find(item => item.id === asset);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const result = await request<Listing>("/api/diagnostics", undefined, signal);
    setListing(result);
    setAsset(current => result.assets.some(item => item.id === current) ? current : result.assets[0]?.id ?? "");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void request<Listing>("/api/diagnostics", undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setListing(result);
        setAsset(result.assets[0]?.id ?? "");
      }
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const data = await request<Snapshot>("/api/diagnostics/" + session, undefined, controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ id: session, data });
        const remaining = new Date(data.expiresAt).getTime() - Date.now();
        timer = setTimeout(poll, Math.min(15_000, Math.max(250, remaining)));
      } catch (reason) {
        if (controller.signal.aborted) return;
        setSnapshot(undefined); setSession(""); setError(reason instanceof Error ? reason.message : "Diagnostic session ended.");
        void refresh(controller.signal).catch(() => {});
      }
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh, session]);

  async function act(body: object, message: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await request("/api/diagnostics", body);
      await refresh();
      if ("action" in body && body.action === "note" && session) {
        setSnapshot({ id: session, data: await request<Snapshot>("/api/diagnostics/" + session) });
      }
      setNotice(message);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The request failed."); }
    finally { setBusy(false); }
  }
  function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void act({ action: "request", assetId: asset, scope, purpose: form.get("purpose"), durationMinutes: Number(form.get("duration")) }, "Access request recorded.");
  }
  function decide(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    if (!action) return;
    void act({ action, id, note: form.get("note"), confirmElevated: form.has("confirmElevated") }, "Customer decision recorded.");
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900">
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <CloudForgeBrand />
          <h1 className="mt-1 text-2xl font-bold">Remote Diagnostics</h1>
        </div>
        <nav aria-label="Operations" className="flex flex-wrap gap-4 text-sm underline">
          <Link href="/">Inventory</Link><Link href="/operations/plc-monitoring">PLC Live Monitoring</Link><Link href="/operations/sop">SOP Builder</Link>
        </nav>
      </header>
      <p>Customer administrators approve equipment-specific access to stored operational records. Read-only sessions expire automatically.</p>
      {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-red-900">{error}</p>}
      {notice && <p role="status" className="rounded bg-teal-50 p-3 text-teal-900">{notice}</p>}
      {listing && <>
        <section className={panel}>
          <h2 className="text-lg font-bold">Equipment access</h2>
          {listing.assets.length ? <label className="mt-3 block">Equipment
            <select value={asset} onChange={event => setAsset(event.target.value)} className={control}>{listing.assets.map(item =>
              <option key={item.id} value={item.id}>{item.asset_tag} · {item.name}{item.enabled ? "" : " · Disabled"}</option>)}</select></label>
            : <p className="mt-3">No equipment is enabled for diagnostic requests.</p>}
          {admin && selectedAsset && <button type="button" className={button + " mt-3"} disabled={busy} onClick={() => {
            const enabled = !selectedAsset.enabled;
            if (window.confirm(enabled ? "Enable diagnostic requests for this equipment?" : "Disable diagnostics and revoke open requests for this equipment?")) {
              if (!enabled) { setSession(""); setSnapshot(undefined); }
              void act({ action: enabled ? "enable" : "disable", assetId: asset }, enabled ? "Equipment enabled." : "Equipment disabled.");
            }
          }}>{selectedAsset.enabled ? "Disable diagnostics" : "Enable diagnostics"}</button>}
          {selectedAsset?.enabled && <form onSubmit={submitRequest} className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label>Access scope <select className={control} value={scope} onChange={event => setScope(event.target.value === "elevated" ? "elevated" : "read_only")}>
                <option value="read_only">Read-only diagnostics</option><option value="elevated">Separate elevated approval</option></select></label>
              <label>Duration in minutes <input name="duration" type="number" min={5} max={60} defaultValue={15} required className={control}/></label>
            </div>
            {scope === "elevated" && <p className="text-sm">This records the customer’s decision. Physical operation requires a separate customer-approved procedure.</p>}
            <label>Diagnostic purpose <textarea name="purpose" minLength={5} maxLength={1000} rows={2} required className={control}/></label>
            <button className={button} disabled={busy}>Request access</button>
          </form>}
        </section>
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Access history</h2>
            <button className={button} disabled={busy} onClick={() => { void refresh().catch(reason => setError(reason.message)); }}>Refresh requests</button></div>
          {listing.requests.length === 0 && <p className="mt-2">No diagnostic requests.</p>}
          <ul className="mt-2 space-y-3">{listing.requests.map(item => <li className="min-w-0 rounded border border-slate-300 p-3" key={item.id}>
            <p className="break-words font-semibold">{item.asset_tag} · {item.requester} · {item.scope === "read_only" ? "Read-only" : "Elevated approval"} · {item.scope_changed ? "Equipment scope changed" : item.expired ? "Expired" : item.status}</p>
            <p className="whitespace-pre-wrap break-words">{item.purpose}</p>
            {item.expires_at && <p>Expires {new Date(item.expires_at).toLocaleString()}</p>}
            {item.decision_note && <p className="break-words">Decision: {item.decision_note}</p>}
            {item.status === "approved" && !item.expired && !item.scope_changed && item.scope === "read_only" && item.requester_id === listing.userId &&
              <button className={button + " mt-2"} disabled={busy} onClick={() => { setSnapshot(undefined); setError(""); setSession(item.id); }}>Open read-only session</button>}
            {admin && item.status === "pending" && !item.scope_changed && item.requester_id !== listing.userId && <form className="mt-2 space-y-2" onSubmit={event => decide(event, item.id)}>
              <label>Decision note <input name="note" maxLength={1200} className={control}/></label>
              {item.scope === "elevated" && <label className="flex items-center gap-2"><input name="confirmElevated" type="checkbox"/> Confirm separate elevated approval</label>}
              <div className="flex flex-wrap gap-2"><button className={button} name="decision" value="approve" disabled={busy}>Approve access</button>
                <button className={button} name="decision" value="reject" disabled={busy}>Reject access</button></div>
            </form>}
            {admin && ["pending","approved"].includes(item.status) &&
              <button className={button + " mt-2"} disabled={busy} onClick={() => {
                if (window.confirm("Revoke this diagnostic request?")) {
                  if (session === item.id) { setSession(""); setSnapshot(undefined); }
                  void act({ action: "revoke", id: item.id }, "Access revoked.");
                }
              }}>Revoke access</button>}
          </li>)}</ul>
        </section>
      </>}
      {current && <section className={panel}>
        <h2 className="text-lg font-bold">Read-only session · {value(current.equipment.asset_tag)}</h2>
        <p>Expires {new Date(current.expiresAt).toLocaleString()}</p>
        <div className="my-3 flex flex-wrap gap-2">
          <a className={button} href={"/api/diagnostics/" + session + "?report=true"}>Export diagnostics report</a>
          <button className={button} onClick={() => { setSession(""); setSnapshot(undefined); }}>Close view</button>
        </div>
        <dl className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">{Object.entries(current.equipment).map(([key,val]) =>
          <div key={key}><dt className="font-semibold capitalize">{label(key)}</dt><dd className="break-words">{value(val)}</dd></div>)}</dl>
        {sections.map(([key,title]) => <details className="my-2 rounded border border-slate-300 p-3" key={key} open={key === "communication"}>
          <summary className="font-semibold">{title} ({current[key].length})</summary>
          <ul className="mt-2 divide-y divide-slate-200">{current[key].map((row,index) => <li key={index} className="min-w-0 py-2">
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {Object.entries(row).map(([name,val]) => <div key={name} className="min-w-0"><dt className="text-sm font-semibold capitalize">{label(name)}</dt>
                <dd className="whitespace-pre-wrap break-words text-sm">{value(val)}</dd></div>)}
            </dl>
          </li>)}</ul>
          {current[key].length === 0 && <p className="mt-2">No records available for this session.</p>}
        </details>)}
        <form className="mt-3 space-y-2" onSubmit={event => {
          event.preventDefault();
          const form = event.currentTarget;
          const notes = new FormData(form).get("notes");
          void act({ action: "note", id: session, notes }, "Finding recorded.");
          form.reset();
        }}><label>Diagnostic finding <textarea name="notes" rows={3} maxLength={4000} required className={control}/></label>
          <button className={button} disabled={busy}>Record finding</button></form>
      </section>}
    </div>
  </main>;
}
