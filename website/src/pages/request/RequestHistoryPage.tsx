import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CheckCircle2, CircleX, Clock3, PackageSearch, Search, Siren, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../../api/client";
import { requestsApi } from "../../api/requests.api";
import { useAuth } from "../../auth/AuthProvider";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Callout } from "../../components/ui/Callout";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { env } from "../../config/env";
import type { RequestStatus, RequestUrgency, SupplyRequest } from "../../types/requests";

type StatusFilter = "ALL" | RequestStatus;
type UrgencyFilter = "ALL" | RequestUrgency;
const filters: StatusFilter[] = ["ALL", "OPEN", "ACCEPTED", "CANCELLED", "COMPLETED"];
const statusVariant = (status: RequestStatus) => ({ OPEN: "info", ACCEPTED: "ok", CANCELLED: "neutral", COMPLETED: "mauve" } as const)[status];
const requestName = (request: SupplyRequest) => request.item?.name ?? request.item_name ?? `Item #${request.id}`;
const requestUnit = (request: SupplyRequest) => request.item?.unit ?? request.unit ?? "units";
const formatDate = (value: string | null) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "No deadline";

export function RequestHistoryPage() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<StatusFilter>("ALL");
  const [urgency, setUrgency] = useState<UrgencyFilter>("ALL");
  const [search, setSearch] = useState("");
  const [cancelTarget, setCancelTarget] = useState<SupplyRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestsQuery = useQuery({ queryKey: ["my-requests"], queryFn: () => requestsApi.mine(accessToken ?? ""), enabled: Boolean(accessToken), refetchInterval: env.pollIntervalMs });
  const requests = requestsQuery.data ?? [];
  const visible = requests.filter((request) => (filter === "ALL" || request.status === filter) && (urgency === "ALL" || request.urgency === urgency) && requestName(request).toLowerCase().includes(search.toLowerCase()));
  const count = (status: StatusFilter) => status === "ALL" ? requests.length : requests.filter((request) => request.status === status).length;
  const cancelMutation = useMutation({
    mutationFn: (request: SupplyRequest) => requestsApi.cancel(accessToken ?? "", request.id),
    onSuccess: async () => { setCancelTarget(null); setNotice("Request cancelled. Receiving hospitals can no longer accept it."); await queryClient.invalidateQueries({ queryKey: ["my-requests"] }); },
    onError: async (error) => { setCancelTarget(null); setNotice(error instanceof ApiError ? error.detail : "The request could not be cancelled."); await queryClient.invalidateQueries({ queryKey: ["my-requests"] }); },
  });

  return <><PageHeader title="Your requests" subtitle="Newest first · Updates automatically every few seconds." actions={<Link className="button button--primary button--md" to="/request/new">New request</Link>} />
    {notice && <div className="request-inline-notice" role="status"><span>{notice}</span><button aria-label="Dismiss notification" onClick={() => setNotice(null)}><X /></button></div>}
    <div className="request-list-toolbar"><label><Search aria-hidden="true" /><span className="sr-only">Search requests</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search requests…" /></label><div className="request-history-filters"><div className="request-urgency-tabs" aria-label="Filter requests by urgency">{(["ALL", "NORMAL", "SOS"] as const).map((value) => <button key={value} className={urgency === value ? "active" : ""} onClick={() => setUrgency(value)}>{value === "ALL" ? "All priorities" : value === "NORMAL" ? "Normal" : "SOS"}</button>)}</div><div className="request-status-tabs" aria-label="Filter requests by status">{filters.map((value) => <button key={value} className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>{value === "ALL" ? "All" : value[0] + value.slice(1).toLowerCase()} <strong>{count(value)}</strong></button>)}</div></div></div>
    {requestsQuery.isLoading ? <div className="request-list-skeleton"><Skeleton /><Skeleton /><Skeleton /></div> : requestsQuery.isError ? <Callout variant="alert" title="Requests couldn't load"><button className="button button--secondary button--sm" onClick={() => requestsQuery.refetch()}>Try again</button></Callout> : visible.length === 0 ? <EmptyState title={requests.length ? "No requests match this filter" : "No requests yet"} description={requests.length ? "Choose another status or clear the search." : "Create a supply request and it will appear here."} action={<Link className="button button--primary button--md" to="/request/new">Create request</Link>} /> : <div className="request-history-list">{visible.map((request) => <article className={`request-history-row request-history-row--${request.urgency.toLowerCase()}`} key={request.id}>
      <div className="request-history-row__icon">{request.urgency === "SOS" ? <Siren aria-hidden="true" /> : <PackageSearch aria-hidden="true" />}</div>
      <div className="request-history-row__main"><div><h2>{requestName(request)}</h2>{request.urgency === "SOS" && <Chip variant="solid-alert">SOS</Chip>}<Chip variant={statusVariant(request.status)}>{request.status[0] + request.status.slice(1).toLowerCase()}</Chip></div><p><strong>{request.quantity.toLocaleString()} {requestUnit(request)}</strong><span>Requested {formatDate(request.created_at)}</span></p></div>
      <dl><div><dt><CalendarClock />Needed by</dt><dd>{formatDate(request.needed_by)}</dd></div><div><dt><Clock3 />Matching</dt><dd>{request.matched_hospitals ?? 0} hospital{request.matched_hospitals === 1 ? "" : "s"}</dd></div><div><dt><CheckCircle2 />Accepted by</dt><dd>{request.accepted_by?.name ?? "Waiting for acceptance"}</dd></div></dl>
      <div className="request-history-row__actions">{request.status === "OPEN" ? <Button variant="destructive" size="sm" onClick={() => setCancelTarget(request)}>Cancel request</Button> : request.status === "CANCELLED" ? <span><CircleX />Closed to recipients</span> : null}</div>
    </article>)}</div>}
    <div className="request-poll-status"><span />Live updates on · every {Math.round(env.pollIntervalMs / 1000)} seconds</div>
    {cancelTarget && <div className="manage-dialog-scrim" role="presentation"><section className="manage-dialog" role="dialog" aria-modal="true" aria-labelledby="cancel-request-title"><header><h2 id="cancel-request-title">Cancel this request?</h2><button className="icon-button" aria-label="Close" onClick={() => setCancelTarget(null)}><X /></button></header><div className="manage-dialog__body"><p>Receiving hospitals will no longer be able to accept this request.</p><dl><div><dt>Item</dt><dd>{requestName(cancelTarget)}</dd></div><div><dt>Quantity</dt><dd>{cancelTarget.quantity.toLocaleString()} {requestUnit(cancelTarget)}</dd></div></dl></div><footer><Button variant="secondary" onClick={() => setCancelTarget(null)} disabled={cancelMutation.isPending}>Keep request</Button><Button variant="destructive" loading={cancelMutation.isPending} onClick={() => cancelMutation.mutate(cancelTarget)}>Cancel request</Button></footer></section></div>}
  </>;
}
