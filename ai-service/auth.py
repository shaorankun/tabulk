import hmac
from typing import Optional

from fastapi import Header, HTTPException

from config import settings


def require_internal_key(
    x_internal_key: Optional[str] = Header(default=None, alias="x-internal-key"),
) -> None:
    expected = settings.internal_api_key
    if not expected or not x_internal_key or not hmac.compare_digest(x_internal_key, expected):
        raise HTTPException(status_code=403, detail="forbidden")
