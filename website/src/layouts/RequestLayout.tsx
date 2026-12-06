import { AppShell } from "../components/layout/AppShell";
import { navIcons } from "../components/layout/Sidebar";
const items = [
  { label: "New Request", to: "/request/new", icon: navIcons.new },
  { label: "Request History", to: "/request/history", icon: navIcons.history },
  { label: "Help & Support", to: "/request/new#help", icon: navIcons.help },
];
export function RequestLayout() { return <AppShell portalLabel="Request supplies" items={items} />; }
