import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, CheckCircle2, Inbox, MapPin, Minus, Network, Package, Siren, X, ZoomIn } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import { incomingRequestsApi } from "../../api/incomingRequests.api";
import { inventoryApi } from "../../api/inventory.api";
import { useAuth } from "../../auth/AuthProvider";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { env } from "../../config/env";
import type { IncomingRequest, RequestUrgency } from "../../types/requests";

type ViewMode = "map" | "flow";
type UrgencyFilter = "ALL" | RequestUrgency;
type ListFilter = "PENDING" | "ALL";
type FlowStage = "all" | "pending" | "enough" | "short" | "handled" | "accepted" | "rejected" | "closed";
type ToastMessage = { variant: "ok" | "info" | "warn" | "alert"; title: string; body: string };

const MAP_BOUNDS = { north: 40.815, south: 40.61, west: -74.10, east: -73.86 };
const MAP_OUTLINE = "60,90 200,40 360,60 500,30 690,70 730,190 706,290 740,380 646,480 470,462 350,500 214,458 108,486 40,370 62,240";
const MAP_DOTS = Array.from({ length: 34 * 22 }, (_, index) => ({ x: 38 + (index % 34) * 20 + (Math.floor(index / 34) % 2) * 8, y: 54 + Math.floor(index / 34) * 20 }));
const FLOW_STAGES: Array<{ key: FlowStage; title: string; tone: string }> = [
  { key: "all", title: "Sent to you", tone: "primary" }, { key: "pending", title: "Awaiting your response", tone: "waiting" },
  { key: "enough", title: "You have enough", tone: "success" }, { key: "short", title: "You're short", tone: "warning" },
  { key: "handled", title: "Already handled", tone: "waiting" }, { key: "accepted", title: "Accepted by you", tone: "success" },
  { key: "rejected", title: "You declined", tone: "neutral" }, { key: "closed", title: "Closed", tone: "neutral" },
];

const canFulfil = (request: IncomingRequest) => request.my_available_quantity >= request.quantity;
const formatNumber = (value: number) => value.toLocaleString("en-US");
const formatDistance = (value: number) => `${value.toFixed(1)} km`;
const formatDeadline = (iso: string | null) => iso ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso)) : "No deadline";
const formatUpdatedAt = (timestamp: number) => timestamp ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(new Date(timestamp)) : "not yet";
const relativeAge = (iso: string) => { const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000)); return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`; };
const project = (request: IncomingRequest) => {
  const { latitude, longitude } = request.requesting_hospital;
  if (latitude === undefined || longitude === undefined) return null;
  return { left: `${((longitude - MAP_BOUNDS.west) / (MAP_BOUNDS.east - MAP_BOUNDS.west)) * 100}%`, top: `${((MAP_BOUNDS.north - latitude) / (MAP_BOUNDS.north - MAP_BOUNDS.south)) * 100}%` };
};
const matchesStage = (request: IncomingRequest, stage: FlowStage) => ({
  all: true,
  pending: request.target_status === "PENDING",
  enough: request.target_status === "PENDING" && canFulfil(request),
  short: request.target_status === "PENDING" && !canFulfil(request),
  handled: request.target_status !== "PENDING",
  accepted: request.target_status === "ACCEPTED",
  rejected: request.target_status === "REJECTED",
  closed: request.target_status === "CLOSED",
})[stage];

function StatusChip({ request }: { request: IncomingRequest }) {
  if (request.target_status === "ACCEPTED") return <Chip variant="ok">Accepted by you</Chip>;
  if (request.target_status === "REJECTED") return <Chip variant="neutral">You declined</Chip>;
  if (request.target_status === "CLOSED") return <Chip variant="neutral">Closed</Chip>;
  return canFulfil(request) ? <Chip variant="ok">You have {formatNumber(request.my_available_quantity)}</Chip> : <Chip variant="warn">Short {formatNumber(request.quantity - request.my_available_quantity)}</Chip>;
}

function Kpi({ label, value, subline, icon: Icon, hero = false }: { label: string; value: React.ReactNode; subline: React.ReactNode; icon: typeof Inbox; hero?: boolean }) {
  return <Card className={`manage-kpi ${hero ? "manage-kpi--hero" : ""}`}><div className="manage-kpi__label"><span>{label}</span><span className="manage-kpi__icon"><Icon aria-hidden="true" /></span></div><strong>{value}</strong><p>{subline}</p></Card>;
}

function AcceptDialog({ request, busy, onClose, onConfirm }: { request: IncomingRequest; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  useEffect(() => { const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); }; document.addEventListener("keydown", close); return () => document.removeEventListener("keydown", close); }, [busy, onClose]);
  return <div className="manage-dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}><section className="manage-dialog" role="dialog" aria-modal="true" aria-labelledby="accept-title"><header><h2 id="accept-title">Accept this request?</h2><button className="icon-button" aria-label="Close" onClick={onClose} disabled={busy}><X /></button></header><div className="manage-dialog__body"><p>You're agreeing to send the full quantity. Partial amounts aren't supported.</p><dl><div><dt>Requested by</dt><dd>{request.requesting_hospital.name}</dd></div><div><dt>Item</dt><dd>{request.item.name}</dd></div><div><dt>Quantity</dt><dd>{formatNumber(request.quantity)} {request.item.unit}</dd></div><div><dt>Urgency</dt><dd>{request.urgency === "SOS" ? <Chip variant="solid-alert">SOS</Chip> : "Normal"}</dd></div><div><dt>Your available quantity</dt><dd>{formatNumber(request.my_available_quantity)} → {formatNumber(request.my_available_quantity - request.quantity)} {request.item.unit}</dd></div></dl><div className="manage-dialog__note"><CheckCircle2 aria-hidden="true" /><span>If another hospital accepts first, nothing is deducted and you'll see the backend conflict message.</span></div></div><footer><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button onClick={onConfirm} loading={busy}>Accept and deduct {formatNumber(request.quantity)} {request.item.unit}</Button></footer></section></div>;
}

export function ManageOverviewPage() {
  const { accessToken, user } = useAuth();
  const queryClient = useQueryClient();
  const [view, setView] = useState<ViewMode>("map");
  const [urgency, setUrgency] = useState<UrgencyFilter>("ALL");
  const [listFilter, setListFilter] = useState<ListFilter>("PENDING");
  const [stage, setStage] = useState<FlowStage | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<IncomingRequest | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [zoom, setZoom] = useState(1);

  const incomingQuery = useQuery({ queryKey: ["incoming-requests"], queryFn: () => incomingRequestsApi.list(accessToken ?? ""), enabled: Boolean(accessToken), refetchInterval: env.pollIntervalMs });
  const inventoryQuery = useQuery({ queryKey: ["inventory"], queryFn: () => inventoryApi.list(accessToken ?? ""), enabled: Boolean(accessToken) });
  const requests = incomingQuery.data ?? [];
  const pending = requests.filter((request) => request.target_status === "PENDING");
  const urgencyRequests = requests.filter((request) => urgency === "ALL" || request.urgency === urgency);
  const effectiveSelectedId = selectedId ?? pending[0]?.request_id ?? null;
  const selected = requests.find((request) => request.request_id === effectiveSelectedId) ?? null;
  useEffect(() => { if (!toast) return; const timeout = window.setTimeout(() => setToast(null), 6000); return () => window.clearTimeout(timeout); }, [toast]);

  const invalidate = async () => { await Promise.all([queryClient.invalidateQueries({ queryKey: ["incoming-requests"] }), queryClient.invalidateQueries({ queryKey: ["inventory"] })]); };
  const acceptMutation = useMutation({
    mutationFn: (request: IncomingRequest) => incomingRequestsApi.accept(accessToken ?? "", request.request_id),
    onSuccess: async (response, request) => { setConfirmRequest(null); setToast({ variant: "ok", title: "Request accepted", body: `${formatNumber(request.quantity)} ${request.item.unit} committed. You have ${formatNumber(response.remaining_inventory)} left.` }); await invalidate(); },
    onError: async (error) => { setConfirmRequest(null); setToast({ variant: error instanceof ApiError && error.status === 409 ? "warn" : "alert", title: error instanceof ApiError && error.status === 409 ? "Couldn't accept" : "Something went wrong", body: error instanceof ApiError ? error.detail : "Please try again." }); await invalidate(); },
  });
  const rejectMutation = useMutation({
    mutationFn: (request: IncomingRequest) => incomingRequestsApi.reject(accessToken ?? "", request.request_id),
    onSuccess: async (_, request) => { setToast({ variant: "info", title: "Request declined", body: `${request.requesting_hospital.name} can still get it from another hospital.` }); await invalidate(); },
    onError: (error) => setToast({ variant: "warn", title: "Couldn't decline", body: error instanceof ApiError ? error.detail : "Please try again." }),
  });

  const groupedPins = useMemo(() => {
    const groups = new Map<string, IncomingRequest[]>();
    pending.filter((request) => urgency === "ALL" || request.urgency === urgency).forEach((request) => groups.set(request.requesting_hospital.id, [...(groups.get(request.requesting_hospital.id) ?? []), request]));
    return [...groups.values()];
  }, [pending, urgency]);
  const visibleRows = urgencyRequests.filter((request) => stage ? matchesStage(request, stage) : listFilter === "ALL" || request.target_status === "PENDING");
  const stageCount = (key: FlowStage) => urgencyRequests.filter((request) => matchesStage(request, key)).length;
  const sos = pending.filter((request) => request.urgency === "SOS");
  const enough = pending.filter(canFulfil);
  const nextDeadline = pending.filter((request) => request.needed_by).sort((a, b) => new Date(a.needed_by!).getTime() - new Date(b.needed_by!).getTime())[0];
  const oldest = pending.slice().sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
  const outOfStock = (inventoryQuery.data ?? []).filter((record) => record.quantity_available === 0).length;
  const greeting = new Date().getHours() < 12 ? "Good morning" : new Date().getHours() < 17 ? "Good afternoon" : "Good evening";

  if (incomingQuery.isLoading || inventoryQuery.isLoading) return <><PageHeader title="Manage inventory" subtitle="Loading your hospital's operational workspace…" /><Skeleton className="manage-overview-skeleton" /></>;
  if (incomingQuery.isError || inventoryQuery.isError) return <><PageHeader title="Manage inventory" /><EmptyState title="The overview couldn't load" description="Check the API connection and try again." action={<Button onClick={() => { incomingQuery.refetch(); inventoryQuery.refetch(); }}>Try again</Button>} /></>;

  return <>
    <PageHeader title={`${greeting}, ${user?.name.split(" ")[0] ?? "there"}`} subtitle="Supply requests other hospitals sent to you, and where they stand." actions={<Link className="button button--secondary button--md" to="/manage/inventory"><Package aria-hidden="true" />View inventory</Link>} />
    <section className="manage-kpi-grid" aria-label="Request summary">
      <Kpi hero label="Awaiting your response" icon={Inbox} value={pending.length} subline={pending.length ? `from ${new Set(pending.map((request) => request.requesting_hospital.id)).size} hospitals · oldest ${relativeAge(oldest.created_at)}` : "You're all caught up"} />
      <Kpi label="SOS requests" icon={Siren} value={sos.length} subline={sos.length ? `Nearest ${formatDistance(Math.min(...sos.map((request) => request.distance_km)))}` : "None right now"} />
      <Kpi label="You can fulfil now" icon={CheckCircle2} value={<>{enough.length}<small> of {pending.length}</small></>} subline={`${pending.length - enough.length} need more than you have`} />
      <Kpi label="Next deadline" icon={CalendarDays} value={nextDeadline ? new Date(nextDeadline.needed_by!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—"} subline={nextDeadline ? `${nextDeadline.requesting_hospital.name} · ${formatDeadline(nextDeadline.needed_by)}` : "No deadlines set"} />
      <Kpi label="Items out of stock" icon={AlertTriangle} value={outOfStock} subline={`of ${(inventoryQuery.data ?? []).length} items you track`} />
    </section>

    <section className="manage-overview-grid">
      <Card className="manage-visual-card" title={view === "map" ? "Requests near you" : "Request flow"} subtitle={view === "map" ? "Each pin is a hospital that asked you for supplies. Click a pin to respond." : "Every request sent to you, by where it stands. Click a stage to filter the list."} actions={<div className="manage-view-toggle" aria-label="Overview visualization"><button className={view === "map" ? "active" : ""} onClick={() => setView("map")}><MapPin />Map</button><button className={view === "flow" ? "active" : ""} onClick={() => setView("flow")}><Network />Flow</button></div>}>
        <div className={`manage-stage manage-stage--${view}`}>
          <div className="manage-filter-chips" aria-label="Filter by urgency">{(["ALL", "SOS", "NORMAL"] as const).map((value) => <button key={value} className={urgency === value ? "active" : ""} onClick={() => setUrgency(value)}>{value === "ALL" ? "All" : value === "NORMAL" ? "Normal" : "SOS"} <strong>{pending.filter((request) => value === "ALL" || request.urgency === value).length}</strong></button>)}</div>
          {view === "map" ? <div className="manage-map" style={{ transform: `scale(${zoom})` }}><svg viewBox="0 0 760 520" aria-hidden="true"><defs><clipPath id="county-clip"><polygon points={MAP_OUTLINE} /></clipPath></defs><g clipPath="url(#county-clip)">{MAP_DOTS.map((dot, index) => <circle key={index} cx={dot.x} cy={dot.y} r="2" />)}</g><polyline points="150,30 250,170 330,262 450,300 590,380 690,520" /></svg>{groupedPins.map((group) => { const lead = group[0]; const position = project(lead); if (!position) return null; const isSelected = group.some((request) => request.request_id === effectiveSelectedId); const hasShort = group.some((request) => !canFulfil(request)); return <button key={lead.requesting_hospital.id} className={`manage-map-pin ${group.some((request) => request.urgency === "SOS") ? "manage-map-pin--sos" : ""} ${hasShort ? "manage-map-pin--short" : ""} ${isSelected ? "active" : ""}`} style={position} aria-label={`${lead.requesting_hospital.name}, ${group.length} pending requests`} onClick={() => setSelectedId(group[0].request_id)}><MapPin /><strong>{group.length}</strong><span>{lead.requesting_hospital.name}</span></button>; })}{selected?.target_status === "PENDING" && <div className="manage-map-popover"><div><strong>{selected.requesting_hospital.name}</strong><Chip variant={selected.urgency === "SOS" ? "solid-alert" : "info"}>{selected.urgency === "SOS" ? "SOS" : "Normal"}</Chip></div><small>{formatDistance(selected.distance_km)} away · sent {relativeAge(selected.created_at)}</small><dl><div><dt>Item</dt><dd>{selected.item.name}</dd></div><div><dt>Quantity</dt><dd>{formatNumber(selected.quantity)} {selected.item.unit}</dd></div><div><dt>Needed by</dt><dd>{formatDeadline(selected.needed_by)}</dd></div><div><dt>You have</dt><dd>{formatNumber(selected.my_available_quantity)} {selected.item.unit}</dd></div></dl>{selected.notes && <p>“{selected.notes}”</p>}<footer><Button size="sm" variant="secondary" disabled={rejectMutation.isPending} onClick={() => rejectMutation.mutate(selected)}>Reject</Button><Button size="sm" disabled={!canFulfil(selected)} onClick={() => setConfirmRequest(selected)}>Accept</Button></footer></div>}</div> : <div className="manage-flow">{FLOW_STAGES.map((item) => <button key={item.key} className={`manage-flow-node manage-flow-node--${item.tone} ${stage === item.key ? "active" : ""}`} onClick={() => setStage(stage === item.key ? null : item.key)} aria-pressed={stage === item.key}><span><strong>{item.title}</strong><small>{item.key === "pending" && oldest ? `oldest ${relativeAge(oldest.created_at)}` : item.key === "enough" ? "Ready to accept" : item.key === "short" ? "Needs more stock" : item.key === "handled" ? "Accepted, declined or closed" : "Request status filter"}</small></span><b>{stageCount(item.key)}</b></button>)}</div>}
          {view === "map" && <div className="manage-map-zoom"><button aria-label="Zoom in" onClick={() => setZoom((value) => Math.min(1.5, value + .1))}><ZoomIn /></button><button aria-label="Zoom out" onClick={() => setZoom((value) => Math.max(1, value - .1))}><Minus /></button></div>}
        </div>
        <div className="manage-legend"><span><i className="sos" />SOS request</span><span><i className="normal" />Normal request</span><span><i className="short" />You're short</span><small>Request locations · approximate</small></div>
      </Card>

      <Card className="manage-request-list"><header><div><h2>Incoming requests</h2><p>SOS first, then earliest deadline</p></div><div className="manage-list-toggle"><button className={!stage && listFilter === "PENDING" ? "active" : ""} onClick={() => { setStage(null); setListFilter("PENDING"); }}>Pending <strong>{pending.filter((request) => urgency === "ALL" || request.urgency === urgency).length}</strong></button><button className={!stage && listFilter === "ALL" ? "active" : ""} onClick={() => { setStage(null); setListFilter("ALL"); }}>All</button></div></header>{stage && <div className="manage-active-filter">Showing: <strong>{FLOW_STAGES.find((item) => item.key === stage)?.title}</strong><button onClick={() => setStage(null)}>Clear</button></div>}<div className="manage-request-rows">{visibleRows.length ? visibleRows.map((request) => <button key={request.request_id} className={`manage-request-row ${effectiveSelectedId === request.request_id ? "active" : ""}`} onClick={() => { setSelectedId(request.request_id); if (request.target_status === "PENDING") setView("map"); }}><span className="manage-request-row__hospital">{request.urgency === "SOS" && <Chip variant="solid-alert">SOS</Chip>}{request.requesting_hospital.name}</span><span className="manage-request-row__distance">{formatDistance(request.distance_km)}</span><span><strong>{formatNumber(request.quantity)} {request.item.unit}</strong> · {request.item.name}</span><span className="manage-request-row__deadline">{request.needed_by ? `Needed by ${formatDeadline(request.needed_by)}` : "No deadline"}</span><StatusChip request={request} /></button>) : <EmptyState title="No requests here" description="Try another urgency or status filter." />}</div><footer className="manage-poll-status"><span />Updated {formatUpdatedAt(incomingQuery.dataUpdatedAt)} · refreshes every {env.pollIntervalMs / 1000} s</footer></Card>
    </section>

    {confirmRequest && <AcceptDialog request={confirmRequest} busy={acceptMutation.isPending} onClose={() => setConfirmRequest(null)} onConfirm={() => acceptMutation.mutate(confirmRequest)} />}
    {toast && <div className={`manage-toast manage-toast--${toast.variant}`} role="status"><strong>{toast.title}</strong><span>{toast.body}</span><button aria-label="Dismiss notification" onClick={() => setToast(null)}><X /></button></div>}
  </>;
}
