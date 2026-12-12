"use client";

import { useState, type FormEvent } from "react";

type Report = {
  from: string;
  through: string;
  count: number;
  total: string;
  material: string;
  labor: string;
  other: string;
  entries: Array<{ id: string; workOrder: string; category: string; description: string; amount: string; postedAt: string }>;
};

export default function MaintenanceCostReport({ assetId }: { assetId: string }) {
  const [result, setResult] = useState<{ report: Report; filters: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());
  const from = new Date(now - 29 * 86_400_000).toISOString().slice(0, 10);
  const through = new Date(now).toISOString().slice(0, 10);

  async function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const filters = new URLSearchParams({ assetId, from: String(form.get("from")), through: String(form.get("through")) }).toString();
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const response = await fetch(`/api/operations/analytics/maintenance-costs?${filters}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
      const report = await response.json() as Report & { error?: string };
      if (!response.ok) throw new Error(report.error ?? "Unable to load the maintenance cost ledger.");
      setResult({ report, filters });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load the maintenance cost ledger.");
    } finally {
      setBusy(false);
    }
  }

  const report = result?.report;
  return <section className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm" aria-labelledby="maintenance-cost-heading">
    <h2 className="text-base font-bold text-slate-800" id="maintenance-cost-heading">Equipment maintenance costs</h2>
    <p className="text-xs text-slate-600">Totals use posted maintenance ledger amounts. The ledger records amounts without currency codes.</p>
    <form className="flex flex-wrap items-end gap-3" onSubmit={event => void load(event)}>
      <label className="min-w-0 text-xs font-semibold">Start date (UTC)
        <input type="date" name="from" required defaultValue={from} className="mt-1 block h-10 max-w-full rounded-md border px-2 text-sm" />
      </label>
      <label className="min-w-0 text-xs font-semibold">End date (UTC)
        <input type="date" name="through" required defaultValue={through} className="mt-1 block h-10 max-w-full rounded-md border px-2 text-sm" />
      </label>
      <button disabled={busy} className="rounded-md bg-teal-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Run cost report</button>
    </form>
    {busy && <p role="status" className="text-xs text-slate-700">Loading maintenance costs…</p>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {report && result && <>
      <p className="text-xs text-slate-700">Posting dates {report.from} through {report.through} (UTC)</p>
      {report.count === 0 ? <p role="status" className="text-xs text-slate-700">No cost entries in this date range.</p> : <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([["Net total", report.total], ["Materials", report.material], ["Labor", report.labor], ["Other", report.other]]).map(([label, amount]) =>
          <div className="min-w-0 rounded bg-slate-50 p-2 text-xs" key={label}><dt className="text-slate-600">{label}</dt><dd className="mt-1 break-words font-bold">{amount}</dd></div>)}
      </dl>
      <p role="status" className="text-xs text-slate-700">Showing latest {report.entries.length} of {report.count} entries.</p>
      {report.count <= 10_000 ? <a href={`/api/operations/analytics/maintenance-costs?${result.filters}&format=csv`} className="text-xs font-semibold text-teal-800 underline">Export cost ledger CSV</a>
        : <p className="text-xs text-slate-700">Choose a shorter date range to export up to 10,000 entries.</p>}
      <div role="region" aria-label="Maintenance cost ledger" tabIndex={0} className="equipment-scroll overflow-x-auto focus-visible:outline-2 focus-visible:outline-teal-800">
        <table className="w-full min-w-[560px] text-left text-xs">
          <caption className="sr-only">Posted maintenance cost entries</caption>
          <thead><tr className="border-b text-slate-600"><th className="p-2">Posted (UTC)</th><th className="p-2">Work order</th><th className="p-2">Category</th><th className="p-2">Description</th><th className="p-2">Amount</th></tr></thead>
          <tbody>{report.entries.map(entry => <tr className="border-b border-slate-100" key={entry.id}>
            <td className="p-2">{entry.postedAt.slice(0, 16).replace("T", " ")}</td><td className="p-2">{entry.workOrder}</td>
            <td className="p-2 capitalize">{entry.category}</td><td className="p-2">{entry.description}</td><td className="p-2 tabular-nums">{entry.amount}</td>
          </tr>)}</tbody>
        </table>
      </div>
      </>}
    </>}
  </section>;
}
