import secrets
from fastapi import Header, HTTPException, status
from .config import settings


def require_admin_token(x_admin_token: str = Header(default="")) -> None:
    if not settings.admin_token:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "后台未配置 ADMIN_TOKEN")
    if not secrets.compare_digest(x_admin_token, settings.admin_token):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "后台访问令牌无效")
