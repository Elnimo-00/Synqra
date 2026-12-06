import type { Hospital } from "../../types/agents";
import type { IncomingRequest } from "../../types/requests";

/**
 * Static, stylised map of the demo network (NYC). Everything is drawn in one SVG coordinate space, so
 * markers can never drift off the geography (the old HTML-pins-over-SVG version did, at most sizes).
 * Projection: equirectangular around 40.7°N, x/y scaled so 1 km is the same length in both directions.
 */
const W = 1300, H = 700; // extra width on the east leaves room for the request popover
const LON_W = -74.08, LON_SPAN = 0.338;
const LAT_N = 40.784, LAT_SPAN = LON_SPAN * Math.cos((40.715 * Math.PI) / 180) * (H / W);
const PX_PER_KM = W / (LON_SPAN * 111.32 * Math.cos((40.715 * Math.PI) / 180));
const px = (lon: number, lat: number): [number, number] => [((lon - LON_W) / LON_SPAN) * W, ((LAT_N - lat) / LAT_SPAN) * H];
const path = (pts: Array<[number, number]>) => pts.map(([lon, lat], i) => { const [x, y] = px(lon, lat); return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`; }).join("") + "Z";
const ellipse = (lon: number, lat: number, rx: number, ry: number, rot = 0) => { const [cx, cy] = px(lon, lat); return { cx, cy, rx, ry, transform: rot ? `rotate(${rot} ${cx} ${cy})` : undefined }; };

// Approximate coastlines (lon, lat). Good enough to read as New York at a glance; not survey data.
const NEW_JERSEY: Array<[number, number]> = [[-74.12, 40.8], [-74.003, 40.8], [-74.006, 40.782], [-74.014, 40.766], [-74.024, 40.75], [-74.029, 40.735], [-74.033, 40.722], [-74.038, 40.71], [-74.043, 40.698], [-74.047, 40.688], [-74.058, 40.674], [-74.068, 40.66], [-74.075, 40.648], [-74.09, 40.63], [-74.12, 40.63]];
const MANHATTAN: Array<[number, number]> = [[-74.0165, 40.7005], [-74.019, 40.706], [-74.0155, 40.715], [-74.0135, 40.725], [-74.011, 40.735], [-74.0095, 40.745], [-74.0075, 40.755], [-74.0, 40.765], [-73.993, 40.775], [-73.986, 40.786], [-73.978, 40.8], [-73.945, 40.8], [-73.943, 40.778], [-73.952, 40.765], [-73.958, 40.757], [-73.966, 40.748], [-73.972, 40.738], [-73.974, 40.728], [-73.972, 40.718], [-73.977, 40.711], [-73.988, 40.709], [-73.998, 40.707], [-74.008, 40.703], [-74.0125, 40.7005]];
const LONG_ISLAND: Array<[number, number]> = [[-74.045, 40.62], [-74.04, 40.638], [-74.03, 40.645], [-74.022, 40.655], [-74.018, 40.668], [-74.016, 40.676], [-74.005, 40.682], [-74.0, 40.693], [-73.997, 40.7], [-73.99, 40.7035], [-73.979, 40.705], [-73.969, 40.709], [-73.966, 40.718], [-73.962, 40.727], [-73.958, 40.737], [-73.958, 40.745], [-73.951, 40.753], [-73.944, 40.761], [-73.937, 40.768], [-73.93, 40.777], [-73.92, 40.783], [-73.905, 40.781], [-73.893, 40.778], [-73.878, 40.782], [-73.865, 40.776], [-73.856, 40.762], [-73.846, 40.765], [-73.84, 40.774], [-73.82, 40.79], [-73.6, 40.79], [-73.6, 40.62]];
const ROOSEVELT: Array<[number, number]> = [[-73.957, 40.751], [-73.94, 40.772], [-73.937, 40.7705], [-73.9545, 40.7502]];
const GOVERNORS: Array<[number, number]> = [[-74.024, 40.686], [-74.016, 40.6945], [-74.0095, 40.692], [-74.012, 40.686], [-74.019, 40.6825]];
const CENTRAL_PARK: Array<[number, number]> = [[-73.9819, 40.7681], [-73.973, 40.7644], [-73.9493, 40.7969], [-73.9581, 40.8006]];

type Label = { text: string; lon: number; lat: number; rot?: number; kind: "land" | "water" };
const LABELS: Label[] = [
  { text: "MANHATTAN", lon: -73.9845, lat: 40.748, rot: -61, kind: "land" },
  { text: "BROOKLYN", lon: -73.948, lat: 40.672, kind: "land" },
  { text: "QUEENS", lon: -73.872, lat: 40.716, kind: "land" },
  { text: "NEW JERSEY", lon: -74.062, lat: 40.742, rot: -68, kind: "land" },
  { text: "Hudson River", lon: -74.0205, lat: 40.762, rot: -62, kind: "water" },
  { text: "East River", lon: -73.9665, lat: 40.7235, rot: -78, kind: "water" },
  { text: "Upper Bay", lon: -74.043, lat: 40.667, kind: "water" },
];

export interface MapGroup { hospitalId: string; requests: IncomingRequest[]; }

export function NetworkMap({ hospitals, myHospitalId, groups, selectedHospitalId, onSelect }: {
  hospitals: Hospital[]; myHospitalId: string | null; groups: MapGroup[]; selectedHospitalId: string | null; onSelect: (group: MapGroup) => void;
}) {
  const me = hospitals.find((h) => h.id === myHospitalId) ?? null;
  const [mx, my] = me ? px(me.longitude, me.latitude) : [W / 2, H / 2];
  const byId = new Map(groups.map((g) => [g.hospitalId, g]));

  return <svg className="netmap" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" role="img" aria-label="Map of the hospital network">
    <defs>
      <linearGradient id="nm-water" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#DCE9F3" /><stop offset="1" stopColor="#CFE0EC" /></linearGradient>
      <pattern id="nm-dots" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" className="netmap__dot" /></pattern>
      <pattern id="nm-waves" width="40" height="18" patternUnits="userSpaceOnUse"><path d="M0 9 q10 -5 20 0 t20 0" className="netmap__wave" /></pattern>
      <radialGradient id="nm-glow"><stop offset="0" stopColor="var(--p-500)" stopOpacity=".18" /><stop offset="1" stopColor="var(--p-500)" stopOpacity="0" /></radialGradient>
      <filter id="nm-shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#152832" floodOpacity=".18" /></filter>
      <marker id="nm-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="netmap__arrowhead" /></marker>
      <marker id="nm-arrow-sos" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" className="netmap__arrowhead netmap__arrowhead--sos" /></marker>
    </defs>

    <rect width={W} height={H} fill="url(#nm-water)" />
    <rect width={W} height={H} fill="url(#nm-waves)" />
    <g className="netmap__land" filter="url(#nm-shadow)">
      {[NEW_JERSEY, LONG_ISLAND, MANHATTAN, ROOSEVELT, GOVERNORS].map((poly, i) => <path key={i} d={path(poly)} />)}
    </g>
    <g className="netmap__texture">{[NEW_JERSEY, LONG_ISLAND, MANHATTAN].map((poly, i) => <path key={i} d={path(poly)} fill="url(#nm-dots)" />)}</g>
    <g className="netmap__park">
      <path d={path(CENTRAL_PARK)} />
      <ellipse {...ellipse(-73.969, 40.662, 30, 30)} />
      <ellipse {...ellipse(-73.846, 40.742, 16, 52, 8)} />
      <ellipse {...ellipse(-73.858, 40.7025, 32, 11, -12)} />
    </g>
    {LABELS.map((l) => { const [x, y] = px(l.lon, l.lat); return <text key={l.text} x={x} y={y} className={`netmap__label netmap__label--${l.kind}`} transform={l.rot ? `rotate(${l.rot} ${x} ${y})` : undefined} textAnchor="middle">{l.text}</text>; })}

    {me && <g className="netmap__range">
      <circle cx={mx} cy={my} r={PX_PER_KM * 9} className="netmap__glow" />
      {[2.5, 5, 10].map((km) => <g key={km}><circle cx={mx} cy={my} r={PX_PER_KM * km} /><text x={mx + PX_PER_KM * km * 0.71 + 4} y={my - PX_PER_KM * km * 0.71 - 4}>{km} km</text></g>)}
    </g>}

    {/* Request arcs: requester → you. Curved so overlapping routes stay legible. */}
    {me && groups.map((g) => {
      const h = hospitals.find((x) => x.id === g.hospitalId); if (!h) return null;
      const [x1, y1] = px(h.longitude, h.latitude);
      const dx = mx - x1, dy = my - y1, len = Math.hypot(dx, dy) || 1;
      const cx = (x1 + mx) / 2 - (dy / len) * len * 0.22, cy = (y1 + my) / 2 + (dx / len) * len * 0.22;
      const t = 1 - 22 / len; // stop short of your marker
      const ex = (1 - t) * (1 - t) * x1 + 2 * (1 - t) * t * cx + t * t * mx, ey = (1 - t) * (1 - t) * y1 + 2 * (1 - t) * t * cy + t * t * my;
      const sos = g.requests.some((r) => r.urgency === "SOS");
      const lx = 0.25 * x1 + 0.5 * cx + 0.25 * mx, ly = 0.25 * y1 + 0.5 * cy + 0.25 * my;
      return <g key={g.hospitalId} className={`netmap__route ${sos ? "netmap__route--sos" : ""} ${selectedHospitalId === g.hospitalId ? "is-selected" : ""}`}>
        <path d={`M${x1},${y1} Q${cx},${cy} ${ex},${ey}`} className="netmap__route-base" />
        <path d={`M${x1},${y1} Q${cx},${cy} ${ex},${ey}`} className="netmap__route-flow" markerEnd={`url(#${sos ? "nm-arrow-sos" : "nm-arrow"})`} />
        <g transform={`translate(${lx} ${ly})`} className="netmap__pill"><rect x="-36" y="-13" width="72" height="26" rx="13" /><text y="4.5" textAnchor="middle">{g.requests[0].distance_km.toFixed(1)} km</text></g>
      </g>;
    })}

    {hospitals.map((h) => {
      const [x, y] = px(h.longitude, h.latitude);
      const isMe = h.id === myHospitalId;
      const g = byId.get(h.id);
      const right = x < 600;
      const label = <text x={right ? 24 : -24} y={-2} textAnchor={right ? "start" : "end"} className="netmap__name">{h.name}<tspan x={right ? 24 : -24} dy="18" className="netmap__sub">{isMe ? "Your hospital" : g ? `${g.requests.length} pending request${g.requests.length > 1 ? "s" : ""} for you` : h.address.split(",").slice(-2, -1)[0]?.trim() ?? ""}</tspan></text>;
      if (isMe) return <g key={h.id} transform={`translate(${x} ${y})`} className="netmap__me">
        <circle r="26" className="netmap__pulse" /><circle r="13" className="netmap__me-dot" /><path d="M-4.5 0h9M0 -4.5v9" className="netmap__me-cross" />{label}
      </g>;
      if (!g) return <g key={h.id} transform={`translate(${x} ${y})`} className="netmap__peer"><circle r="8" />{label}</g>;
      const sos = g.requests.some((r) => r.urgency === "SOS");
      const short = g.requests.some((r) => r.my_available_quantity < r.quantity);
      const selected = selectedHospitalId === h.id;
      return <g key={h.id} transform={`translate(${x} ${y})`} className={`netmap__req ${sos ? "netmap__req--sos" : ""} ${short ? "netmap__req--short" : ""} ${selected ? "is-selected" : ""}`}
        role="button" tabIndex={0} aria-label={`${h.name}: ${g.requests.length} pending requests`} onClick={() => onSelect(g)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(g); } }}>
        {selected && <circle r="27" className="netmap__halo" />}
        {sos && <circle r="17" className="netmap__sos-ping" />}
        <circle r="17" className="netmap__req-dot" /><text y="5" textAnchor="middle" className="netmap__count">{g.requests.length}</text>{label}
      </g>;
    })}
  </svg>;
}
