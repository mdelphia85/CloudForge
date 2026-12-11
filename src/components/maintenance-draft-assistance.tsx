"use client";

import { useState } from "react";
import Link from "next/link";
import { operationalSopHref } from "@/lib/sop-links";

type Source = { revision_id: string; revision: number; identifier: string; title: string };
type Suggestions = {
  source: { id: string; revision: number; identifier: string };
  suggestions: Array<{ number: number; instruction: string; check: string }>;
};

async function load<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? "The request could not be completed.");
  return result;
}

export default function MaintenanceDraftAssistance({ assetId, onUse }: {
  assetId: string;
  onUse: (source: Suggestions["source"], checks: string[]) => void;
}) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [sourceId, setSourceId] = useState("");
  const [goal, setGoal] = useState("");
  const [draft, setDraft] = useState<Suggestions | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function request(action: "list" | "suggest") {
    setBusy(true);
    setError("");
    setDraft(null);
    try {
      if (action === "list") {
        const filters = new URLSearchParams({ recordKind: "equipment", recordId: assetId });
        const { procedures } = await load<{ procedures: Source[] }>(`/api/sop?${filters}`, { signal: AbortSignal.timeout(10_000) });
        setSources(procedures);
      } else {
        setDraft(await load<Suggestions>("/api/operations/maintenance/plans/assist", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assetId, sourceId, goal: goal.trim() }), signal: AbortSignal.timeout(12_000),
        }));
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load draft assistance.");
    } finally {
      setBusy(false);
    }
  }

  const checks = draft?.suggestions.map(step => step.check).filter(check => check && check.length <= 240 && !/[\r\n]/.test(check)) ?? [];
  const button = "rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50";
  return <fieldset className="min-w-0 space-y-2 rounded-md border border-slate-200 p-3 md:col-span-2">
    <legend className="text-sm font-semibold text-slate-800">Source-backed draft assistance</legend>
    {sources === null && <button type="button" disabled={busy || !assetId} className={button} onClick={() => void request("list")}>
      Find published procedures
    </button>}
    {sources?.length === 0 && <p className="text-xs text-slate-600">No published procedures are available for this equipment.</p>}
    {!!sources?.length && <>
      <p className="text-xs text-slate-600">The configured draft service receives your goal and the selected procedure steps.</p>
      <label className="block text-xs font-semibold">Published procedure
        <select value={sourceId} onChange={event => { setSourceId(event.target.value); setDraft(null); }} className="block h-10 w-full rounded-md border px-2 text-sm">
          <option value="">Select a procedure</option>
          {sources.map(source => <option key={source.revision_id} value={source.revision_id}>
            {source.identifier} · r{source.revision} · {source.title}
          </option>)}
        </select>
      </label>
      <label className="block text-xs font-semibold">Draft goal
        <input value={goal} onChange={event => { setGoal(event.target.value); setDraft(null); }} maxLength={500}
          className="block h-10 w-full rounded-md border px-2 text-sm" />
      </label>
      <button type="button" disabled={busy || !sourceId || !goal.trim()} className={button} onClick={() => void request("suggest")}>
        Request draft suggestions
      </button>
    </>}
    {busy && <p role="status" className="text-xs">Loading draft assistance…</p>}
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    {draft && <div className="space-y-2 break-words text-xs">
      <Link className="text-teal-800 underline" href={operationalSopHref("equipment", assetId, draft.source.id)}>
        {draft.source.identifier} · revision {draft.source.revision}
      </Link>
      <p>Review the full published procedure and confirm the schedule before creating the plan.</p>
      <ol className="list-decimal space-y-1 pl-5">
        {draft.suggestions.map(step => <li key={step.number} value={step.number}>{step.instruction}{step.check && ` · ${step.check}`}</li>)}
      </ol>
      <button type="button" className={button} onClick={() => onUse(draft.source,checks)}>Use this source in the plan</button>
    </div>}
  </fieldset>;
}
