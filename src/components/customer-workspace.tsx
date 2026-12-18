"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import CustomerQuotes, { type CustomerQuote } from "@/components/customer-quotes";
import CloudForgeBrand from "@/components/cloudforge-brand";
import CustomerAgreements from "@/components/customer-agreements";
import CustomerAgreementDeadlines from "@/components/customer-agreement-deadlines";
import { customerImportMaximumBytes, customerImportMaximumRows, customerTransferColumns } from "@/lib/customer-transfer";

type Option = { id: string; code?: string; name: string };
type RecordData = { id: string; version: number; [key: string]: string | number | null };
type Customer = RecordData & { code: string; company_name: string; status: string };
type OperationalRecord = Option & { title?: string; status: string; equipment?: string };
type CustomerDetail = {
  customer: Customer;
  members: Option[];
  facilities: (RecordData & Option)[];
  contacts: (RecordData & Option)[];
  opportunities: (RecordData & { title: string })[];
  quotes: CustomerQuote[];
  portalAccounts: { user_id: string; email: string; display_name: string; revoked_at: string | null }[];
  actorId: string;
  activities: { id: string; kind: string; summary: string; occurred_at: string }[];
  history: { action: string; occurred_at: string }[];
  projects: OperationalRecord[];
  equipment: OperationalRecord[];
  maintenance: OperationalRecord[];
  service: OperationalRecord[];
  unlinkedProjects: Option[];
  unlinkedEquipment: Option[];
  canLinkProjects: boolean;
  canLinkEquipment: boolean;
  canCreateQuoteService: boolean;
};
type List = { customers: Customer[]; next: string | null; canEdit: boolean; isAdmin: boolean };
type ImportResult = { newCustomers: number; existingCustomers: number };
type Kind = "update" | "facility" | "contact" | "opportunity" | "activity";
type Field = { name: string; label: string; required?: boolean; type?: string; choices?: string[]; options?: Option[]; maxLength?: number; initial?: string };

const statuses = ["prospective", "active", "inactive"];
const stages = ["lead", "contact", "qualified", "discovery", "demonstration", "proposal", "negotiation", "won", "lost"];
const activities = ["note", "meeting", "call", "email", "inquiry", "service_request", "follow_up"];
const editorLabels = { update: "customer", facility: "facility", contact: "contact", opportunity: "opportunity", activity: "activity" };
const panel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";
const control = "mt-1 w-full rounded border border-slate-500 bg-white p-2 text-sm";
const button = "rounded border border-teal-800 bg-white px-3 py-2 text-sm font-semibold text-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800 disabled:opacity-50";

function label(value: string) {
  return value.replaceAll("_", " ");
}

async function request<T>(path: string, method = "GET", data?: object): Promise<T> {
  const response = await fetch(path, {
    method, cache: "no-store",
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Unable to complete the customer request.");
  return result;
}

function fields(kind: Kind, detail: CustomerDetail | undefined, existing: boolean): Field[] {
  const key: Field = { name: "code", label: "Record code", required: true, maxLength: 40 };
  const members = detail?.members ?? [];
  const facilities = detail?.facilities.filter(record => !record.archived_at) ?? [];
  switch (kind) {
    case "update": return [
      ...(!existing ? [key] : []),
      { name: "company_name", label: "Company name", required: true, maxLength: 160 },
      { name: "legal_name", label: "Legal name", maxLength: 160 },
      { name: "trading_name", label: "Trading name", maxLength: 160 },
      { name: "classification", label: "Classification", maxLength: 80 },
      { name: "industry", label: "Industry", maxLength: 120 },
      { name: "website", label: "Website", type: "url", maxLength: 400 },
      { name: "status", label: "Status", choices: statuses },
      ...(existing ? [{ name: "owner_user_id", label: "Account owner", options: members }] : []),
      { name: "notes", label: "Account notes", type: "textarea", maxLength: 3000 },
    ];
    case "facility": return [
      ...(!existing ? [key] : []),
      { name: "name", label: "Facility name", required: true, maxLength: 160 },
      { name: "address_kind", label: "Address type", choices: ["service", "billing", "shipping"] },
      { name: "street", label: "Street address", maxLength: 300 },
      { name: "city", label: "City", maxLength: 120 },
      { name: "region", label: "State or region", maxLength: 120 },
      { name: "postal_code", label: "Postal code", maxLength: 25 },
      { name: "country", label: "Country", maxLength: 100 },
      { name: "operating_hours", label: "Operating hours", maxLength: 300 },
      { name: "access_requirements", label: "Site access requirements", type: "textarea", maxLength: 1800 },
      { name: "safety_requirements", label: "Site safety requirements", type: "textarea", maxLength: 1800 },
    ];
    case "contact": return [
      { name: "name", label: "Contact name", required: true, maxLength: 160 },
      { name: "facility_id", label: "Facility", options: facilities },
      { name: "job_title", label: "Job title", maxLength: 120 },
      { name: "contact_role", label: "Contact role", choices: ["general", "primary", "technical", "purchasing", "billing"] },
      { name: "email", label: "Email", type: "email", maxLength: 254 },
      { name: "phone", label: "Telephone", type: "tel", maxLength: 60 },
      { name: "preferences", label: "Communication preferences", maxLength: 500 },
    ];
    case "opportunity": return [
      { name: "title", label: "Opportunity title", required: true, maxLength: 200 },
      { name: "stage", label: "Sales stage", choices: stages },
      { name: "estimated_value", label: "Estimated value", maxLength: 15 },
      { name: "currency", label: "Currency code", required: true, maxLength: 3 },
      { name: "expected_close", label: "Expected close", type: "date" },
      { name: "follow_up", label: "Follow-up date", type: "date" },
      { name: "assigned_to", label: "Sales representative", options: members },
      { name: "loss_reason", label: "Loss reason (required for lost opportunities)", maxLength: 500 },
    ];
    case "activity": return [
      { name: "kind", label: "Activity type", choices: activities },
      { name: "contact_id", label: "Contact", options: detail?.contacts.filter(record => !record.archived_at) ?? [] },
      { name: "opportunity_id", label: "Opportunity", options: detail?.opportunities.map(record => ({ id: record.id, name: record.title })) ?? [] },
      { name: "summary", label: "Activity summary", type: "textarea", required: true, maxLength: 2000 },
    ];
  }
}

function EditorField({ field, record }: { field: Field; record?: RecordData }) {
  const initial = String(record?.[field.name] ?? field.initial ?? "");
  const id = "crm-field-" + field.name;
  return <div className="min-w-0 text-sm font-medium"><label htmlFor={id}>{field.label}</label>
    {field.choices ? <select id={id} className={control} name={field.name} defaultValue={initial || field.choices[0]}>
      {field.choices.map(choice => <option key={choice} value={choice}>{label(choice)}</option>)}
    </select> : field.options ? <select id={id} className={control} name={field.name} defaultValue={initial}>
      <option value="">None</option>
      {initial && !field.options.some(option => option.id === initial) && <option value={initial}>Current selection (unavailable)</option>}
      {field.options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
    </select> : field.type === "textarea" ?
      <textarea id={id} className={control} name={field.name} required={field.required} maxLength={field.maxLength} defaultValue={initial} rows={3} /> :
      <input id={id} className={control} name={field.name} type={field.type ?? "text"} required={field.required} maxLength={field.maxLength} defaultValue={field.type === "date" ? initial.slice(0, 10) : initial} />}
  </div>;
}

function operationalHistory(title: string, records: OperationalRecord[], href: string) {
  return <section className={panel}>
    <h3 className="font-semibold"><Link className="text-teal-900 underline" href={href}>{title}</Link></h3>
    {records.length ? <ul className="mt-2 space-y-2 text-sm">{records.map(record => <li key={record.id} className="break-words">
      {[record.code, record.name ?? record.title, record.equipment, label(record.status)].filter(Boolean).join(" · ")}
    </li>)}</ul> : <p className="mt-2 text-sm text-slate-600">No linked records to display.</p>}
  </section>;
}

export default function CustomerWorkspace() {
  const [list, setList] = useState<List>();
  const [detail, setDetail] = useState<CustomerDetail>();
  const [editor, setEditor] = useState<{ kind: Kind; record?: RecordData }>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [portalInvite, setPortalInvite] = useState<{ inviteLink: string; expiresAt: string }>();
  const [importPreview, setImportPreview] = useState<(ImportResult & { csv: string })>();
  const [busy, setBusy] = useState(true);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const currentId = detail?.customer.id;

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/customers", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Unable to load customers.");
        setList(data);
      })
      .catch(reason => { if (!controller.signal.aborted) setError(reason.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (editor) editorHeading.current?.focus();
  }, [editor]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    setError("");
    try { await task(); return true; }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to complete the request."); return false; }
    finally { setBusy(false); }
  }

  async function browse(after?: string) {
    const query = new URLSearchParams({ q: search, status });
    if (after) query.set("after", after);
    const result = await request<List>("/api/customers?" + query);
    setList(after && list ? { ...result, customers: [...list.customers, ...result.customers] } : result);
  }

  async function open(id: string) {
    const next = await request<CustomerDetail>("/api/customers/" + id);
    if (id !== currentId) setPortalInvite(undefined);
    setEditor(undefined);
    setDetail(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const { kind, record } = editor;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      const creating = kind === "update" && !record;
      const result = creating ? await request<{ id: string }>("/api/customers", "POST", body) :
        await request<{ id: string }>("/api/customers/" + currentId, "PATCH", { ...body, action: kind, id: record?.id, version: record?.version });
      setEditor(undefined);
      setNotice(kind === "activity" ? "Activity recorded." : "Changes saved.");
      await Promise.all([browse(), open(creating ? result.id : currentId!)]);
    });
  }

  function archive(kind: "update" | "facility" | "contact", record: RecordData) {
    if (!currentId || !window.confirm("Archive this record? Its history will be retained.")) return;
    void run(async () => {
      await request("/api/customers/" + currentId, "PATCH", {
        action: kind === "update" ? "archive" : kind, id: record.id, version: record.version, archive: true,
      });
      setNotice("Record archived.");
      await Promise.all([browse(), open(currentId)]);
    });
  }

  function link(event: FormEvent<HTMLFormElement>, resource: "project" | "equipment") {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (!currentId) return;
    void run(async () => {
      await request("/api/customers/" + currentId, "PATCH", { action: "link", resource, ...data });
      setNotice("Operational record linked.");
      await open(currentId);
    });
  }

  function previewImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("customerCsv");
    setImportPreview(undefined);
    void run(async () => {
      if (!(file instanceof File) || !file.size || file.size > customerImportMaximumBytes) {
        throw new Error("Choose a non-empty customer CSV file up to 24 KiB.");
      }
      const bytes = await file.arrayBuffer();
      let csv: string;
      try {
        csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error("Save the customer CSV file with UTF-8 encoding.");
      }
      const result = await request<ImportResult>("/api/customers", "POST", { action: "import", csv, preview: true });
      setImportPreview({ ...result, csv });
    });
  }

  function confirmImport() {
    if (!importPreview) return;
    const { csv } = importPreview;
    void run(async () => {
      const result = await request<ImportResult>("/api/customers", "POST", { action: "import", csv, preview: false });
      setImportPreview(undefined);
      setNotice(`Customer import complete. ${result.newCustomers} imported, ${result.existingCustomers} already present.`);
      await browse();
    });
  }

  function exportDirectory() {
    void run(async () => {
      const query = new URLSearchParams({ q: search, status, format: "csv" });
      const response = await fetch("/api/customers?" + query, { cache: "no-store" });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error ?? "Unable to export customers.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "cloudforge-customers.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("Customer export downloaded.");
    });
  }

  const editableCustomer = Boolean(list?.canEdit && detail && detail.customer.status !== "archived");
  const editable = editableCustomer && !busy;

  return <main className="min-h-screen bg-slate-50 p-3 text-slate-950 sm:p-6">
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="w-fit rounded-lg bg-[#16272b] px-4 py-3"><CloudForgeBrand /></div>
      <nav aria-label="Workspace navigation" className="flex flex-wrap gap-4 text-sm">
        <Link className="text-teal-900 underline" href="/">Inventory</Link>
        <Link className="text-teal-900 underline" href="/operations">Operations</Link>
        <Link className="text-teal-900 underline" href="/operations/equipment">Equipment and maintenance</Link>
      </nav>
      <h1 className="text-2xl font-semibold">Customers &amp; CRM</h1>
      {error && <p role="alert" className="break-words text-red-800">{error}</p>}
      {notice && <p role="status" className="text-teal-900">{notice}</p>}
      {!list && busy && <p role="status">Loading customers…</p>}
      {list?.canEdit && <CustomerAgreementDeadlines openCustomer={async id => {
        await open(id);
        setNotice("Customer profile opened.");
      }} />}
      {list && <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,1fr)_minmax(0,3fr)]">
        <section className={panel} aria-label="Customer directory">
          <form onSubmit={event => { event.preventDefault(); void run(browse); }} className="space-y-3">
            <label className="block text-sm font-medium">Search customers
              <input type="search" value={search} onChange={event => setSearch(event.target.value)} className={control} maxLength={160} />
            </label>
            <label className="block text-sm font-medium">Filter by status
              <select className={control} value={status} onChange={event => setStatus(event.target.value)}>
                <option value="">All current customers</option>
                {[...statuses, "archived"].map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy}>Search</button>
              {list.canEdit && <button type="button" className={button} disabled={busy} onClick={() => setEditor({ kind: "update" })}>New customer</button>}
            </div>
          </form>
          {list.isAdmin && <details className="mt-4 border-t border-slate-200 pt-3">
            <summary className="cursor-pointer text-sm font-semibold text-teal-900">Import and export customers</summary>
            <form onSubmit={previewImport} className="mt-3 space-y-2">
              <p className="text-sm text-slate-700">Use a UTF-8 CSV of up to {customerImportMaximumRows} records and 24 KiB. Include code and company_name.</p>
              <p className="break-words text-sm text-slate-700">Optional columns {customerTransferColumns.slice(2).join(", ")}.</p>
              <label className="block text-sm font-medium">Customer CSV file
                <input className={control} name="customerCsv" type="file" accept=".csv,text/csv" required
                  disabled={busy} onChange={() => setImportPreview(undefined)} />
              </label>
              <button className={button} disabled={busy}>Validate customer file</button>
            </form>
            {importPreview && <div className="mt-3 space-y-2">
              <p role="status" className="text-sm text-teal-900">
                Ready to import {importPreview.newCustomers}. Already present {importPreview.existingCustomers}.
              </p>
              {importPreview.newCustomers > 0 && <button className={button} disabled={busy} onClick={confirmImport}>Import validated customers</button>}
            </div>}
            <button className={button + " mt-4"} disabled={busy} onClick={exportDirectory}>Export filtered customers</button>
          </details>}
          {list.customers.length ? <ul className="mt-4 divide-y divide-slate-200">
            {list.customers.map(customer => <li key={customer.id} className="py-2">
              <button type="button" disabled={busy} className="text-left text-teal-900 underline break-words" aria-current={customer.id === currentId ? "true" : undefined}
                onClick={() => void run(() => open(customer.id))}>{customer.company_name}</button>
              <p className="text-sm text-slate-600">{customer.code} · {customer.status}</p>
            </li>)}
          </ul> : <p className="mt-3 text-sm text-slate-600">No customers match these filters.</p>}
          {list.next && <button className={button + " mt-3"} disabled={busy} onClick={() => void run(() => browse(list.next!))}>Load more</button>}
        </section>
        <div className="min-w-0 space-y-4">
          {editor && <form onSubmit={submit} className={panel + " space-y-3"}>
            <h2 ref={editorHeading} tabIndex={-1} className="text-lg font-semibold">{editor.record ? "Edit" : "Add"} {editorLabels[editor.kind]}</h2>
            <div key={editor.kind + (editor.record?.id ?? "")} className="grid gap-3 sm:grid-cols-2">
              {fields(editor.kind, detail, Boolean(editor.record)).map(field => <EditorField key={field.name} field={field} record={editor.record} />)}
            </div>
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy}>Save {editorLabels[editor.kind]}</button>
              <button className={button} type="button" disabled={busy} onClick={() => setEditor(undefined)}>Cancel</button>
            </div>
          </form>}
          {detail && <section className={panel + " space-y-3"}>
            <h2 className="break-words text-xl font-semibold">{detail.customer.company_name}</h2>
            <p>{detail.customer.code} · {detail.customer.status}</p>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {([["legal_name", "Legal name"], ["trading_name", "Trading name"], ["industry", "Industry"], ["classification", "Classification"], ["website", "Website"], ["notes", "Account notes"]] as const)
                .filter(([key]) => detail.customer[key]).map(([key, name]) => <div key={key} className="break-words">
                  <dt className="font-semibold">{name}</dt><dd>{detail.customer[key]}</dd>
                </div>)}
            </dl>
            {editable && <div className="flex flex-wrap gap-2">
              <button className={button} onClick={() => setEditor({ kind: "update", record: detail.customer })}>Edit customer</button>
              {list.isAdmin && <button className={button} onClick={() => archive("update", detail.customer)}>Archive customer</button>}
              <button className={button} onClick={() => void run(() => open(detail.customer.id))}>Reload customer</button>
            </div>}
          </section>}
          {detail && <div className="grid gap-4 md:grid-cols-2">
            {([
              { kind: "facility", caption: "Facilities", records: detail.facilities, fields: ["address_kind", "street", "city", "operating_hours"] },
              { kind: "contact", caption: "Contacts", records: detail.contacts, fields: ["contact_role", "job_title", "email", "phone"] },
              { kind: "opportunity", caption: "Sales opportunities", records: detail.opportunities, fields: ["stage", "estimated_value", "currency", "expected_close"] },
            ] as const).map(section => <section className={panel} key={section.kind}>
              <h3 className="font-semibold">{section.caption}</h3>
              {section.records.length ? <ul className="mt-2 divide-y divide-slate-200">{section.records.map(record => <li key={record.id} className="space-y-1 py-2">
                <p className="break-words font-medium">{record.name ?? record.title}{record.archived_at && " (archived)"}</p>
                <p className="break-words text-sm">{section.fields.map(key => record[key]).filter(Boolean).map(value => label(String(value))).join(" · ")}</p>
                {editable && !record.archived_at && <div className="flex flex-wrap gap-2">
                  <button className={button} onClick={() => setEditor({ kind: section.kind, record })}>Edit {editorLabels[section.kind]}</button>
                  {list.isAdmin && section.kind !== "opportunity" && <button className={button} onClick={() => archive(section.kind, record)}>Archive {editorLabels[section.kind]}</button>}
                </div>}
              </li>)}</ul> : <p className="my-2 text-sm text-slate-600">No records yet.</p>}
              {editable && <button className={button + " mt-2"} onClick={() => setEditor({ kind: section.kind })}>Add {editorLabels[section.kind]}</button>}
            </section>)}
            <section className={panel}>
              <h3 className="font-semibold">Activity timeline</h3>
              {detail.activities.length ? <ul className="mt-2 space-y-2 text-sm">{detail.activities.map(activity => <li key={activity.id} className="break-words">
                <time dateTime={activity.occurred_at}>{new Date(activity.occurred_at).toLocaleString()}</time> · {label(activity.kind)}<p>{activity.summary}</p>
              </li>)}</ul> : <p className="my-2 text-sm text-slate-600">No activity recorded.</p>}
              {editable && <button className={button + " mt-2"} onClick={() => setEditor({ kind: "activity" })}>Record activity</button>}
            </section>
            {operationalHistory("Projects", detail.projects, "/operations/phase3")}
            {operationalHistory("Equipment", detail.equipment, "/operations/equipment")}
            {operationalHistory("Maintenance history", detail.maintenance, "/operations/equipment")}
            {operationalHistory("Field service history", detail.service, "/operations")}
          </div>}
          {detail && <CustomerQuotes key={`quotes-${detail.customer.id}`} customerId={detail.customer.id}
            quotes={detail.quotes} opportunities={detail.opportunities} actorId={detail.actorId}
            customerActive={detail.customer.status === "active"}
            editable={editableCustomer} busy={busy} isAdmin={list.isAdmin} canCreateProject={detail.canLinkProjects}
            serviceEquipment={detail.canCreateQuoteService ? detail.equipment.filter(asset => asset.status !== "retired") : null}
            save={payload => run(async () => {
              await request("/api/customers/" + detail.customer.id, "PATCH", { action: "quote", ...payload });
              setNotice("Quote updated.");
              await open(detail.customer.id);
            })}
          />}
          {detail && <CustomerAgreements key={`agreements-${detail.customer.id}`} customerId={detail.customer.id}
            facilities={detail.facilities.filter(facility => !facility.archived_at)} equipment={detail.equipment.filter(asset => asset.status !== "retired")}
            isAdmin={list.isAdmin} editable={editableCustomer} />}
          {detail && list.isAdmin && detail.customer.status === "active" && <section className={panel + " space-y-3"}>
            <h3 className="font-semibold">Customer portal access</h3>
            <form className="space-y-2" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = Object.fromEntries(new FormData(form));
              void run(async () => {
                setPortalInvite(undefined);
                setPortalInvite(await request<{ inviteLink:string;expiresAt:string }>("/api/customers/" + detail.customer.id,
                  "PATCH",{ ...data,action:"portal_invite" }));
                form.reset();
                setNotice("Customer invitation created.");
              });
            }}>
              <label>Dedicated customer email <input className={control} name="email" type="email" required maxLength={254} /></label>
              <button className={button} disabled={busy}>Create portal invitation</button>
            </form>
            {portalInvite && <div className="space-y-2">
              <label>One-time invitation link<input className={control} readOnly value={portalInvite.inviteLink} onFocus={event => event.currentTarget.select()} /></label>
              <p className="text-sm">Share the link privately with this customer before {new Date(portalInvite.expiresAt).toLocaleString()}.</p>
              <button className={button} disabled={busy} onClick={() => setPortalInvite(undefined)}>Hide invitation</button>
            </div>}
            {detail.portalAccounts.length ? <ul className="space-y-2 text-sm">{detail.portalAccounts.map(member =>
              <li className="flex flex-wrap items-center gap-2 break-all" key={member.user_id}>
                <span>{member.display_name} · {member.email} · {member.revoked_at ? "revoked" : "active"}</span>
                <button className={button} disabled={busy} onClick={() => {
                  if (!window.confirm(member.revoked_at ? "Restore this customer’s access?" : "Revoke this customer’s access and sign out their sessions?")) return;
                  void run(async () => {
                    await request("/api/customers/" + detail.customer.id,"PATCH",
                      { action:"portal_access",userId:member.user_id,enabled:Boolean(member.revoked_at) });
                    await open(detail.customer.id);
                    setNotice("Portal access updated.");
                  });
                }}>{member.revoked_at ? "Restore access" : "Revoke access"}</button>
              </li>)}</ul> : <p className="text-sm">No customer portal accounts have accepted an invitation.</p>}
          </section>}
          {detail && editable && ((detail.canLinkProjects && detail.unlinkedProjects.length > 0) || (detail.canLinkEquipment && detail.unlinkedEquipment.length > 0)) &&
            <section className={panel + " space-y-3"}>
              <h3 className="font-semibold">Link existing operational records</h3>
              {detail.canLinkProjects && detail.unlinkedProjects.length > 0 && <form onSubmit={event => link(event, "project")} className="space-y-2">
                <label className="block text-sm font-medium">Project
                  <select name="id" className={control} required defaultValue="">
                    <option value="">Choose a project</option>
                    {detail.unlinkedProjects.map(project => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}
                  </select>
                </label>
                <button className={button}>Link project</button>
              </form>}
              {detail.canLinkEquipment && detail.unlinkedEquipment.length > 0 && <form onSubmit={event => link(event, "equipment")} className="space-y-2">
                <label className="block text-sm font-medium">Equipment
                  <select name="id" className={control} required defaultValue="">
                    <option value="">Choose equipment</option>
                    {detail.unlinkedEquipment.map(record => <option key={record.id} value={record.id}>{record.code} · {record.name}</option>)}
                  </select>
                </label>
                <label className="block text-sm font-medium">Equipment facility
                  <select name="facility_id" className={control} defaultValue="">
                    <option value="">No facility</option>
                    {detail.facilities.filter(facility => !facility.archived_at).map(facility => <option key={facility.id} value={facility.id}>{facility.name}</option>)}
                  </select>
                </label>
                <button className={button}>Link equipment</button>
              </form>}
            </section>}
        </div>
      </div>}
    </div>
  </main>;
}
