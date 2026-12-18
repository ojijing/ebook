from pydantic import BaseModel, ConfigDict


class DimensionOut(BaseModel):
    id: int
    name: str
    is_visible: bool
    count: int = 0
    model_config = ConfigDict(from_attributes=True)


class TextbookOut(BaseModel):
    id: str
    title: str
    update_time: str
    cover_url: str
    is_visible: bool = True
    period: str | None = None
    version: str | None = None
    term: str | None = None
    grade: str | None = None
    subject: str | None = None


class TextbookPage(BaseModel):
    items: list[TextbookOut]
    total: int
    page: int
    page_size: int
    pages: int


class TextbookTocItem(BaseModel):
    id: str
    title: str
    page: int
    level: int = 0


class TextbookToc(BaseModel):
    items: list[TextbookTocItem]
    page_count: int = 0
    source: str = "none"


class FilterGroupOut(BaseModel):
    kind: str
    is_visible: bool


class FilterSet(BaseModel):
    groups: list[FilterGroupOut]
    periods: list[DimensionOut]
    subjects: list[DimensionOut]
    versions: list[DimensionOut]
    grades: list[DimensionOut]
    terms: list[DimensionOut]


class AdminDimension(BaseModel):
    kind: str
    id: int
    name: str
    is_visible: bool
    textbook_count: int


class AdminFilterGroup(BaseModel):
    kind: str
    is_visible: bool


class AdminOverview(BaseModel):
    total: int
    visible: int
    filter_groups: list[AdminFilterGroup]
    periods: list[AdminDimension]
    subjects: list[AdminDimension]
    versions: list[AdminDimension]
    grades: list[AdminDimension]
    terms: list[AdminDimension]


class ToggleIn(BaseModel):
    is_visible: bool


class BulkToggleIn(BaseModel):
    kind: str
    is_visible: bool
