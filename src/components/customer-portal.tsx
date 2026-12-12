"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import CloudForgeBrand from "@/components/cloudforge-brand";
import { prepareBrowserReplay } from "@/lib/browser-operation-replay";

type PortalUser = { id: string; organizationId: string; displayName: string; customerPortal?: true; mfaEnabled: boolean; mfaRecoveryAuthenticated: boolean };
type PortalData = {
  account: { company_name: string; code: string };
  facilities: { id: string; code: string; name: string; city: string; region: string }[];
  equipment: { id: string; asset_tag: string; name: string; status: string; customer_facility_id: string | null }[];
  requests: { id: string; title: string; status: string; asset_tag: string; created_at: string }[];
  agreements: { code: string; kind: keyof typeof agreementKinds; revision: number; summary: string; status: string;
    effective_on: string; expires_on: string; renew_on: string | null; documents?: { name: string; path: string }[] }[];
  nextAgreement: string | null;
  serviceEnabled: boolean;
  diagnosticsEnabled: boolean;
  diagnostics: { id: string; asset_tag: string; scope: "read_only" | "elevated"; status: string; created_at: string; expires_at: string | null }[];
};
type Enrollment = { secret: string; otpauthUrl: string };
type PublishedQuote = {
  id: string; quote_number: string; revision: number; title: string; currency: string; valid_until: string;
  terms: string; status: "approved" | "accepted" | "rejected" | "expired"; total: string;
  lines: { position: number; description: string; quantity: string; unit_price: string; discount_percent: string; line_total: string }[];
};
type QuotePage = { quotes: PublishedQuote[]; nextQuote: string | null };
type QuoteOutcome = "accepted" | "rejected";

const panel = "min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm";
const button = "rounded border border-teal-800 bg-white px-3 py-2 text-sm font-semibold text-teal-900 disabled:opacity-50";
const control = "mt-1 block w-full min-w-0 rounded border border-slate-500 p-2 text-sm";
const agreementKinds = { contract: "Contract", service: "Service agreement", maintenance: "Maintenance agreement", warranty: "Warranty" };

async function request<T>(url: string, data?: object) {
  const response = await fetch(url, {
    cache:"no-store",
    ...(data ? { method:"POST",headers:{ "Content-Type":"application/json" },body:JSON.stringify(data) } : {}),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? "Unable to complete the request.");
  return value as T;
}

const portalQuotesUrl = "/api/customer-portal/quotes";

function PortalQuotes() {
  const [page,setPage] = useState<QuotePage>();
  const [cursor,setCursor] = useState<string|null>(null);
  const [selection,setSelection] = useState<{ id:string; outcome:QuoteOutcome }>();
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void request<QuotePage>(portalQuotesUrl).then(value => {
      if (active) setPage(value);
    }, reason => {
      if (active) setError(reason instanceof Error ? reason.message : "Unable to load shared quotes.");
    });
    return () => { active = false; };
  },[]);

  async function reload(after: string | null) {
    try {
      setPage(await request<QuotePage>(after ? portalQuotesUrl+`?after=${encodeURIComponent(after)}` : portalQuotesUrl));
      setCursor(after);
    } catch (reason) {
      setPage(undefined);
      throw reason;
    }
  }

  async function changePage(after: string | null) {
    setBusy(true);
    setError("");
    setNotice("");
    setSelection(undefined);
    try { await reload(after); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to load shared quotes."); }
    finally { setBusy(false); }
  }

  async function decide(quote: PublishedQuote, outcome: QuoteOutcome) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await request(portalQuotesUrl,{quoteId:quote.id,revision:quote.revision,outcome});
      setSelection(undefined);
      setNotice(`Quote ${quote.quote_number} ${outcome}.`);
      await reload(cursor);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to record the decision.");
    } finally { setBusy(false); }
  }

  return <section className={panel+" space-y-3 md:col-span-2"} aria-labelledby="portal-quotes-heading">
    <h3 id="portal-quotes-heading" className="font-semibold">Shared quotes</h3>
    {error && <p role="alert" className="break-words text-red-800">{error}</p>}
    {notice && <p role="status" className="break-words text-teal-900">{notice}</p>}
    {!page && !error && <p role="status">Loading shared quotes…</p>}
    {page && !page.quotes.length && <p>No shared quotes on this page.</p>}
    {page?.quotes.map(quote => <article key={quote.id} className="min-w-0 space-y-2 border-t border-slate-200 pt-3 text-sm">
      <h4 className="break-words font-semibold">{quote.quote_number} · {quote.title}</h4>
      <p>Revision {quote.revision} · {quote.status==="approved" ? "Awaiting your decision" : quote.status}</p>
      <p>Valid through {quote.valid_until} (UTC)</p>
      <ul className="space-y-1">{quote.lines.map(line => <li key={line.position} className="break-words">
        {line.description} · {line.quantity} × {quote.currency} {line.unit_price} · {line.discount_percent}% discount · {quote.currency} {line.line_total}
      </li>)}</ul>
      <p className="break-words font-semibold">Total {quote.currency} {quote.total}</p>
      <p className="whitespace-pre-wrap break-words">{quote.terms}</p>
      {quote.status==="approved" && (selection?.id===quote.id ? (
        <form className="space-y-2" onSubmit={event => { event.preventDefault(); void decide(quote,selection.outcome); }}>
          <p>{selection.outcome==="accepted" ? "Accept" : "Reject"} revision {quote.revision} of {quote.quote_number}?</p>
          <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy}>{selection.outcome==="accepted" ? "Confirm acceptance" : "Confirm rejection"}</button>
            <button type="button" className={button} disabled={busy} onClick={() => setSelection(undefined)}>Cancel decision</button>
          </div>
        </form>
      ) : <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => setSelection({id:quote.id,outcome:"accepted"})}>Accept quote</button>
        <button className={button} disabled={busy} onClick={() => setSelection({id:quote.id,outcome:"rejected"})}>Reject quote</button>
      </div>)}
    </article>)}
    <div className="flex flex-wrap gap-2">
      <button className={button} disabled={busy} onClick={() => void changePage(null)}>{cursor ? "First quote page" : "Refresh quotes"}</button>
      {page?.nextQuote && <button className={button} disabled={busy} onClick={() => void changePage(page.nextQuote)}>Next quote page</button>}
    </div>
  </section>;
}

export default function CustomerPortal() {
  const [user,setUser] = useState<PortalUser|null>();
  const [portal,setPortal] = useState<PortalData>();
  const [enrollment,setEnrollment] = useState<Enrollment>();
  const [recoveryCodes,setRecoveryCodes] = useState<string[]>([]);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [agreementCursor,setAgreementCursor] = useState<string|null>(null);
  const requestKeys = useRef(new Map<string, string>());
  const serviceRequestPending = useRef(false);

  useEffect(() => {
    let open = true;
    void (async () => {
      try {
        const status = await request<{ user: PortalUser|null }>("/api/auth/status");
        if (!open) return;
        setUser(status.user);
        if (status.user?.customerPortal && status.user.mfaEnabled && !status.user.mfaRecoveryAuthenticated) {
          const data = await request<PortalData>("/api/customer-portal");
          if (open) setPortal(data);
        }
      } catch (reason) {
        if (open) setError(reason instanceof Error ? reason.message : "Unable to load the portal.");
      }
    })();
    return () => { open = false; };
  },[]);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await task(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to complete the request."); }
    finally { setBusy(false); }
  }

  async function loadPortal(after: string | null) {
    const url = after ? `/api/customer-portal?agreementsAfter=${encodeURIComponent(after)}` : "/api/customer-portal";
    try {
      setPortal(await request<PortalData>(url));
      setAgreementCursor(after);
    } catch (error) {
      setPortal(undefined);
      throw error;
    }
  }

  function submitRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || serviceRequestPending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const values = { assetId: String(data.get("assetId")), title: String(data.get("title")).trim(), description: String(data.get("description")).trim() };
    const fingerprint = JSON.stringify([user.organizationId, user.id, values]);
    serviceRequestPending.current = true;
    void run(async () => {
      const attempt = await prepareBrowserReplay(requestKeys.current, "cloudforge.portal-service.", fingerprint);
      await request("/api/customer-portal", { ...values, idempotencyKey:attempt.key });
      await loadPortal(agreementCursor);
      attempt.acknowledge();
      form.reset();
      setNotice("Service request submitted.");
    }).finally(() => {
      serviceRequestPending.current = false;
    });
  }

  const needsAuthenticator = user?.customerPortal && (!user.mfaEnabled || user.mfaRecoveryAuthenticated);
  return <main className="min-h-screen bg-slate-50 p-3 text-slate-950 sm:p-6">
    <div className="mx-auto max-w-5xl space-y-4">
      <header className={panel+" flex flex-wrap items-center justify-between gap-3"}>
        <div className="min-w-0 space-y-2">
          <div className="w-fit rounded-lg bg-[#16272b] px-4 py-3"><CloudForgeBrand /></div>
          <h1 className="text-2xl font-semibold">CloudForge Customer Portal</h1>
        </div>
        {user?.customerPortal && <button className={button} disabled={busy} onClick={() => void run(async () => {
          await request("/api/auth/logout",{});
          window.location.replace("/");
        })}>Sign out</button>}
      </header>
      {error && <p role="alert" className="break-words text-red-800">{error}</p>}
      {notice && <p role="status" className="text-teal-900">{notice}</p>}
      {user === undefined && !error && <p role="status">Loading customer access…</p>}
      {user !== undefined && !user?.customerPortal && <section className={panel}>
        <p>Sign in with an invited customer account to use the portal.</p>
        <Link href="/" className="text-teal-900 underline">Return to CloudForge sign-in</Link>
      </section>}
      {needsAuthenticator && <section className={panel+" space-y-3"}>
        <h2 className="text-lg font-semibold">Verify your authenticator</h2>
        {recoveryCodes.length ? <>
          <p>Save these one-time recovery codes before signing in again.</p>
          <ul className="space-y-1 font-mono">{recoveryCodes.map(code => <li key={code}>{code}</li>)}</ul>
        </> : enrollment ? <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(event.currentTarget));
          void run(async () => {
            setRecoveryCodes((await request<{ recoveryCodes: string[] }>("/api/auth/mfa/verify",data)).recoveryCodes);
            setEnrollment(undefined);
          });
        }}>
          <p>Add this key in your authenticator, then enter the current six-digit code.</p>
          <code className="block break-all">{enrollment.secret}</code>
          <label>Authenticator code<input className={control} name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required /></label>
          <button className={button} disabled={busy}>Verify authenticator</button>
        </form> : <form className="space-y-2" onSubmit={event => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.currentTarget));
          void run(async () => setEnrollment(await request<Enrollment>("/api/auth/mfa/setup",values)));
        }}>
          <p>Customer records require an authenticator on your account.</p>
          <label>Confirm your password<input className={control} name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
          <button className={button} disabled={busy}>Set up authenticator</button>
        </form>}
      </section>}
      {portal && <>
        <section className={panel}>
          <h2 className="break-words text-xl font-semibold">{portal.account.company_name}</h2>
          <p className="text-sm text-slate-700">{portal.account.code}</p>
        </section>
        <div className="grid gap-4 md:grid-cols-2">
          <section className={panel+" space-y-2"}>
            <h3 className="font-semibold">Facilities</h3>
            {portal.facilities.length ? <ul className="space-y-2">{portal.facilities.map(site =>
              <li key={site.id} className="break-words">{[site.name,site.city,site.region].filter(Boolean).join(" · ")}</li>)}</ul> : <p>No facilities to display.</p>}
          </section>
          <section className={panel+" space-y-2"}>
            <h3 className="font-semibold">Your equipment</h3>
            {portal.equipment.length ? <ul className="space-y-2">{portal.equipment.map(asset =>
              <li key={asset.id} className="break-words">{asset.asset_tag} · {asset.name} · {asset.status}</li>)}</ul> : <p>No equipment to display.</p>}
          </section>
          {portal.serviceEnabled && <section className={panel+" space-y-2"}>
            <h3 className="font-semibold">New service request</h3>
            {portal.equipment.some(asset=>asset.status!=="retired") ? <form className="space-y-2" onSubmit={submitRequest}>
              <label htmlFor="portal-equipment">Equipment</label>
              <select className={control} name="assetId" id="portal-equipment" required defaultValue="">
                <option value="">Choose equipment</option>
                {portal.equipment.filter(asset=>asset.status!=="retired").map(asset => <option key={asset.id} value={asset.id}>{asset.asset_tag} · {asset.name}</option>)}
              </select>
              <label>Request title<input className={control} name="title" required minLength={2} maxLength={200} /></label>
              <label htmlFor="portal-description">Description</label>
              <textarea className={control} id="portal-description" name="description" rows={3} maxLength={2000} />
              <button className={button} disabled={busy}>Submit service request</button>
            </form> : <p>Active linked equipment is required to request service.</p>}
          </section>}
          {portal.serviceEnabled && <section className={panel+" space-y-2"}>
            <h3 className="font-semibold">Your service requests</h3>
            {portal.requests.length ? <ul className="space-y-2">{portal.requests.map(item =>
              <li className="break-words" key={item.id}>{item.title} · {item.asset_tag} · {item.status.replaceAll("_"," ")}</li>)}</ul> : <p>No service requests submitted.</p>}
          </section>}
          {portal.diagnosticsEnabled && <section className={panel+" space-y-3"} aria-labelledby="portal-diagnostics-heading">
            <h3 id="portal-diagnostics-heading" className="font-semibold">Remote diagnostics requests</h3>
            {portal.diagnostics.length ? <ul className="space-y-2 text-sm">{portal.diagnostics.map(entry =>
              <li key={entry.id} className="break-words border-t border-slate-200 pt-2">
                <strong>{entry.asset_tag} · {entry.scope === "read_only" ? "Read-only" : "Elevated approval request"}</strong>
                <p className="capitalize">{entry.status}</p>
                <p>Requested {new Date(entry.created_at).toLocaleString()}</p>
                {entry.expires_at && (entry.status === "approved" || entry.status === "expired") &&
                  <p>{entry.status === "expired" ? "Expired" : "Access until"} {new Date(entry.expires_at).toLocaleString()}</p>}
              </li>)}</ul> : <p className="text-sm">No remote diagnostics requests for your equipment.</p>}
            <button className={button} disabled={busy} onClick={() => void run(() => loadPortal(agreementCursor))}>Refresh diagnostics requests</button>
          </section>}
          <section className={panel+" space-y-3 md:col-span-2"} aria-labelledby="portal-agreements-heading">
            <h3 id="portal-agreements-heading" className="font-semibold">Contracts and warranties</h3>
            {portal.agreements.length ? <ul className="space-y-3">{portal.agreements.map(agreement =>
              <li key={agreement.code} className="min-w-0 border-t border-slate-200 pt-3 text-sm">
                <h4 className="break-words font-semibold">{agreement.code} · {agreementKinds[agreement.kind]}</h4>
                <p>Revision {agreement.revision} · {agreement.status}</p>
                <p>{agreement.effective_on} through {agreement.expires_on}{agreement.renew_on && ` · Renewal ${agreement.renew_on}`}</p>
                <p className="mt-2 whitespace-pre-wrap break-words">{agreement.summary}</p>
                {agreement.documents && <ul className="mt-2 space-y-1" aria-label="Published agreement documents">
                  {agreement.documents.map(document => <li key={document.path} className="break-words">
                    <a className="text-teal-900 underline" href={document.path}>{document.name}</a>
                  </li>)}
                </ul>}
              </li>)}</ul> : <p>No agreements have been shared.</p>}
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy} onClick={() => void run(() => loadPortal(null))}>
                {agreementCursor ? "First agreement page" : "Refresh agreements"}
              </button>
              {portal.nextAgreement && <button className={button} disabled={busy} onClick={() => void run(() => loadPortal(portal.nextAgreement))}>Next agreement page</button>}
            </div>
          </section>
          <PortalQuotes />
        </div>
      </>}
    </div>
  </main>;
}
