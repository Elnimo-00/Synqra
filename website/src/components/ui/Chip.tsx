import type { HTMLAttributes } from "react";

type ChipVariant = "ok" | "info" | "warn" | "alert" | "solid-alert" | "neutral" | "sky" | "mauve";
export function Chip({ variant = "neutral", className = "", ...props }: HTMLAttributes<HTMLSpanElement> & { variant?: ChipVariant }) {
  return <span className={`chip chip--${variant} ${className}`} {...props} />;
}
