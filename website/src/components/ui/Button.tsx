import { LoaderCircle } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "urgent" | "urgent-soft" | "destructive" | "link";
type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, disabled, className = "", children, ...props }, ref,
) {
  return <button ref={ref} className={`button button--${variant} button--${size} ${className}`} disabled={disabled || loading} {...props}>
    {loading && <LoaderCircle className="button__spinner" aria-hidden="true" />}{children}
  </button>;
});
