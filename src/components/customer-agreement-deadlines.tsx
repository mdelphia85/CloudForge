"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

type Deadline = {
  customerId: string;
  companyName: string;
  agreementId: string;
  code: string;
  title: string;
  revision: number;
  kind: "renewal" | "expiration";
  dueOn: string;
  overdue: boolean;
};
type DeadlinePage = { reminders: Deadline[]; next: string | null };

const endpoint = "/api/customers/agreements/deadlines";
const button = "rounded border border-teal-800 bg-white px-3 py-2 text-sm font-semibold text-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800 disabled:opacity-50";

async function request<T>(path: string, options?: RequestInit) {
  const response = await fetch(path,{cache:"no-store",...options});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Unable to load agreement deadlines.");
  return result as T;
}

export default function CustomerAgreementDeadlines({ openCustomer }: { openCustomer: (id: string) => Promise<void> }) {
  const [page,setPage] = useState<DeadlinePage>();
  const [days,setDays] = useState("30");
  const [windowDays,setWindowDays] = useState("30");
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(true);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const cancel = new AbortController();
    request<DeadlinePage>(endpoint,{signal:cancel.signal})
      .then(setPage)
      .catch(error => { if (!cancel.signal.aborted) setError(error.message); })
      .finally(() => { if (!cancel.signal.aborted) setBusy(false); });
    return () => cancel.abort();
  },[]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to load agreement deadlines."); }
    finally { setBusy(false); }
  }

  async function load(window: string, after?: string) {
    const query = new URLSearchParams({days:window});
    if (after) query.set("after",after);
    const data = await request<DeadlinePage>(endpoint+"?"+query);
    setWindowDays(window);
    setPage(old => after && old ? {...data,reminders:[...old.reminders,...data.reminders]} : data);
  }

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(() => load(days));
  }

  function acknowledge(item: Deadline) {
    void run(async () => {
      const { customerId,agreementId,revision,kind } = item;
      await request(endpoint,{method:"PATCH",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({customerId,agreementId,revision,kind})});
      setPage(old => old && {...old,reminders:old.reminders.filter(row => row !== item)});
      setNotice("Agreement deadline acknowledged.");
      heading.current?.focus();
      await load(windowDays);
    });
  }

  return <section aria-labelledby="agreement-deadlines-heading"
    className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
    <h2 ref={heading} id="agreement-deadlines-heading" tabIndex={-1} className="text-lg font-semibold">Agreement deadlines</h2>
    <form onSubmit={filter} className="flex flex-wrap items-end gap-2">
      <label className="text-sm">Upcoming window
        <select value={days} onChange={event => setDays(event.target.value)}
          className="mt-1 block rounded border border-slate-500 bg-white p-2">
          {[7,30,60,90].map(days => <option key={days} value={days}>{days} days</option>)}
        </select>
      </label>
      <button className={button} disabled={busy}>Refresh deadlines</button>
    </form>
    {error && <p role="alert" className="break-words text-red-800">{error}</p>}
    {notice && <p role="status" className="text-teal-900">{notice}</p>}
    {!page && busy && <p role="status">Loading agreement deadlines…</p>}
    {page && (page.reminders.length ? <ul className="divide-y divide-slate-200">
      {page.reminders.map(item => <li key={[item.customerId,item.agreementId,item.revision,item.kind].join(":")}
        className="space-y-2 py-3 text-sm">
        <p className="break-words font-semibold">{item.companyName} · {item.code} · {item.title}</p>
        <p>{item.kind === "renewal" ? "Renewal" : "Expiration"} · <time dateTime={item.dueOn}>{item.dueOn}</time> UTC
          {item.overdue && <span className="font-semibold text-red-800"> · Overdue</span>} · Approved revision {item.revision}</p>
        <div className="flex flex-wrap gap-2">
          <button className={button} disabled={busy} onClick={() => void run(() => openCustomer(item.customerId))}>Open customer</button>
          <button className={button} disabled={busy} onClick={() => acknowledge(item)}
            aria-label={`Acknowledge ${item.kind} for ${item.companyName} ${item.code}`}>Acknowledge</button>
        </div>
      </li>)}
    </ul> : <p>No unacknowledged deadlines in this window.</p>)}
    {page?.next && <button className={button} disabled={busy}
      onClick={() => void run(() => load(windowDays,page.next ?? undefined))}>Load more deadlines</button>}
  </section>;
}
