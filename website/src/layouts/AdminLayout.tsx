import { AppShell } from "../components/layout/AppShell";
import { navIcons } from "../components/layout/Sidebar";
const items = [
  { label: "Overview", to: "/admin", icon: navIcons.overview }, { label: "Hospitals", to: "/admin/hospitals", icon: navIcons.admin },
  { label: "Inventory", to: "/admin/inventory", icon: navIcons.inventory }, { label: "Requests", to: "/admin/requests", icon: navIcons.incoming },
  { label: "Request Targets", to: "/admin/request-targets", icon: navIcons.history },
];
export function AdminLayout() { return <AppShell portalLabel="Admin console" items={items} dense />; }
