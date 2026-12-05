import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .admin import router as admin_router
from .auth import LoginRequest, LoginResponse, login
from .hospitals import router as hospitals_router

app = FastAPI(title="Equilibrium backend API")

# The website calls this API directly from the browser (no server-side proxy), so it
# needs an explicit CORS allowance -- otherwise every request gets blocked client-side
# regardless of auth. Comma-separated origins, e.g. "http://localhost:3000,https://demo.example".
_allowed_origins = os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000").split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(hospitals_router)
app.include_router(admin_router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.post("/auth/login", response_model=LoginResponse)
def auth_login(req: LoginRequest) -> LoginResponse:
    return login(req)
