export type FlowKey = "all" | "pending" | "enough" | "short" | "handled" | "accepted" | "rejected" | "closed";
export interface FlowNode { key: FlowKey; title: string; subtitle: string; tone: string; count: number; }

/**
 * Where every request sent to you stands, as a real flow: one source, two branches, five outcomes.
 * Nodes are HTML (positioned in %), links are an SVG stretched over the same box with
 * preserveAspectRatio="none" + non-scaling strokes, so both share one coordinate space at any size.
 */
const POS: Record<FlowKey, [number, number]> = {
  all: [15, 52],
  pending: [48, 30], handled: [48, 75],
  enough: [83, 18], short: [83, 37], accepted: [83, 57], rejected: [83, 74], closed: [83, 91],
};
const LINKS: Array<[FlowKey, FlowKey]> = [["all", "pending"], ["all", "handled"], ["pending", "enough"], ["pending", "short"], ["handled", "accepted"], ["handled", "rejected"], ["handled", "closed"]];

export function FlowDiagram({ nodes, active, onToggle }: { nodes: FlowNode[]; active: FlowKey | null; onToggle: (key: FlowKey) => void }) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const total = Math.max(1, byKey.get("all")?.count ?? 0);
  return <div className="flowd">
    <svg className="flowd__links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {LINKS.map(([from, to]) => {
        const [x1, y1] = POS[from], [x2, y2] = POS[to];
        const count = byKey.get(to)?.count ?? 0;
        const tone = byKey.get(to)?.tone ?? "neutral";
        const d = `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;
        const width = count ? 3 + (count / total) * 16 : 1.5;
        const dim = active !== null && active !== to && active !== from;
        return <g key={to} className={`flowd__link flowd__link--${tone} ${count ? "" : "is-empty"} ${dim ? "is-dim" : ""}`}>
          <path d={d} style={{ strokeWidth: width }} vectorEffect="non-scaling-stroke" className="flowd__band" />
          {count > 0 && <path d={d} vectorEffect="non-scaling-stroke" className="flowd__pulse" />}
        </g>;
      })}
    </svg>
    {nodes.map((n) => <button key={n.key} type="button" style={{ left: `${POS[n.key][0]}%`, top: `${POS[n.key][1]}%` }}
      className={`flowd__node flowd__node--${n.tone} ${n.key === "all" ? "flowd__node--source" : ""} ${n.count ? "" : "is-empty"} ${active === n.key ? "is-active" : ""} ${active && active !== n.key ? "is-dim" : ""}`}
      onClick={() => onToggle(n.key)} aria-pressed={active === n.key}>
      <span><strong>{n.title}</strong><small>{n.subtitle}</small></span><b>{n.count}</b>
    </button>)}
  </div>;
}
