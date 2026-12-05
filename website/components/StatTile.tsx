type Tone = "good" | "warning" | "critical" | undefined;

const TONE_COLOR: Record<string, string> = {
  good: "var(--status-good)",
  warning: "var(--status-warning)",
  critical: "var(--status-critical)",
};

export function StatTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone?: Tone;
}) {
  const valueColor = tone ? TONE_COLOR[tone] : "var(--text-primary)";
  return (
    <div
      className="rounded-lg border p-4"
      style={{ borderColor: "var(--border)", background: "var(--surface-1)" }}
    >
      <div
        className="text-xs font-medium uppercase tracking-wide"
        style={{ color: "var(--text-secondary)" }}
      >
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold" style={{ color: valueColor }}>
        {value}
      </div>
    </div>
  );
}
