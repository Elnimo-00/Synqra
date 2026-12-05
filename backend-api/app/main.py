import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import router as api_router
from .auth import CurrentUser, LoginRequest, LoginResponse, UserOut, get_current_user, login, me
from .db import get_pool
from .matching import sync_all_to_rag

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("backend-api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    pool = await get_pool()  # creates schema + demo seed on first boot
    task = None
    if os.environ.get("RAG_SYNC_ON_STARTUP", "false").lower() == "true":
        # Background: RAG services may not be up yet (k8s start order).
        task = asyncio.create_task(sync_all_to_rag(pool))
    yield
    if task:
        task.cancel()


app = FastAPI(title="Equilibrium backend API", lifespan=lifespan)

# The website calls this API directly from the browser (no server-side proxy), so it
# needs an explicit CORS allowance. Comma-separated origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Error contract: every error body is {"detail": "<human-readable string>"}.
@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError) -> JSONResponse:
    msgs = []
    for e in exc.errors():
        loc = ".".join(str(p) for p in e.get("loc", []) if p not in ("body", "query", "path"))
        msgs.append(f"{loc}: {e.get('msg')}" if loc else e.get("msg", "invalid"))
    return JSONResponse(status_code=422, content={"detail": "; ".join(msgs) or "Validation failed"})


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


app.include_router(api_router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.post("/auth/login", response_model=LoginResponse)
async def auth_login(req: LoginRequest) -> LoginResponse:
    return await login(req)


@app.get("/auth/me", response_model=UserOut)
async def auth_me(current: CurrentUser = Depends(get_current_user)) -> UserOut:
    return await me(current)
