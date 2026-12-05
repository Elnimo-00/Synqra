// Status colors are a reserved palette and never color-alone: each badge pairs color,
// icon and a text label.
const CONFIG: Record<string, { color: string; icon: string; label: string }> = {
  OPEN: { color: "var(--status-warning)", icon: "●", label: "Open" },
  PENDING: { color: "var(--status-warning)", icon: "●", label: "Pending" },
  ACCEPTED: { color: "var(--status-good)", icon: "✓", label: "Accepted" },
  COMPLETED: { color: "var(--status-good)", icon: "✓", label: "Completed" },
  REJECTED: { color: "var(--status-critical)", icon: "✕", label: "Rejected" },
  CANCELLED: { color: "var(--text-muted)", icon: "○", label: "Cancelled" },
  CLOSED: { color: "var(--text-muted)", icon: "○", label: "Closed" },
};

export function StatusBadge({ status }: { status: string }) {
  const c = CONFIG[status] ?? { color: "var(--text-muted)", icon: "?", label: status };
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium" style={{ color: c.color }}>
      <span aria-hidden="true">{c.icon}</span>
      {c.label}
    </span>
  );
}

export function UrgencyBadge({ urgency }: { urgency: string }) {
  if (urgency !== "SOS") return <span className="text-sm text-[var(--text-secondary)]">Normal</span>;
  return (
    <span className="inline-flex items-center gap-1 rounded bg-[var(--status-critical)] px-1.5 py-0.5 text-xs font-bold text-white">
      <span aria-hidden="true">⚠</span> SOS
    </span>
  );
}
