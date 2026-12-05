import { CircleAlert, CircleCheck, Info, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

type CalloutVariant = "agent" | "info" | "success" | "warning" | "alert";
const icons = { agent: Sparkles, info: Info, success: CircleCheck, warning: CircleAlert, alert: CircleAlert };
export function Callout({ variant = "info", title, children }: { variant?: CalloutVariant; title: string; children: ReactNode }) {
  const Icon = icons[variant];
  return <aside className={`callout callout--${variant}`}><span className="callout__icon"><Icon aria-hidden="true" /></span><div><strong>{title}</strong><div>{children}</div></div></aside>;
}
