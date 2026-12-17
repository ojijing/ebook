import logging
import re
from functools import lru_cache

import httpx
from pypdf import PdfReader
from sqlalchemy.orm import Session

from .config import settings
from .pdf_files import ensure_textbook_pdf, ensure_visible_textbook
from .resource_auth import get_smartedu_auth

CATALOG_BASE = "https://bdcs-file-2.ykt.cbern.com.cn/zxx_secondary"
SKIP_PATTERNS = (
    r"^目\s*录$",
    r"^CONTENTS$",
    r"^[IVXLC]+$",
    r"^仅供个人学习使用",
    r"^注[:：]",
    r"^定价",
    r"^版权所有",
    r"^义务教育教科书$",
    r"^教育部组织编写$",
)

logging.getLogger("pypdf").setLevel(logging.ERROR)
logging.getLogger("pypdf._reader").setLevel(logging.ERROR)
logging.getLogger("pypdf.generic").setLevel(logging.ERROR)


def _normalize(value: str) -> str:
    value = (value or "").replace("\u3000", " ").replace("\u200b", "").replace("\ufeff", "")
    return re.sub(r"\s+", " ", value).strip()


def _clean_title(value: str) -> str:
    title = _normalize(value)
    title = re.sub(r"^[IVXLC]+\s+", "", title)
    title = re.sub(r"^目\s*录\s*", "", title)
    return title.strip(" /|-·")


def _fetch_detail(textbook_id: str, auth: str) -> dict:
    try:
        response = httpx.get(
            f"{settings.detail_base}/{textbook_id}.json",
            headers={"x-nd-auth": auth},
            timeout=settings.request_timeout,
            follow_redirects=True,
        )
        response.raise_for_status()
        return response.json()
    except Exception:
        return {}


def _page_count_from_detail(detail: dict) -> int:
    for item in detail.get("ti_items", []):
        for requirement in item.get("custom_properties", {}).get("requirements", []):
            if requirement.get("name") == "pagesize":
                try:
                    return int(requirement.get("value") or 0)
                except (TypeError, ValueError):
                    return 0
    return 0


def _fetch_ebook_mapping(detail: dict, auth: str) -> dict:
    item = next(
        (item for item in detail.get("ti_items", []) if item.get("ti_file_flag") == "ebook_mapping"),
        None,
    )
    if not item:
        return {}
    for url in item.get("ti_storages", []):
        try:
            response = httpx.get(url, headers={"x-nd-auth": auth}, timeout=settings.request_timeout, follow_redirects=True)
            response.raise_for_status()
            data = response.json()
            if isinstance(data, dict):
                return data
        except Exception:
            continue
    return {}


def _fetch_catalog_tree(textbook_id: str, auth: str) -> list:
    headers = {"x-nd-auth": auth}
    try:
        relation = httpx.get(
            f"{CATALOG_BASE}/ndrs/resources/{textbook_id}/relation_teachingmaterials.json",
            headers=headers,
            timeout=settings.request_timeout,
            follow_redirects=True,
        )
        relation.raise_for_status()
        rows = relation.json()
    except Exception:
        return []
    if not isinstance(rows, list) or not rows:
        return []
    source_id = rows[0].get("source_resource_id")
    if not source_id:
        return []
    try:
        tree = httpx.get(
            f"{CATALOG_BASE}/ndrv2/national_lesson/trees/{source_id}.json",
            headers=headers,
            timeout=settings.request_timeout,
            follow_redirects=True,
        )
        tree.raise_for_status()
        data = tree.json()
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _flatten_catalog(nodes: list, page_by_node: dict[str, int], depth: int = 0) -> list[dict]:
    items = []
    for node in nodes or []:
        node_id = node.get("id") or node.get("node_id")
        title = _clean_title(node.get("title") or node.get("name") or "")
        page = page_by_node.get(node_id) if node_id else None
        if title and page:
            items.append({
                "id": f"catalog-{node_id or len(items)}",
                "title": title[:100],
                "page": int(page),
                "level": min(depth, 2),
            })
        children = node.get("child_nodes") or []
        if children:
            items.extend(_flatten_catalog(children, page_by_node, depth + 1))
    return items


def _parse_toc_lines(lines: list[str], offset: int, page_count: int) -> list[dict]:
    items = []
    seen = set()

    def add(title: str, printed_page: int):
        title = _clean_title(title)
        if not title or len(title) < 2 or len(title) > 100:
            return
        if any(re.search(pattern, title, re.I) for pattern in SKIP_PATTERNS):
            return
        if re.fullmatch(r"[\d\s./|-]+", title):
            return
        pdf_page = printed_page + offset
        if pdf_page < 1 or pdf_page > page_count:
            return
        key = (title, pdf_page)
        if key in seen:
            return
        seen.add(key)
        level = 0 if re.match(r"^第[一二三四五六七八九十百]+单元", title) else 1
        items.append({
            "id": f"pdf-{len(items)}",
            "title": title,
            "page": pdf_page,
            "level": level,
        })

    lines = [line for line in lines if line and line not in ("/", "|", "·")]
    index = 0
    while index < len(lines):
        line = lines[index]
        if any(re.search(pattern, line, re.I) for pattern in SKIP_PATTERNS) or line in ("/", "|"):
            index += 1
            continue
        if index + 2 < len(lines) and lines[index + 1] in ("/", "|") and re.fullmatch(r"\d{1,3}", lines[index + 2]):
            add(line, int(lines[index + 2]))
            index += 3
            continue
        match = re.match(r"^(.*?)(?:\s*/\s*|\s+)(\d{1,3})\s*$", line)
        if match:
            title = match.group(1).strip()
            if len(re.sub(r"[\d\s./|-]+", "", title)) >= 2:
                add(title, int(match.group(2)))
                index += 1
                continue
        if index + 1 < len(lines) and re.fullmatch(r"\d{1,3}", lines[index + 1]) and len(re.sub(r"[\d\s./|-]+", "", line)) >= 2:
            add(line, int(lines[index + 1]))
            index += 2
            continue
        index += 1
    return items[:150]


@lru_cache(maxsize=256)
def _parse_pdf_toc_cached(pdf_path: str, mtime_ns: int, size: int, front_page: int | None) -> tuple[int, tuple[dict, ...]]:
    reader = PdfReader(pdf_path, strict=False)
    page_count = len(reader.pages)
    scan_count = min(30, page_count)
    page_texts = []
    for index in range(scan_count):
        try:
            page_texts.append(reader.pages[index].extract_text() or "")
        except Exception:
            page_texts.append("")

    toc_pages = []
    for index, text in enumerate(page_texts):
        head = _normalize(text)[:180]
        if re.search(r"目\s*录|CONTENTS", head, re.I):
            toc_pages.append(index)
    if not toc_pages:
        return page_count, ()

    last_toc = toc_pages[-1]
    offset = front_page
    if offset is None:
        for index in range(last_toc + 1, min(last_toc + 6, scan_count)):
            text = _normalize(page_texts[index])
            match = re.match(r"^(\d{1,3})\s+", text)
            if match and 1 <= int(match.group(1)) <= 5:
                offset = (index + 1) - int(match.group(1))
                break
        if offset is None:
            offset = last_toc + 1

    items = []
    for page_index in toc_pages:
        lines = [_normalize(line) for line in page_texts[page_index].splitlines()]
        items.extend(_parse_toc_lines([line for line in lines if line], offset, page_count))
        if len(items) >= 150:
            break

    deduped = []
    seen = set()
    for item in items:
        key = (item["title"], item["page"])
        if key not in seen:
            seen.add(key)
            deduped.append(item)
    return page_count, tuple(deduped[:150])


def _page_fallback(page_count: int) -> list[dict]:
    if page_count <= 0:
        return []
    step = 1 if page_count <= 30 else 10
    pages = list(range(1, page_count + 1, step))
    if pages[-1] != page_count:
        pages.append(page_count)
    return [
        {
            "id": f"page-{page}",
            "title": f"第 {page} 页",
            "page": page,
            "level": 0,
        }
        for page in pages
    ]


def get_textbook_toc(db: Session, textbook_id: str) -> dict:
    ensure_visible_textbook(db, textbook_id)
    auth = get_smartedu_auth(db)
    detail = _fetch_detail(textbook_id, auth)
    mapping = _fetch_ebook_mapping(detail, auth)
    page_by_node = {
        row.get("node_id"): int(row.get("page_number"))
        for row in mapping.get("mappings", [])
        if row.get("node_id") and row.get("page_number")
    }
    front_page = mapping.get("front_page")
    if front_page is not None:
        try:
            front_page = int(front_page)
        except (TypeError, ValueError):
            front_page = None

    catalog = _fetch_catalog_tree(textbook_id, auth)
    if catalog and page_by_node:
        catalog_items = _flatten_catalog(catalog, page_by_node)
        if len(catalog_items) >= 2:
            return {
                "items": catalog_items,
                "page_count": _page_count_from_detail(detail),
                "source": "catalog",
            }

    _, pdf_file = ensure_textbook_pdf(db, textbook_id)
    stat = pdf_file.stat()
    page_count, items = _parse_pdf_toc_cached(str(pdf_file), stat.st_mtime_ns, stat.st_size, front_page)
    if len(items) >= 3:
        return {"items": list(items), "page_count": page_count, "source": "pdf"}
    return {"items": _page_fallback(page_count), "page_count": page_count, "source": "pages"}
