import json
import os
import time
from pathlib import Path

import bcrypt
import jwt
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel

JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = "HS256"
JWT_TTL_SECONDS = int(os.environ.get("JWT_TTL_SECONDS", "43200"))  # 12h -- plenty for a demo

USERS_PATH = Path(__file__).resolve().parent.parent / "config" / "users.json"


def _load_users() -> dict:
    with open(USERS_PATH) as f:
        return {u["username"]: u for u in json.load(f)}


class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResponse(BaseModel):
    token: str
    role: str
    hospital_id: str | None = None


def login(req: LoginRequest) -> LoginResponse:
    users = _load_users()
    user = users.get(req.username)
    if not user or not bcrypt.checkpw(req.password.encode(), user["password_hash"].encode()):
        raise HTTPException(status_code=401, detail="Invalid username or password")

    payload = {
        "sub": req.username,
        "role": user["role"],
        "hospital_id": user.get("hospital_id"),
        "exp": int(time.time()) + JWT_TTL_SECONDS,
    }
    token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
    return LoginResponse(token=token, role=user["role"], hospital_id=user.get("hospital_id"))


class CurrentUser(BaseModel):
    username: str
    role: str
    hospital_id: str | None = None


def get_current_user(authorization: str | None = Header(default=None)) -> CurrentUser:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    token = authorization.removeprefix("Bearer ")
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return CurrentUser(
        username=payload["sub"], role=payload["role"], hospital_id=payload.get("hospital_id")
    )


def require_hospital(current: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if current.role != "hospital" or not current.hospital_id:
        raise HTTPException(status_code=403, detail="Hospital account required")
    return current


def require_admin(current: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if current.role != "admin":
        raise HTTPException(status_code=403, detail="Admin account required")
    return current
