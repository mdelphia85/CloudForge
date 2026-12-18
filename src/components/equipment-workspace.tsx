"use client";

import CloudForgeBrand from "@/components/cloudforge-brand";
import Link from "next/link";
import { operationalSopHref } from "@/lib/sop-links";
import { connectionStatus, telemetryFreshness, telemetryTrend } from "@/lib/telemetry-display";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { formatDisplayLabel } from "@/lib/display-label";
import { maintenanceActions, maintenanceEvidenceEditable, maintenanceWorkTypes, type MaintenanceAction } from "@/lib/maintenance-workflow";
import LocalDictation from "@/components/local-dictation";
import MaintenanceDraftAssistance from "@/components/maintenance-draft-assistance";
import MaintenanceCostReport from "@/components/maintenance-cost-report";
import EquipmentAgreementCoverage from "@/components/equipment-agreement-coverage";
import type { EquipmentAgreementReference } from "@/server/agreement-coverage";
import { normalizeOperationDecimal, prepareBrowserReplay } from "@/lib/browser-operation-replay";

type Row = Record<string, unknown>;
type User = { id: string; organizationId: string; displayName: string; role: "admin" | "operator" | "viewer" };
type Equipment = Row & { id: string; assetTag: string; name: string; status: string };
type EquipmentDetail = { relationships: Row[]; audit: Row[] };
type TelemetryTag = Row & {
  id: string; tagName: string; label: string; dataType: string; semanticType: string; unit: string;
  value?: string | null; numericValue?: string | null; quality?: string | null; observedAt?: string | null;
  freshness?: string; orderingState?: string | null;
};
type TelemetryStatus = {
  assetId: string; connection: string; lastSeenAt: string | null; lastStatusAt: string | null; tags: TelemetryTag[];
  events: Row[]; staleAfterSeconds: number; disconnectedAfterSeconds: number; lastError: string;
  provider: "gateway" | "simulated"; availableSources: Array<"gateway" | "simulated">;
};
type WorkOrder = Row & {
  id: string; assetId: string; title: string; status: string; workType: string;
  dueAt: string | null; assignedTo: string | null; pendingChecklistCount: number;
};
type Options = { equipment: Row[]; users: Row[]; items: Row[]; projects: Row[] };
type Point = { timestamp: string; value: string; numericValue?: string | null; quality: string; orderingState?: string };
type History = { assetId: string; provider: string; tag: { id: string; label: string; unit: string }; points: Point[] };
type Metrics = { mtbfSeconds: number | null; mttrSeconds: number | null; availabilityPercent: number; downtimeSeconds: number; failureCount: number };
type Analytics = { days: number; from: string; to: string; equipment: Array<{ assetId: string; assetTag: string; name: string; metrics: Metrics; failureHistory: Row[] }> };
type AlarmData = { assetId: string; rules: Row[]; alarms: Row[] };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", signal: init?.signal ?? AbortSignal.timeout(10_000) });
  const result = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(result.error ?? "The request could not be completed.");
  return result;
}

function formValues(form: HTMLFormElement): Record<string, FormDataEntryValue> {
  return Object.fromEntries(new FormData(form).entries());
}

function format(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value)) return new Date(value).toLocaleString();
  return String(value);
}

function seconds(value: number | null): string {
  if (value === null) return "N/A";
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

function localDateTime(value: unknown) {
  if (typeof value !== "string") return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

function Panel({ children, title, className = "" }: { children: ReactNode; title: string; className?: string }) {
  return <section className={`min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>
    <h2 className="mb-4 text-base font-bold text-slate-800">{title}</h2>{children}
  </section>;
}

function Field({ label, name, type = "text", required = false, defaultValue, min, step, maxLength }: {
  label: string; name: string; type?: string; required?: boolean; defaultValue?: string; min?: string; step?: string; maxLength?: number;
}) {
  return <label className="block text-xs font-semibold text-slate-700">
    <span className="mb-1 block">{label}{required ? " *" : ""}</span>
    <input name={name} type={type} required={required} defaultValue={defaultValue} min={min} step={step} maxLength={maxLength}
      className="h-10 w-full rounded-md border border-slate-300 px-2 text-sm"/>
  </label>;
}

function Button({ children, onClick, type = "button", disabled = false, tone = "primary" }: {
  children: ReactNode; onClick?: () => void; type?: "button" | "submit"; disabled?: boolean; tone?: "primary" | "secondary";
}) {
  return <button type={type} onClick={onClick} disabled={disabled}
    className={`rounded-md px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
      tone === "primary" ? "bg-teal-700 text-white hover:bg-teal-800" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
    }`}>{children}</button>;
}

function Select({ label, name, options, required = false, defaultValue = "" }: {
  label: string; name: string; options: Array<{ value: string; label: string }>; required?: boolean; defaultValue?: string;
}) {
  return <label className="block text-xs font-semibold text-slate-700">
    <span className="mb-1 block">{label}{required ? " *" : ""}</span>
    <select name={name} required={required} defaultValue={defaultValue}
      className="h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm">
      {!required && <option value="">None</option>}
      {required && <option value="">Select…</option>}
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>;
}

export default function EquipmentWorkspace({ monitoring = false }: { monitoring?: boolean }) {
  const [user, setUser] = useState<User | null>(null);
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [plans, setPlans] = useState<Row[]>([]);
  const [draftAssistanceAvailable, setDraftAssistanceAvailable] = useState(false);
  const [planAssetId, setPlanAssetId] = useState("");
  const [planChecklist, setPlanChecklist] = useState("");
  const [planSource, setPlanSource] = useState<{ id: string; assetId: string; identifier: string; revision: number } | null>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [options, setOptions] = useState<Options>({ equipment: [], users: [], items: [], projects: [] });
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [telemetryAvailable, setTelemetryAvailable] = useState(false);
  const [telemetry, setTelemetry] = useState<TelemetryStatus | null>(null);
  const [alarmData, setAlarmData] = useState<AlarmData | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [equipmentDetail, setEquipmentDetail] = useState<EquipmentDetail | null>(null);
  const [detailAssetId, setDetailAssetId] = useState("");
  const [downtime, setDowntime] = useState<Row[]>([]);
  const [downtimeAssetId, setDowntimeAssetId] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [selectedTagId, setSelectedTagId] = useState("");
  const [selectedWorkOrderId, setSelectedWorkOrderId] = useState("");
  const [workDescription, setWorkDescription] = useState("");
  const [dictationPending, setDictationPending] = useState(false);
  const [workOrderDetail, setWorkOrderDetail] = useState<Row | null>(null);
  const [windowDays, setWindowDays] = useState(30);
  const [simulationMode, setSimulationMode] = useState("normal");
  const [sourceChoice, setSourceChoice] = useState("");
  const [gateways, setGateways] = useState<Row[]>([]);
  const [clock, setClock] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const role = user?.role;
  const canManage = role === "admin" || role === "operator";
  const selectedAsset = equipment.find((item) => item.id === selectedAssetId) ?? null;
  const selectedWorkOrder = workOrders.find((item) => item.id === selectedWorkOrderId) ?? null;
  const selectedTelemetry = telemetryAvailable && telemetry?.assetId === selectedAssetId && (!sourceChoice || telemetry.provider === sourceChoice) ? telemetry : null;
  const selectedAlarms = telemetryAvailable && alarmData?.assetId === selectedAssetId ? alarmData : null;
  const selectedDowntime = downtimeAssetId === selectedAssetId ? downtime : [];
  const selectedEquipmentDetail = detailAssetId === selectedAssetId ? equipmentDetail : null;

  const loadDashboard = useCallback(async () => {
    if (!role) return null;
    const [equipmentData, workOrderData, analyticsData] = await Promise.all([
      api<{ equipment: Equipment[]; telemetryAvailable: boolean }>("/api/operations/equipment"),
      api<{ workOrders: WorkOrder[] }>("/api/operations/maintenance/work-orders"),
      api<Analytics>(`/api/operations/analytics/reliability?days=${windowDays}`),
    ]);
    const gateways = role === "admin" && equipmentData.telemetryAvailable
      ? (await api<{ gateways: Row[] }>("/api/gateways")).gateways : [];
    const maintenance = canManage ? await Promise.all([
        api<{ plans: Row[]; draftAssistanceAvailable: boolean }>("/api/operations/maintenance/plans"),
        api<Options>("/api/operations/maintenance/options"),
      ]) : null;
    return { equipmentData, workOrderData, analyticsData, gateways, maintenance };
  }, [canManage, role, windowDays]);

  const showDashboard = useCallback((data: Awaited<ReturnType<typeof loadDashboard>>) => {
    if (!data) return;
    setEquipment(data.equipmentData.equipment);
    setWorkOrders(data.workOrderData.workOrders);
    setAnalytics(data.analyticsData);
    setTelemetryAvailable(data.equipmentData.telemetryAvailable);
    setGateways(data.gateways);
    if (!data.equipmentData.telemetryAvailable) {
      setTelemetry(null);
      setAlarmData(null);
      setHistory(null);
      setSourceChoice("");
    }
    if (data.maintenance) {
      const [plans, options] = data.maintenance;
      setPlans(plans.plans);
      setDraftAssistanceAvailable(plans.draftAssistanceAvailable);
      setOptions(options);
    }
    const firstAssetId = data.equipmentData.equipment[0]?.id;
    if (firstAssetId) setSelectedAssetId((current) => current || firstAssetId);
  }, []);

  const refresh = useCallback(async () => showDashboard(await loadDashboard()), [loadDashboard, showDashboard]);

  useEffect(() => {
    let active = true;
    void api<{ user: User | null }>("/api/auth/status").then((result) => {
      if (!active) return;
      setUser(result.user);
      if (!result.user) setLoading(false);
    }).catch((reason: unknown) => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : "Unable to load equipment operations.");
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!role) return;
    let active = true;
    void loadDashboard().then((data) => {
      if (active) showDashboard(data);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Unable to load equipment operations.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [loadDashboard, role, showDashboard]);

  const loadAssetReadings = useCallback(async (signal?: AbortSignal) => {
    if (!selectedAssetId) return;
    const readings = telemetryAvailable ? Promise.all([
      api<TelemetryStatus>(`/api/operations/equipment/${selectedAssetId}/telemetry${sourceChoice ? `?provider=${sourceChoice}` : ""}`, { signal }),
      api<{ rules: Row[]; alarms: Row[] }>(`/api/operations/equipment/${selectedAssetId}/alarms`, { signal }),
    ]) : null;
    const [downtimeData, monitored] = await Promise.all([
      api<{ downtime: Row[] }>(`/api/operations/equipment/${selectedAssetId}/downtime`, { signal }),
      readings,
    ]);
    if (signal?.aborted) return;
    setDowntime(downtimeData.downtime);
    setDowntimeAssetId(selectedAssetId);
    if (!monitored) return;
    const [status, alarms] = monitored;
    setTelemetry(status);
    setAlarmData({ assetId: selectedAssetId, ...alarms });
    setSelectedTagId((current) => current && status.tags.some((tag) => tag.id === current)
      ? current
      : String(status.tags.find((tag) => tag.semanticType === "metric" && tag.dataType === "number")?.id ?? ""));
  }, [selectedAssetId, sourceChoice, telemetryAvailable]);

  useEffect(() => {
    if (!selectedAssetId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        await loadAssetReadings(controller.signal);
      } catch (reason) {
        if (!controller.signal.aborted) {
          setTelemetry(null);
          setAlarmData(null);
          setError(reason instanceof Error ? reason.message : "Unable to refresh equipment readings.");
        }
      } finally {
        if (!controller.signal.aborted && telemetryAvailable) timer = setTimeout(poll, 15_000);
      }
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [loadAssetReadings, selectedAssetId, telemetryAvailable]);

  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    if (selectedAssetId && selectedTagId) {
      const provider = selectedTelemetry?.provider;
      if (!provider) return;
      const load = () => {
        void api<Omit<History, "assetId" | "provider">>(`/api/operations/equipment/${selectedAssetId}/telemetry/history?tagId=${encodeURIComponent(selectedTagId)}&days=1&provider=${provider}`)
          .then((result) => { if (active) setHistory({ ...result, assetId: selectedAssetId, provider }); })
          .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load telemetry trend."); });
      };
      load();
      const timer = setInterval(load, 15_000);
      return () => { active = false; clearInterval(timer); };
    }
    return () => { active = false; };
  }, [selectedAssetId, selectedTagId, selectedTelemetry?.provider]);

  useEffect(() => {
    let active = true;
    if (selectedWorkOrderId) {
      void api<Row>(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`)
        .then((result) => { if (active) setWorkOrderDetail(result); })
        .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load work order."); });
    }
    return () => { active = false; };
  }, [selectedWorkOrderId]);

  useEffect(() => {
    let active = true;
    if (selectedAssetId) {
      void api<EquipmentDetail>(`/api/operations/equipment/${selectedAssetId}`)
        .then((result) => {
          if (!active) return;
          setEquipmentDetail(result);
          setDetailAssetId(selectedAssetId);
        })
        .catch((reason: unknown) => {
          if (active) setError(reason instanceof Error ? reason.message : "Unable to load equipment history.");
        });
    }
    return () => { active = false; };
  }, [selectedAssetId]);

  const run = async (action: () => Promise<unknown>, success: string, refreshData = true) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (refreshData) await refresh();
      if (selectedAssetId) await loadAssetReadings();
      if (selectedAssetId) {
        setEquipmentDetail(await api<EquipmentDetail>(`/api/operations/equipment/${selectedAssetId}`));
        setDetailAssetId(selectedAssetId);
      }
      if (selectedWorkOrderId) {
        setWorkOrderDetail(await api<Row>(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`));
      }
      setNotice(success);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The operation could not be completed.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = (action: (values: Record<string, FormDataEntryValue>) => Promise<unknown>, success: string) =>
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const values = formValues(event.currentTarget);
      void run(() => action(values), success);
    };

  const reload = () => void run(async () => {
    await refresh();
    if (selectedWorkOrderId) setWorkOrderDetail(await api<Row>(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`));
  }, "Equipment workspace refreshed.");

  const metricOptions = selectedTelemetry?.tags
    .filter((tag) => tag.dataType === "number" && tag.semanticType === "metric")
    .map((tag) => ({ value: tag.id, label: `${tag.label}${tag.unit ? ` (${tag.unit})` : ""}` })) ?? [];
  const selectedHistory = history?.assetId === selectedAssetId && history.tag.id === selectedTagId &&
    history.provider === selectedTelemetry?.provider ? history : null;
  const chart = useMemo(() => telemetryTrend(selectedHistory?.points ?? []), [selectedHistory]);
  const statusTag = selectedTelemetry?.tags.find((tag) => tag.semanticType === "state");
  const now = new Date(clock);
  const freshnessOf = (tag: TelemetryTag | undefined) =>
    telemetryFreshness(tag?.observedAt ?? null, now, selectedTelemetry?.staleAfterSeconds);
  const sourceConnection = selectedTelemetry ? connectionStatus(selectedTelemetry.connection, selectedTelemetry.lastSeenAt,
    now, selectedTelemetry.lastStatusAt, selectedTelemetry.disconnectedAfterSeconds) : "unknown";
  const sourceConnected = sourceConnection === "connected";
  const freshness = freshnessOf(statusTag);
  const stateLive = sourceConnected && freshness === "fresh" &&
    statusTag?.quality === "good" && statusTag.orderingState === "ordered";
  const machineState = stateLive ? statusTag?.value ?? "unknown" : "Unavailable";
  const ordersForAsset = workOrders.filter((order) => order.assetId === selectedAssetId);
  const detail = workOrderDetail as { workOrder?: Row; checklist?: Row[]; parts?: Row[]; costs?: Row[]; events?: Row[];
    agreementCoverage?: EquipmentAgreementReference[] | null;
    attachments?: { id: string; fileName: string; bytes: number }[];
    reservations?: { id: string; sku: string; location: string; bin: string; quantity: string; consumedQty: string; status: string }[];
    canReserveParts?: boolean; canRequestParts?: boolean; canRecordParts?: boolean;
    purchaseRequests?: { id: string; sku: string; quantity: string; status: string; neededBy: string | null; poNumber: string | null; orderStatus: string | null }[];
    procedures?: { id: string; identifier: string; title: string; revision: number }[]; proceduresAvailable?: boolean } | null;
  const selectedOrderStatus = String(detail?.workOrder?.status ?? selectedWorkOrder?.status ?? "");
  const selectedOrderAssignee = String(detail?.workOrder?.assigned_to ?? selectedWorkOrder?.assignedTo ?? "");
  const controlledOrder = detail?.workOrder?.controlled_workflow === true;
  const availableWorkActions = controlledOrder && user ? maintenanceActions(selectedOrderStatus, user.role).filter(([key]) =>
    key !== "verify" || (detail?.workOrder?.completed_by !== user.id && selectedOrderAssignee !== user.id),
  ) : [];

  function changeControlledOrder(action: MaintenanceAction, fields: object = {}) {
    return api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...fields }),
    });
  }
  const selectedChecklist = detail?.checklist ?? [];
  const selectedParts = detail?.parts ?? [];
  const reservations = detail?.reservations ?? [];
  const ledgerReplayKeys = useRef(new Map<string, string>());
  const pendingMaintenanceWrite = useRef(false);

  async function submitMaintenanceWrite(path: string, fields: Row, success: string) {
    if (!user || pendingMaintenanceWrite.current) return false;
    pendingMaintenanceWrite.current = true;
    const fingerprint = JSON.stringify([user.organizationId, user.id, path, fields]);
    let attempt: Awaited<ReturnType<typeof prepareBrowserReplay>> | undefined;
    try {
      const acknowledged = await run(async () => {
        attempt = await prepareBrowserReplay(ledgerReplayKeys.current, "cloudforge.maintenance-write.", fingerprint);
        await api(path, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...fields, idempotencyKey: attempt.key }),
        });
      }, success);
      if (acknowledged) attempt?.acknowledge();
      return acknowledged;
    } finally {
      pendingMaintenanceWrite.current = false;
    }
  }

  function submitMaterialRequest(event: FormEvent<HTMLFormElement>, action: "reserve" | "request_purchase") {
    event.preventDefault();
    const values = formValues(event.currentTarget);
    const quantity = normalizeOperationDecimal(String(values.quantity).trim(), 3);
    const fields = action === "reserve"
      ? { action, sku: values.sku, quantity, location: String(values.location).trim(), bin: String(values.bin).trim() }
      : { action, sku: values.sku, quantity, neededBy: values.neededBy };
    void submitMaintenanceWrite(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}/parts`, fields,
      action === "reserve" ? "Parts reserved for this work order." : "Purchase requisition saved for this work order.");
  }

  function submitEquipmentDowntime(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = formValues(form);
    const body = {
      reason: String(values.reason).trim(), notes: String(values.notes).trim(),
      startedAt: values.startedAt ? new Date(String(values.startedAt)).toISOString() : undefined,
      endedAt: values.endedAt ? new Date(String(values.endedAt)).toISOString() : undefined,
      maintenanceWorkOrderId: values.maintenanceWorkOrderId || null,
      productionDowntimeId: values.productionDowntimeId || null,
    };
    void submitMaintenanceWrite(`/api/operations/equipment/${selectedAssetId}/downtime`,body,
      "Equipment downtime recorded or linked.").then(acknowledged => { if (acknowledged) form.reset(); });
  }
  const selectedCosts = detail?.costs ?? [];
  const selectedEvents = detail?.events ?? [];
  const attachments = detail?.attachments ?? [];

  if (loading) return <main className="grid min-h-screen place-items-center bg-slate-100 text-slate-600">Connecting to equipment operations…</main>;
  if (!user) return <main className="grid min-h-screen place-items-center bg-slate-100 p-5">
    <section className="max-w-md rounded-xl border bg-white p-8 text-center shadow-sm">
      <CloudForgeBrand />
      <h1 className="text-xl font-bold">Sign in required</h1>
      <p className="my-4 text-sm text-slate-600">Sign in to view equipment, maintenance, and telemetry records.</p>
      <Link href="/" className="text-teal-700 underline">Go to sign in</Link>
    </section>
  </main>;

  return <main className="min-h-screen bg-slate-100 text-slate-800">
    <header className="bg-[#16272b] px-5 py-5 text-white lg:px-10">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-teal-200">CloudForge · Equipment operations</p>
          <CloudForgeBrand />
          <h1 className="mt-1 text-2xl font-bold">{monitoring ? "PLC Live Monitoring" : "Equipment, maintenance & monitoring"}</h1>
          <p className="mt-1 text-xs text-slate-300">Read-only equipment monitoring · simulator and customer gateway sources</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/operations" className="rounded-md border border-slate-500 px-3 py-2 text-xs font-semibold hover:bg-slate-700">Integrated operations</Link>
          {!monitoring && telemetryAvailable && <Link href="/operations/plc-monitoring" className="rounded-md border border-slate-500 px-3 py-2 text-xs font-semibold hover:bg-slate-700">PLC Live Monitoring</Link>}
          <Link href="/operations/phase3" className="rounded-md border border-slate-500 px-3 py-2 text-xs font-semibold hover:bg-slate-700">Phase 3 workflows</Link>
          <Button tone="secondary" disabled={busy} onClick={reload}>Refresh</Button>
        </div>
      </div>
    </header>

    <div className="mx-auto max-w-[1600px] space-y-5 p-4 lg:p-8">
      {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(320px,0.7fr)]">
        <Panel title="Equipment register">
          {selectedAsset && <Link className="mb-3 inline-block text-sm text-teal-900 underline" href={operationalSopHref("equipment", selectedAsset.id)}>Equipment procedures</Link>}

          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <label className="min-w-[220px] flex-1 text-xs font-semibold">
              Selected equipment
              <select value={selectedAssetId} onChange={(event) => { setSourceChoice(""); setSelectedAssetId(event.target.value); }}
                className="mt-1 h-10 w-full rounded-md border border-slate-300 bg-white px-2 text-sm">
                {!equipment.length && <option value="">No equipment available</option>}
                {equipment.map((asset) => <option key={asset.id} value={asset.id}>{asset.assetTag} · {asset.name}</option>)}
              </select>
            </label>
            {canManage && selectedAsset && <Button tone="secondary" disabled={busy || selectedAsset.status === "retired"}
              onClick={() => void run(() => api(`/api/operations/equipment/${selectedAsset.id}`, { method: "DELETE" }), "Equipment retired; its history was preserved.")}>
              Retire equipment
            </Button>}
          </div>

          {selectedAsset && <div className="grid gap-3 rounded-lg bg-slate-50 p-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div><span className="text-slate-500">Asset tag</span><strong className="mt-1 block">{selectedAsset.assetTag}</strong></div>
            <div><span className="text-slate-500">Customer site</span><strong className="mt-1 block">{format(selectedAsset.customerSite)}</strong></div>
            <div><span className="text-slate-500">Registry status</span><strong className="mt-1 block capitalize">{format(selectedAsset.status)}</strong></div>
            <div><span className="text-slate-500">Linked project</span><strong className="mt-1 block">{format(selectedAsset.projectCode)}</strong></div>
            <div><span className="text-slate-500">Manufacturer / model</span><strong className="mt-1 block">{format(selectedAsset.manufacturer)} {format(selectedAsset.model)}</strong></div>
            <div><span className="text-slate-500">Serial number</span><strong className="mt-1 block">{format(selectedAsset.serialNumber)}</strong></div>
            <div><span className="text-slate-500">Location</span><strong className="mt-1 block">{format(selectedAsset.location || selectedAsset.area)}</strong></div>
            <div><span className="text-slate-500">PLC / HMI</span><strong className="mt-1 block">{format(selectedAsset.plcModel)} / {format(selectedAsset.hmiModel)}</strong></div>
          </div>}

          {canManage && <details className="mt-4 rounded-lg border border-slate-200 p-4">
            <summary className="cursor-pointer text-xs font-bold text-teal-800">Register new equipment</summary>
            <form className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={submit(async (values) => {
              const result = await api<{ id: string }>("/api/operations/equipment", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  assetTag: values.assetTag, name: values.name, customerSite: values.customerSite,
                  location: values.location, manufacturer: values.manufacturer, model: values.model,
                  serialNumber: values.serialNumber, plcMake: values.plcMake, plcModel: values.plcModel,
                  hmiMake: values.hmiMake, hmiModel: values.hmiModel, area: values.area, notes: values.notes,
                  installedOn: values.installedOn || null, projectId: values.projectId || null, parentAssetId: values.parentAssetId || null,
                }),
              });
              setSelectedAssetId(result.id);
            }, "Equipment registered with simulated telemetry tags.")}>
              <Field label="Asset tag" name="assetTag" required/>
              <Field label="Equipment name" name="name" required/>
              <Field label="Customer site" name="customerSite" required/>
              <Field label="Location / line" name="location"/>
              <Select label="Project link" name="projectId" options={options.projects.map((project) => ({
                value: String(project.id), label: `${String(project.code)} · ${String(project.name)}`,
              }))}/>
              <Select label="Parent equipment" name="parentAssetId" options={options.equipment.map((asset) => ({
                value: String(asset.id), label: `${String(asset.assetTag)} · ${String(asset.name)}`,
              }))}/>
              <Field label="Manufacturer" name="manufacturer"/>
              <Field label="Model" name="model"/>
              <Field label="Serial number" name="serialNumber"/>
              <Field label="Installed on" name="installedOn" type="date"/>
              <Field label="PLC make" name="plcMake"/>
              <Field label="PLC model" name="plcModel"/>
              <Field label="HMI make" name="hmiMake"/>
              <Field label="HMI model" name="hmiModel"/>
              <label className="text-xs font-semibold md:col-span-2">Notes<textarea name="notes" rows={2} className="mt-1 w-full rounded-md border px-2 py-2 text-sm"/></label>
              <div><Button type="submit" disabled={busy}>Create equipment</Button></div>
            </form>
          </details>}

          {canManage && selectedAsset && <details className="mt-3 rounded-lg border border-slate-200 p-4">
            <summary className="cursor-pointer text-xs font-bold text-slate-700">Edit equipment details</summary>
            <form key={selectedAsset.id} className="mt-4 grid gap-3 md:grid-cols-2" onSubmit={submit(async (values) => {
              await api(`/api/operations/equipment/${selectedAsset.id}`, {
                method: "PATCH", headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  assetTag: values.assetTag, name: values.name, customerSite: values.customerSite,
                  location: values.location, manufacturer: values.manufacturer, model: values.model,
                  serialNumber: values.serialNumber, status: values.status, installedOn: values.installedOn || null,
                  projectId: values.projectId || null, parentAssetId: values.parentAssetId || null, plcMake: values.plcMake,
                  plcModel: values.plcModel, hmiMake: values.hmiMake, hmiModel: values.hmiModel, notes: values.notes,
                }),
              });
            }, "Equipment details updated.")}>
              <Field label="Asset tag" name="assetTag" required defaultValue={String(selectedAsset.assetTag)}/>
              <Field label="Equipment name" name="name" required defaultValue={String(selectedAsset.name)}/>
              <Field label="Customer site" name="customerSite" required defaultValue={String(selectedAsset.customerSite ?? "")}/>
              <Field label="Location / line" name="location" defaultValue={String(selectedAsset.location ?? "")}/>
              <Select label="Project link" name="projectId" defaultValue={String(selectedAsset.projectId ?? "")} options={options.projects.map((project) => ({
                value: String(project.id), label: `${String(project.code)} · ${String(project.name)}`,
              }))}/>
              <Select label="Parent equipment" name="parentAssetId" defaultValue={String(selectedAsset.parentAssetId ?? "")} options={options.equipment.filter((asset) => asset.id !== selectedAssetId).map((asset) => ({
                value: String(asset.id), label: `${String(asset.assetTag)} · ${String(asset.name)}`,
              }))}/>
              <Field label="Manufacturer" name="manufacturer" defaultValue={String(selectedAsset.manufacturer ?? "")}/>
              <Field label="Model" name="model" defaultValue={String(selectedAsset.model ?? "")}/>
              <Field label="Serial number" name="serialNumber" defaultValue={String(selectedAsset.serialNumber ?? "")}/>
              <Field label="Installed on" name="installedOn" type="date" defaultValue={String(selectedAsset.installedOn ?? "").slice(0, 10)}/>
              <label className="text-xs font-semibold">Registry status<select name="status" defaultValue={String(selectedAsset.status)}
                className="mt-1 h-10 w-full rounded-md border bg-white px-2">
                {["active","standby","maintenance","retired"].map((status) => <option key={status} value={status}>{status}</option>)}
              </select></label>
              <Field label="PLC make" name="plcMake" defaultValue={String(selectedAsset.plcMake ?? "")}/>
              <Field label="PLC model" name="plcModel" defaultValue={String(selectedAsset.plcModel ?? "")}/>
              <Field label="HMI make" name="hmiMake" defaultValue={String(selectedAsset.hmiMake ?? "")}/>
              <Field label="HMI model" name="hmiModel" defaultValue={String(selectedAsset.hmiModel ?? "")}/>
              <label className="text-xs font-semibold md:col-span-2">Notes<textarea name="notes" rows={2} defaultValue={String(selectedAsset.notes ?? "")}
                className="mt-1 w-full rounded-md border px-2 py-2 text-sm"/></label>
              <div><Button type="submit" disabled={busy}>Save equipment</Button></div>
            </form>
          </details>}
          <details className="mt-4 rounded-lg border border-slate-200 p-4" open>
            <summary className="cursor-pointer text-xs font-bold text-slate-700">Cross-department equipment history</summary>
            <ol className="mt-3 space-y-2 text-xs">
              {(selectedEquipmentDetail?.relationships ?? []).map((entry) => <li key={`${String(entry.kind)}-${String(entry.id)}`}
                className="flex flex-wrap justify-between gap-2 border-b pb-2">
                <span><strong>{formatDisplayLabel(String(entry.kind))}</strong> · {String(entry.label)} · {String(entry.detail)}</span>
                <time dateTime={String(entry.occurred_at)} className="text-slate-500">{format(entry.occurred_at)}</time>
              </li>)}
              {!selectedEquipmentDetail?.relationships.length && <li className="text-slate-500">No linked project, engineering, production, or field-service records yet.</li>}
            </ol>
            <h3 className="mb-2 mt-4 text-xs font-bold">Equipment audit trail</h3>
            <ol className="space-y-1 text-[10px]">
              {(selectedEquipmentDetail?.audit ?? []).slice(0, 10).map((entry, index) => <li key={`${String(entry.action)}-${String(entry.occurredAt)}-${index}`}>
                {String(entry.action)} · {String(entry.actor)} · {format(entry.occurredAt)}
              </li>)}
              {!selectedEquipmentDetail?.audit.length && <li className="text-slate-500">No equipment audit events yet.</li>}
            </ol>
          </details>
        </Panel>

        <Panel title="Machine monitoring">
          {!telemetryAvailable && <p className="text-sm text-slate-600">The Telemetry entitlement is required for machine monitoring and gateway configuration.</p>}
          {monitoring && telemetryAvailable && <p className="mb-3 text-sm text-slate-700">Readings refresh every 15 seconds. Simulator observations are labeled separately.</p>}
          {telemetryAvailable && !selectedAsset && <p className="text-sm text-slate-500">Register or select equipment to view telemetry.</p>}
          {telemetryAvailable && selectedAsset && <>
            <label className="mb-3 block text-xs font-semibold">Telemetry source
              <select value={selectedTelemetry?.provider ?? ""} onChange={(event) => setSourceChoice(event.target.value)}
                className="ml-2 h-9 rounded-md border bg-white px-2">
                {!selectedTelemetry && <option value="">Loading</option>}
                {(selectedTelemetry?.availableSources ?? []).map((provider) =>
                  <option key={provider} value={provider}>{provider === "gateway" ? "Customer gateway" : "Simulator"}</option>)}
              </select>
            </label>
            <div className="grid gap-3 min-[420px]:grid-cols-2">
              <div className={`min-w-0 break-words rounded-lg p-4 ${sourceConnected ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>
                <span className="text-[10px] font-bold uppercase tracking-wider">Connection</span>
                <strong role="status" aria-label="Equipment connection state" className="mt-1 block text-lg capitalize">{sourceConnection}</strong>
                <span className="text-[11px]">Last source heartbeat: {format(selectedTelemetry?.lastSeenAt)}</span>
                {selectedTelemetry?.lastError && <p className="text-[11px]">{selectedTelemetry.lastError}</p>}
              </div>
              <div className={`min-w-0 break-words rounded-lg p-4 ${stateLive ? "bg-teal-50 text-teal-900" : "bg-amber-50 text-amber-900"}`}>
                <span className="text-[10px] font-bold uppercase tracking-wider">Machine state</span>
                <strong className="mt-1 block text-lg capitalize">{String(machineState)}</strong>
                <span className="text-[11px]">{stateLive ? "Current reading" : "Not live"} · {freshness} · quality {statusTag?.quality ?? "missing"}</span>
              </div>
            </div>
            {canManage && <div className="mt-4 flex flex-wrap items-end gap-2">
              <label className="text-xs font-semibold">Simulated scenario<select value={simulationMode} onChange={(event) => setSimulationMode(event.target.value)}
                className="mt-1 block h-10 rounded-md border bg-white px-2">
                {["normal","stopped","fault","stale","offline","out_of_order","invalid"].map((mode) => <option key={mode} value={mode}>{mode.replace("_"," ")}</option>)}
              </select></label>
              <Button disabled={busy} onClick={() => void run(async () => {
                await api("/api/operations/telemetry/simulate", {
                  method: "POST", headers: { "content-type": "application/json" },
                  body: JSON.stringify({ assetId: selectedAsset.id, mode: simulationMode }),
                });
              }, `Simulated ${simulationMode.replace("_"," ")} telemetry recorded.`)}>Generate simulated sample</Button>
            </div>}
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {selectedTelemetry?.tags.map((tag) => <div key={tag.id} className="rounded-lg border border-slate-100 p-3 text-xs">
                <div className="flex justify-between gap-2"><strong>{tag.label}</strong><span className={`rounded px-2 py-0.5 ${tag.quality === "good" ? "bg-emerald-50 text-emerald-800" : tag.quality === "bad" ? "bg-rose-50 text-rose-800" : "bg-amber-50 text-amber-800"}`}>
                  {tag.quality === "bad" ? "invalid / bad" : tag.quality ?? "no sample"}
                </span></div>
                <p className="mt-1 text-lg font-bold">{format(tag.value)}{tag.unit ? ` ${tag.unit}` : ""}</p>
                <p className="text-[10px] text-slate-500">{sourceConnected && freshnessOf(tag) === "fresh" && tag.quality === "good" && tag.orderingState === "ordered" ? "Current" : "Cached / not live"} · {freshnessOf(tag)} · {tag.orderingState === "out_of_order" ? "delayed / out of order" : tag.orderingState ?? "no sample"} · observed {format(tag.observedAt)}</p>
              </div>)}
            </div>
            <div className="mt-5">
              <label className="text-xs font-semibold">Trend<select value={selectedTagId} onChange={(event) => setSelectedTagId(event.target.value)}
                className="ml-2 h-9 rounded-md border bg-white px-2">
                {!metricOptions.length && <option value="">No numeric metrics</option>}
                {metricOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select></label>
              {selectedHistory && <>
                <figure className="mt-3 rounded-lg bg-slate-50 p-3">
                  <figcaption className="text-xs font-semibold">{selectedHistory.tag.label} trend{selectedHistory.tag.unit ? ` (${selectedHistory.tag.unit})` : ""} · last 24 hours</figcaption>
                  {chart.coordinates ? <svg viewBox="0 0 300 125" role="img" aria-label={`${selectedHistory.tag.label} numeric trend`} className="mt-2 h-36 w-full">
                    <line x1="10" y1="110" x2="290" y2="110" stroke="#94a3b8" strokeWidth="1"/>
                    <polyline points={chart.coordinates} fill="none" stroke="#0f766e" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round"/>
                  </svg> : <p className="py-8 text-center text-xs text-slate-500">A trend requires two good, in-order numeric samples from different times.</p>}
                  <p className="text-[10px] text-slate-500">{chart.eligibleSamples} of {selectedHistory.points.length} samples eligible for the trend.</p>
                </figure>
                <div role="region" aria-label="Recent telemetry samples" tabIndex={0} className="equipment-scroll mt-2 max-h-40 overflow-auto focus-visible:outline-2 focus-visible:outline-teal-800">
                  <table className="w-full text-left text-[10px]">
                    <caption className="sr-only">Recent telemetry samples</caption>
                    <thead><tr><th className="p-1">Observed</th><th className="p-1">Value</th><th className="p-1">Quality / order</th></tr></thead>
                    <tbody>{selectedHistory.points.slice(-8).reverse().map((point, index) => <tr key={`${point.timestamp}-${index}`} className="border-t">
                      <td className="p-1">{format(point.timestamp)}</td><td className="p-1">{format(point.value)}</td>
                      <td className="p-1">{point.quality} {point.orderingState === "out_of_order" ? "· delayed/out of order" : ""}</td>
                    </tr>)}</tbody>
                  </table>
                </div>
              </>}
            </div>
            <div className="mt-5">
              <h3 className="mb-2 text-xs font-bold">Equipment alarms</h3>
              <p className="mb-2 text-xs text-slate-600">CloudForge acknowledgement does not reset a PLC or safety system. Alarms clear only when a fresh, good reading no longer matches.</p>
              <ol className="space-y-2 text-xs">
                {(selectedAlarms?.alarms ?? []).map((entry) => <li key={String(entry.id)} className="rounded border p-2">
                  <strong>{String(entry.name)} · {String(entry.severity)} · {String(entry.provider)} · {entry.clearedAt ? "cleared" : "active"}</strong>
                  <p>Triggered {format(entry.triggeredAt)} · value {format(entry.triggerValue)} · {entry.acknowledgedAt ? `acknowledged by ${format(entry.acknowledgedBy)} at ${format(entry.acknowledgedAt)}` : "not acknowledged"}</p>
                  {canManage && !entry.acknowledgedAt && <Button tone="secondary" disabled={busy} onClick={() => void run(
                    () => api(`/api/operations/equipment/${selectedAsset.id}/alarms/${String(entry.id)}`, { method: "POST" }),
                    "Alarm acknowledged in CloudForge only.",
                  )}>Acknowledge</Button>}
                  {canManage && <details className="my-2">
                    <summary className="cursor-pointer font-semibold text-teal-900">Request condition-based maintenance</summary>
                    <form className="mt-2 space-y-2" onSubmit={submit(async values => {
                      const result = await api<{ id: string }>("/api/operations/maintenance/work-orders", {
                        method: "POST", headers: { "content-type": "application/json" },
                        body: JSON.stringify({
                          assetId: selectedAsset.id, sourceAlarmId: entry.id, title: values.alarmWorkTitle,
                          description: values.alarmWorkDescription, workType: "condition", controlledWorkflow: true,
                          idempotencyKey: "alarm-" + String(entry.id),
                        }),
                      });
                      setSelectedWorkOrderId(result.id);
                    }, "Maintenance request linked to the alarm.")}>
                      <Field label="Work request title" name="alarmWorkTitle" required />
                      <label className="block">Observations and requested work
                        <textarea name="alarmWorkDescription" required rows={2} maxLength={2000} className="mt-1 w-full rounded-md border p-2 text-sm" />
                      </label>
                      <Button type="submit" disabled={busy}>Submit alarm-linked request</Button>
                    </form>
                  </details>}
                  <details><summary>History</summary><ol>{(entry.events as Row[]).map((event, index) =>
                    <li key={`${String(event.at)}-${index}`}>{String(event.action)} · {format(event.at)} · {format(event.actor)} {event.value != null ? `· ${format(event.value)}` : ""}</li>
                  )}</ol></details>
                </li>)}
                {!selectedAlarms?.alarms.length && <li className="text-slate-500">No alarms recorded.</li>}
              </ol>
              {canManage && <details className="mt-3 rounded border p-3">
                <summary className="cursor-pointer text-xs font-bold">Add an alarm rule</summary>
                <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={submit(async (values) => {
                  await api(`/api/operations/equipment/${selectedAsset.id}/alarms`, {
                    method: "POST", headers: { "content-type": "application/json" },
                    body: JSON.stringify({ name: values.name, tagId: values.tagId, condition: values.condition,
                      threshold: values.threshold, severity: values.severity, debounceSamples: Number(values.debounceSamples) }),
                  });
                }, "Alarm rule added.")}>
                  <Field label="Rule name" name="name" required/>
                  <Select label="Telemetry tag" name="tagId" required options={(selectedTelemetry?.tags ?? []).map((tag) => ({ value: tag.id, label: tag.label }))}/>
                  <Select label="Condition" name="condition" required options={["above","below","equals"].map((value) => ({ value, label: value }))}/>
                  <Field label="Threshold or state" name="threshold" required/>
                  <Select label="Severity" name="severity" required options={["low","medium","high","critical"].map((value) => ({ value, label: value }))}/>
                  <Field label="Consecutive matching samples (1–10)" name="debounceSamples" type="number" min="1" defaultValue="1" required/>
                  <div><Button type="submit" disabled={busy}>Add rule</Button></div>
                </form>
                <ul className="mt-3 text-xs">{(selectedAlarms?.rules ?? []).map((rule) => <li key={String(rule.id)}>
                  {String(rule.name)} · {String(rule.tagLabel)} {String(rule.condition)} {String(rule.threshold)} · {String(rule.severity)} · {String(rule.debounceSamples)} sample(s) · {rule.enabled ? "enabled" : "paused"}{" "}
                  <button type="button" className="text-teal-800 underline" disabled={busy} onClick={() => void run(
                    () => api(`/api/operations/equipment/${selectedAsset.id}/alarms/rules/${String(rule.id)}`, {
                      method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: !rule.enabled }),
                    }), rule.enabled ? "Alarm rule paused." : "Alarm rule enabled.",
                  )}>{rule.enabled ? "Pause" : "Enable"}</button>
                  <details className="mb-2 mt-1 rounded border p-2">
                    <summary className="cursor-pointer text-teal-800">Edit rule</summary>
                    <p className="mt-1 text-slate-600">Active alarms must clear before editing. Pending debounce counts reset when settings change.</p>
                    <form key={`${String(rule.condition)}:${String(rule.threshold)}:${String(rule.severity)}:${String(rule.debounceSamples)}`}
                      className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={submit(async (values) => {
                        await api(`/api/operations/equipment/${selectedAsset.id}/alarms/rules/${String(rule.id)}`, {
                          method: "PUT", headers: { "content-type": "application/json" },
                          body: JSON.stringify({ condition: values.condition, threshold: values.threshold,
                            severity: values.severity, debounceSamples: Number(values.debounceSamples) }),
                        });
                      }, "Alarm rule updated.")}>
                      <Select label="Condition" name="condition" required defaultValue={String(rule.condition)}
                        options={["above","below","equals"].map((value) => ({ value, label: value }))}/>
                      <Field label="Threshold or state" name="threshold" required defaultValue={String(rule.threshold)}/>
                      <Select label="Severity" name="severity" required defaultValue={String(rule.severity)}
                        options={["low","medium","high","critical"].map((value) => ({ value, label: value }))}/>
                      <Field label="Consecutive matching samples (1–10)" name="debounceSamples" type="number" min="1"
                        required defaultValue={String(rule.debounceSamples)}/>
                      <div><Button type="submit" disabled={busy}>Save rule</Button></div>
                    </form>
                  </details>
                </li>)}</ul>
              </details>}
            </div>
            <div className="mt-5">
              <h3 className="mb-2 text-xs font-bold">State and alarm timeline</h3>
              <ol className="max-h-44 space-y-2 overflow-auto text-xs">
                {(selectedTelemetry?.events ?? []).slice(0, 20).map((event) => <li key={String(event.id)} className="border-l-2 border-teal-300 pl-3">
                  <strong className="capitalize">{String(event.tagName)}: {String(event.value || "No alarm")}</strong>
                  <span className="ml-2 text-slate-500">{format(event.observedAt)} · {String(event.quality)}{event.orderingState === "out_of_order" ? " · out of order" : ""}</span>
                </li>)}
                {!selectedTelemetry?.events.length && <li className="text-slate-500">No telemetry events recorded.</li>}
              </ol>
            </div>
          </>}
        </Panel>
      </div>

      {telemetryAvailable && user.role === "admin" && selectedAsset && <Panel title="Customer gateway administration">
        <p className="mb-3 text-xs text-slate-600">Register an Ed25519 public key and explicitly allowed tags. Never paste a private key or password here. One gateway source per equipment is supported.</p>
        <details className="mb-4 rounded border p-3">
          <summary className="cursor-pointer text-xs font-semibold">Configure a read-only telemetry tag</summary>
          <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={event => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            void run(async () => {
              await api(`/api/operations/equipment/${selectedAsset.id}/telemetry`, {
                method: "POST", headers: { "content-type": "application/json" },
                body: JSON.stringify({ tagName: data.get("tagName"), label: data.get("label"), dataType: data.get("dataType"),
                  unit: data.get("unit"), allowCurrentGateway: data.has("allowCurrentGateway") }),
              });
              form.reset();
            }, "Telemetry tag saved. Map its tag name in the customer gateway configuration.");
          }}>
            <Field label="Gateway tag name" name="tagName" required maxLength={120}/>
            <Field label="Display label" name="label" required maxLength={160}/>
            <Select label="Value type" name="dataType" required options={[
              { value: "number", label: "Number" }, { value: "boolean", label: "Boolean" }, { value: "string", label: "Text" },
            ]}/>
            <Field label="Unit for numeric values" name="unit" maxLength={24}/>
            {selectedTelemetry?.availableSources.includes("gateway") && <label className="text-xs sm:col-span-2">
              <input type="checkbox" name="allowCurrentGateway"/> Allow the equipment’s registered gateway to report this tag
            </label>}
            <div><Button type="submit" disabled={busy}>Save telemetry tag</Button></div>
          </form>
        </details>
        <form className="grid gap-3 md:grid-cols-2" onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void run(() => api("/api/gateways", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({
              name: data.get("name"), publicKey: data.get("publicKey"),
              expiresAt: data.get("expiresAt") ? new Date(String(data.get("expiresAt"))).toISOString() : "",
              tagIds: data.getAll("tagIds"),
            }),
          }), "Gateway registered. Copy its ID into the gateway configuration.");
        }}>
          <Field label="Gateway name" name="name" required/>
          <Field label="Credential expiry (local time)" name="expiresAt" type="datetime-local" required/>
          <label className="block text-xs font-semibold md:col-span-2">Ed25519 public key (PEM)
            <textarea name="publicKey" required rows={4} className="mt-1 block w-full rounded-md border p-2 font-mono text-xs"/>
          </label>
          <fieldset className="text-xs md:col-span-2"><legend className="font-semibold">Allowed tags for {selectedAsset.assetTag}</legend>
            <div className="mt-2 flex flex-wrap gap-3">{(selectedTelemetry?.tags ?? []).map((tag) =>
              <label key={tag.id}><input type="checkbox" name="tagIds" value={tag.id}/> {tag.label} ({tag.tagName})</label>)}</div>
          </fieldset>
          <div><Button type="submit" disabled={busy}>Register gateway</Button></div>
        </form>
        <ul className="mt-4 space-y-3 text-xs">{gateways.map((gateway) => <li key={String(gateway.id)} className="rounded border p-3">
          <strong>{String(gateway.name)}</strong> · ID {String(gateway.id)} · {gateway.revokedAt ? "revoked" : gateway.enabled ? "enabled" : "disabled"} · expires {format(gateway.expiresAt)} · {String(gateway.tagCount)} tags
          {!gateway.revokedAt && <div className="mt-2 flex flex-wrap gap-2">
            <Button tone="secondary" disabled={busy} onClick={() => void run(
              () => api(`/api/gateways/${String(gateway.id)}`, { method: "PATCH", headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: gateway.enabled ? "disable" : "enable" }) }), "Gateway status updated.",
            )}>{gateway.enabled ? "Disable" : "Enable"}</Button>
            <Button tone="secondary" disabled={busy} onClick={() => {
              if (!window.confirm("Revoke this gateway permanently?")) return;
              void run(() => api(`/api/gateways/${String(gateway.id)}`, { method: "PATCH", headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: "revoke" }) }), "Gateway revoked.");
            }}>Revoke</Button>
            <details><summary className="cursor-pointer rounded border px-3 py-2">Rotate public key</summary>
              <form className="mt-2 grid gap-2" onSubmit={submit(async (values) => {
                await api(`/api/gateways/${String(gateway.id)}`, { method: "PATCH", headers: { "content-type": "application/json" },
                  body: JSON.stringify({ action: "rotate", publicKey: values.publicKey,
                    expiresAt: new Date(String(values.expiresAt)).toISOString() }) });
              }, "Gateway credential rotated.")}>
                <Field label="New expiry (local time)" name="expiresAt" type="datetime-local" required/>
                <label>New Ed25519 public key<textarea name="publicKey" required rows={4} className="block w-full rounded border p-2 font-mono"/></label>
                <div><Button type="submit" disabled={busy}>Rotate key</Button></div>
              </form>
            </details>
          </div>}
        </li>)}</ul>
      </Panel>}

      <div className={canManage ? "grid gap-5 xl:grid-cols-2" : "grid gap-5"}>
        {canManage && <Panel title="Preventive maintenance plans">
          <form className="grid gap-3 md:grid-cols-2" onChange={event => {
            if (event.target instanceof HTMLSelectElement && event.target.name === "assetId") setPlanAssetId(event.target.value);
          }} onSubmit={submit(async (values) => {
            const checklist = String(values.checklist ?? "").split(/\r?\n/).map((label) => label.trim()).filter(Boolean).map((label) => ({ label, required: true }));
            await api("/api/operations/maintenance/plans", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({
                assetId: values.assetId, name: values.name, description: values.description,
                priority: values.priority, triggerType: values.triggerType,
                intervalDays: values.intervalDays ? Number(values.intervalDays) : undefined,
                nextDueAt: values.nextDueAt ? new Date(String(values.nextDueAt)).toISOString() : undefined,
                intervalValue: values.intervalValue, nextDueValue: values.nextDueValue,
                assignedTo: values.assignedTo || null, checklist,
                ...(planSource && { sourceSopRevisionId: planSource.id, reviewed: values.sourceReviewed === "on" }),
              }),
            });
            if (planSource) {
              setPlanSource(null);
              setPlanChecklist("");
            }
          }, "Maintenance plan created.")}>
            <Select label="Equipment" name="assetId" required options={options.equipment.map((item) => ({
              value: String(item.id), label: `${String(item.assetTag)} · ${String(item.name)}`,
            }))}/>
            <Field label="Plan name" name="name" required/>
            <Select label="Trigger" name="triggerType" required options={[
              { value: "calendar", label: "Calendar interval" },
              ...(telemetryAvailable ? [{ value: "runtime", label: "Runtime counter" }, { value: "cycle", label: "Cycle counter" }] : []),
            ]}/>
            <Select label="Priority" name="priority" options={["low","normal","high","critical"].map((value) => ({ value,label:value }))}/>
            <Field label="Calendar interval (days)" name="intervalDays" type="number" min="1"/>
            <Field label="First due date/time" name="nextDueAt" type="datetime-local"/>
            {telemetryAvailable && <>
              <Field label="Runtime / cycle interval" name="intervalValue" type="number" min="0.001" step="0.001"/>
              <Field label="First counter threshold" name="nextDueValue" type="number" min="0.001" step="0.001"/>
            </>}
            {!telemetryAvailable && <p className="text-xs text-slate-600 md:col-span-2">Meter-based plans require the Telemetry entitlement.</p>}
            <Select label="Default assignee" name="assignedTo" options={options.users.map((member) => ({
              value: String(member.id), label: `${String(member.displayName)} · ${String(member.role)}`,
            }))}/>
            <label className="text-xs font-semibold md:col-span-2">Work description<input name="description" className="mt-1 h-10 w-full rounded-md border px-2 text-sm"/></label>
            <label className="text-xs font-semibold md:col-span-2">Checklist (one required step per line)<textarea name="checklist" rows={3}
              value={planChecklist} onChange={event => setPlanChecklist(event.target.value)}
              className="mt-1 w-full rounded-md border px-2 py-2 text-sm"/></label>
            {draftAssistanceAvailable && !planSource && <MaintenanceDraftAssistance key={planAssetId} assetId={planAssetId} onUse={(source, checks) => {
              setPlanSource({ ...source, assetId: planAssetId });
              setPlanChecklist(current => [...new Set([...current.split(/\r?\n/).map(line => line.trim()).filter(Boolean), ...checks])].join("\n"));
            }}/>}
            {planSource && <div className="space-y-2 md:col-span-2">
              <Link className="text-xs font-semibold text-teal-800 underline" href={operationalSopHref("equipment", planSource.assetId, planSource.id)}>
                Source {planSource.identifier} · Revision {planSource.revision}
              </Link>
              {planSource.assetId === planAssetId ? <label key={planSource.id} className="flex items-start gap-2 text-xs">
                <input type="checkbox" name="sourceReviewed" required />
                I reviewed the published procedure, checklist and schedule.
              </label> : <p role="alert" className="text-xs text-red-700">Select the original equipment or clear the assisted draft.</p>}
              <Button tone="secondary" onClick={() => { setPlanSource(null); setPlanChecklist(""); }}>Clear assisted draft and checklist</Button>
            </div>}
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <Button type="submit" disabled={busy || Boolean(planSource && planSource.assetId !== planAssetId)}>Create plan</Button>
              <Button tone="secondary" disabled={busy} onClick={() => void run(async () => {
                const result = await api<{ workOrdersGenerated: number }>("/api/operations/maintenance/scheduler", { method: "POST" });
                setNotice(`${result.workOrdersGenerated} due work order(s) generated.`);
              }, "Maintenance schedule checked.")}>Generate due work orders</Button>
            </div>
          </form>
          <div role="region" aria-label="Preventive maintenance schedule" tabIndex={0} className="equipment-scroll mt-5 overflow-x-auto focus-visible:outline-2 focus-visible:outline-teal-800">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Preventive maintenance schedule</caption>
              <thead><tr className="border-b text-[10px] uppercase text-slate-500"><th className="p-2">Equipment / plan</th><th className="p-2">Trigger</th><th className="p-2">Next due</th><th className="p-2">State</th><th className="p-2">Actions</th></tr></thead>
              <tbody>{plans.map((plan) => <tr key={String(plan.id)} className="border-b">
                <td className="p-2">{String(plan.assetTag)} · {String(plan.name)}</td>
                <td className="p-2">{String(plan.triggerType)} · {format(plan.intervalDays ?? plan.intervalValue)}</td>
                <td className="p-2">{format(plan.nextDueAt ?? plan.nextDueValue)}</td>
                <td className="p-2">{plan.sourceCurrent === false ? "Procedure review required" : !telemetryAvailable && plan.triggerType !== "calendar" ? "Telemetry required" : plan.isActive ? "Active" : "Paused"} · {String(plan.checklistCount)} checklist items</td>
                <td className="p-2"><button disabled={busy || (!plan.isActive && (plan.sourceCurrent === false || (!telemetryAvailable && plan.triggerType !== "calendar")))} className="text-teal-800 underline disabled:opacity-50" onClick={() => void run(() =>
                  api(`/api/operations/maintenance/plans/${String(plan.id)}`, {
                    method: "PATCH", headers: { "content-type": "application/json" },
                    body: JSON.stringify({ isActive: !plan.isActive }),
                  }), plan.isActive ? "Maintenance plan paused." : "Maintenance plan activated.")}>
                  {plan.isActive ? "Pause" : "Activate"}
                </button></td>
              </tr>)}
              {!plans.length && <tr><td className="p-3 text-slate-500" colSpan={5}>No maintenance plans yet.</td></tr>}</tbody>
            </table>
          </div>
        </Panel>}

        <Panel title="Maintenance work orders">
          {canManage && <form className="grid gap-3 md:grid-cols-2" onSubmit={event => {
            event.preventDefault();
            if (dictationPending) return;
            const form = event.currentTarget;
            const values = formValues(form);
            const checklist = String(values.checklist ?? "").split(/\r?\n/).map((label) => label.trim()).filter(Boolean).map((label) => ({ label, required: true }));
            void submitMaintenanceWrite("/api/operations/maintenance/work-orders", {
              assetId: values.assetId, title: String(values.title).trim(), description: String(values.description).trim(),
              workType: values.workType, priority: values.priority, dueAt: values.dueAt ? new Date(String(values.dueAt)).toISOString() : undefined,
              assignedTo: values.assignedTo || null, checklist, controlledWorkflow: true,
            }, "Maintenance work request created.").then(acknowledged => {
              if (acknowledged) { form.reset(); setWorkDescription(""); }
            });
          }}>
            <Select label="Equipment" name="assetId" required options={options.equipment.map((item) => ({
              value: String(item.id), label: `${String(item.assetTag)} · ${String(item.name)}`,
            }))}/>
            <Field label="Work order title" name="title" required/>
            <Select label="Work type" name="workType" required options={maintenanceWorkTypes.map(value => ({ value, label: formatDisplayLabel(value) }))}/>
            <Select label="Priority" name="priority" options={["low","normal","high","critical"].map((value) => ({ value,label:value }))}/>
            <Field label="Due date/time" name="dueAt" type="datetime-local"/>
            <Select label="Assignee" name="assignedTo" options={options.users.map((member) => ({
              value: String(member.id), label: `${String(member.displayName)} · ${String(member.role)}`,
            }))}/>
            <div className="space-y-2 md:col-span-2">
              <label className="block text-xs font-semibold">Description<textarea name="description" rows={3} maxLength={2000}
                className="mt-1 w-full rounded-md border px-2 py-2 text-sm" value={workDescription} onChange={event => setWorkDescription(event.target.value)} /></label>
              <LocalDictation disabled={busy} onCaptureChange={setDictationPending}
                onTranscript={text => setWorkDescription(current => [current.trim(),text].filter(Boolean).join(" ").slice(0,2000))} />
            </div>
            <label className="text-xs font-semibold md:col-span-2">Checklist (one step per line)<textarea name="checklist" rows={2} className="mt-1 w-full rounded-md border px-2 py-2 text-sm"/></label>
            <div className="md:col-span-2"><Button type="submit" disabled={busy || dictationPending}>Create work order</Button></div>
          </form>}
          <div className="mt-5">
            <label className="text-xs font-semibold">Open a work order<select value={selectedWorkOrderId} onChange={(event) => setSelectedWorkOrderId(event.target.value)}
              className="mt-1 h-10 w-full rounded-md border bg-white px-2">
              <option value="">{workOrders.length ? "Choose a work order" : "No work orders available"}</option>
              {workOrders.map((order) => <option key={order.id} value={order.id}>{String(order.assetTag)} · {order.title} · {order.status}</option>)}
            </select></label>
            <div role="region" aria-label="Equipment work orders" tabIndex={0} className="equipment-scroll mt-3 max-h-52 overflow-auto focus-visible:outline-2 focus-visible:outline-teal-800">
              <table className="w-full text-left text-xs">
                <thead><tr className="border-b text-[10px] uppercase text-slate-500"><th className="p-2">Work order</th><th className="p-2">Due / assigned</th><th className="p-2">Status</th></tr></thead>
                <tbody>{ordersForAsset.map((order) => <tr key={order.id} className="border-b">
                  <td className="p-2"><button className="font-semibold text-teal-800 underline" onClick={() => setSelectedWorkOrderId(order.id)}>{order.title}</button><span className="ml-1 text-slate-500">({order.workType})</span></td>
                  <td className="p-2">{format(order.dueAt)} · {format(order.assigneeName)}</td><td className="p-2">{order.status}</td>
                </tr>)}
                {!ordersForAsset.length && <tr><td className="p-2 text-slate-500" colSpan={3}>No work orders have been created.</td></tr>}</tbody>
              </table>
            </div>
          </div>
        </Panel>
      </div>

      {selectedWorkOrderId && detail?.workOrder && String(detail.workOrder.id) === selectedWorkOrderId && <Panel title={`Work order · ${String(detail.workOrder.title)}`}>
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded bg-slate-100 px-2 py-1">{formatDisplayLabel(selectedOrderStatus)}</span>
          <span>Due {format(detail.workOrder.due_at)}</span>
          <span>Assigned to {format(detail.workOrder.assigneeName)}</span>
          <span>Total net cost {format(detail.workOrder.totalCost)}</span>
          <Button tone="secondary" disabled={busy} onClick={() => { setSelectedWorkOrderId(""); setWorkOrderDetail(null); }}>Close details</Button>
          {!controlledOrder && selectedOrderStatus === "scheduled" && <Button disabled={busy || (user.role === "viewer" && selectedOrderAssignee !== user.id)}
            onClick={() => void run(() => api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`, {
              method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "start" }),
            }), "Maintenance work order started.")}>Start</Button>}
          {!controlledOrder && selectedOrderStatus === "in_progress" && <Button disabled={busy || (user.role === "viewer" && selectedOrderAssignee !== user.id)}
            onClick={() => void run(() => api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`, {
              method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "complete" }),
            }), "Maintenance work order completed.")}>Complete</Button>}
          {!controlledOrder && canManage && selectedOrderStatus === "completed" && <Button disabled={busy} onClick={() => void run(() =>
            api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`, {
              method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "close" }),
            }), "Maintenance work order closed.")}>Close work order</Button>}
          {!controlledOrder && canManage && selectedOrderStatus === "scheduled" && <Button tone="secondary" disabled={busy} onClick={() => void run(() =>
            api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}`, {
              method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "cancel" }),
            }), "Maintenance work order cancelled.")}>Cancel</Button>}
          {availableWorkActions.filter(([key]) => !["schedule", "assign", "complete"].includes(key)).map(([key, transition]) =>
            <Button key={key} disabled={busy} onClick={() => {
              if (key === "cancel" && !window.confirm("Cancel this work order?")) return;
              void run(() => changeControlledOrder(key), "Work order updated.");
            }}>{transition.label}</Button>
          )}
        </div>
        {Array.isArray(detail.agreementCoverage) && <section className="mb-4 space-y-2" aria-labelledby="maintenance-agreement-coverage">
          <h3 className="text-sm font-semibold" id="maintenance-agreement-coverage">Active customer coverage</h3>
          <EquipmentAgreementCoverage agreements={detail.agreementCoverage}/>
        </section>}
        {controlledOrder && <div className="mb-4 space-y-3 text-sm">
          {typeof detail.workOrder.scheduled_start_at === "string" && <p>Scheduled {format(detail.workOrder.scheduled_start_at)} to {format(detail.workOrder.scheduled_end_at)}</p>}
          {typeof detail.workOrder.completion_notes === "string" && detail.workOrder.completion_notes && <p className="break-words">Completion notes: {detail.workOrder.completion_notes}</p>}
          {availableWorkActions.some(([key]) => key === "schedule") && <form className="grid gap-2 sm:grid-cols-2" onSubmit={submit(async values => {
            await changeControlledOrder("schedule", {
              scheduledStartAt: new Date(String(values.start)).toISOString(), scheduledEndAt: new Date(String(values.end)).toISOString(),
            });
          }, "Work order schedule saved.")}>
            <label>Scheduled start<input className="block rounded border p-2" name="start" type="datetime-local" required defaultValue={localDateTime(detail.workOrder.scheduled_start_at)} /></label>
            <label>Scheduled end<input className="block rounded border p-2" name="end" type="datetime-local" required defaultValue={localDateTime(detail.workOrder.scheduled_end_at)} /></label>
            <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Save schedule</Button></div>
          </form>}
          {availableWorkActions.some(([key]) => key === "assign") && <form className="space-y-2" onSubmit={submit(async values => {
            await changeControlledOrder("assign", { assignedTo: values.assignee });
          }, "Technician assigned.")}>
            <Select label="Technician" name="assignee" required options={options.users.map(member => ({ value: String(member.id), label: String(member.displayName) }))}/>
            <Button type="submit" disabled={busy}>Assign technician</Button>
          </form>}
          {availableWorkActions.some(([key]) => key === "complete") && <form className="space-y-2" onSubmit={submit(async values => {
            await changeControlledOrder("complete", { notes: values.notes });
          }, "Work submitted for verification.")}>
            <label className="block">Completion notes<textarea className="block w-full rounded border p-2" name="notes" required maxLength={2000} rows={3} /></label>
            <Button type="submit" disabled={busy}>Submit completed work</Button>
          </form>}
        </div>}

        {detail.proceduresAvailable && <section aria-labelledby="maintenance-procedures-title" className="mb-5 space-y-2">
          <h3 id="maintenance-procedures-title" className="text-sm font-bold">Published procedures</h3>
          {detail.procedures?.length ? <ul className="space-y-1 text-sm">
            {detail.procedures.map(procedure => <li key={procedure.id} className="break-words">
              <Link className="text-teal-900 underline" href={operationalSopHref("maintenance", selectedWorkOrderId, procedure.id)}>
                {procedure.identifier} · {procedure.title} · Revision {procedure.revision}
              </Link>
            </li>)}
          </ul> : <p className="text-sm text-slate-600">No published procedures for this work order or equipment.</p>}
        </section>}

        <section aria-labelledby="maintenance-attachments-title" className="mb-5 space-y-2">
          <h3 id="maintenance-attachments-title" className="text-sm font-bold">Work order attachments</h3>
          {attachments.length ? <ul className="space-y-1 text-sm">
            {attachments.map(file => <li key={file.id} className="break-all">
              <a className="text-teal-900 underline" href={`/api/operations/maintenance/work-orders/${selectedWorkOrderId}/attachments/${file.id}`}>{file.fileName}</a>
              {` (${file.bytes.toLocaleString()} bytes)`}
            </li>)}
          </ul> : <p className="text-sm text-slate-600">No attachments.</p>}
          {maintenanceEvidenceEditable(selectedOrderStatus) && (user.role !== "viewer" || selectedOrderAssignee === user.id) && (
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
              event.preventDefault();
              const form = event.currentTarget;
              const file = new FormData(form).get("evidence");
              if (!(file instanceof File)) return;
              void run(async () => {
                await api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}/attachments`, {
                  method: "POST", body: file,
                  headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) },
                });
                form.reset();
              }, "Attachment saved.");
            }}>
              <label className="block min-w-0 text-sm">Evidence file <input type="file" name="evidence" required className="block w-full max-w-full rounded border p-2" /></label>
              <Button type="submit" disabled={busy}>Attach evidence</Button>
            </form>
          )}
        </section>

        <div className="grid gap-5 lg:grid-cols-2">
          <section aria-labelledby="checklist-title">
            <h3 id="checklist-title" className="mb-2 text-sm font-bold">Checklist</h3>
            <div className="space-y-2">
              {selectedChecklist.map((item) => <div key={String(item.id)} className="flex flex-wrap items-center gap-2 rounded border p-2 text-xs">
                <span className="min-w-[180px] flex-1">{String(item.label)}{item.required ? " *" : ""}</span>
                {["scheduled","assigned","in_progress"].includes(selectedOrderStatus) ? <select aria-label={`Result for ${String(item.label)}`}
                  value={String(item.result)} onChange={(event) => void run(() => api(
                    `/api/operations/maintenance/work-orders/${selectedWorkOrderId}/checklist/${String(item.id)}`,
                    { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ result: event.target.value }) },
                  ), "Checklist result saved.")} className="h-9 rounded border bg-white px-2">
                  {["pending","pass","fail","not_applicable"].map((result) => <option key={result} value={result}>{result.replace("_"," ")}</option>)}
                </select> : <strong>{String(item.result)}</strong>}
              </div>)}
              {!selectedChecklist.length && <p className="text-xs text-slate-500">No checklist steps are required.</p>}
            </div>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-bold">Part reservations</h3>
            {detail?.canReserveParts && options.items.length > 0 && <form className="grid gap-2 sm:grid-cols-2" onSubmit={event => submitMaterialRequest(event,"reserve")}>
              <Select label="Part to reserve" name="sku" required options={options.items.map(item => ({ value: String(item.sku), label: `${String(item.sku)} · ${String(item.name)}` }))}/>
              <Field label="Reservation quantity" name="quantity" type="number" min="0.001" step="0.001" required/>
              <Field label="Reservation location" name="location" required/>
              <Field label="Reservation bin" name="bin" required/>
              <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Reserve parts</Button></div>
            </form>}
            <ul className="mb-4 mt-2 space-y-2 text-xs">
              {reservations.map(reservation => <li key={reservation.id} className="flex flex-wrap items-center gap-2 border-b py-2">
                <span className="min-w-0 break-words">{reservation.sku} · {reservation.location}/{reservation.bin} · {reservation.consumedQty} of {reservation.quantity} issued · {formatDisplayLabel(reservation.status)}</span>
                {canManage && reservation.status === "reserved" && <Button type="button" disabled={busy} onClick={() => void run(
                  () => api(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}/parts`, {
                    method: "POST", headers: { "content-type": "application/json" },
                    body: JSON.stringify({ action: "release", reservationId: reservation.id }),
                  }), "Unissued parts released.",
                )}>Release reservation</Button>}
              </li>)}
              {!reservations.length && <li className="text-slate-500">No reservation history to display.</li>}
            </ul>
            {(detail?.canRequestParts || Boolean(detail?.purchaseRequests?.length)) && <div className="mb-4 border-t pt-3">
              <h3 className="mb-2 text-sm font-bold">Part purchase requisitions</h3>
              {detail?.canRequestParts && options.items.length > 0 && <form className="grid gap-2 sm:grid-cols-2" onSubmit={event => submitMaterialRequest(event,"request_purchase")}>
                <Select label="Part to purchase" name="sku" required options={options.items.map(item => ({ value: String(item.sku), label: `${String(item.sku)} · ${String(item.name)}` }))}/>
                <Field label="Requested quantity" name="quantity" type="number" min="0.001" step="0.001" required/>
                <Field label="Needed by" name="neededBy" type="date"/>
                <div className="self-end"><Button type="submit" disabled={busy}>Request purchase</Button></div>
              </form>}
              <ul className="mt-2 space-y-1 text-xs">
                {detail?.purchaseRequests?.map(request => <li className="break-words" key={request.id}>
                  {request.sku} · {request.quantity} requested · {formatDisplayLabel(request.status)}
                  {request.neededBy && ` · Needed ${request.neededBy}`}
                  {request.poNumber && ` · PO ${request.poNumber} · ${formatDisplayLabel(request.orderStatus ?? "")}`}
                </li>)}
              </ul>
            </div>}
            <h3 className="mb-2 text-sm font-bold">Parts issued / returned</h3>
            {detail?.canRecordParts && <form className="grid gap-2 sm:grid-cols-2" onSubmit={event => {
              event.preventDefault();
              const values = formValues(event.currentTarget);
              void submitMaintenanceWrite(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}/parts`, {
                action: values.action, sku: values.sku, quantity: normalizeOperationDecimal(String(values.quantity).trim(), 3),
                location: String(values.location).trim(), bin: String(values.bin).trim(),
                unitCost: values.action === "used" && values.unitCost ? normalizeOperationDecimal(String(values.unitCost).trim(), 4) : undefined,
              }, "Inventory and maintenance part history updated.");
            }}>
              <Select label="Action" name="action" required options={[
                ...(selectedOrderStatus === "in_progress" ? [{ value: "used", label: "Issue part" }] : []),
                { value: "returned", label: "Return part" },
              ]}/>
              {options.items.length > 0 ? <Select label="Inventory item" name="sku" required options={
                [...new Map([...selectedParts, ...options.items].map(item => [String(item.sku), item])).values()].map(item => ({
                  value: String(item.sku), label: `${String(item.sku)} · ${String(item.name ?? item.itemName)}`,
                }))
              }/> : <Field label="Part SKU" name="sku" maxLength={64} required/>}
              <Field label="Quantity" name="quantity" type="number" min="0.001" step="0.001" required/>
              <Field label="Unit cost (for issues)" name="unitCost" type="number" min="0" step="0.0001"/>
              <Field label="Warehouse location" name="location" required/>
              <Field label="Bin" name="bin" required/>
              <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Record inventory movement</Button></div>
            </form>}
            {canManage && (selectedOrderStatus === "in_progress" || selectedOrderStatus === "completed") && <form className="mt-3 grid gap-2 sm:grid-cols-2"
              onSubmit={event => {
                event.preventDefault();
                const values = formValues(event.currentTarget);
                void submitMaintenanceWrite(`/api/operations/maintenance/work-orders/${selectedWorkOrderId}/costs`, {
                  costType: values.costType, description: String(values.description).trim(),
                  amount: normalizeOperationDecimal(String(values.amount).trim(), 4),
                }, "Maintenance cost entry recorded.");
              }}>
              <Select label="Cost type" name="costType" required options={[{ value: "labor", label: "Labor" },{ value: "other", label: "Other" }]}/>
              <Field label="Amount" name="amount" type="number" min="0" step="0.0001" required/>
              <label className="text-xs font-semibold sm:col-span-2">Description<input name="description" required className="mt-1 h-9 w-full rounded-md border px-2"/></label>
              <div className="sm:col-span-2"><Button type="submit" disabled={busy}>Add cost</Button></div>
            </form>}
            <div className="mt-3 space-y-1 text-xs">
              {selectedParts.map((part) => <p key={String(part.id)} className="border-b py-1">
                {String(part.action)} {String(part.quantity)} {String(part.unit)} {String(part.sku)} · {String(part.location)}/{String(part.bin)} · ${Number(part.unitCost).toFixed(4)} per unit
              </p>)}
              {!selectedParts.length && <p className="text-slate-500">No inventory parts recorded.</p>}
            </div>
            <h4 className="mb-1 mt-4 text-xs font-bold">Cost ledger</h4>
            {selectedCosts.map((cost) => <p key={String(cost.id)} className="border-b py-1 text-xs">
              {String(cost.costType)} · {String(cost.description)} · ${Number(cost.amount).toFixed(2)}
            </p>)}
          </section>
        </div>
        <section className="mt-5">
          <h3 className="mb-2 text-sm font-bold">Maintenance work-order history</h3>
          <ol className="space-y-1 text-xs">
            {selectedEvents.map((event) => <li key={String(event.id)} className="border-l-2 border-slate-300 py-1 pl-3">
              {formatDisplayLabel(String(event.eventType))} · {format(event.createdAt)} · {String(event.actor)}
            </li>)}
          </ol>
        </section>
      </Panel>}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title={`Equipment downtime · ${selectedAsset?.assetTag ?? "select equipment"}`}>
          {canManage && selectedAsset && <form className="grid gap-3 md:grid-cols-2" onSubmit={submitEquipmentDowntime}>
            <Field label="Reason" name="reason" required/>
            <Select label="Repair work order" name="maintenanceWorkOrderId" options={ordersForAsset.map((order) => ({ value: order.id, label: `${order.title} · ${order.status}` }))}/>
            <Field label="Existing production downtime ID (optional link)" name="productionDowntimeId"/>
            <Field label="Started at (leave end empty for ongoing)" name="startedAt" type="datetime-local" step="1"/>
            <Field label="Ended at" name="endedAt" type="datetime-local" step="1"/>
            <label className="text-xs font-semibold md:col-span-2">Notes<input name="notes" className="mt-1 h-10 w-full rounded-md border px-2"/></label>
            <div className="md:col-span-2"><Button type="submit" disabled={busy}>Record downtime</Button></div>
          </form>}
          <div className="mt-4 max-h-64 space-y-2 overflow-auto">
            {selectedDowntime.map((event) => <div key={String(event.id)} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-xs">
              <div><strong>{String(event.reason)}</strong><p className="mt-1 text-slate-500">{format(event.startedAt)} → {format(event.endedAt)} · {String(event.source)}</p></div>
              {!event.endedAt && canManage && <Button tone="secondary" disabled={busy} onClick={() => void run(() =>
                api(`/api/operations/equipment/${selectedAssetId}/downtime/${String(event.id)}`, {
                  method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({}),
                }), "Equipment downtime closed.")}>Close interval</Button>}
              {Boolean(event.productionDowntimeId) && <span className="text-teal-800">Linked to production downtime</span>}
              {Boolean(event.maintenanceWorkOrderId) && <span className="text-teal-800">Linked to maintenance repair</span>}
            </div>)}
            {!selectedDowntime.length && <p className="text-xs text-slate-500">No equipment downtime recorded. Production downtime for linked jobs is included in reliability analytics automatically.</p>}
          </div>
        </Panel>

        <Panel title="Reliability and failure history">
          <label className="mb-4 block text-xs font-semibold">Window
            <select value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))}
              className="ml-2 h-9 rounded-md border bg-white px-2">
              {[7,30,90,365].map((days) => <option key={days} value={days}>{days} days</option>)}
            </select>
          </label>
          <div className="max-h-[500px] space-y-3 overflow-auto">
            {(analytics?.equipment ?? []).filter((entry) => !selectedAssetId || entry.assetId === selectedAssetId).map((entry) => <article key={entry.assetId} className="rounded-lg border p-4">
              <h3 className="font-bold">{entry.assetTag} · {entry.name}</h3>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                <div className="rounded bg-slate-50 p-2"><span className="text-slate-500">Availability</span><strong className="mt-1 block">{entry.metrics.availabilityPercent.toFixed(2)}%</strong></div>
                <div className="rounded bg-slate-50 p-2"><span className="text-slate-500">MTBF</span><strong className="mt-1 block">{seconds(entry.metrics.mtbfSeconds)}</strong></div>
                <div className="rounded bg-slate-50 p-2"><span className="text-slate-500">MTTR</span><strong className="mt-1 block">{seconds(entry.metrics.mttrSeconds)}</strong></div>
                <div className="rounded bg-slate-50 p-2"><span className="text-slate-500">Downtime</span><strong className="mt-1 block">{seconds(entry.metrics.downtimeSeconds)}</strong></div>
              </div>
              <p className="mt-2 text-[10px] text-slate-500">{entry.metrics.failureCount} failure interval(s) started in the {analytics?.days}-day window.</p>
              <ol className="mt-3 space-y-1 text-xs">
                {entry.failureHistory.slice(0, 8).map((failure) => <li key={String(failure.id)} className="border-l-2 border-amber-400 pl-2">
                  {String(failure.reason)} · {format(failure.startedAt)} → {format(failure.endedAt)}
                  {Boolean(failure.productionJobCode) ? ` · production ${String(failure.productionJobCode)} (${String(failure.productionStatus)})` : ""}
                  {Boolean(failure.maintenanceTitle) ? ` · repair ${String(failure.maintenanceTitle)}` : ""}
                </li>)}
                {!entry.failureHistory.length && <li className="text-slate-500">No failures or downtime in this window.</li>}
              </ol>
            </article>)}
            {!analytics?.equipment.length && <p className="text-xs text-slate-500">No equipment records are available for this account.</p>}
          </div>
          <p className="mt-3 text-[10px] text-slate-500">
            MTBF = in-window uptime / downtime intervals started in the window. MTTR = average full duration of intervals closed in the window.
            Availability uses the union of clipped downtime intervals, so overlapping records are not double-counted. These are historical metrics, not OEE or predictive forecasts.
          </p>
        </Panel>
      </div>

      {!monitoring && canManage && selectedAsset && <MaintenanceCostReport key={selectedAsset.id} assetId={selectedAsset.id} />}

      <p className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-600">
        Telemetry retains its simulator or gateway source, quality, ordering, observation, and receipt metadata. Stale, bad-quality, delayed, or disconnected samples are not represented as current live equipment status.
      </p>
    </div>
  </main>;
}
