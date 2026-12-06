import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar, type NavItem } from "./Sidebar";
import { TopBar } from "./TopBar";
import { OutbreakBanner } from "../domain/OutbreakBanner";

export function AppShell({ portalLabel, items, dense = false }: { portalLabel: string; items: NavItem[]; dense?: boolean }) {
  const storageKey = `equilibrium.sidebar.${portalLabel}`;
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(storageKey) === "collapsed" || (window.innerWidth >= 768 && window.innerWidth < 1024));
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => { localStorage.setItem(storageKey, collapsed ? "collapsed" : "expanded"); }, [collapsed, storageKey]);
  return <div className={`app-shell ${collapsed ? "app-shell--collapsed" : ""} ${dense ? "app-shell--dense" : ""}`}>
    <Sidebar portalLabel={portalLabel} items={items} collapsed={collapsed} mobileOpen={mobileOpen} onToggle={() => setCollapsed((value) => !value)} onClose={() => setMobileOpen(false)} />
    {mobileOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <div className="app-shell__content"><TopBar onOpenMenu={() => setMobileOpen(true)} /><main><OutbreakBanner /><Outlet /></main></div>
  </div>;
}
