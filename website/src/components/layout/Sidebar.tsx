/* eslint-disable react-refresh/only-export-components -- Navigation icon definitions live with the typed sidebar contract. */
import { ChevronLeft, CircleHelp, History, Inbox, LayoutGrid, LogOut, Package, PanelLeftOpen, ShieldCheck, Siren, SquarePlus, type LucideIcon } from "lucide-react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";

export interface NavItem { label: string; to: string; icon: LucideIcon; }
export const navIcons = { overview: LayoutGrid, new: SquarePlus, emergency: Siren, history: History, inventory: Package, incoming: Inbox, help: CircleHelp, admin: ShieldCheck };

export function Sidebar({ portalLabel, items, collapsed, mobileOpen, onToggle, onClose }: { portalLabel: string; items: NavItem[]; collapsed: boolean; mobileOpen: boolean; onToggle: () => void; onClose: () => void }) {
  const { logout } = useAuth();
  const handleLogout = () => { onClose(); logout(); };
  const primaryItems = items.filter((item) => item.label !== "Help & Support");
  const utilityItems = items.filter((item) => item.label === "Help & Support");
  const renderLink = ({ label, to, icon: Icon }: NavItem) => <NavLink key={to} to={to} end className={({ isActive }) => !to.includes("#") && isActive ? "active" : ""} onClick={onClose} title={collapsed ? label : undefined}><Icon aria-hidden="true" />{!collapsed && <span>{label}</span>}</NavLink>;
  return <aside className={`sidebar ${collapsed ? "sidebar--collapsed" : ""} ${mobileOpen ? "sidebar--mobile-open" : ""}`}>
    <div className="sidebar__brand"><span className="brand-mark" aria-hidden="true">S</span>{!collapsed && <strong>Synqra</strong>}<button aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={onToggle}>{collapsed ? <PanelLeftOpen /> : <ChevronLeft />}</button></div>
    {!collapsed && <p className="sidebar__portal">{portalLabel}</p>}
    <nav aria-label={`${portalLabel} navigation`}>{primaryItems.map(renderLink)}</nav>
    <div className="sidebar__utilities"><nav aria-label="Support">{utilityItems.map(renderLink)}</nav><button type="button" onClick={handleLogout} aria-label="Log out" title={collapsed ? "Log out" : undefined}><LogOut aria-hidden="true" />{!collapsed && <span>Log out</span>}</button></div>
  </aside>;
}
