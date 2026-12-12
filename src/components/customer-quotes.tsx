"use client";

import { useRef, useState, type FormEvent } from "react";

type Line = { description: string; quantity: string; unit_price: string; discount_percent: string; line_total?: string };
export type QuoteRevision = {
  revision: number; title: string; status_notes: string; portal_terms: string | null; currency: string; valid_until: string;
  created_by: string; expired?: boolean; total?: string; lines: Line[] | null;
};
export type CustomerQuote = {
  id: string; quote_number: string; current_revision: number; status: string;
  portal_revision: number | null;
  was_shared: boolean;
  project_id: string | null; service_job_id: string | null; decision_reference: string; revisions: QuoteRevision[];
};
type Props = {
  quotes: CustomerQuote[];
  opportunities: { id: string; title: string }[];
  customerId: string;
  actorId: string;
  customerActive: boolean;
  editable: boolean;
  isAdmin: boolean;
  canCreateProject: boolean;
  serviceEquipment: { id: string; code?: string; name: string }[] | null;
  busy: boolean;
  save: (payload: Record<string, unknown>) => Promise<boolean>;
};

const panel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";
const button = "rounded border border-teal-800 bg-white px-3 py-2 text-sm font-semibold text-teal-900 disabled:opacity-50";
const control = "mt-1 block w-full min-w-0 rounded border border-slate-500 p-2 text-sm";
const blank = { description: "", quantity: "1", unit_price: "", discount_percent: "0" };

export default function CustomerQuotes({ quotes, opportunities, customerId, actorId, customerActive, editable, isAdmin, canCreateProject, serviceEquipment, busy, save }: Props) {
  const [editor, setEditor] = useState<{ quote?: CustomerQuote; previous?: QuoteRevision }>();
  const [lines, setLines] = useState<(Line & { key: number })[]>([]);
  const [selected, setSelected] = useState<{ quote: string; detail: QuoteRevision }>();
  const [historyError, setHistoryError] = useState("");
  const [historyPending, setHistoryPending] = useState(false);
  const [sharing, setSharing] = useState<string>();
  const lineKey = useRef(0);

  function edit(quote?: CustomerQuote) {
    const previous = quote?.revisions[0];
    const defaults = previous?.lines ?? [blank];
    setLines(defaults.map(line => ({ ...line, key: lineKey.current++ })));
    setEditor({ quote, previous });
  }

  function updateLine(key: number, field: keyof Line, value: string) {
    setLines(current => current.map(line => line.key === key ? { ...line, [field]: value } : line));
  }

  async function openRevision(quote: CustomerQuote, revision: number) {
    setHistoryError("");
    setHistoryPending(true);
    try {
      const response = await fetch(`/api/customers/${customerId}?quote=${quote.id}&revision=${revision}`, { cache: "no-store" });
      const details = await response.json();
      if (!response.ok) throw new Error(details.error ?? "Unable to load this revision.");
      setSelected({ quote: quote.id, detail: details });
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "Unable to load this revision.");
    } finally {
      setHistoryPending(false);
    }
  }

  function submitDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    void save({
      ...fields, quote_action: editor.quote ? "revise" : "create", id: editor.quote?.id,
      revision: editor.previous?.revision, lines: lines.map(({ description, quantity, unit_price, discount_percent }) =>
        ({ description, quantity, unit_price, discount_percent })),
    }).then(saved => { if (saved) setEditor(undefined); });
  }

  return <section className={panel + " space-y-3"}>
    <h3 className="font-semibold">Quotes</h3>
    {editable && !editor && <button className={button} onClick={() => edit()}>New quote</button>}
    {editor && editable && <form className="space-y-3" onSubmit={submitDraft}>
      <h4 className="font-semibold">{editor.quote ? "Create quote revision" : "Create a quote"}</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        {!editor.quote && <>
          <label>Quote number<input className={control} name="quote_number" required maxLength={40} /></label>
          <label>Opportunity<select className={control} name="opportunity_id" defaultValue=""><option value="">None</option>
            {opportunities.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
        </>}
        <label>Quote title<input className={control} name="title" required maxLength={200} defaultValue={editor.previous?.title} /></label>
        <label>Currency code<input className={control} name="currency" required minLength={3} maxLength={3} defaultValue={editor.previous?.currency} /></label>
        <label>Valid through (UTC)<input className={control} name="valid_until" type="date" required defaultValue={editor.previous?.valid_until} /></label>
        <label>Internal quote notes<textarea className={control} name="notes" rows={2} maxLength={4000} defaultValue={editor.previous?.status_notes} /></label>
        <label>Customer-facing quote terms<textarea className={control} name="portal_terms" rows={3} minLength={2} maxLength={4000} defaultValue={editor.previous?.portal_terms ?? ""} /></label>
      </div>
      {lines.map((line, index) => <fieldset key={line.key} className="grid gap-3 rounded border border-slate-300 p-3 sm:grid-cols-2">
        <legend className="px-1 text-sm font-semibold">Quote line {index + 1}</legend>
        <label>Description<input className={control} required minLength={2} maxLength={250} value={line.description} onChange={event => updateLine(line.key,"description",event.target.value)} /></label>
        <label>Quantity<input className={control} required inputMode="decimal" value={line.quantity} onChange={event => updateLine(line.key,"quantity",event.target.value)} /></label>
        <label>Unit price<input className={control} required inputMode="decimal" value={line.unit_price} onChange={event => updateLine(line.key,"unit_price",event.target.value)} /></label>
        <label>Discount percent<input className={control} required inputMode="decimal" value={line.discount_percent} onChange={event => updateLine(line.key,"discount_percent",event.target.value)} /></label>
        {lines.length > 1 && <button type="button" className={button} onClick={() => setLines(current => current.filter(item => item.key !== line.key))}>Remove line {index + 1}</button>}
      </fieldset>)}
      <div className="flex flex-wrap gap-2">
        {lines.length < 100 && <button type="button" className={button} onClick={() => setLines(current => [...current, { ...blank, key: lineKey.current++ }])}>Add line</button>}
        <button className={button} disabled={busy}>Save draft</button>
        <button className={button} type="button" onClick={() => setEditor(undefined)}>Cancel draft</button>
      </div>
    </form>}
    {historyError && <p role="alert" className="text-red-800">{historyError}</p>}
    {!quotes.length && <p className="text-sm text-slate-600">No quotes yet.</p>}
    {quotes.map(quote => {
      const current = quote.revisions[0];
      const action = (quote_action: string, fields: object = {}) =>
        save({ quote_action, id: quote.id, revision: quote.current_revision, ...fields });
      const canShare = editable && isAdmin && customerActive && quote.status === "approved" && !current.expired
        && Boolean(current.portal_terms) && !quote.was_shared;
      return <article className="space-y-2 border-t border-slate-300 py-3" key={quote.id}>
        <h4 className="break-words font-semibold">{quote.quote_number} · {current.title}</h4>
        <p className="text-sm">Revision {current.revision} · {current.expired && ["draft","approved"].includes(quote.status) ? "expired" : quote.status} · {current.currency} {current.total}</p>
        {quote.portal_revision && <p className="text-sm">Revision {quote.portal_revision} shared in the customer portal.</p>}
        {quote.was_shared && !quote.portal_revision && <p className="text-sm">This revision was withdrawn.</p>}
        {quote.decision_reference && <p className="break-words text-sm">Recorded customer reference: {quote.decision_reference}</p>}
        {quote.project_id && <p className="text-sm">Created project appears in this customer’s project history.</p>}
        {quote.service_job_id && <p className="text-sm">Created job appears in this customer’s field service history.</p>}
        <div className="flex flex-wrap gap-2">
          {quote.revisions.map(revision => <button className={button} key={revision.revision} disabled={busy || historyPending} onClick={() => void openRevision(quote,revision.revision)}>View revision {revision.revision}</button>)}
          {editable && quote.status !== "accepted" && quote.current_revision < 20 && <button className={button} onClick={() => edit(quote)}>Revise quote</button>}
          {editable && isAdmin && quote.status === "draft" && !current.expired && current.created_by !== actorId &&
            <button className={button} onClick={() => void action("approve")}>Approve quote</button>}
          {canShare &&
            <button className={button} disabled={busy} onClick={() => setSharing(quote.id)}>Share quote with customer</button>}
          {editable && isAdmin && quote.portal_revision &&
            <button className={button} disabled={busy} onClick={() => {
              if (window.confirm(`Withdraw ${quote.quote_number} revision ${quote.portal_revision} from the customer portal?`)) void action("withdraw_portal");
            }}>Withdraw shared quote</button>}
        </div>
        {sharing === quote.id && canShare && <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          void action("publish_portal").then(saved => { if (saved) setSharing(undefined); });
        }}>
          <p className="text-sm">The portal will show the approved title, line items, prices and terms for revision {current.revision}.</p>
          <p className="whitespace-pre-wrap break-words text-sm">{current.portal_terms}</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy}>Publish quote</button>
            <button type="button" className={button} onClick={() => setSharing(undefined)}>Cancel sharing</button>
          </div>
        </form>}
        {editable && isAdmin && quote.status === "approved" && !current.expired && <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter));
          void action(String(data.decision), { decision_reference: data.decision_reference });
        }}>
          <label>Reference for the customer’s decision<input className={control} required maxLength={500} name="decision_reference" /></label>
          <div className="flex flex-wrap gap-2">
            <button className={button} name="decision" value="accept">Record customer acceptance</button>
            <button className={button} name="decision" value="reject">Record customer rejection</button>
          </div>
        </form>}
        {editable && isAdmin && canCreateProject && quote.status === "accepted" && !quote.project_id && <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          void action("convert",Object.fromEntries(new FormData(event.currentTarget)));
        }}>
          <label>Project code<input className={control} name="project_code" required maxLength={40} /></label>
          <label>Project name<input className={control} name="project_name" required maxLength={200} defaultValue={current.title} /></label>
          <button className={button}>Create project from quote</button>
        </form>}
        {editable && isAdmin && quote.status === "accepted" && !quote.service_job_id && serviceEquipment && (
          serviceEquipment.length ? <form className="space-y-2" onSubmit={event => {
            event.preventDefault();
            void action("convert_service", Object.fromEntries(new FormData(event.currentTarget)));
          }}>
            <label>Equipment for field service<select className={control} name="asset_id" defaultValue="" required>
              <option value="">Choose equipment</option>
              {serviceEquipment.map(asset => <option key={asset.id} value={asset.id}>{asset.code ? `${asset.code} · ${asset.name}` : asset.name}</option>)}
            </select></label>
            <button className={button} disabled={busy}>Create field service job from quote</button>
          </form> : <p className="text-sm text-slate-600">Link serviceable equipment to this customer before creating a field service job.</p>
        )}
        {selected?.quote === quote.id && <div className="rounded border border-slate-300 p-3 text-sm">
          <h5 className="font-semibold">Revision {selected.detail.revision} · {selected.detail.title}</h5>
          <p>Valid through {selected.detail.valid_until} (UTC)</p>
          {selected.detail.status_notes && <p className="whitespace-pre-wrap break-words">{selected.detail.status_notes}</p>}
          {selected.detail.portal_terms && <p className="mt-2 whitespace-pre-wrap break-words">Customer-facing terms: {selected.detail.portal_terms}</p>}
          <ul className="mt-2 space-y-1">{selected.detail.lines?.map((line, index) => <li key={index} className="break-words">
            {line.description} · {line.quantity} × {selected.detail.currency} {line.unit_price} · {line.discount_percent}% discount · {selected.detail.currency} {line.line_total}
          </li>)}</ul>
        </div>}
      </article>;
    })}
  </section>;
}
