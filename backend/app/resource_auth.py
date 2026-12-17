from datetime import datetime

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .config import settings
from .models import ResourceAuthSetting


class ResourceAuthOut(BaseModel):
    configured: bool
    preview: str
    source: str
    updated_at: datetime | None = None


class ResourceAuthUpdate(BaseModel):
    x_nd_auth: str = Field(default="", max_length=4000)


def get_resource_auth_setting(db: Session) -> ResourceAuthSetting:
    row = db.get(ResourceAuthSetting, 1)
    if row:
        return row

    row = ResourceAuthSetting(id=1, x_nd_auth="")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _effective_auth(row: ResourceAuthSetting) -> tuple[str, str]:
    stored = (row.x_nd_auth or "").strip()
    if stored:
        return stored, "database"
    configured = (settings.smartedu_auth or "").strip()
    return configured, "configuration"


def get_smartedu_auth(db: Session) -> str:
    row = get_resource_auth_setting(db)
    value, _ = _effective_auth(row)
    return value


def serialize_resource_auth(row: ResourceAuthSetting) -> ResourceAuthOut:
    value, source = _effective_auth(row)
    preview = f"••••{value[-8:]}" if len(value) >= 8 else ("••••" if value else "")
    return ResourceAuthOut(
        configured=bool(value),
        preview=preview,
        source=source,
        updated_at=row.updated_at,
    )


def update_resource_auth_setting(
    db: Session,
    row: ResourceAuthSetting,
    payload: ResourceAuthUpdate,
) -> ResourceAuthSetting:
    row.x_nd_auth = payload.x_nd_auth.strip()
    db.commit()
    db.refresh(row)
    return row
