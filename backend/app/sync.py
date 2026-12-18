from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from pathlib import Path
import threading

import httpx
from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import update
from sqlalchemy.orm import Session

from .config import BASE_DIR, settings
from .database import SessionLocal
from .models import Grade, Period, Subject, SyncState, Term, Textbook, Version

SOURCE_HEADERS = {
    "accept": "application/json, text/plain, */*",
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8,en-GB;q=0.7,en-US;q=0.6",
    "referer": "https://basic.smartedu.cn/",
    "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
}
IMAGE_HEADERS = {
    "accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
    "referer": "https://basic.smartedu.cn/",
    "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
}
DIMENSION_MODELS = {
    "period": Period,
    "subject": Subject,
    "version": Version,
    "grade": Grade,
    "term": Term,
}
DIMENSION_TAG_CODES = {
    "period": "zxxxd",
    "version": "zxxbb",
    "term": "zxxcc",
    "grade": "zxxnj",
    "subject": "zxxxk",
}


class SyncStatusOut(BaseModel):
    running: bool
    kind: str | None = None
    status: str
    message: str = ""
    total: int = 0
    processed: int = 0
    added: int = 0
    updated: int = 0
    downloaded: int = 0
    skipped: int = 0
    failed: int = 0
    started_at: datetime | None = None
    finished_at: datetime | None = None


def _now() -> datetime:
    return datetime.now()


def _ensure_state(db: Session) -> SyncState:
    row = db.get(SyncState, 1)
    if row:
        return row
    row = SyncState(id=1, running=False, status="idle", message="")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _serialize_state(row: SyncState) -> SyncStatusOut:
    return SyncStatusOut(
        running=row.running,
        kind=row.kind,
        status=row.status,
        message=row.message or "",
        total=row.total or 0,
        processed=row.processed or 0,
        added=row.added or 0,
        updated=row.updated or 0,
        downloaded=row.downloaded or 0,
        skipped=row.skipped or 0,
        failed=row.failed or 0,
        started_at=row.started_at,
        finished_at=row.finished_at,
    )


def get_sync_status(db: Session) -> SyncStatusOut:
    return _serialize_state(_ensure_state(db))


def start_sync_job(db: Session, kind: str) -> SyncStatusOut:
    if kind not in {"textbooks", "thumbnails"}:
        raise HTTPException(status_code=400, detail="不支持的同步类型")
    _ensure_state(db)
    result = db.execute(
        update(SyncState)
        .where(SyncState.id == 1, SyncState.running.is_(False))
        .values(
            running=True,
            kind=kind,
            status="running",
            message="正在准备同步任务…",
            total=0,
            processed=0,
            added=0,
            updated=0,
            downloaded=0,
            skipped=0,
            failed=0,
            started_at=_now(),
            finished_at=None,
        )
    )
    db.commit()
    if result.rowcount == 0:
        raise HTTPException(status_code=409, detail="已有同步任务正在运行")
    row = db.get(SyncState, 1)
    db.refresh(row)
    threading.Thread(target=_run_job, args=(kind,), daemon=True).start()
    return _serialize_state(row)


def _run_job(kind: str) -> None:
    with SessionLocal() as db:
        try:
            if kind == "textbooks":
                _sync_textbooks(db)
            else:
                _sync_thumbnails(db)
        except Exception as exc:
            db.rollback()
            state = db.get(SyncState, 1)
            if state:
                state.running = False
                state.status = "error"
                state.message = f"同步失败：{exc}"
                state.finished_at = _now()
                db.commit()


def _fetch_source_records() -> list[dict]:
    with httpx.Client(headers=SOURCE_HEADERS, timeout=60, follow_redirects=True) as client:
        version_response = client.get(settings.material_version_url)
        version_response.raise_for_status()
        version_data = version_response.json()
        urls = [url.strip() for url in str(version_data.get("urls") or "").split(",") if url.strip()]
        if not urls:
            raise RuntimeError("数据版本文件中没有分片地址")
        records = []
        for url in urls:
            response = client.get(url)
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, list):
                raise RuntimeError(f"分片数据格式错误：{url}")
            records.extend(data)
        return records


def _record_tags(record: dict) -> dict[str, str | None]:
    tags = {}
    for tag in record.get("tag_list") or []:
        dimension_id = tag.get("tag_dimension_id")
        name = str(tag.get("tag_name") or "").strip()
        if dimension_id and name:
            tags[dimension_id] = name
    return {
        kind: tags.get(code)
        for kind, code in DIMENSION_TAG_CODES.items()
    }


def _record_thumbnail_url(record: dict) -> str:
    thumbnails = record.get("custom_properties", {}).get("thumbnails") or []
    if isinstance(thumbnails, list) and thumbnails:
        return str(thumbnails[0]).strip()
    return ""


def _load_dimension_maps(db: Session) -> dict[str, dict[str, object]]:
    return {
        kind: {row.name: row for row in db.query(model).all()}
        for kind, model in DIMENSION_MODELS.items()
    }


def _ensure_dimension(db: Session, maps: dict[str, dict[str, object]], kind: str, name: str | None):
    if not name:
        return None
    name = name.strip()[:100]
    if not name:
        return None
    row = maps[kind].get(name)
    if row:
        return row
    model = DIMENSION_MODELS[kind]
    row = model(name=name)
    db.add(row)
    db.flush()
    maps[kind][name] = row
    return row


def _local_thumb_rel(textbook_id: str) -> str:
    return f"static/thumbnails/{textbook_id}.thumb.jpg"


def _thumbnail_file(textbook_id: str) -> Path:
    return settings.thumbnail_dir / f"{textbook_id}.thumb.jpg"


def _choose_cover_path(textbook_id: str, thumbnail_url: str, existing: Textbook | None) -> str:
    local_file = _thumbnail_file(textbook_id)
    local_rel = _local_thumb_rel(textbook_id)
    if local_file.is_file() and local_file.stat().st_size > 0:
        return local_rel
    if existing and existing.cover_path and not existing.cover_path.startswith(("http://", "https://")):
        if (BASE_DIR / existing.cover_path).is_file():
            return existing.cover_path
    if thumbnail_url:
        return thumbnail_url
    return existing.cover_path if existing else ""


def _sync_textbooks(db: Session) -> None:
    state = _ensure_state(db)
    state.message = "正在读取教材版本信息…"
    db.commit()

    records = _fetch_source_records()
    total = len(records)
    state.total = total
    state.processed = 0
    state.message = f"已获取 {total} 条教材，正在写入数据库…"
    db.commit()

    maps = _load_dimension_maps(db)
    existing_rows = {row.id: row for row in db.query(Textbook).all()}
    added = updated = skipped = failed = 0

    for index, record in enumerate(records, 1):
        try:
            textbook_id = str(record.get("id") or "").strip()
            title = str(record.get("title") or "").strip()
            if not textbook_id or len(textbook_id) > 36 or not title:
                skipped += 1
            else:
                dimensions = _record_tags(record)
                dimension_rows = {
                    kind: _ensure_dimension(db, maps, kind, value)
                    for kind, value in dimensions.items()
                }
                thumbnail_url = _record_thumbnail_url(record)
                existing = existing_rows.get(textbook_id)
                if existing:
                    row = existing
                    updated += 1
                else:
                    row = Textbook(id=textbook_id, title=title[:255], update_time="", cover_path="", is_visible=True)
                    db.add(row)
                    existing_rows[textbook_id] = row
                    added += 1

                update_time = str(record.get("update_time") or "").strip()[:10]
                row.title = title[:255]
                if update_time:
                    row.update_time = update_time
                elif not row.update_time:
                    row.update_time = ""
                for kind in ("period", "subject", "version", "grade", "term"):
                    dimension_row = dimension_rows.get(kind)
                    if dimension_row:
                        setattr(row, f"{kind}_id", dimension_row.id)
                    elif existing is None:
                        setattr(row, f"{kind}_id", None)
                row.cover_path = _choose_cover_path(textbook_id, thumbnail_url, existing)
        except Exception:
            failed += 1

        if index % 50 == 0 or index == total:
            state.processed = index
            state.added = added
            state.updated = updated
            state.skipped = skipped
            state.failed = failed
            state.message = f"正在写入教材数据 {index}/{total}…"
            db.commit()

    state.running = False
    state.status = "success"
    state.processed = total
    state.added = added
    state.updated = updated
    state.skipped = skipped
    state.failed = failed
    state.finished_at = _now()
    state.message = f"教材列表同步完成：新增 {added}，更新 {updated}，跳过 {skipped}，失败 {failed}"
    db.commit()


def _download_thumbnail(client: httpx.Client, textbook_id: str, url: str) -> tuple[str, str | None, str | None]:
    if not textbook_id or not url:
        return "skipped", None, None
    local_file = _thumbnail_file(textbook_id)
    local_rel = _local_thumb_rel(textbook_id)
    if local_file.is_file() and local_file.stat().st_size > 0:
        return "skipped", local_rel, None

    temp_file = local_file.with_name(local_file.name + ".part")
    try:
        with client.stream("GET", url) as response:
            response.raise_for_status()
            content_type = response.headers.get("content-type", "")
            if content_type and not content_type.startswith("image/"):
                return "failed", None, f"非图片响应：{content_type}"
            total = 0
            with temp_file.open("wb") as fp:
                for chunk in response.iter_bytes(chunk_size=64 * 1024):
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > 10 * 1024 * 1024:
                        raise ValueError("缩略图超过 10MB")
                    fp.write(chunk)
        if total == 0:
            raise ValueError("缩略图为空")
        temp_file.replace(local_file)
        return "downloaded", local_rel, None
    except Exception as exc:
        temp_file.unlink(missing_ok=True)
        return "failed", None, str(exc)


def _sync_thumbnails(db: Session) -> None:
    state = _ensure_state(db)
    state.message = "正在读取教材缩略图地址…"
    db.commit()

    records = _fetch_source_records()
    tasks = []
    seen = set()
    for record in records:
        textbook_id = str(record.get("id") or "").strip()
        if not textbook_id or textbook_id in seen or len(textbook_id) > 36:
            continue
        seen.add(textbook_id)
        tasks.append((textbook_id, _record_thumbnail_url(record)))

    total = len(tasks)
    state.total = total
    state.processed = 0
    state.message = f"已获取 {total} 条教材的封面地址，正在检查本地文件…"
    db.commit()

    settings.thumbnail_dir.mkdir(parents=True, exist_ok=True)
    existing_rows = {row.id: row for row in db.query(Textbook).all()}
    pending = []
    skipped = 0
    processed = 0
    for textbook_id, url in tasks:
        local_file = _thumbnail_file(textbook_id)
        local_rel = _local_thumb_rel(textbook_id)
        if local_file.is_file() and local_file.stat().st_size > 0:
            skipped += 1
            processed += 1
            row = existing_rows.get(textbook_id)
            if row and row.cover_path != local_rel:
                row.cover_path = local_rel
        elif url:
            pending.append((textbook_id, url))
        else:
            skipped += 1
            processed += 1

    state.processed = processed
    state.skipped = skipped
    state.message = f"已有 {skipped} 张本地缩略图，准备下载 {len(pending)} 张…"
    db.commit()

    downloaded = failed = 0
    with httpx.Client(
        headers=IMAGE_HEADERS,
        timeout=httpx.Timeout(30, connect=15),
        follow_redirects=True,
        limits=httpx.Limits(max_connections=16, max_keepalive_connections=8),
    ) as client:
        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = {
                pool.submit(_download_thumbnail, client, textbook_id, url): textbook_id
                for textbook_id, url in pending
            }
            for future in as_completed(futures):
                textbook_id = futures[future]
                try:
                    outcome, local_rel, _error = future.result()
                except Exception:
                    outcome, local_rel = "failed", None
                processed += 1
                if outcome == "downloaded":
                    downloaded += 1
                    row = existing_rows.get(textbook_id)
                    if row and local_rel:
                        row.cover_path = local_rel
                elif outcome == "skipped":
                    skipped += 1
                else:
                    failed += 1
                if processed % 10 == 0 or processed == total:
                    state.processed = processed
                    state.downloaded = downloaded
                    state.skipped = skipped
                    state.failed = failed
                    state.message = f"正在下载缩略图 {processed}/{total}…"
                    db.commit()

    state.running = False
    state.status = "success"
    state.processed = total
    state.downloaded = downloaded
    state.skipped = skipped
    state.failed = failed
    state.finished_at = _now()
    state.message = f"缩略图同步完成：下载 {downloaded}，已存在 {skipped}，失败 {failed}"
    db.commit()
