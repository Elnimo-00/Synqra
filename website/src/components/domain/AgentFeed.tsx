import { useQueryClient } from "@tanstack/react-query";
import { Activity, Gauge, MessageSquareText, Radar, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { agentsApi } from "../../api/agents.api";
import { useAuth } from "../../auth/AuthProvider";
import type { AgentEvent, AgentName } from "../../types/agents";
import { Card } from "../ui/Card";

const AGENTS: Record<AgentName, { label: string; icon: typeof Radar }> = {
  scout: { label: "Outbreak scout", icon: Radar },
  watcher: { label: "Shortage watcher", icon: Gauge },
  advisor: { label: "Accept advisor", icon: MessageSquareText },
  admin: { label: "Admin", icon: ShieldCheck },
};
const ago = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now"; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(iso));
};
const POLL_MS = 6000;
const MAX = 60;

/** Agent activity, read like a queue: initial page, then only events after the last seen id. Newest first. */
export function AgentFeed() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [fresh, setFresh] = useState<Set<number>>(new Set());
  const [loaded, setLoaded] = useState(false);
  const cursor = useRef<number | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    let alive = true;
    const tick = async () => {
      try {
        const page = await agentsApi.events(accessToken, cursor.current);
        if (!alive) return;
        if (page.events.length) {
          const isFirst = cursor.current === null;
          const incoming = [...page.events].reverse();
          setEvents((prev) => [...incoming, ...prev].slice(0, MAX));
          if (!isFirst) {
            setFresh(new Set(incoming.map((e) => e.id)));
            // Something an agent did may change suggestions/signals: refresh those panels right away.
            ["suggestions", "signals"].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
          }
        }
        if (page.last_id != null) cursor.current = page.last_id;
        setLoaded(true);
      } catch { /* keep polling; the feed is non-critical */ }
    };
    tick();
    const id = window.setInterval(tick, POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [accessToken, queryClient]);

  return <Card className="feed-card">
    <header className="agent-card__head">
      <span className="agent-avatar agent-avatar--feed"><Activity aria-hidden="true" /></span>
      <div><h2>Agent activity</h2><p>What the network's agents noticed and did. They only propose; people decide.</p></div>
      <span className="feed-live"><i />Live</span>
    </header>
    {!loaded ? <div className="skeleton sugg-skeleton" /> : events.length === 0 ? <div className="agent-empty"><Activity aria-hidden="true" /><span>No agent activity yet.</span></div> :
      <ol className="feed">{events.map((e) => { const a = AGENTS[e.agent] ?? AGENTS.admin; const Icon = a.icon; const sources = Array.isArray(e.data?.sources) ? (e.data!.sources as string[]) : [];
        return <li key={e.id} className={`feed__item feed__item--${e.agent} ${fresh.has(e.id) ? "feed__item--fresh" : ""}`}>
          <span className={`agent-avatar agent-avatar--${e.agent} agent-avatar--sm`}><Icon aria-hidden="true" /></span>
          <div><div className="feed__meta"><strong>{a.label}</strong><span>{e.hospital_id ? "your hospital" : "network-wide"}</span><time dateTime={e.created_at}>{ago(e.created_at)}</time></div>
            <p>{e.message}</p>
            {sources.length > 0 && <div className="feed__sources">{sources.slice(0, 3).map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">{(() => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; } })()}</a>)}</div>}
          </div>
        </li>; })}</ol>}
  </Card>;
}
