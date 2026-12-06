import { AppShell } from "../components/layout/AppShell";
import { navIcons } from "../components/layout/Sidebar";
const items = [
  { label: "Overview", to: "/manage/overview", icon: navIcons.overview }, { label: "Inventory", to: "/manage/inventory", icon: navIcons.inventory },
  { label: "Incoming Requests", to: "/manage/incoming-requests", icon: navIcons.incoming }, { label: "Help & Support", to: "/manage/overview#help", icon: navIcons.help },
];
export function ManageLayout() { return <AppShell portalLabel="Manage inventory" items={items} />; }
