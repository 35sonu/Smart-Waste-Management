"""Optional shared-secret check, so only the gateway can call this service when it is publicly reachable."""

from __future__ import annotations

import os
import secrets

from fastapi import Header, HTTPException


def require_service_token(x_service_token: str | None = Header(default=None)) -> None:
    expected = os.environ.get("SERVICE_TOKEN", "")
    if not expected:
        return  # local / docker compose: the service isn't exposed
    if not x_service_token or not secrets.compare_digest(x_service_token, expected):
        raise HTTPException(401, "Missing or wrong service token")
