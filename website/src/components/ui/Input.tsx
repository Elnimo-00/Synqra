import { forwardRef, useId, type InputHTMLAttributes } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> { label: string; error?: string; helperText?: string; }

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, error, helperText, id, className = "", required, ...props }, ref) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptionId = `${inputId}-description`;
  return <div className={`field ${className}`}>
    <label htmlFor={inputId}>{label}{required && <span aria-hidden="true"> *</span>}</label>
    <input ref={ref} id={inputId} required={required} aria-invalid={Boolean(error)} aria-describedby={(error || helperText) ? descriptionId : undefined} {...props} />
    {(error || helperText) && <span id={descriptionId} className={error ? "field__error" : "field__helper"}>{error ?? helperText}</span>}
  </div>;
});
