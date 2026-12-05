import { Navigate } from "react-router-dom";

export function EmergencyRequestPage() {
  return <Navigate to="/request/new?urgency=SOS" replace />;
}
