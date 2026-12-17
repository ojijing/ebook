import httpx
from fastapi import HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from .config import settings
from .pdf_files import ensure_visible_textbook
from .resource_auth import get_smartedu_auth

AUDIO_FORMATS = {"mp3", "ogg", "wav", "m4a", "aac"}


def _unit_title(unit: dict) -> str:
    title = unit.get("title")
    if not title:
        global_title = unit.get("global_title") or {}
        title = global_title.get("zh-CN") if isinstance(global_title, dict) else None
    return str(title or "听力资源").strip()


def _pick_audio_item(unit: dict) -> dict | None:
    candidates = [
        item for item in unit.get("ti_items", [])
        if str(item.get("ti_format") or "").lower() in AUDIO_FORMATS and item.get("ti_storages")
    ]
    if not candidates:
        return None

    def rank(item: dict) -> int:
        fmt = str(item.get("ti_format") or "").lower()
        flag = str(item.get("ti_file_flag") or "").lower()
        if fmt == "mp3" and flag == "href":
            return 0
        if fmt == "mp3":
            return 1
        if fmt in {"m4a", "aac"}:
            return 2
        if fmt == "ogg" and flag == "href-ogg":
            return 3
        if fmt == "ogg":
            return 4
        return 5

    return min(candidates, key=rank)


def _flatten_tracks(payload: list) -> list[dict]:
    tracks = []
    for unit in payload or []:
        item = _pick_audio_item(unit)
        if not item:
            continue
        urls = item.get("ti_storages") or []
        if not urls:
            continue
        tracks.append({"title": _unit_title(unit), "url": urls[0]})
    return tracks


def get_audio_groups(db: Session, textbook_id: str) -> list[dict]:
    ensure_visible_textbook(db, textbook_id)
    auth = get_smartedu_auth(db)
    try:
        response = httpx.get(
            f"{settings.audio_base}/{textbook_id}/relation_audios.json",
            headers={"x-nd-auth": auth},
            timeout=settings.request_timeout,
            follow_redirects=True,
        )
        response.raise_for_status()
        payload = response.json()
    except Exception:
        return []

    tracks = _flatten_tracks(payload)
    return [
        {
            "title": track["title"],
            "resources": [
                {
                    "title": track["title"],
                    "urls": [f"/api/textbooks/{textbook_id}/audio/{index}"],
                }
            ],
        }
        for index, track in enumerate(tracks)
    ]


async def stream_textbook_audio(
    db: Session,
    textbook_id: str,
    audio_index: int,
    range_header: str | None = None,
) -> StreamingResponse:
    ensure_visible_textbook(db, textbook_id)
    auth = get_smartedu_auth(db)
    client = httpx.AsyncClient(
        timeout=httpx.Timeout(30, read=600, write=60, pool=30),
        follow_redirects=True,
    )
    try:
        meta_response = await client.get(
            f"{settings.audio_base}/{textbook_id}/relation_audios.json",
            headers={"x-nd-auth": auth},
        )
        meta_response.raise_for_status()
        tracks = _flatten_tracks(meta_response.json())
    except Exception as exc:
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"听力资源获取失败：{exc}") from exc

    if audio_index < 0 or audio_index >= len(tracks):
        await client.aclose()
        raise HTTPException(status_code=404, detail="听力资源不存在")

    request_headers = {
        "x-nd-auth": auth,
        "Accept-Encoding": "identity",
    }
    if range_header:
        request_headers["Range"] = range_header

    try:
        upstream = await client.send(
            client.build_request("GET", tracks[audio_index]["url"], headers=request_headers),
            stream=True,
        )
    except Exception as exc:
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"音频获取失败：{exc}") from exc

    if upstream.status_code not in (200, 206):
        await upstream.aclose()
        await client.aclose()
        raise HTTPException(status_code=502, detail=f"音频获取失败（HTTP {upstream.status_code}）")

    response_headers = {"Cache-Control": "private, max-age=3600"}
    for source, target in (
        ("content-length", "Content-Length"),
        ("content-range", "Content-Range"),
        ("accept-ranges", "Accept-Ranges"),
        ("content-encoding", "Content-Encoding"),
        ("etag", "ETag"),
        ("last-modified", "Last-Modified"),
    ):
        value = upstream.headers.get(source)
        if value:
            response_headers[target] = value

    async def body():
        try:
            async for chunk in upstream.aiter_raw(chunk_size=128 * 1024):
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        body(),
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type", "audio/mpeg"),
        headers=response_headers,
    )
