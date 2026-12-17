from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .config import settings
from .models import Textbook
from .resource_auth import get_smartedu_auth


def ensure_visible_textbook(db: Session, textbook_id: str) -> Textbook:
    row = db.get(Textbook, textbook_id)
    if not row or not row.is_visible:
        raise HTTPException(status_code=404, detail="教材不存在或已隐藏")
    if not all(dim.is_visible for dim in [row.period, row.subject, row.version, row.grade, row.term] if dim):
        raise HTTPException(status_code=404, detail="教材不存在或已隐藏")
    return row


def ensure_textbook_pdf(db: Session, textbook_id: str) -> tuple[Textbook, Path]:
    row = ensure_visible_textbook(db, textbook_id)
    settings.pdf_dir.mkdir(parents=True, exist_ok=True)
    local_file = settings.pdf_dir / f"{textbook_id}.pdf"
    if local_file.is_file():
        return row, local_file

    x_nd_auth = get_smartedu_auth(db)
    try:
        detail_response = httpx.get(
            f"{settings.detail_base}/{textbook_id}.json",
            headers={"x-nd-auth": x_nd_auth},
            timeout=settings.request_timeout,
        )
        detail_response.raise_for_status()
        detail = detail_response.json()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"教材详情获取失败：{exc}") from exc

    pdf_items = [
        item for item in detail.get("ti_items", [])
        if item.get("ti_format") == "pdf" or str(item.get("ti_storage", "")).endswith(".pdf")
    ]
    if not pdf_items:
        raise HTTPException(status_code=404, detail="该教材没有 PDF 资源")

    temp_file = local_file.with_suffix(".pdf.part")
    success = False
    for item in pdf_items:
        for url in item.get("ti_storages", []):
            try:
                with httpx.stream(
                    "GET", url,
                    headers={"x-nd-auth": x_nd_auth},
                    timeout=httpx.Timeout(10, read=120),
                    follow_redirects=True,
                ) as response:
                    response.raise_for_status()
                    with temp_file.open("wb") as fp:
                        for chunk in response.iter_bytes(chunk_size=256 * 1024):
                            fp.write(chunk)
                temp_file.replace(local_file)
                success = True
                break
            except Exception:
                continue
        if success:
            break

    if not success:
        temp_file.unlink(missing_ok=True)
        raise HTTPException(status_code=502, detail="PDF 下载失败，请稍后重试")
    return row, local_file
