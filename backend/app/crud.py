from collections.abc import Sequence
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, selectinload

from .models import FilterGroupSetting, Grade, Period, Subject, Term, Textbook, Version

DIMENSION_MAP = {
    "period": Period,
    "subject": Subject,
    "version": Version,
    "grade": Grade,
    "term": Term,
}

DIMENSION_ATTRIBUTES = {
    "period": Textbook.period_id,
    "subject": Textbook.subject_id,
    "version": Textbook.version_id,
    "grade": Textbook.grade_id,
    "term": Textbook.term_id,
}

# Conditions cascade from parent to child. A child selection never constrains
# its parent options (for example, choosing 三年级 must not hide 初中/高中).
DIMENSION_ORDER = list(DIMENSION_MAP.keys())


def get_filter_group_visibility(db: Session) -> dict[str, bool]:
    rows = db.execute(select(FilterGroupSetting)).scalars().all()
    mapping = {row.kind: row.is_visible for row in rows}
    missing = [kind for kind in DIMENSION_ORDER if kind not in mapping]
    if missing:
        db.execute(
            sqlite_insert(FilterGroupSetting)
            .values([{"kind": kind, "is_visible": True} for kind in missing])
            .on_conflict_do_nothing(index_elements=["kind"])
        )
        db.commit()
        rows = db.execute(select(FilterGroupSetting)).scalars().all()
        mapping = {row.kind: row.is_visible for row in rows}
    return {kind: mapping.get(kind, True) for kind in DIMENSION_ORDER}


def set_filter_group_visibility(db: Session, kind: str, is_visible: bool) -> FilterGroupSetting:
    get_filter_group_visibility(db)
    row = db.get(FilterGroupSetting, kind)
    if row is None:
        row = FilterGroupSetting(kind=kind, is_visible=is_visible)
        db.add(row)
    else:
        row.is_visible = is_visible
    db.commit()
    db.refresh(row)
    return row


def public_conditions():
    # NULL dimensions mean the source record has not been tagged with that condition.
    # Such records remain visible unless a dimension that actually exists is hidden.
    return (
        Textbook.is_visible.is_(True),
        or_(Period.id.is_(None), Period.is_visible.is_(True)),
        or_(Subject.id.is_(None), Subject.is_visible.is_(True)),
        or_(Version.id.is_(None), Version.is_visible.is_(True)),
        or_(Grade.id.is_(None), Grade.is_visible.is_(True)),
        or_(Term.id.is_(None), Term.is_visible.is_(True)),
    )



def browse_query(
    db: Session,
    *,
    period_id: int | None = None,
    subject_id: int | None = None,
    version_id: int | None = None,
    grade_id: int | None = None,
    term_id: int | None = None,
    q: str | None = None,
):
    query = (
        select(Textbook)
        .join(Textbook.period, isouter=True)
        .join(Textbook.subject, isouter=True)
        .join(Textbook.version, isouter=True)
        .join(Textbook.grade, isouter=True)
        .join(Textbook.term, isouter=True)
        .where(*public_conditions())
        .options(selectinload(Textbook.period), selectinload(Textbook.subject), selectinload(Textbook.version), selectinload(Textbook.grade), selectinload(Textbook.term))
    )
    if period_id:
        query = query.where(Textbook.period_id == period_id)
    if subject_id:
        query = query.where(Textbook.subject_id == subject_id)
    if version_id:
        query = query.where(Textbook.version_id == version_id)
    if grade_id:
        query = query.where(Textbook.grade_id == grade_id)
    if term_id:
        query = query.where(Textbook.term_id == term_id)
    if q:
        keyword = f"%{q.strip()}%"
        query = query.where(or_(Textbook.title.like(keyword), Version.name.like(keyword), Subject.name.like(keyword), Grade.name.like(keyword)))
    return query.order_by(
        Period.id.is_(None),
        Period.id,
        Subject.id.is_(None),
        Subject.id,
        Version.name.is_(None),
        Version.name,
        Grade.id.is_(None),
        Grade.id,
        Term.id.is_(None),
        Term.id,
        Textbook.title,
    )


def count_query(db: Session, query) -> int:
    # FastAPI/SQLAlchemy subquery; wraps ordered select safely.
    return db.execute(select(func.count()).select_from(query.order_by(None).subquery())).scalar_one()


def facet_for_kind(db: Session, kind: str, filters: dict[str, int | None]) -> Sequence[tuple[Any, int]]:
    model = DIMENSION_MAP[kind]
    query = (
        select(Textbook)
        .join(Textbook.period, isouter=True)
        .join(Textbook.subject, isouter=True)
        .join(Textbook.version, isouter=True)
        .join(Textbook.grade, isouter=True)
        .join(Textbook.term, isouter=True)
        .where(*public_conditions(), getattr(model, "is_visible").is_(True))
    )
    kind_index = DIMENSION_ORDER.index(kind)
    for key, value in filters.items():
        if key == kind or not value:
            continue
        # Apply only ancestors. Descendants and sibling-level selections are
        # deliberately ignored here; they still constrain the result list.
        if DIMENSION_ORDER.index(key) >= kind_index:
            continue
        query = query.where(DIMENSION_ATTRIBUTES[key] == value)
    query = query.group_by(model.id, model.name, getattr(model, "id")).order_by(model.id)
    rows = db.execute(query.with_only_columns(model.id, model.name, func.count(Textbook.id).label("count"))).all()
    return [(model(id=row.id, name=row.name), row.count) for row in rows]
