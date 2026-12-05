// Status colors (good/warning/serious/critical) are a fixed, reserved palette --
// never used as a generic categorical color, and never color-alone: every badge
// pairs the color with both an icon and a text label.
const STATUS_CONFIG: Record<string, { color: string; icon: string; label: string }> = {
  ok: { color: "var(--status-good)", icon: "✓", label: "OK" },
  surplus: { color: "var(--status-warning)", icon: "▲", label: "Surplus" },
  deficit: { color: "var(--status-critical)", icon: "✕", label: "Deficit" },
  proposed: { color: "var(--text-muted)", icon: "○", label: "Proposed" },
  pending_approval: { color: "var(--status-warning)", icon: "●", label: "Pending approval" },
  approved: { color: "var(--status-good)", icon: "✓", label: "Approved" },
  settled: { color: "var(--status-good)", icon: "✓", label: "Settled" },
  rejected: { color: "var(--status-critical)", icon: "✕", label: "Rejected" },
  donated: { color: "var(--status-serious)", icon: "♥", label: "Donated" },
  withdrawn: { color: "var(--text-muted)", icon: "↺", label: "Withdrawn" },
};

export function StatusBadge({ status }: { status: string }) {
  const config = STATUS_CONFIG[status] ?? {
    color: "var(--text-muted)",
    icon: "?",
    label: status,
  };
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium" style={{ color: config.color }}>
      <span aria-hidden="true">{config.icon}</span>
      {config.label}
    </span>
  );
}
