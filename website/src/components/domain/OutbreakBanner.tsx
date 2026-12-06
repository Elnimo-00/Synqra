import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Radar } from "lucide-react";
import { agentsApi } from "../../api/agents.api";
import { useAuth } from "../../auth/AuthProvider";

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "source"; } };
const until = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(iso));

/** Live demand signals from the outbreak scout (or an admin simulation). Renders nothing when there are none. */
export function OutbreakBanner() {
  const { accessToken } = useAuth();
  const query = useQuery({ queryKey: ["signals"], queryFn: () => agentsApi.signals(accessToken ?? ""), enabled: Boolean(accessToken), refetchInterval: 30_000 });
  const signals = query.data ?? [];
  if (!signals.length) return null;
  return <section className="outbreak" aria-label="Outbreak alerts">
    {signals.map((s) => <div key={s.id} className="outbreak__row">
      <span className="outbreak__icon"><Radar aria-hidden="true" /><i /></span>
      <div className="outbreak__body">
        <div className="outbreak__title"><strong>Outbreak alert · {s.item.name}</strong><span className="outbreak__mult">targets ×{s.multiplier.toFixed(1)}</span><small>until {until(s.expires_at)} · {s.origin === "scout" ? "found by the outbreak scout" : "set by an admin"}</small></div>
        <p>{s.summary}</p>
      </div>
      {s.sources.length > 0 && <div className="outbreak__sources">{s.sources.slice(0, 3).map((url) => <a key={url} href={url} target="_blank" rel="noreferrer">{host(url)}<ExternalLink aria-hidden="true" /></a>)}</div>}
    </div>)}
  </section>;
}
