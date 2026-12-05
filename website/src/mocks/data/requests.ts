import type { IncomingRequest, SupplyRequest } from "../../types/requests";
import { mockItems } from "./items";

const item = (id: number) => mockItems.find((candidate) => candidate.id === id)!;
const hospitals = {
  a: { id: "hospital-a", name: "Northside General", latitude: 40.772, longitude: -74.035 },
  c: { id: "hospital-c", name: "St. Mary's Medical Ctr", latitude: 40.762, longitude: -73.892 },
  d: { id: "hospital-d", name: "Riverside Clinic", latitude: 40.704, longitude: -74.055 },
  e: { id: "hospital-e", name: "Eastgate Children's", latitude: 40.782, longitude: -73.970 },
  f: { id: "hospital-f", name: "Harbor Point Clinic", latitude: 40.640, longitude: -73.925 },
  g: { id: "hospital-g", name: "County Trauma Center", latitude: 40.668, longitude: -73.998 },
};

export const mockIncomingRequests: IncomingRequest[] = [
  { request_id: 31, requesting_hospital: hospitals.g, item: item(1), quantity: 8, urgency: "SOS", needed_by: "2026-12-06T02:00:00Z", notes: "Trauma surgery, 2 patients", distance_km: 4.6, my_available_quantity: 20, target_status: "PENDING", created_at: "2026-12-05T17:52:00Z" },
  { request_id: 29, requesting_hospital: hospitals.a, item: item(1), quantity: 5, urgency: "SOS", needed_by: "2026-12-06T03:30:00Z", notes: "Emergency surgery scheduled", distance_km: 3.2, my_available_quantity: 20, target_status: "PENDING", created_at: "2026-12-05T17:20:00Z" },
  { request_id: 30, requesting_hospital: hospitals.c, item: item(5), quantity: 40, urgency: "SOS", needed_by: "2026-12-06T05:00:00Z", notes: null, distance_km: 5.1, my_available_quantity: 25, target_status: "PENDING", created_at: "2026-12-05T17:35:00Z" },
  { request_id: 26, requesting_hospital: hospitals.a, item: item(3), quantity: 200, urgency: "NORMAL", needed_by: "2026-12-06T17:00:00Z", notes: "Size M preferred", distance_km: 3.2, my_available_quantity: 900, target_status: "PENDING", created_at: "2026-12-05T14:05:00Z" },
  { request_id: 27, requesting_hospital: hospitals.d, item: item(4), quantity: 30, urgency: "NORMAL", needed_by: "2026-12-07T15:00:00Z", notes: null, distance_km: 2.4, my_available_quantity: 120, target_status: "PENDING", created_at: "2026-12-05T15:40:00Z" },
  { request_id: 28, requesting_hospital: hospitals.e, item: item(6), quantity: 100, urgency: "NORMAL", needed_by: "2026-12-08T14:00:00Z", notes: "Pediatric clinic day", distance_km: 7.3, my_available_quantity: 300, target_status: "PENDING", created_at: "2026-12-05T16:15:00Z" },
  { request_id: 25, requesting_hospital: hospitals.f, item: item(2), quantity: 4, urgency: "NORMAL", needed_by: null, notes: null, distance_km: 9.8, my_available_quantity: 12, target_status: "PENDING", created_at: "2026-12-05T12:30:00Z" },
  { request_id: 22, requesting_hospital: hospitals.d, item: item(5), quantity: 10, urgency: "NORMAL", needed_by: "2026-12-05T20:00:00Z", notes: null, distance_km: 2.4, my_available_quantity: 35, target_status: "ACCEPTED", created_at: "2026-12-05T10:10:00Z" },
  { request_id: 21, requesting_hospital: hospitals.e, item: item(3), quantity: 500, urgency: "NORMAL", needed_by: "2026-12-06T12:00:00Z", notes: null, distance_km: 7.3, my_available_quantity: 900, target_status: "REJECTED", created_at: "2026-12-05T09:30:00Z" },
  { request_id: 20, requesting_hospital: hospitals.c, item: item(1), quantity: 6, urgency: "SOS", needed_by: "2026-12-05T16:00:00Z", notes: null, distance_km: 5.1, my_available_quantity: 20, target_status: "CLOSED", created_at: "2026-12-05T08:50:00Z" },
];

export const mockRequests: SupplyRequest[] = mockIncomingRequests.map((request) => ({
  id: request.request_id,
  requesting_hospital: request.requesting_hospital,
  item: { id: request.item.id, name: request.item.name, unit: request.item.unit },
  quantity: request.quantity,
  urgency: request.urgency,
  needed_by: request.needed_by,
  status: request.target_status === "ACCEPTED" ? "ACCEPTED" : request.target_status === "CLOSED" ? "CANCELLED" : "OPEN",
  accepted_by: request.target_status === "ACCEPTED" ? { id: "hospital-b", name: "Riverside Medical" } : null,
  created_at: request.created_at,
}));
