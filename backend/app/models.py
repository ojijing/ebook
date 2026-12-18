from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, func
from datetime import datetime
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class DimensionMixin:
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    is_visible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)


class Period(Base, DimensionMixin):
    __tablename__ = "periods"
    textbooks: Mapped[list["Textbook"]] = relationship(back_populates="period")


class Version(Base, DimensionMixin):
    __tablename__ = "versions"
    textbooks: Mapped[list["Textbook"]] = relationship(back_populates="version")


class Term(Base, DimensionMixin):
    __tablename__ = "terms"
    textbooks: Mapped[list["Textbook"]] = relationship(back_populates="term")


class Grade(Base, DimensionMixin):
    __tablename__ = "grades"
    textbooks: Mapped[list["Textbook"]] = relationship(back_populates="grade")


class Subject(Base, DimensionMixin):
    __tablename__ = "subjects"
    textbooks: Mapped[list["Textbook"]] = relationship(back_populates="subject")


class Textbook(Base):
    __tablename__ = "textbooks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    update_time: Mapped[str] = mapped_column(String(10), nullable=False)
    cover_path: Mapped[str] = mapped_column(Text, nullable=False)
    is_visible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)

    period_id: Mapped[int | None] = mapped_column(ForeignKey("periods.id"), index=True)
    version_id: Mapped[int | None] = mapped_column(ForeignKey("versions.id"), index=True)
    term_id: Mapped[int | None] = mapped_column(ForeignKey("terms.id"), index=True)
    grade_id: Mapped[int | None] = mapped_column(ForeignKey("grades.id"), index=True)
    subject_id: Mapped[int | None] = mapped_column(ForeignKey("subjects.id"), index=True)

    period: Mapped[Period | None] = relationship(back_populates="textbooks", lazy="joined")
    version: Mapped[Version | None] = relationship(back_populates="textbooks", lazy="joined")
    term: Mapped[Term | None] = relationship(back_populates="textbooks", lazy="joined")
    grade: Mapped[Grade | None] = relationship(back_populates="textbooks", lazy="joined")
    subject: Mapped[Subject | None] = relationship(back_populates="textbooks", lazy="joined")

    __table_args__ = (
        Index("ix_textbooks_browse", "subject_id", "period_id", "version_id", "grade_id", "term_id"),
        Index("ix_textbooks_title", "title"),
    )


class FilterGroupSetting(Base):
    __tablename__ = "filter_group_settings"

    kind: Mapped[str] = mapped_column(String(20), primary_key=True)
    is_visible: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now(), nullable=False)


class ResourceAuthSetting(Base):
    __tablename__ = "resource_auth_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    x_nd_auth: Mapped[str] = mapped_column(Text, default="", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now(), nullable=False)



class SyncState(Base):
    __tablename__ = "sync_states"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    running: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    kind: Mapped[str | None] = mapped_column(String(30))
    status: Mapped[str] = mapped_column(String(20), default="idle", nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", nullable=False)
    total: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    processed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    added: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    updated: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    downloaded: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    skipped: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    failed: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(DateTime)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
