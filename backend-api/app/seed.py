"""Demo seed data: 3 hospitals, 7 users, 8 items, inventory everywhere, 3 open requests.

Runs once, when the hospitals table is empty. Item and inventory ids are explicit, not
SERIAL-assigned: the hospital-db images (hospital-db/*.sql) ship RAG documents whose
metadata carries these inventory_ids, so they must be identical in every deployment.
Changing ITEMS or HOSPITALS means regenerating them: scripts/build-hospital-db.sh snapshot. Hospital B is the well-stocked one, so its
manager sees SOS requests from both A and C on the map and has a real choice to make.
"""

import bcrypt

from .geo import haversine_km

DEMO_PASSWORD = "equilibrium-demo"

HOSPITALS = [
    ("hospital-a", "Northside General", "170 William St, New York, NY", 40.7128, -74.0060),
    ("hospital-b", "Riverside Medical", "121 DeKalb Ave, Brooklyn, NY", 40.6905, -73.9772),
    ("hospital-c", "Lakeview Community Hospital", "79-01 Broadway, Queens, NY", 40.7445, -73.8803),
]

# (username, display name, role, hospital_id)
USERS = [
    ("hospital-a-requester", "Hospital A Requester", "requester", "hospital-a"),
    ("hospital-a-manager", "Hospital A Manager", "inventory_manager", "hospital-a"),
    ("hospital-b-requester", "Hospital B Requester", "requester", "hospital-b"),
    ("hospital-b-manager", "Hospital B Manager", "inventory_manager", "hospital-b"),
    ("hospital-c-requester", "Hospital C Requester", "requester", "hospital-c"),
    ("hospital-c-manager", "Hospital C Manager", "inventory_manager", "hospital-c"),
    ("admin", "Equilibrium Admin", "admin", None),
]

# name -> (category, unit, {hospital: quantity}). Item id = position (1-based); append only.
ITEMS = {
    "O negative blood": ("Lab & blood", "units", {"hospital-a": 2, "hospital-b": 20, "hospital-c": 8}),
    "A positive blood": ("Lab & blood", "units", {"hospital-a": 30, "hospital-b": 15, "hospital-c": 6}),
    "N95 respirators": ("PPE", "masks", {"hospital-a": 100, "hospital-b": 1500, "hospital-c": 50}),
    "Nitrile exam gloves": ("PPE", "boxes", {"hospital-a": 50, "hospital-b": 400, "hospital-c": 120}),
    "Pediatric IV cannula": ("IV & fluids", "pieces", {"hospital-a": 40, "hospital-b": 300, "hospital-c": 20}),
    "IV saline 1L": ("IV & fluids", "bags", {"hospital-a": 25, "hospital-b": 300, "hospital-c": 60}),
    "Influenza vaccine": ("Cold chain", "doses", {"hospital-a": 2500, "hospital-b": 400, "hospital-c": 150}),
    "Oseltamivir pediatric suspension": ("Pharmacy", "bottles", {"hospital-a": 500, "hospital-b": 60, "hospital-c": 10}),
}

# Extra wording embedded alongside the item name so free-text requests ("universal donor
# PRBCs", "Tamiflu") land on the right row. Only used to build RAG documents.
ALIASES = {
    "O negative blood": "O-negative packed red blood cells, PRBC, universal donor blood",
    "A positive blood": "A+ packed red blood cells, PRBC",
    "N95 respirators": "N95 masks, respirator face masks, airborne precautions",
    "Nitrile exam gloves": "disposable examination gloves, nitrile",
    "Pediatric IV cannula": "pediatric peripheral IV catheter, 22G/24G cannula",
    "IV saline 1L": "0.9% sodium chloride intravenous fluid, normal saline bags",
    "Influenza vaccine": "flu shot, quadrivalent influenza vaccine doses",
    "Oseltamivir pediatric suspension": "Tamiflu oral suspension, pediatric antiviral",
}

# Target stock per item, applied to every hospital (override per hospital via the API or the
# par_levels table). Chosen so the seed data already shows a few shortages for the watcher.
PAR_LEVELS = {
    "O negative blood": 6,
    "A positive blood": 10,
    "N95 respirators": 200,
    "Nitrile exam gloves": 60,
    "Pediatric IV cannula": 30,
    "IV saline 1L": 50,
    "Influenza vaccine": 300,
    "Oseltamivir pediatric suspension": 30,
}

# (requesting hospital, item, qty, urgency, hours until needed, text, notes)
DEMO_REQUESTS = [
    ("hospital-a", "O negative blood", 5, "SOS", 3,
     "Need O-negative blood for emergency surgery", "Trauma patient, surgery in 3 hours"),
    ("hospital-c", "N95 respirators", 200, "SOS", 6,
     "N95 masks for TB isolation ward", "Two new airborne-isolation admissions"),
    ("hospital-a", "IV saline 1L", 40, "NORMAL", 48,
     "Normal saline restock", "Supplier backorder until next week"),
]


HOSPITAL_IDS = [h[0] for h in HOSPITALS]


def item_rows() -> list[tuple]:
    """(item_id, name, category, unit)"""
    return [(i, name, cat, unit) for i, (name, (cat, unit, _)) in enumerate(ITEMS.items(), start=1)]


def inventory_rows() -> list[tuple]:
    """(inventory_id, hospital_id, item_id, quantity), ids deterministic: item-major, then
    hospital in HOSPITALS order."""
    rows = []
    for item_id, name, _, _ in item_rows():
        stock = ITEMS[name][2]
        for hospital_id in HOSPITAL_IDS:
            if hospital_id in stock:
                rows.append((len(rows) + 1, hospital_id, item_id, stock[hospital_id]))
    return rows


async def seed_if_empty(conn) -> None:
    if await conn.fetchval("SELECT count(*) FROM hospitals"):
        return

    await conn.executemany(
        "INSERT INTO hospitals (id, name, address, latitude, longitude) VALUES ($1,$2,$3,$4,$5)",
        HOSPITALS,
    )
    pw_hash = bcrypt.hashpw(DEMO_PASSWORD.encode(), bcrypt.gensalt()).decode()
    user_ids = {}
    for username, name, role, hospital_id in USERS:
        user_ids[username] = await conn.fetchval(
            """INSERT INTO users (hospital_id, username, password_hash, name, role)
               VALUES ($1,$2,$3,$4,$5) RETURNING id""",
            hospital_id, username, pw_hash, name, role,
        )

    await conn.executemany(
        "INSERT INTO items (id, name, category, unit) VALUES ($1,$2,$3,$4)", item_rows()
    )
    await conn.executemany(
        "INSERT INTO inventory (id, hospital_id, item_id, quantity_available) VALUES ($1,$2,$3,$4)",
        inventory_rows(),
    )
    # Explicit ids don't advance the SERIAL sequences; do it so later inserts don't collide.
    await conn.execute("SELECT setval(pg_get_serial_sequence('items', 'id'), (SELECT max(id) FROM items))")
    await conn.execute(
        "SELECT setval(pg_get_serial_sequence('inventory', 'id'), (SELECT max(id) FROM inventory))"
    )
    item_ids = {name: i for i, name, _, _ in item_rows()}

    # Demo requests get their targets straight from SQL (rag_score NULL) rather than a RAG
    # round trip, so the seed never depends on the RAG services or Voyage being up.
    coords = {h[0]: (h[3], h[4]) for h in HOSPITALS}
    for hospital_id, item, qty, urgency, hours, text, notes in DEMO_REQUESTS:
        request_id = await conn.fetchval(
            """INSERT INTO requests (requesting_hospital_id, created_by, item_id,
                   original_request_text, quantity, urgency, needed_by, notes)
               VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(hours => $7), $8) RETURNING id""",
            hospital_id, user_ids[f"{hospital_id}-requester"], item_ids[item],
            text, qty, urgency, hours, notes,
        )
        candidates = await conn.fetch(
            """SELECT id, hospital_id, quantity_available FROM inventory
               WHERE item_id = $1 AND hospital_id <> $2 AND quantity_available >= $3""",
            item_ids[item], hospital_id, qty,
        )
        for c in candidates:
            await conn.execute(
                """INSERT INTO request_targets (request_id, target_hospital_id, inventory_id,
                       distance_km, available_at_match) VALUES ($1,$2,$3,$4,$5)""",
                request_id, c["hospital_id"], c["id"],
                round(haversine_km(*coords[hospital_id], *coords[c["hospital_id"]]), 1),
                c["quantity_available"],
            )


async def seed_par_levels(conn) -> None:
    """Default par levels for every hospital x catalog item; never overwrites existing ones."""
    await conn.executemany(
        """INSERT INTO par_levels (hospital_id, item_id, par_quantity)
           SELECT h.id, i.id, $2 FROM hospitals h, items i WHERE i.name = $1
           ON CONFLICT (hospital_id, item_id) DO NOTHING""",
        list(PAR_LEVELS.items()),
    )
