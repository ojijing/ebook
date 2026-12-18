import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .audio_files import get_audio_groups, stream_textbook_audio
from .auth import require_admin_token
from .config import BASE_DIR, settings
from .crud import (
    DIMENSION_MAP,
    browse_query,
    count_query,
    facet_for_kind,
    get_filter_group_visibility,
    public_conditions,
    set_filter_group_visibility,
)
from .database import get_db
from .models import Textbook
from .pdf_files import ensure_textbook_pdf
from .resource_auth import (
    ResourceAuthOut,
    ResourceAuthUpdate,
    get_resource_auth_setting,
    serialize_resource_auth,
    update_resource_auth_setting,
)
from .toc import get_textbook_toc
from .sync import SyncStatusOut, get_sync_status, start_sync_job
from .schemas import (
    AdminDimension,
    AdminFilterGroup,
    AdminOverview,
    BulkToggleIn,
    DimensionOut,
    FilterGroupOut,
    FilterSet,
    TextbookOut,
    TextbookPage,
    TextbookToc,
    ToggleIn,
)

router = APIRouter(prefix="/api", tags=["frontend"])
admin_router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin_token)])

def textbook_to_out(row: Textbook) -> TextbookOut:
    return TextbookOut(
        id=row.id,
        title=row.title,
        update_time=row.update_time,
        cover_url=f"/api/textbooks/{row.id}/thumbnail",
        is_visible=row.is_visible,
        period=row.period.name if row.period else None,
        version=row.version.name if row.version else None,
        term=row.term.name if row.term else None,
        grade=row.grade.name if row.grade else None,
        subject=row.subject.name if row.subject else None,
    )


def dimension_filters(period_id=None, subject_id=None, version_id=None, grade_id=None, term_id=None):
    return {
        "period": period_id,
        "subject": subject_id,
        "version": version_id,
        "grade": grade_id,
        "term": term_id,
    }


def validate_kind(kind: str):
    if kind not in DIMENSION_MAP:
        raise HTTPException(status_code=404, detail="条件类型不存在")
    return DIMENSION_MAP[kind]


@router.get("/health")
def health(db: Session = Depends(get_db)):
    return {
        "status": "ok",
        "database": db.execute(select(func.count(Textbook.id))).scalar_one(),
    }


@router.get("/filters", response_model=FilterSet)
def filters(
    period_id: int | None = Query(default=None, alias="period_id"),
    subject_id: int | None = Query(default=None, alias="subject_id"),
    version_id: int | None = Query(default=None, alias="version_id"),
    grade_id: int | None = Query(default=None, alias="grade_id"),
    term_id: int | None = Query(default=None, alias="term_id"),
    db: Session = Depends(get_db),
):
    visibility = get_filter_group_visibility(db)
    values = dimension_filters(period_id, subject_id, version_id, grade_id, term_id)
    visible_values = {
        kind: value if visibility.get(kind, True) else None
        for kind, value in values.items()
    }
    mapping = {"period": "periods", "subject": "subjects", "version": "versions", "grade": "grades", "term": "terms"}
    result = {
        "groups": [
            FilterGroupOut(kind=kind, is_visible=visibility[kind])
            for kind in DIMENSION_MAP
        ]
    }
    for kind, field in mapping.items():
        rows = facet_for_kind(db, kind, visible_values) if visibility.get(kind, True) else []
        result[field] = [DimensionOut(id=item.id, name=item.name, is_visible=True, count=count) for item, count in rows]
    return FilterSet(**result)


@router.get("/textbooks", response_model=TextbookPage)
def textbooks(
    period_id: int | None = Query(default=None),
    subject_id: int | None = Query(default=None),
    version_id: int | None = Query(default=None),
    grade_id: int | None = Query(default=None),
    term_id: int | None = Query(default=None),
    q: str | None = Query(default=None, max_length=100),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
):
    visibility = get_filter_group_visibility(db)
    query = browse_query(
        db,
        period_id=period_id if visibility["period"] else None,
        subject_id=subject_id if visibility["subject"] else None,
        version_id=version_id if visibility["version"] else None,
        grade_id=grade_id if visibility["grade"] else None,
        term_id=term_id if visibility["term"] else None,
        q=q,
    )
    total = count_query(db, query)
    rows = db.execute(query.limit(page_size).offset((page - 1) * page_size)).scalars().unique().all()
    return TextbookPage(
        items=[textbook_to_out(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
        pages=(total + page_size - 1) // page_size,
    )


@router.get("/textbooks/{textbook_id}")
def textbook_detail(textbook_id: str, db: Session = Depends(get_db)):
    row = db.get(Textbook, textbook_id)
    if not row:
        raise HTTPException(status_code=404, detail="教材不存在")
    return textbook_to_out(row)


@router.get("/textbooks/{textbook_id}/thumbnail")
def textbook_thumbnail(textbook_id: str, db: Session = Depends(get_db)):
    row = db.get(Textbook, textbook_id)
    if not row:
        raise HTTPException(status_code=404, detail="教材不存在")

    if row.cover_path.startswith(("http://", "https://")):
        try:
            response = httpx.get(row.cover_path, timeout=settings.request_timeout, follow_redirects=True)
            response.raise_for_status()
            media_type = response.headers.get("content-type", "image/jpeg")
            return Response(content=response.content, media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"封面获取失败：{exc}") from exc

    path = (BASE_DIR / row.cover_path).resolve()
    if not path.is_relative_to(BASE_DIR.resolve()) or not path.is_file():
        raise HTTPException(status_code=404, detail="封面文件不存在")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})


@router.get("/textbooks/{textbook_id}/toc", response_model=TextbookToc)
def textbook_toc(textbook_id: str, db: Session = Depends(get_db)):
    return get_textbook_toc(db, textbook_id)


@router.get("/textbooks/{textbook_id}/audio")
def textbook_audio(textbook_id: str, db: Session = Depends(get_db)):
    return get_audio_groups(db, textbook_id)


@router.get("/textbooks/{textbook_id}/audio/{audio_index}")
async def textbook_audio_stream(textbook_id: str, audio_index: int, request: Request, db: Session = Depends(get_db)):
    return await stream_textbook_audio(db, textbook_id, audio_index, request.headers.get("range"))


@router.get("/textbooks/{textbook_id}/pdf")
def textbook_pdf(
    textbook_id: str,
    inline: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    row, local_file = ensure_textbook_pdf(db, textbook_id)
    return FileResponse(
        local_file,
        media_type="application/pdf",
        filename=f"{row.title}.pdf",
        content_disposition_type="inline" if inline else "attachment",
        headers={"Cache-Control": "private, max-age=0"},
    )


@admin_router.get("/resource-auth", response_model=ResourceAuthOut)
def admin_resource_auth(db: Session = Depends(get_db)):
    return serialize_resource_auth(get_resource_auth_setting(db))


@admin_router.put("/resource-auth", response_model=ResourceAuthOut)
def update_admin_resource_auth(payload: ResourceAuthUpdate, db: Session = Depends(get_db)):
    row = get_resource_auth_setting(db)
    return serialize_resource_auth(update_resource_auth_setting(db, row, payload))


@admin_router.get("/sync/status", response_model=SyncStatusOut)
def admin_sync_status(db: Session = Depends(get_db)):
    return get_sync_status(db)


@admin_router.post("/sync/textbooks", response_model=SyncStatusOut)
def admin_sync_textbooks(db: Session = Depends(get_db)):
    return start_sync_job(db, "textbooks")


@admin_router.post("/sync/thumbnails", response_model=SyncStatusOut)
def admin_sync_thumbnails(db: Session = Depends(get_db)):
    return start_sync_job(db, "thumbnails")

@admin_router.get("/overview", response_model=AdminOverview)
def admin_overview(db: Session = Depends(get_db)):
    total = db.execute(select(func.count(Textbook.id))).scalar_one()
    visible = db.execute(select(func.count(Textbook.id)).join(Textbook.period, isouter=True).join(Textbook.subject, isouter=True).join(Textbook.version, isouter=True).join(Textbook.grade, isouter=True).join(Textbook.term, isouter=True).where(*public_conditions())).scalar_one()
    group_visibility = get_filter_group_visibility(db)

    def collect(kind: str):
        model = validate_kind(kind)
        rows = db.execute(
            select(model, func.count(Textbook.id))
            .join(Textbook, getattr(Textbook, f"{kind}_id").is_not(None) & (getattr(Textbook, f"{kind}_id") == model.id), isouter=True)
            .group_by(model.id)
            .order_by(model.id)
        ).all()
        return [AdminDimension(kind=kind, id=model.id, name=model.name, is_visible=model.is_visible, textbook_count=count) for model, count in rows]

    return AdminOverview(
        total=total,
        visible=visible,
        filter_groups=[
            AdminFilterGroup(kind=kind, is_visible=group_visibility[kind])
            for kind in DIMENSION_MAP
        ],
        periods=collect("period"),
        subjects=collect("subject"),
        versions=collect("version"),
        grades=collect("grade"),
        terms=collect("term"),
    )


@admin_router.get("/textbooks", response_model=TextbookPage)
def admin_textbooks(
    q: str | None = Query(default=None, max_length=100),
    kind: str | None = Query(default=None),
    dimension_id: int | None = Query(default=None),
    include_hidden: bool = Query(default=True),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = select(Textbook).options(selectinload(Textbook.period), selectinload(Textbook.subject), selectinload(Textbook.version), selectinload(Textbook.grade), selectinload(Textbook.term)).join(Textbook.period, isouter=True).join(Textbook.subject, isouter=True).join(Textbook.version, isouter=True).join(Textbook.grade, isouter=True).join(Textbook.term, isouter=True)
    if kind:
        validate_kind(kind)
        query = query.where(getattr(Textbook, f"{kind}_id") == dimension_id)
    if q:
        query = query.where(Textbook.title.like(f"%{q}%"))
    if not include_hidden:
        query = query.where(Textbook.is_visible.is_(True))
    query = query.order_by(Textbook.update_time.desc(), Textbook.title)
    total = count_query(db, query)
    rows = db.execute(query.limit(page_size).offset((page - 1) * page_size)).scalars().unique().all()
    return TextbookPage(items=[textbook_to_out(row) for row in rows], total=total, page=page, page_size=page_size, pages=(total + page_size - 1) // page_size)


@admin_router.patch("/dimensions/{kind}/{dimension_id}")
def toggle_dimension(kind: str, dimension_id: int, payload: ToggleIn, db: Session = Depends(get_db)):
    model = validate_kind(kind)
    row = db.get(model, dimension_id)
    if not row:
        raise HTTPException(status_code=404, detail="条件不存在")
    row.is_visible = payload.is_visible
    db.commit()
    return {"ok": True, "kind": kind, "id": row.id, "is_visible": row.is_visible}


@admin_router.patch("/dimensions/bulk")
def bulk_toggle(payload: BulkToggleIn, db: Session = Depends(get_db)):
    model = validate_kind(payload.kind)
    db.query(model).update({model.is_visible: payload.is_visible}, synchronize_session=False)
    db.commit()
    return {"ok": True, "kind": payload.kind, "is_visible": payload.is_visible}


@admin_router.patch("/filter-groups/{kind}")
def toggle_filter_group(kind: str, payload: ToggleIn, db: Session = Depends(get_db)):
    validate_kind(kind)
    row = set_filter_group_visibility(db, kind, payload.is_visible)
    return {"ok": True, "kind": kind, "is_visible": row.is_visible}


@admin_router.patch("/textbooks/{textbook_id}")
def toggle_textbook(textbook_id: str, payload: ToggleIn, db: Session = Depends(get_db)):
    row = db.get(Textbook, textbook_id)
    if not row:
        raise HTTPException(status_code=404, detail="教材不存在")
    row.is_visible = payload.is_visible
    db.commit()
    return {"ok": True, "id": row.id, "is_visible": row.is_visible}
