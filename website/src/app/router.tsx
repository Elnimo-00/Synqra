import { createBrowserRouter, Navigate } from "react-router-dom";
import { RequireAuth } from "../auth/RequireAuth";
import { RequireRole } from "../auth/RequireRole";
import { AdminLayout } from "../layouts/AdminLayout";
import { ManageLayout } from "../layouts/ManageLayout";
import { RequestLayout } from "../layouts/RequestLayout";
import { AdminInventoryPage } from "../pages/admin/AdminInventoryPage";
import { AdminOverviewPage } from "../pages/admin/AdminOverviewPage";
import { AdminRequestsPage } from "../pages/admin/AdminRequestsPage";
import { HospitalsPage } from "../pages/admin/HospitalsPage";
import { RequestTargetsPage } from "../pages/admin/RequestTargetsPage";
import { AdminLoginPage } from "../pages/auth/AdminLoginPage";
import { LoginPage } from "../pages/auth/LoginPage";
import { IncomingRequestsPage } from "../pages/manage/IncomingRequestsPage";
import { InventoryPage } from "../pages/manage/InventoryPage";
import { ManageOverviewPage } from "../pages/manage/ManageOverviewPage";
import { EmergencyRequestPage } from "../pages/request/EmergencyRequestPage";
import { NewRequestPage } from "../pages/request/NewRequestPage";
import { RequestHistoryPage } from "../pages/request/RequestHistoryPage";

export const router = createBrowserRouter([
  { path: "/", element: <Navigate to="/login" replace /> }, { path: "/login", element: <LoginPage /> }, { path: "/admin/login", element: <AdminLoginPage /> },
  { element: <RequireAuth />, children: [
    { element: <RequireRole roles={["requester"]} />, children: [{ path: "/request", element: <RequestLayout />, children: [{ index: true, element: <Navigate to="new" replace /> }, { path: "overview", element: <Navigate to="/request/new" replace /> }, { path: "new", element: <NewRequestPage /> }, { path: "emergency", element: <EmergencyRequestPage /> }, { path: "history", element: <RequestHistoryPage /> }] }] },
    { element: <RequireRole roles={["inventory_manager"]} />, children: [{ path: "/manage", element: <ManageLayout />, children: [{ index: true, element: <Navigate to="overview" replace /> }, { path: "overview", element: <ManageOverviewPage /> }, { path: "inventory", element: <InventoryPage /> }, { path: "incoming-requests", element: <IncomingRequestsPage /> }] }] },
    { element: <RequireRole roles={["admin"]} />, children: [{ path: "/admin", element: <AdminLayout />, children: [{ index: true, element: <AdminOverviewPage /> }, { path: "hospitals", element: <HospitalsPage /> }, { path: "inventory", element: <AdminInventoryPage /> }, { path: "requests", element: <AdminRequestsPage /> }, { path: "request-targets", element: <RequestTargetsPage /> }] }] },
  ]},
  { path: "*", element: <Navigate to="/login" replace /> },
]);
