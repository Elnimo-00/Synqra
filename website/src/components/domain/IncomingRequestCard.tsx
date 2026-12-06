import { MapPin, Siren } from "lucide-react";
import type { IncomingRequest } from "../../types/requests";
import { Card } from "../ui/Card";
import { Chip } from "../ui/Chip";
export function IncomingRequestCard({ request, actions }: { request: IncomingRequest; actions?: React.ReactNode }) {
  return <Card className="incoming-card"><div className="incoming-card__title"><h3>{request.item.name}</h3>{request.urgency === "SOS" && <Chip variant="solid-alert"><Siren /> Emergency</Chip>}</div><p>{request.requesting_hospital.name}</p><strong>{request.quantity.toLocaleString()} {request.item.unit}</strong><p><MapPin /> {request.distance_km.toFixed(1)} km · {request.my_available_quantity} available</p><Chip variant={request.target_status === "PENDING" ? "info" : "neutral"}>{request.target_status}</Chip>{actions && <div className="incoming-card__actions">{actions}</div>}</Card>;
}
