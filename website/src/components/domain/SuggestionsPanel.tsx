import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Gauge, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { agentsApi } from "../../api/agents.api";
import { ApiError } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { env } from "../../config/env";
import type { Suggestion } from "../../types/agents";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";

type Notice = { tone: "ok" | "warn"; text: string };
const fmt = (value: number) => value.toLocaleString("en-US");

function StockBar({ s }: { s: Suggestion }) {
  const max = Math.max(s.par_quantity, s.quantity_available + s.open_request_quantity + s.suggested_quantity, 1);
  const pct = (value: number) => `${Math.min(100, (value / max) * 100)}%`;
  return <div className="sugg-bar" aria-hidden="true">
    <span className="sugg-bar__stock" style={{ width: pct(s.quantity_available) }} />
    {s.open_request_quantity > 0 && <span className="sugg-bar__open" style={{ width: pct(s.open_request_quantity) }} />}
    <span className="sugg-bar__gap" style={{ width: pct(s.suggested_quantity) }} />
    <i className="sugg-bar__par" style={{ left: pct(s.par_quantity) }} />
  </div>;
}

export function SuggestionsPanel({ compact = false }: { compact?: boolean }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const query = useQuery({ queryKey: ["suggestions"], queryFn: () => agentsApi.suggestions(accessToken ?? ""), enabled: Boolean(accessToken), refetchInterval: env.pollIntervalMs });

  const refresh = () => Promise.all(["suggestions", "my-requests", "requests", "agent-events"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  const confirm = useMutation({
    mutationFn: (s: Suggestion) => { setBusyId(s.id); return agentsApi.confirmSuggestion(accessToken ?? "", s.id); },
    onSuccess: (res, s) => setNotice({ tone: res.request.matched_hospitals ? "ok" : "warn", text: res.request.matched_hospitals
      ? `Request #${res.request.id} sent: ${fmt(s.suggested_quantity)} ${s.item.unit} of ${s.item.name}, matched ${res.request.matched_hospitals} nearby hospital${res.request.matched_hospitals > 1 ? "s" : ""}.`
      : `Request #${res.request.id} created, but no nearby hospital can cover it right now. It stays open.` }),
    onError: (error) => setNotice({ tone: "warn", text: error instanceof ApiError ? error.detail : "Couldn't confirm that suggestion." }),
    onSettled: async () => { setBusyId(null); await refresh(); },
  });
  const dismiss = useMutation({
    mutationFn: (s: Suggestion) => { setBusyId(s.id); return agentsApi.dismissSuggestion(accessToken ?? "", s.id); },
    onSuccess: (_, s) => setNotice({ tone: "ok", text: `Dismissed ${s.item.name}. It won't be suggested again until its stock changes.` }),
    onError: (error) => setNotice({ tone: "warn", text: error instanceof ApiError ? error.detail : "Couldn't dismiss that suggestion." }),
    onSettled: async () => { setBusyId(null); await refresh(); },
  });

  const items = query.data ?? [];
  return <Card className={`sugg-card ${compact ? "sugg-card--compact" : ""}`}>
    <header className="agent-card__head">
      <span className="agent-avatar agent-avatar--watcher"><Gauge aria-hidden="true" /></span>
      <div><h2>Suggested restocks</h2><p>The shortage watcher compares your stock with target levels. Nothing is sent until you confirm.</p></div>
      <Chip variant={items.length ? "warn" : "ok"}>{items.length ? `${items.length} to review` : "All stocked"}</Chip>
    </header>
    {notice && <div className={`agent-notice agent-notice--${notice.tone}`} role="status"><span>{notice.text}</span><button aria-label="Dismiss" onClick={() => setNotice(null)}><X /></button></div>}
    {query.isLoading ? <div className="skeleton sugg-skeleton" /> : items.length === 0 ? <div className="agent-empty"><Check aria-hidden="true" /><span>Every item is at or above its target level.</span></div> :
      <ul className="sugg-list">{items.map((s) => <li key={s.id} className="sugg-item">
        <div className="sugg-item__top">
          <div><strong>{s.item.name}</strong><small>{s.item.category}</small></div>
          <div className="sugg-item__qty"><b>+{fmt(s.suggested_quantity)}</b><small>{s.item.unit}</small></div>
        </div>
        <StockBar s={s} />
        <div className="sugg-item__legend"><span><i className="stock" />{fmt(s.quantity_available)} in stock</span>{s.open_request_quantity > 0 && <span><i className="open" />{fmt(s.open_request_quantity)} requested</span>}<span><i className="par" />target {fmt(s.par_quantity)}</span></div>
        {!compact && <p className="sugg-item__reason"><Sparkles aria-hidden="true" />{s.reason}</p>}
        <div className="sugg-item__actions">
          <Button size="sm" variant="ghost" disabled={busyId !== null} onClick={() => dismiss.mutate(s)}>Dismiss</Button>
          <Button size="sm" loading={busyId === s.id && confirm.isPending} disabled={busyId !== null} onClick={() => confirm.mutate(s)}>Request {fmt(s.suggested_quantity)} {s.item.unit}</Button>
        </div>
      </li>)}</ul>}
  </Card>;
}
