import { ChevronDown, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface SplitButtonItem {
  key: string;
  label: string;
  description?: string;
  icon?: LucideIcon;
  disabled?: boolean;
  onSelect: () => void;
}

interface SplitButtonProps {
  /** Main action label, e.g. "Add item". */
  children: ReactNode;
  icon?: LucideIcon;
  onClick: () => void;
  items: SplitButtonItem[];
  /** Accessible name for the chevron trigger, e.g. "More ways to add items". */
  menuLabel: string;
  disabled?: boolean;
}

/**
 * DESIGN.md §7 Buttons + Select/dropdown menu panel.
 * Left segment runs the main action; the chevron segment opens a WAI-ARIA menu.
 * Keyboard: Enter/Space/↓ on the chevron opens and focuses the first item, ↑ opens on the last,
 * ↑/↓/Home/End move, Enter/Space selects, Esc or Tab closes (Esc returns focus to the chevron).
 */
export function SplitButton({ children, icon: Icon, onClick, items, menuLabel, disabled = false }: SplitButtonProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const menuId = useId();
  const enabled = items.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0);

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }, []);

  const openAt = (index: number) => { setActive(index); setOpen(true); };

  useEffect(() => { if (open) itemRefs.current[active]?.focus(); }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) close(false); };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, close]);

  const move = (delta: number) => {
    const at = enabled.indexOf(active);
    setActive(enabled[(at + delta + enabled.length) % enabled.length]);
  };

  return <div className={`split-button ${open ? "split-button--open" : ""}`} ref={rootRef}>
    <button type="button" className="split-button__main" onClick={onClick} disabled={disabled}>
      {Icon && <Icon aria-hidden="true" />}{children}
    </button>
    <button
      ref={triggerRef} type="button" className="split-button__toggle" disabled={disabled}
      aria-label={menuLabel} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
      onClick={() => (open ? close(false) : openAt(enabled[0] ?? 0))}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); openAt(enabled[0] ?? 0); }
        else if (event.key === "ArrowUp") { event.preventDefault(); openAt(enabled[enabled.length - 1] ?? 0); }
      }}
    >
      <ChevronDown aria-hidden="true" />
    </button>
    {open && <div className="split-button__menu" id={menuId} role="menu" aria-label={menuLabel}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
        else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
        else if (event.key === "Home") { event.preventDefault(); setActive(enabled[0]); }
        else if (event.key === "End") { event.preventDefault(); setActive(enabled[enabled.length - 1]); }
        else if (event.key === "Escape") { event.preventDefault(); close(true); }
        else if (event.key === "Tab") close(false);
      }}>
      {items.map((item, index) => {
        const ItemIcon = item.icon;
        return <button
          key={item.key} ref={(element) => { itemRefs.current[index] = element; }}
          type="button" role="menuitem" className="split-button__item" disabled={item.disabled}
          tabIndex={index === active ? 0 : -1}
          onMouseEnter={() => !item.disabled && setActive(index)}
          onClick={() => { close(true); item.onSelect(); }}
        >
          {ItemIcon && <span className="split-button__item-icon"><ItemIcon aria-hidden="true" /></span>}
          <span><strong>{item.label}</strong>{item.description && <small>{item.description}</small>}</span>
        </button>;
      })}
    </div>}
  </div>;
}
