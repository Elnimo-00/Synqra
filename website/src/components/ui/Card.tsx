import type { HTMLAttributes, ReactNode } from "react";

interface CardProps extends HTMLAttributes<HTMLElement> { title?: string; subtitle?: string; actions?: ReactNode; }

export function Card({ title, subtitle, actions, children, className = "", ...props }: CardProps) {
  return <section className={`card ${className}`} {...props}>
    {(title || actions) && <header className="card__header"><div>{title && <h2>{title}</h2>}{subtitle && <p>{subtitle}</p>}</div>{actions}</header>}
    <div className="card__body">{children}</div>
  </section>;
}
