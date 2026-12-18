"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import CloudForgeBrand from "@/components/cloudforge-brand";
import { formatDisplayLabel } from "@/lib/display-label";
import type { OperationalAnswer, OperationalReportExample } from "@/lib/operational-questions";

const endpoint = "/api/operations/analytics/questions";

function ReportChart({answer}:{answer:OperationalAnswer}) {
  const maximum = answer.counts.reduce((max, row) => BigInt(row.count)>max ? BigInt(row.count) : max, BigInt(1));
  const total = answer.counts.reduce((sum, row) => sum+BigInt(row.count),BigInt(0));
  return <section aria-labelledby="report-title" className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
    <div>
      <h2 id="report-title" className="text-lg font-semibold">{answer.title}</h2>
      <p className="mt-1 text-sm text-slate-700">{answer.definition}</p>
    </div>
    {answer.counts.length ? <>
      <p className="text-sm font-semibold">Total {total.toLocaleString()}</p>
      <table className="operational-report-table w-full text-left text-sm">
        <thead><tr className="border-b border-slate-200">
          <th scope="col" className="pb-2">Category</th><th scope="col" className="pb-2 text-right">Count</th>
        </tr></thead>
        <tbody>{answer.counts.map(row=><tr key={row.category} className="border-b border-slate-100">
          <th scope="row" className="max-w-xs break-words py-3 pr-4 font-medium">
            {formatDisplayLabel(row.category)}
            <div aria-hidden="true" className="mt-2 h-2 rounded bg-slate-100">
              <div className="h-full rounded bg-teal-700" style={{width:`${Number(BigInt(row.count)*BigInt(1000)/maximum)/10}%`}}/>
            </div>
          </th>
          <td className="py-3 text-right tabular-nums">{BigInt(row.count).toLocaleString()}</td>
        </tr>)}</tbody>
      </table>
    </> : <p className="text-sm text-slate-700">No records match this report.</p>}
    <p className="text-sm text-slate-700">
      Generated <time dateTime={answer.asOf}>{new Date(answer.asOf).toLocaleString()}</time>
      {" · "}<Link href={answer.source.path} className="font-semibold text-teal-800 underline">View source in {answer.source.label}</Link>
    </p>
  </section>;
}

export default function OperationalQuestions() {
  const [access,setAccess] = useState<number>();
  const [examples,setExamples] = useState<OperationalReportExample[]>([]);
  const [question,setQuestion] = useState("");
  const [answer,setAnswer] = useState<OperationalAnswer|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [reload,setReload] = useState(0);
  useEffect(()=>{
    const controller = new AbortController();
    void fetch(endpoint,{cache:"no-store",signal:controller.signal}).then(async response=>{
      const result = await response.json();
      if (controller.signal.aborted) return;
      setAccess(response.status);
      setExamples(response.ok ? result.questions : []);
      setError(response.ok ? "" : result.error ?? "The operational reports could not be loaded.");
    }).catch(()=>{
      if (!controller.signal.aborted) {
        setAccess(503);
        setError("The operational reports could not be loaded.");
      }
    });
    return ()=>controller.abort();
  },[reload]);

  async function runQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setAnswer(null);
    try {
      const response = await fetch(endpoint,{method:"POST",cache:"no-store",signal:AbortSignal.timeout(10_000),
        headers:{"Content-Type":"application/json"},body:JSON.stringify({question})});
      const result = await response.json();
      if (response.ok) setAnswer(result);
      else setError(result.error ?? "The report could not be generated.");
    } catch {
      setError("The report could not be generated. Retry shortly.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="min-h-screen bg-slate-100 text-slate-800">
    <header className="bg-slate-900 text-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 p-5">
        <CloudForgeBrand/>
        <Link href="/operations" className="rounded-md border border-slate-400 px-3 py-2 text-sm">Back to Operations</Link>
      </div>
    </header>
    <div className="mx-auto max-w-5xl space-y-5 p-4 lg:p-8">
      <h1 className="text-2xl font-bold">Operational reports</h1>
      {access===undefined && <p role="status">Loading report access…</p>}
      {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-900">{error}</p>}
      {access===401 && <Link href="/" className="font-semibold text-teal-800 underline">Sign in to CloudForge</Link>}
      {access!==undefined && access>=500 && <button type="button" onClick={()=>setReload(value=>value+1)}
        className="rounded-md border border-slate-400 bg-white px-4 py-2 font-semibold">Retry loading reports</button>}
      {access===200 && !examples.length && <p>The installed license has no modules that support operational questions.</p>}
      {access===200 && examples.length>0 && <section aria-labelledby="ask-question" className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
        <h2 id="ask-question" className="text-lg font-semibold">Ask about operational records</h2>
        <form onSubmit={event=>void runQuestion(event)} className="space-y-3">
          <label className="block text-sm font-medium" htmlFor="operations-question">Operational question</label>
          <input id="operations-question" className="w-full rounded-md border border-slate-500 px-3 py-2"
            required maxLength={240} disabled={busy} value={question} onChange={event=>setQuestion(event.target.value)}/>
          <button disabled={busy} className="rounded-md bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
            Run report
          </button>
        </form>
        <p className="text-sm text-slate-700">Choose an example to fill in the question.</p>
        <ul className="flex flex-wrap gap-2">{examples.map(example=><li key={example.id}>
          <button type="button" disabled={busy} onClick={()=>setQuestion(example.example)}
            className="rounded-md border border-slate-400 px-3 py-2 text-left text-sm text-teal-900 hover:bg-teal-50">
            {example.example}
          </button>
        </li>)}</ul>
      </section>}
      {busy && <p role="status">Generating report…</p>}
      {answer && <ReportChart answer={answer}/>}
    </div>
  </main>;
}
