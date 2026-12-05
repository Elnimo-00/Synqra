import { delay, http, HttpResponse, passthrough } from "msw";
import { env } from "../config/env";
import type { AuthUser } from "../types/auth";
import type { CreateSupplyRequest } from "../types/requests";
import { mockInventory } from "./data/inventory";
import { mockItems } from "./data/items";
import { mockIncomingRequests, mockRequests } from "./data/requests";
import { mockUsers } from "./data/users";

const API = env.apiBaseUrl;
let currentUser: AuthUser | null = null;
const losesAcceptanceRace = new Set([29]);
const error = (status: number, detail: string) => HttpResponse.json({ detail }, { status });
const syncAvailableQuantity = (itemId: number, quantity: number) => {
  mockIncomingRequests.forEach((entry) => { if (entry.item.id === itemId && entry.target_status === "PENDING") entry.my_available_quantity = quantity; });
};

export const handlers = [
  http.post(`${API}/auth/login`, async ({ request }) => {
    await delay(250); const body = await request.json() as { username?: string; password?: string }; const user = body.username ? mockUsers[body.username] : undefined;
    if (body.username === "server-down") return error(500, "The demo authentication service is unavailable.");
    if (!user || body.password !== "equilibrium-demo") return error(401, "Username or password is incorrect.");
    currentUser = user; return HttpResponse.json({ token: `mock-token-${user.id}`, user });
  }),
  http.get(`${API}/auth/me`, () => currentUser ? HttpResponse.json(currentUser) : error(401, "Your session has expired.")),
  http.get(`${API}/api/v1/items`, () => HttpResponse.json(mockItems)),
  http.get(`${API}/api/v1/inventory`, () => HttpResponse.json(mockInventory)),
  http.patch(`${API}/api/v1/inventory/:itemId`, async ({ params, request }) => {
    const body = await request.json() as { quantity_available?: number }; if (!Number.isInteger(body.quantity_available) || (body.quantity_available ?? -1) < 0) return error(422, "Available quantity must be a non-negative integer.");
    const itemId = Number(params.itemId); const item = mockItems.find((entry) => entry.id === itemId); if (!item) return error(404, "Item not found in the catalog.");
    await delay(350);
    let record = mockInventory.find((entry) => entry.item.id === itemId);
    if (!record) { record = { id: Math.max(...mockInventory.map(({ id }) => id)) + 1, item, quantity_available: 0, updated_at: "" }; mockInventory.push(record); }   // upsert
    record.quantity_available = body.quantity_available!; record.updated_at = new Date().toISOString(); syncAvailableQuantity(itemId, record.quantity_available); return HttpResponse.json(record);
  }),
  // POST /api/v1/inventory/upload: multipart field `file`. Columns item (catalog name) or item_id, plus quantity.
  http.post(`${API}/api/v1/inventory/upload`, async ({ request }) => {
    await delay(900);
    const file = (await request.formData()).get("file");
    if (!(file instanceof File)) return error(422, "file: Field required");
    if (file.name.toLowerCase().endsWith(".pdf")) return error(422, "The mock API can't read PDFs. Set VITE_USE_MOCK_API=false to send this file to the real backend.");
    if (!file.name.toLowerCase().endsWith(".csv")) return error(422, "Upload a .csv file.");
    const lines = (await file.text()).split(/\r?\n/);
    const header = (lines[0] ?? "").split(",").map((cell) => cell.trim().toLowerCase());
    const itemCol = header.indexOf("item"), idCol = header.indexOf("item_id"), qtyCol = header.indexOf("quantity");
    if ((itemCol < 0 && idCol < 0) || qtyCol < 0) return error(422, "The CSV needs a header row with item (or item_id) and quantity.");
    let updated = 0; const skipped: Array<{ line: number; reason: string }> = [];
    lines.slice(1).forEach((raw, index) => {
      const line = index + 2; if (!raw.trim()) return;
      const cells = raw.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((cell) => cell.replace(/,$/, "").trim().replace(/^"|"$/g, "").replace(/""/g, '"')) ?? [];
      const name = itemCol >= 0 ? cells[itemCol] : undefined, id = idCol >= 0 ? Number(cells[idCol]) : undefined;
      const item = mockItems.find((entry) => (id !== undefined && entry.id === id) || (name !== undefined && entry.name.toLowerCase() === name.toLowerCase()));
      if (!item) { skipped.push({ line, reason: `unknown item '${name ?? cells[idCol]}'` }); return; }
      const quantity = Number(cells[qtyCol]);
      if (!/^\d+$/.test(cells[qtyCol] ?? "")) { skipped.push({ line, reason: `quantity must be a whole number of 0 or more, got '${cells[qtyCol] ?? ""}'` }); return; }
      let record = mockInventory.find((entry) => entry.item.id === item.id);
      if (!record) { record = { id: Math.max(...mockInventory.map(({ id: recordId }) => recordId)) + 1, item, quantity_available: 0, updated_at: "" }; mockInventory.push(record); }
      record.quantity_available = quantity; record.updated_at = new Date().toISOString(); syncAvailableQuantity(item.id, quantity); updated += 1;
    });
    return HttpResponse.json({ updated, skipped });
  }),
  http.post(`${API}/api/v1/requests`, async ({ request }) => {
    await delay(1200);
    const body = await request.json() as CreateSupplyRequest; const item = mockItems.find((entry) => entry.id === body.item_id);
    if (!item || !Number.isInteger(body.quantity) || body.quantity <= 0 || !["NORMAL", "SOS"].includes(body.urgency)) return error(422, "Select one valid item, enter a positive whole-number quantity, and choose Normal or SOS priority.");
    const hospitalNames: Record<string, string> = { "hospital-a": "Northside General", "hospital-b": "Riverside Medical", "hospital-c": "Lakeview Community Hospital" };
    const hospitalId = currentUser?.hospital_id ?? "hospital-a";
    const requestId = Math.max(...mockRequests.map(({ id }) => id)) + 1;
    const createdAt = new Date().toISOString();
    const requestingHospital = { id: hospitalId, name: hospitalNames[hospitalId] ?? "Demo Hospital", latitude: 40.772, longitude: -74.035 };
    const receivingInventory = mockInventory.find((entry) => entry.item.id === item.id);
    const matchedHospitals = receivingInventory && receivingInventory.quantity_available >= body.quantity ? 1 : 0;
    const created = { id: requestId, requesting_hospital: requestingHospital, item: { id: item.id, name: item.name, unit: item.unit }, quantity: body.quantity, urgency: body.urgency, needed_by: body.needed_by ?? null, status: "OPEN" as const, matched_hospitals: matchedHospitals, accepted_by: null, created_at: createdAt };
    mockRequests.unshift(created);
    if (matchedHospitals > 0) mockIncomingRequests.unshift({ request_id: requestId, requesting_hospital: requestingHospital, item, quantity: body.quantity, urgency: body.urgency, needed_by: body.needed_by ?? null, notes: body.notes ?? null, distance_km: 3.2, my_available_quantity: receivingInventory!.quantity_available, target_status: "PENDING", created_at: createdAt });
    return HttpResponse.json(created, { status: 201 });
  }),
  http.get(`${API}/api/v1/requests/mine`, () => HttpResponse.json(mockRequests.filter((entry) => entry.requesting_hospital?.id === currentUser?.hospital_id).map((entry) => ({ ...entry, item_name: entry.item?.name, unit: entry.item?.unit, item: undefined, requesting_hospital: undefined })) )),
  http.get(`${API}/api/v1/requests/:id`, ({ params }) => { const entry = mockRequests.find((item) => item.id === Number(params.id)); return entry ? HttpResponse.json(entry) : error(404, "Request not found."); }),
  http.post(`${API}/api/v1/requests/:id/cancel`, ({ params }) => { const entry = mockRequests.find((item) => item.id === Number(params.id)); if (!entry) return error(404, "Request not found."); if (entry.status !== "OPEN") return error(409, "Only an open request can be cancelled."); entry.status = "CANCELLED"; mockIncomingRequests.filter((item) => item.request_id === entry.id && item.target_status === "PENDING").forEach((item) => { item.target_status = "CLOSED"; }); return HttpResponse.json(entry); }),
  http.get(`${API}/api/v1/incoming-requests`, ({ request }) => { const status = new URL(request.url).searchParams.get("status"); const result = status ? mockIncomingRequests.filter((item) => item.target_status === status) : mockIncomingRequests; return HttpResponse.json([...result].sort((a, b) => Number(b.urgency === "SOS") - Number(a.urgency === "SOS") || (a.needed_by ?? "9999").localeCompare(b.needed_by ?? "9999") || a.created_at.localeCompare(b.created_at))); }),
  http.post(`${API}/api/v1/incoming-requests/:requestId/accept`, ({ params }) => { const requestId = Number(params.requestId); const incoming = mockIncomingRequests.find((item) => item.request_id === requestId); const supply = mockRequests.find((item) => item.id === requestId); if (!incoming || !supply || incoming.target_status !== "PENDING" || supply.status !== "OPEN") return error(409, "This request is no longer available to accept."); if (losesAcceptanceRace.has(requestId)) { incoming.target_status = "CLOSED"; supply.status = "ACCEPTED"; return error(409, "Another hospital accepted this request first. Nothing was deducted."); } const inventory = mockInventory.find((item) => item.item.id === incoming.item.id); if (!inventory || inventory.quantity_available < incoming.quantity) return error(409, "Current inventory is no longer sufficient for this request."); inventory.quantity_available -= incoming.quantity; incoming.target_status = "ACCEPTED"; supply.status = "ACCEPTED"; supply.accepted_by = { id: "hospital-b", name: "Riverside Medical" }; syncAvailableQuantity(incoming.item.id, inventory.quantity_available); return HttpResponse.json({ request_id: requestId, status: "ACCEPTED", accepted_by_hospital_id: "hospital-b", remaining_inventory: inventory.quantity_available }); }),
  http.post(`${API}/api/v1/incoming-requests/:requestId/reject`, ({ params }) => { const requestId = Number(params.requestId); const incoming = mockIncomingRequests.find((item) => item.request_id === requestId); if (!incoming || incoming.target_status !== "PENDING") return error(409, "This target is no longer pending."); incoming.target_status = "REJECTED"; return HttpResponse.json({ request_id: requestId, target_status: "REJECTED" }); }),
  http.get(/http:\/\/(127\.0\.0\.1|localhost):\d+\/.*/, () => passthrough()),
];
