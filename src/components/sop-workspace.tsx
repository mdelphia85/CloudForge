"use client";

import Link from "next/link";
import CloudForgeBrand from "@/components/cloudforge-brand";
import { useEffect, useState, type FormEvent } from "react";

type Step = { instruction: string; check: string };
type Option = { id: string; name: string; code?: string; asset_tag?: string };
type Suggestion = { source: { id: string; identifier: string; revision: number }; suggestions: (Step & { number: number })[] };
type Procedure = { identifier: string; revision_id: string; revision: number; title: string; status: string; is_template: boolean;
  step_number?: number | null; instruction?: string | null };
type Revision = {
  id: string; identifier: string; revision: number; edit_version: number; title: string; status: string;
  category: string; department: string; asset_id: string | null; project_id: string | null;
  maintenance_order_id: string | null; production_job_id: string | null; engineering_document_id: string | null; service_job_id: string | null;
  content: { details: Record<string, string>; steps: Step[] }; change_summary: string; is_template: boolean; effective_date: string | null;
};
type Detail = {
  revision: Revision; files: {id: string; file_name: string; bytes: number}[];
  history: {id: string; revision: number; status: string; change_summary: string}[];
  approvals: {action: string; actor_user_id: string; actor_name?: string; created_at: string; details: { note?: string }}[]; acknowledged: boolean;
  canEdit: boolean; canApprove: boolean;
};
const fields = [
  ["process","Process"], ["responsible","Responsible personnel"], ["qualifications","Required qualifications"],
  ["tools","Required tools"], ["materials","Required materials"], ["ppe","Required PPE"],
  ["precautions","Safety precautions"], ["prerequisites","Prerequisites"],
];
const relatedFields = [
  ["maintenanceOrderId", "Maintenance work order", "maintenance_order_id"],
  ["productionJobId", "Production job", "production_job_id"],
  ["engineeringDocumentId", "Engineering document", "engineering_document_id"],
  ["serviceJobId", "Field service job", "service_job_id"],
] as const;
type Listing = {
  procedures: Procedure[]; equipment: Option[]; projects: Option[]; role: string; aiAvailable: boolean;
  operationalContext?: string;
  manuals?: { title: string; revision_id: string; revision: number; file_name: string }[];
  relatedOptions: Partial<Record<typeof relatedFields[number][0], Option[]>>;
  assistanceSources: { id: string; identifier: string; title: string; revision: number }[];
};
const control = "mt-1 w-full rounded border border-slate-400 bg-white p-2 text-sm";
const button = "rounded border border-teal-800 bg-white px-3 py-2 font-semibold text-teal-900 disabled:opacity-50";
const panel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "The request failed.");
  return data;
}
function json(method: string, body: object): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}
function withQuery(path: string, scope: string, extra?: Record<string, string>) {
  const query = new URLSearchParams(scope);
  if (extra) for (const [key, value] of Object.entries(extra)) query.set(key, value);
  return query.size ? path + "?" + query : path;
}

export default function SopWorkspace() {
  const [listing, setListing] = useState<Listing>();
  const [detail, setDetail] = useState<Detail>();
  const [selected, setSelected] = useState("");
  const [comparison, setComparison] = useState<Revision>();
  const [suggestions, setSuggestions] = useState<Suggestion>();
  const [form, setForm] = useState<{ revision?: Revision; template?: Revision }>();
  const [steps, setSteps] = useState<Step[]>([]);
  const [filters, setFilters] = useState("");
  const [assetFilter, setAssetFilter] = useState("");
  const [scope, setScope] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const operational = Boolean(listing?.operationalContext);
  const editor = !operational && (listing?.role === "admin" || listing?.role === "operator");
  const adminReview = !operational && listing?.role === "admin";

  useEffect(() => {
    const route = new URLSearchParams(location.search);
    const equipment = route.get("equipment") ?? "";
    const revision = route.get("revision");
    const query = new URLSearchParams();
    for (const key of ["recordKind", "recordId"]) {
      const value = route.get(key);
      if (value !== null) query.set(key, value);
    }
    const context = query.toString();
    if (equipment) query.set("equipment", equipment);
    let active = true;
    void request<NonNullable<typeof listing>>("/api/sop?" + query).then(async result => {
      const detail = revision ? await request<Detail>(withQuery("/api/sop/" + encodeURIComponent(revision), context)).catch(error => {
        if (active) setError(error instanceof Error ? error.message : "Unable to open the procedure.");
        return undefined;
      }) : undefined;
      if (!active) return;
      setListing(result);
      setScope(context);
      setAssetFilter(equipment);
      if (detail) {
        setSelected(detail.revision.id);
        setDetail(detail);
      }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);

  async function loadList(query = filters, equipment = assetFilter) {
    const parameters = new URLSearchParams(query);
    if (equipment) parameters.set("equipment", equipment);
    setListing(await request<Listing>(withQuery("/api/sop", scope, Object.fromEntries(parameters))));
  }
  async function open(id: string) {
    setSelected(id);
    setDetail(undefined);
    setComparison(undefined);
    setForm(undefined);
    setReviewNote("");
    setDetail(await request<Detail>(withQuery("/api/sop/" + id, scope)));
  }
  async function run(work: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : "The request failed."); }
    finally { setBusy(false); }
  }
  function edit(revision?: Revision, template?: Revision) {
    setForm({ revision, template });
    setSuggestions(undefined);
    setSteps((revision ?? template)?.content.steps.map(step => ({ ...step })) ?? []);
  }
  function moveStep(index: number, to: number) {
    setSteps(current => {
      const next = current.slice();
      const [step] = next.splice(index, 1);
      next.splice(to, 0, step);
      return next;
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { ...Object.fromEntries(data), steps, isTemplate: data.has("isTemplate") };
    void run(async () => {
      const revision = form?.revision;
      const result = revision
        ? await request<{ revisionId: string }>("/api/sop/" + revision.id, json("PATCH", { ...body, action: "save", editVersion: revision.edit_version }))
        : await request<{ revisionId: string }>("/api/sop", json("POST", body));
      await loadList(); await open(result.revisionId); setNotice("Draft saved.");
    });
  }
  function action(name: string) {
    const revision = detail?.revision;
    if (!revision) return;
    void run(async () => {
      const result = await request<{ revisionId: string }>(withQuery("/api/sop/" + revision.id, scope),
        json("PATCH", { action: name, editVersion: revision.edit_version, note: reviewNote }));
      await loadList(); await open(result.revisionId); setNotice("Procedure updated.");
    });
  }
  function attach(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    const revision = detail?.revision;
    if (!(file instanceof File) || !file.size || !revision) return;
    void run(async () => {
      await request("/api/sop/" + revision.id + "/files", {
        method: "POST", body: file, headers: {
          "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-Edit-Version": String(revision.edit_version),
        },
      });
      await open(revision.id); setNotice("Attachment saved.");
    });
  }

  const revision = detail?.revision;
  const seed = form?.revision ?? form?.template;
  return <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-900">
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <CloudForgeBrand />
          <h1 className="mt-1 text-2xl font-bold">{operational ? "Published procedures" : "SOP Builder"}</h1>
          {listing?.operationalContext && <p className="text-sm">{listing.operationalContext}</p>}
        </div>
        <nav aria-label="Operations" className="flex flex-wrap gap-4 text-sm underline">
          <Link href="/">Inventory</Link><Link href="/operations/plc-monitoring">PLC Live Monitoring</Link><Link href="/operations/diagnostics">Remote Diagnostics</Link>
        </nav>
      </header>
      {error && <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-red-900">{error}</p>}
      {notice && <p role="status" className="rounded bg-teal-50 p-3 text-teal-900">{notice}</p>}
      {listing && <section className={panel} aria-label="Procedures">
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const next = new URLSearchParams({ q: String(data.get("q")), category: String(data.get("category")) }).toString();
          void run(async () => { setFilters(next); await loadList(next); });
        }}>
          <label>{listing.manuals ? "Search procedures and manuals" : "Search procedures"} <input name="q" maxLength={160} className={control}/></label>
          <label>Category <input name="category" maxLength={80} className={control}/></label>
          <button className={button} disabled={busy}>Search</button>
          {editor && <button className={button} type="button" onClick={() => edit()} disabled={busy}>New procedure</button>}
        </form>
        {assetFilter && <button className={button + " mt-3"} type="button" onClick={() => void run(async () => { await loadList(filters, ""); setAssetFilter(""); })}>Show procedures for all equipment</button>}
        <ul className="mt-4 divide-y divide-slate-200">{listing.procedures.map(item =>
          <li key={item.revision_id} className="flex flex-wrap items-center gap-2 py-2">
            <button className="min-w-0 text-left font-semibold text-teal-900 underline [overflow-wrap:anywhere]" type="button" aria-current={item.revision_id === selected ? "true" : undefined}
              onClick={() => void run(() => open(item.revision_id))} disabled={busy}>{item.identifier} — {item.title}</button>
            <span className="text-sm">Revision {item.revision} · {item.status}{item.is_template && " · Template"}</span>
            {item.step_number && item.instruction && <blockquote className="w-full border-l-2 border-slate-300 pl-3 text-sm [overflow-wrap:anywhere]">
              <span className="font-semibold">Step {item.step_number}. </span>{item.instruction}
            </blockquote>}
          </li>)}</ul>
        {listing.procedures.length === 0 && <p className="mt-4 text-sm text-slate-600">No matching procedures.</p>}
        {listing.manuals && <section className="mt-6 border-t border-slate-200 pt-4" aria-label="Approved equipment manuals">
          <h2 className="font-semibold">Approved equipment manuals</h2>
          {listing.manuals.length === 0 ? <p className="mt-2 text-sm text-slate-600">No matching approved manuals.</p> :
            <ul className="mt-2 space-y-2 text-sm">{listing.manuals.map(manual => <li key={manual.revision_id} className="[overflow-wrap:anywhere]">
              <a className="font-semibold text-teal-900 underline" href={`/api/engineering/revisions/${manual.revision_id}`}>
                {manual.title} · Revision {manual.revision}
              </a> <span className="text-slate-600">{manual.file_name}</span>
            </li>)}</ul>}
        </section>}
      </section>}
      {form && <section className={panel}>
        <h2 className="text-lg font-bold">{form.revision ? "Edit draft" : "New procedure"}</h2>
        {!!listing?.assistanceSources.length && <form className="my-4 space-y-2 rounded border border-slate-300 p-3" onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void run(async () => {
            setSuggestions(await request<Suggestion>("/api/sop/assist", json("POST", { sourceId: data.get("sourceId"), goal: data.get("goal") })));
          });
        }}>
          <h3 className="font-semibold">Suggest steps from a published procedure</h3>
          <label className="block">Source revision <select name="sourceId" required className={control}>
            {listing.assistanceSources.map(source => <option key={source.id} value={source.id}>{source.identifier} · {source.title} · Revision {source.revision}</option>)}
          </select></label>
          <label className="block">Draft goal <input required name="goal" maxLength={500} className={control}/></label>
          <p className="text-sm">The configured provider receives the selected published procedure and draft goal. Review every suggestion before adding it.</p>
          <button className={button} disabled={busy}>Suggest steps</button>
        </form>}
        {suggestions && <div className="rounded border border-slate-300 p-3">
          <p className="font-semibold">Suggested excerpts from <a className="text-teal-900 underline" href={"/api/sop/" + suggestions.source.id + "?export=true"}>
            {suggestions.source.identifier} · Revision {suggestions.source.revision}</a></p>
          <ul className="space-y-2">{suggestions.suggestions.map(step => <li key={step.number} className="break-words">
            <span>Source step {step.number}: {step.instruction}</span>{" "}
            {steps.length < 50 && <button type="button" className={button} onClick={() => setSteps(current => [...current, { instruction: step.instruction, check: step.check }])}>Add source step {step.number}</button>}
          </li>)}</ul>
        </div>}
        <form onSubmit={submit} className="mt-4 space-y-4" key={seed?.id ?? "new"}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {!form.revision && <label>Procedure identifier <input required minLength={2} maxLength={60} name="identifier" className={control}/></label>}
            <label>Title <input required minLength={2} maxLength={160} name="title" defaultValue={seed?.title} className={control}/></label>
            <label>Category <input name="category" maxLength={80} defaultValue={seed?.category} className={control}/></label>
            <label>Department <input name="department" maxLength={80} defaultValue={seed?.department} className={control}/></label>
            <label>Equipment <select name="assetId" defaultValue={seed?.asset_id ?? ""} className={control}><option value="">None</option>
              {listing?.equipment.map(option => <option value={option.id} key={option.id}>{option.asset_tag} · {option.name}</option>)}</select></label>
            <label>Project <select name="projectId" defaultValue={seed?.project_id ?? ""} className={control}><option value="">None</option>
              {listing?.projects.map(option => <option value={option.id} key={option.id}>{option.code} · {option.name}</option>)}</select></label>
            {relatedFields.map(([name, label, column]) => {
              const options = listing?.relatedOptions[name];
              const existing = seed?.[column];
              if (!options) return existing && <input key={name} name={name} type="hidden" value={existing}/>;
              return <label key={name}>{label}<select name={name} defaultValue={existing ?? ""} className={control}>
                <option value="">None</option>
                {existing && !options.some(option => option.id === existing) && <option value={existing}>Existing association</option>}
                {options.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
              </select></label>;
            })}
            <label>Effective date <input type="date" name="effectiveDate" defaultValue={seed?.effective_date ?? ""} className={control}/></label>
            <label>Change summary <input name="changeSummary" maxLength={1800} defaultValue={form.revision?.change_summary} className={control}/></label>
            {fields.map(([key, name]) => <label key={key}>{name}<textarea name={key} rows={2} maxLength={1600} className={control} defaultValue={seed?.content.details[key]}/></label>)}
          </div>
          <label className="flex items-center gap-2"><input name="isTemplate" type="checkbox" defaultChecked={form.revision?.is_template}/> Save as reusable template</label>
          <fieldset className="space-y-3">
            <legend className="font-bold">Procedure steps</legend>
            {steps.map((step, index) => <div key={index} className="rounded border border-slate-300 p-3">
              <label>Step {index + 1} instruction <textarea required rows={3} value={step.instruction} maxLength={1500} className={control}
                onChange={event => setSteps(current => current.map((entry, i) => i === index ? {...entry, instruction: event.target.value} : entry))}/></label>
              <label>Checklist item <input value={step.check} maxLength={400} className={control}
                onChange={event => setSteps(current => current.map((entry, i) => i === index ? {...entry, check: event.target.value} : entry))}/></label>
              <div className="mt-2 flex flex-wrap gap-2">
                {index > 0 && <button type="button" className={button} onClick={() => moveStep(index, index-1)}>Move step {index+1} up</button>}
                {index+1 < steps.length && <button type="button" className={button} onClick={() => moveStep(index, index+1)}>Move step {index+1} down</button>}
                <button type="button" className={button} onClick={() => setSteps(current => current.filter((_, i) => i !== index))}>Remove step {index+1}</button>
              </div>
            </div>)}
            {steps.length < 50 && <button type="button" className={button} onClick={() => setSteps(current => [...current,{instruction:"",check:""}])}>Add step</button>}
          </fieldset>
          <div className="flex flex-wrap gap-3"><button className={button} disabled={busy}>Save draft</button>
            <button type="button" className={button} onClick={() => setForm(undefined)} disabled={busy}>Cancel editing</button></div>
        </form>
      </section>}
      {revision && detail && !form && <section className={panel}>
        <h2 className="break-words text-lg font-bold">{revision.identifier} — {revision.title}</h2>
        <p>Revision {revision.revision} · {revision.status}{revision.effective_date && ` · Effective ${revision.effective_date}`}</p>
        <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {fields.filter(([key]) => revision.content.details[key]).map(([key,label]) =>
            <div key={key}><dt className="font-semibold">{label}</dt><dd className="whitespace-pre-wrap break-words">{revision.content.details[key]}</dd></div>)}
        </dl>
        <ol className="my-4 list-decimal space-y-2 pl-6">{revision.content.steps.map((step, i)=>
          <li key={i} className="whitespace-pre-wrap break-words">{step.instruction}{step.check && <p className="text-sm font-semibold">Check: {step.check}</p>}</li>)}</ol>
        <h3 className="font-semibold">Supporting files</h3>
        <ul>{detail.files.map(file => <li className="break-all" key={file.id}><a className="text-teal-900 underline" href={withQuery("/api/sop/files/" + file.id, scope)}>{file.file_name}</a></li>)}</ul>
        {detail.canEdit && <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={attach}>
          <label>Supporting file <input type="file" name="file" required className={control}/></label><button className={button} disabled={busy}>Upload attachment</button></form>}
        <div className="mt-4 flex flex-wrap gap-3">
          <a className={button} href={withQuery("/api/sop/" + revision.id, scope, { export: "true" })}>Export procedure</a>
          {detail.canEdit && <button className={button} onClick={() => edit(revision)} disabled={busy}>Edit draft</button>}
          {detail.canEdit && revision.content.steps.length > 0 && <button className={button} onClick={() => action("submit")} disabled={busy}>Submit for review</button>}
          {detail.canApprove && <button className={button} onClick={() => action("approve")} disabled={busy}>Approve revision</button>}
          {adminReview && revision.status === "review" && <button className={button} onClick={() => action("reject")} disabled={busy}>Reject revision</button>}
          {adminReview && revision.status === "approved" && <button className={button} onClick={() => action("publish")} disabled={busy}>Publish revision</button>}
          {adminReview && revision.status === "published" && <button className={button} onClick={() => action("archive")} disabled={busy}>Archive revision</button>}
          {operational && listing?.role === "admin" && <a className={button} href={withQuery("/operations/sop", "", { revision: revision.id })}>Manage revision in SOP Builder</a>}
          {editor && !["draft","review","approved"].includes(revision.status) && <button className={button} onClick={() => action("revise")} disabled={busy}>Start new revision</button>}
          {editor && revision.is_template && <button className={button} onClick={() => edit(undefined, revision)} disabled={busy}>Use template</button>}
          {revision.status === "published" && !detail.acknowledged && <button className={button} onClick={() => action("acknowledge")} disabled={busy}>Acknowledge procedure</button>}
          {detail.acknowledged && <span>Acknowledged</span>}
        </div>
        {adminReview && ["review", "approved", "published"].includes(revision.status) &&
          <label className="mt-4 block">Review or publication note <textarea value={reviewNote} maxLength={1200} onChange={event => setReviewNote(event.target.value)} className={control}/></label>}
        {detail.history.length > 0 && <section className="mt-5 space-y-2">
          <h3 className="font-semibold">Revision history</h3>
          <ul>{detail.history.map(item => <li key={item.id} className="flex flex-wrap gap-3 py-1">
            <button className="text-teal-900 underline" onClick={() => void run(() => open(item.id))} disabled={busy}>Revision {item.revision} · {item.status}</button>
            <span className="break-words">{item.change_summary}</span>
            {item.id !== revision.id && <button className="text-teal-900 underline" disabled={busy} onClick={() => void run(async () => {
              setComparison((await request<Detail>("/api/sop/" + item.id)).revision);
            })}>Compare revision {item.revision}</button>}</li>)}</ul>
          {comparison && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" aria-label="Revision comparison">
            {[revision, comparison].map(item => <section key={item.id} className="rounded border p-3">
              <h4 className="font-semibold">Revision {item.revision} — {item.title}</h4>
              <ol className="list-decimal pl-4">{item.content.steps.map((step,i) => <li key={i} className="whitespace-pre-wrap break-words">{step.instruction}{step.check && <p>Check: {step.check}</p>}</li>)}</ol>
            </section>)}
          </div>}
        </section>}
        {detail.approvals.length > 0 && <section className="mt-5"><h3 className="font-semibold">Audit history</h3>
          <ul>{detail.approvals.map((item,index) => <li key={index} className="break-words py-1 text-sm">{item.action} · {item.actor_name ?? item.actor_user_id} · {new Date(item.created_at).toLocaleString()}{item.details.note && ` · ${item.details.note}`}</li>)}</ul>
        </section>}
      </section>}
    </div>
  </main>;
}
