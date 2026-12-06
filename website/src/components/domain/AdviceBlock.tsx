import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleSlash, Sparkles, TriangleAlert } from "lucide-react";
import { agentsApi } from "../../api/agents.api";
import { useAuth } from "../../auth/AuthProvider";
import type { Recommendation } from "../../types/agents";

const LOOK: Record<Recommendation, { label: string; tone: string; icon: typeof Sparkles }> = {
  ACCEPT: { label: "Recommend accepting", tone: "ok", icon: CircleCheck },
  CONSIDER_DECLINING: { label: "Consider declining", tone: "warn", icon: TriangleAlert },
  DECLINE: { label: "Can't cover this", tone: "alert", icon: CircleSlash },
  NONE: { label: "Already handled", tone: "neutral", icon: CircleCheck },
};

/** Accept advisor: rules pick the recommendation, Claude (or the rules) explain it. Load per opened request. */
export function AdviceBlock({ requestId }: { requestId: number }) {
  const { accessToken } = useAuth();
  const query = useQuery({ queryKey: ["advice", requestId], queryFn: () => agentsApi.advice(accessToken ?? "", requestId), enabled: Boolean(accessToken), staleTime: 15_000 });
  if (query.isLoading) return <div className="advice advice--loading"><Sparkles aria-hidden="true" /><span>The advisor is weighing this request…</span></div>;
  if (query.isError || !query.data) return null;
  const a = query.data;
  const look = LOOK[a.recommendation];
  const Icon = look.icon;
  return <div className={`advice advice--${look.tone}`}>
    <div className="advice__head"><Icon aria-hidden="true" /><strong>{look.label}</strong><span className="advice__src" title={a.source === "claude" ? "Explanation written by Claude" : "Claude unavailable; rule-based explanation"}><Sparkles aria-hidden="true" />{a.source === "claude" ? "AI advisor" : "Advisor"}</span></div>
    <p>{a.explanation}</p>
    {a.recommendation !== "NONE" && <div className="advice__facts">
      <span>Stock after: <b>{(a.facts.my_stock - a.facts.quantity).toLocaleString()}</b>{a.facts.my_target != null && <> / target {a.facts.my_target.toLocaleString()}</>}</span>
      <span>{a.facts.others_can_cover ? `${a.facts.others_can_cover} other hospital${a.facts.others_can_cover > 1 ? "s" : ""} can cover` : "Only you can cover"}</span>
      {a.facts.hours_left != null && <span>{a.facts.hours_left < 0 ? "Past due" : `${Math.max(1, Math.round(a.facts.hours_left))} h left`}</span>}
    </div>}
  </div>;
}
