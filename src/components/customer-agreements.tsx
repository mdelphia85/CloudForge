"use client";

import { useState, type FormEvent } from "react";

type Option = { id: string; name: string; code?: string };
type Agreement = {
  id: string; code: string; kind: string; title: string; status: string; version: number;
  current_revision: number; approved_revision: number | null; published_revision: number | null; contributed: boolean;
  effective_on: string | null; expires_on: string | null; renew_on: string | null;
};
type Revision = {
  title: string; revision: number; current_revision: number; version: number; effective_on: string; expires_on: string; renew_on: string | null;
  approved_revision: number | null;
  coverage: string; response_commitment: string; facility_ids: string[]; asset_ids: string[];
  equipment_coverage_locked: boolean; recorded_at: string;
  files: { id: string; file_name: string; bytes: number }[];
};
type Props = { customerId: string; facilities: Option[]; equipment: Option[]; isAdmin: boolean; editable: boolean };

const button = "rounded border border-teal-800 bg-white px-3 py-2 text-sm font-semibold text-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800 disabled:opacity-50";
const control = "mt-1 block w-full min-w-0 rounded border border-slate-500 bg-white p-2 text-sm";
const kinds = { contract: "Contract", service: "Service agreement", maintenance: "Maintenance agreement", warranty: "Warranty" };

function CoverageChoices({ label, name, options, selected }: { label: string; name: string; options: Option[]; selected?: string[] }) {
  const active = new Set(options.map(option => option.id));
  const removed = selected?.some(id => !active.has(id));
  if (!options.length && !removed) return null;
  return <fieldset className="min-w-0 space-y-1 rounded border border-slate-300 p-3">
    <legend className="px-1 font-medium">{label}</legend>
    {removed && <label className="flex items-start gap-2 text-sm text-slate-700">
      <input type="checkbox" className="mt-1" required />
      <span>Confirm removing previously covered records that are unavailable in this list.</span>
    </label>}
    {options.map(option => <label className="flex min-w-0 items-start gap-2 break-words" key={option.id}>
      <input type="checkbox" className="mt-1" name={name} value={option.id} defaultChecked={selected?.includes(option.id)} />
      <span className="min-w-0">{option.code ? `${option.code} · ` : ""}{option.name}</span>
    </label>)}
  </fieldset>;
}

export default function CustomerAgreements({ customerId, facilities, equipment, isAdmin, editable }: Props) {
  const [page, setPage] = useState<{ agreements: Agreement[]; next: string | null }>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ agreement: Agreement; detail: Revision }>();
  const [editor, setEditor] = useState<{ agreement?: Agreement; detail?: Revision }>();
  const [publishing, setPublishing] = useState<string>();
  const [publishFiles, setPublishFiles] = useState<Revision["files"]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const endpoint = `/api/customers/${customerId}/agreements`;

  async function request<T>(query = "", payload?: object): Promise<T> {
    const response = await fetch(endpoint + query, {
      cache: "no-store",
      ...(payload ? { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : {}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Unable to load customer agreements.");
    return result;
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Unable to complete the agreement request."); }
    finally { setBusy(false); }
  }

  async function load(after: string | null) {
    setPage(await request(after ? `?after=${encodeURIComponent(after)}` : ""));
    setCursor(after);
  }

  async function view(agreement: Agreement, revision: number) {
    const { detail } = await request<{ detail: Revision }>(`?agreement=${agreement.id}&revision=${revision}`);
    setEditor(undefined);
    setSelected({ agreement, detail });
  }

  function filesPath(agreement: Agreement, revision: number) {
    return `${endpoint}/${agreement.id}/revisions/${revision}/files`;
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || !file.size) {
      setMessage("");
      setError("Choose a non-empty agreement document.");
      return;
    }
    const { agreement, detail } = selected;
    void run(async () => {
      const response = await fetch(filesPath(agreement, detail.revision), {
        method: "POST", cache: "no-store", body: file,
        headers: { "x-file-name": encodeURIComponent(file.name), "x-agreement-version": String(detail.version) },
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error ?? "Unable to attach the agreement document.");
      }
      form.reset();
      await load(cursor);
      await view(agreement, detail.revision);
      setMessage("Agreement document attached.");
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const form = new FormData(event.currentTarget);
    const { agreement, detail } = editor;
    void run(async () => {
      await request("", {
        ...Object.fromEntries(form), action: agreement ? "revise" : "create", id: agreement?.id, version: detail?.version,
        facility_ids: form.getAll("facility_ids"), asset_ids: form.getAll("asset_ids"),
      });
      setEditor(undefined);
      setSelected(undefined);
      await load(agreement ? cursor : null);
      setMessage("Agreement draft saved.");
    });
  }

  function transition(agreement: Agreement, action: "approve" | "archive" | "withdraw") {
    const confirmation = action === "archive" ? "Archive this agreement and remove it from the customer portal?" :
      action === "withdraw" ? "Remove this agreement summary and its published documents from the customer portal?" : null;
    if (confirmation && !window.confirm(confirmation)) return;
    void run(async () => {
      await request("", { action, id: agreement.id, version: agreement.version });
      setSelected(undefined);
      setEditor(undefined);
      setPublishing(undefined);
      await load(cursor);
      setMessage({ approve: "Agreement revision approved.", archive: "Agreement archived.", withdraw: "Agreement withdrawn from the portal." }[action]);
    });
  }

  function publish(event: FormEvent<HTMLFormElement>, agreement: Agreement) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const summary = fields.get("summary");
    const attachment_ids = fields.getAll("attachment_ids");
    void run(async () => {
      await request("", { action: "publish", id: agreement.id, version: agreement.version,
        revision: agreement.approved_revision, summary, attachment_ids });
      setPublishing(undefined);
      setSelected(undefined);
      await load(cursor);
      setMessage("Agreement summary published to the customer portal.");
    });
  }

  function startPublication(agreement: Agreement) {
    void run(async () => {
      const { detail } = await request<{ detail: Revision }>(`?agreement=${agreement.id}&revision=${agreement.approved_revision}`);
      setPublishFiles(detail.files);
      setPublishing(agreement.id);
    });
  }

  function coverageNames(ids: string[], options: Option[]) {
    return ids.map(id => options.find(option => option.id === id)?.name ?? "Record unavailable").join(", ");
  }

  return <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm" aria-labelledby="customer-agreements-heading">
    <h3 className="font-semibold" id="customer-agreements-heading">Contracts and warranties</h3>
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy} onClick={() => void run(() => load(cursor))}>{page ? "Reload agreements" : "Load agreements"}</button>
      {editable && !editor && <button className={button} disabled={busy} onClick={() => { setSelected(undefined); setEditor({}); }}>New agreement</button>}
    </div>
    {busy && <p role="status" className="text-sm">Updating agreements…</p>}
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {editable && editor && <form className="space-y-3 text-sm" onSubmit={submit}>
      <h4 className="font-semibold">{editor.agreement ? "Create an agreement revision" : "Create a customer agreement"}</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        {!editor.agreement && <>
          <label>Agreement code<input className={control} name="code" minLength={2} maxLength={40} required /></label>
          <label>Agreement type<select className={control} name="kind">{Object.entries(kinds).map(([value,label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        </>}
        <label>Agreement title<input className={control} name="title" minLength={2} maxLength={160} required defaultValue={editor.detail?.title} /></label>
        <label>Effective date (UTC)<input className={control} name="effective_on" type="date" required defaultValue={editor.detail?.effective_on} /></label>
        <label>Expiry date (UTC)<input className={control} name="expires_on" type="date" required defaultValue={editor.detail?.expires_on} /></label>
        <label>Renewal date (UTC)<input className={control} name="renew_on" type="date" defaultValue={editor.detail?.renew_on ?? ""} /></label>
      </div>
      <label className="block">Coverage terms<textarea className={control} rows={3} name="coverage" maxLength={4000} required defaultValue={editor.detail?.coverage} /></label>
      <label className="block">Contractual response commitment<textarea className={control} rows={2} name="response_commitment" maxLength={1000} defaultValue={editor.detail?.response_commitment} /></label>
      <CoverageChoices label="Covered facilities" name="facility_ids" options={facilities} selected={editor.detail?.facility_ids} />
      <CoverageChoices label="Covered equipment" name="asset_ids" options={equipment} selected={editor.detail?.asset_ids} />
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy}>Save agreement draft</button>
        <button type="button" className={button} disabled={busy} onClick={() => setEditor(undefined)}>Cancel agreement draft</button>
      </div>
    </form>}
    {page && !page.agreements.length && <p className="text-sm text-slate-600">No agreements on this page.</p>}
    {page?.agreements.map(agreement => <article className="min-w-0 space-y-2 border-t border-slate-300 py-3" key={agreement.id}>
      <h4 className="break-words font-semibold">{agreement.code} · {agreement.title}</h4>
      <p className="text-sm">{kinds[agreement.kind as keyof typeof kinds]} · {agreement.status}</p>
      {agreement.approved_revision && <p className="text-sm">Approved revision {agreement.approved_revision} · {agreement.effective_on} through {agreement.expires_on}{agreement.renew_on && ` · Renewal ${agreement.renew_on}`}</p>}
      {agreement.published_revision && <p className="text-sm">Portal publication · Revision {agreement.published_revision}</p>}
      {agreement.approved_revision !== agreement.current_revision && agreement.approved_revision && agreement.status !== "archived" && <p className="text-sm">Revision {agreement.current_revision} awaits approval.</p>}
      {isAdmin && agreement.contributed && agreement.status !== "archived" && agreement.approved_revision !== agreement.current_revision &&
        <p className="text-sm">Another administrator must approve this revision because you contributed to it.</p>}
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => void run(() => view(agreement,agreement.current_revision))}>View latest agreement revision</button>
        {agreement.approved_revision && agreement.approved_revision !== agreement.current_revision && <button className={button} disabled={busy} onClick={() => void run(() => view(agreement,agreement.approved_revision!))}>View approved agreement</button>}
        {editable && isAdmin && agreement.status !== "archived" && agreement.approved_revision !== agreement.current_revision && !agreement.contributed && <button className={button} disabled={busy} onClick={() => transition(agreement,"approve")}>Approve agreement revision</button>}
        {editable && isAdmin && agreement.status !== "archived" && <button className={button} disabled={busy} onClick={() => transition(agreement,"archive")}>Archive agreement</button>}
        {editable && isAdmin && agreement.status !== "archived" && agreement.approved_revision && publishing !== agreement.id &&
          <button className={button} disabled={busy} onClick={() => startPublication(agreement)}>{agreement.published_revision ? "Replace portal summary" : "Share on customer portal"}</button>}
        {editable && isAdmin && agreement.published_revision &&
          <button className={button} disabled={busy} onClick={() => transition(agreement,"withdraw")}>Withdraw portal summary</button>}
      </div>
      {editable && isAdmin && publishing === agreement.id && agreement.approved_revision && agreement.status !== "archived" &&
        <form className="space-y-3 rounded border border-slate-300 p-3 text-sm" onSubmit={event => publish(event,agreement)}>
          <p>Share a customer-facing summary of approved revision {agreement.approved_revision}. Include only terms this customer may see.</p>
          <label className="block">Customer-facing summary<textarea name="summary" rows={4} className={control} minLength={2} maxLength={2000} required /></label>
          {publishFiles.length > 0 && <fieldset className="min-w-0 space-y-2">
            <legend className="font-semibold">Documents to share with this customer</legend>
            {publishFiles.map(file => <label key={file.id} className="flex items-start gap-2 break-words">
              <input name="attachment_ids" value={file.id} type="checkbox" className="mt-1" />
              <span className="min-w-0">{file.file_name}</span>
            </label>)}
          </fieldset>}
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy}>Publish agreement summary</button>
            <button className={button} type="button" disabled={busy} onClick={() => setPublishing(undefined)}>Cancel publication</button>
          </div>
        </form>}
    </article>)}
    {page && <div className="flex flex-wrap gap-2">
      {cursor && <button className={button} disabled={busy} onClick={() => void run(() => load(null))}>First agreement page</button>}
      {page.next && <button className={button} disabled={busy} onClick={() => void run(() => load(page.next))}>Next agreement page</button>}
    </div>}
    {selected && <article className="space-y-2 border-t border-slate-300 py-3 text-sm">
      <h4 className="break-words font-semibold">{selected.detail.title} · Revision {selected.detail.revision}</h4>
      <p>Recorded <time dateTime={selected.detail.recorded_at}>{new Date(selected.detail.recorded_at).toLocaleDateString()}</time></p>
      <p>{selected.detail.effective_on} through {selected.detail.expires_on}{selected.detail.renew_on && ` · Renewal ${selected.detail.renew_on}`}</p>
      <p className="whitespace-pre-wrap break-words">{selected.detail.coverage}</p>
      {selected.detail.response_commitment && <p className="whitespace-pre-wrap break-words">Contractual response: {selected.detail.response_commitment}</p>}
      {!!selected.detail.facility_ids.length && <p className="break-words">Facilities: {coverageNames(selected.detail.facility_ids,facilities)}</p>}
      {!!selected.detail.asset_ids.length && <p className="break-words">Equipment: {coverageNames(selected.detail.asset_ids,equipment)}</p>}
      {selected.detail.equipment_coverage_locked && <p>Equipment coverage requires the Equipment entitlement.</p>}
      <section aria-label="Agreement documents" className="space-y-2">
        <h5 className="font-semibold">Agreement documents</h5>
        {selected.detail.files.length ? <ul className="space-y-1">
          {selected.detail.files.map(file => <li key={file.id} className="break-words">
            <a className="text-teal-900 underline" href={filesPath(selected.agreement, selected.detail.revision) + "/" + file.id}>
              {file.file_name}
            </a> · {file.bytes.toLocaleString()} bytes
          </li>)}
        </ul> : <p>No documents attached to this revision.</p>}
        {editable && selected.agreement.status !== "archived" && selected.detail.revision === selected.detail.current_revision &&
          selected.detail.approved_revision !== selected.detail.revision && <form className="space-y-2" onSubmit={upload}>
            <label className="block">Attach an agreement document
              <input className={control} type="file" name="file" required />
            </label>
            <button className={button} disabled={busy}>Upload agreement document</button>
          </form>}
      </section>
      <div className="flex flex-wrap gap-2">
        {selected.detail.revision > 1 && <button className={button} disabled={busy} onClick={() => void run(() => view(selected.agreement,selected.detail.revision - 1))}>Previous agreement revision</button>}
        {selected.detail.revision < selected.detail.current_revision && <button className={button} disabled={busy} onClick={() => void run(() => view(selected.agreement,selected.detail.revision + 1))}>Next agreement revision</button>}
        {editable && !editor && selected.agreement.status !== "archived" && selected.detail.revision === selected.detail.current_revision && !selected.detail.equipment_coverage_locked &&
          <button className={button} disabled={busy} onClick={() => setEditor(selected)}>Revise agreement</button>}
        <button className={button} disabled={busy} onClick={() => setSelected(undefined)}>Close agreement details</button>
      </div>
    </article>}
  </section>;
}
