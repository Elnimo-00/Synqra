import { Bell, Menu, Search } from "lucide-react";
import { useAuth } from "../../auth/AuthProvider";
export function TopBar({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { user, logout } = useAuth();
  return <header className="topbar">
    <button className="icon-button topbar__menu" aria-label="Open navigation" onClick={onOpenMenu}><Menu /></button>
    <label className="topbar__search"><Search aria-hidden="true" /><span className="sr-only">Search</span><input placeholder="Search items and requests…" /></label>
    <div className="topbar__spacer" />
    <button className="icon-button" aria-label="Notifications"><Bell /><span className="notification-dot" /></button>
    <button className="account-button" onClick={logout} title="Sign out"><span className="avatar">{user?.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span><span><strong>{user?.name}</strong><small>{user?.role.replace("_", " ")}</small></span></button>
  </header>;
}
