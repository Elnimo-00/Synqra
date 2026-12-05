import os
import time

import bcrypt
import jwt
from fastapi import Depends, Header, HTTPException
from pydantic import BaseModel

from .db import get_pool

JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = "HS256"
JWT_TTL_SECONDS = int(os.environ.get("JWT_TTL_SECONDS", "43200"))  # 12h -- plenty for a demo


class LoginRequest(BaseModel):
    username: str
    password: str


class UserOut(BaseModel):
    id: int
    name: str
    role: str
    hospital_id: str | None = None


class LoginResponse(BaseModel):
    token: str
    user: UserOut


class CurrentUser(BaseModel):
    id: int
    role: str
    hospital_id: str | None = None


async def login(req: LoginRequest) -> LoginResponse:
    pool = await get_pool()
    row = await pool.fetchrow("SELECT * FROM users WHERE username = $1", req.username)
    if not row or not bcrypt.checkpw(req.password.encode(), row["password_hash"].encode()):
        raise HTTPException(401, "Invalid username or password")
    payload = {
        "sub": str(row["id"]),
        "role": row["role"],
        "hospital_id": row["hospital_id"],
        "exp": int(time.time()) + JWT_TTL_SECONDS,
    }
    token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
    return LoginResponse(token=token, user=_user_out(row))


def _user_out(row) -> UserOut:
    return UserOut(id=row["id"], name=row["name"], role=row["role"], hospital_id=row["hospital_id"])


async def me(current: "CurrentUser") -> UserOut:
    pool = await get_pool()
    row = await pool.fetchrow("SELECT * FROM users WHERE id = $1", current.id)
    if row is None:
        raise HTTPException(401, "User no longer exists")
    return _user_out(row)


def get_current_user(authorization: str | None = Header(default=None)) -> CurrentUser:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, "Missing bearer token")
    try:
        payload = jwt.decode(
            authorization.removeprefix("Bearer "), JWT_SECRET, algorithms=[JWT_ALGORITHM]
        )
    except jwt.PyJWTError:
        raise HTTPException(401, "Invalid or expired token")
    return CurrentUser(id=int(payload["sub"]), role=payload["role"], hospital_id=payload.get("hospital_id"))


def require_role(*roles: str):
    """Dependency: caller must hold one of `roles`. Hospital roles always carry a hospital_id,
    and every route scopes its queries by it -- that's the real authorization, not the UI."""

    def dep(current: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if current.role not in roles:
            raise HTTPException(403, f"Requires role: {' or '.join(roles)}")
        if current.role != "admin" and not current.hospital_id:
            raise HTTPException(403, "Account is not linked to a hospital")
        return current

    return dep
