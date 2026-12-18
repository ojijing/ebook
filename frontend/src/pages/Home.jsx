import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getFilters, getTextbooks } from '../services/api.js'

const FILTER_GROUPS = [
  { kind: 'period', key: 'period_id', field: 'periods', label: '学段' },
  { kind: 'subject', key: 'subject_id', field: 'subjects', label: '学科' },
  { kind: 'version', key: 'version_id', field: 'versions', label: '版本' },
  { kind: 'grade', key: 'grade_id', field: 'grades', label: '年级' },
  { kind: 'term', key: 'term_id', field: 'terms', label: '册别' },
]

const FILTER_ORDER = FILTER_GROUPS.map(group => group.key)
const PAGE_SIZE = 25

function SkeletonGrid({ count = PAGE_SIZE }) {
  return (
    <div className="book-grid">
      {Array.from({ length: count }).map((_, index) => <div key={index} className="book-card skeleton-card" />)}
    </div>
  )
}

export default function Home() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [filters, setFilters] = useState(null)
  const [books, setBooks] = useState(null)
  const [loading, setLoading] = useState(true)
  const [facetLoading, setFacetLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchText, setSearchText] = useState(() => searchParams.get('q') || '')

  const selected = useMemo(() => Object.fromEntries(searchParams.entries()), [searchParams])
  const groupVisibility = useMemo(
    () => Object.fromEntries((filters?.groups || []).map(group => [group.kind, group.is_visible])),
    [filters],
  )
  const visibleGroups = useMemo(
    () => FILTER_GROUPS.filter(group => groupVisibility[group.kind] !== false),
    [groupVisibility],
  )
  const filterQueryString = useMemo(() => {
    const params = new URLSearchParams()
    for (const key of FILTER_ORDER) {
      if (selected[key]) params.set(key, selected[key])
    }
    return params.toString()
  }, [selected])
  const resultQueryString = searchParams.toString()

  useEffect(() => {
    let alive = true
    setFacetLoading(true)
    getFilters(filterQueryString)
      .then(data => alive && setFilters(data))
      .catch(err => alive && setError(err.message))
      .finally(() => alive && setFacetLoading(false))
    return () => { alive = false }
  }, [filterQueryString])

  useEffect(() => {
    let alive = true
    setLoading(true)
    getTextbooks(resultQueryString || `page_size=${PAGE_SIZE}`)
      .then(data => alive && setBooks(data))
      .catch(err => alive && setError(err.message))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [resultQueryString])

  useEffect(() => {
    setSearchText(selected.q || '')
  }, [selected.q])

  useEffect(() => {
    if (!filters?.groups) return
    const hiddenKeys = FILTER_GROUPS
      .filter(group => groupVisibility[group.kind] === false)
      .map(group => group.key)
    if (!hiddenKeys.some(key => searchParams.has(key))) return
    const next = new URLSearchParams(searchParams)
    hiddenKeys.forEach(key => next.delete(key))
    next.delete('page')
    setSearchParams(next, { replace: true })
  }, [filters, groupVisibility, searchParams, setSearchParams])

  function updateParams(mutator, resetPage = true) {
    const next = new URLSearchParams(searchParams)
    mutator(next)
    if (resetPage) next.delete('page')
    setSearchParams(next, { replace: true })
  }

  function selectCondition(key, value) {
    updateParams(next => {
      const active = next.get(key) === String(value)
      if (active) next.delete(key)
      else next.set(key, String(value))
      const index = FILTER_ORDER.indexOf(key)
      if (!active) {
        for (const child of FILTER_ORDER.slice(index + 1)) next.delete(child)
      }
    })
  }

  function resetFilters() {
    setSearchText('')
    setSearchParams(new URLSearchParams(), { replace: true })
  }

  function submitSearch(event) {
    event.preventDefault()
    updateParams(next => {
      if (searchText.trim()) next.set('q', searchText.trim())
      else next.delete('q')
    })
  }

  const activeCount = FILTER_ORDER.filter(key => selected[key]).length + (selected.q ? 1 : 0)
  const listUrl = searchParams.toString() ? `/?${searchParams.toString()}` : '/'

  return (
    <>
      <section className="hero">
        <div className="container hero-grid">
          <div>
            <span className="hero-eyebrow">中小学电子课本导航</span>
            <h1>快速找到需要的<br />电子课本与 PDF</h1>
            <p className="hero-text">按学段、学科、版本、年级和册别筛选，在线预览并下载教材 PDF。</p>
          </div>
        </div>
      </section>

      <div className="container browse-layout">
        <aside className="filter-panel" aria-label="教材筛选">
          <div className="filter-title">
            <h2>筛选与搜索</h2>
            <div className="filter-title-actions">
              {facetLoading && <span>更新中…</span>}
              <button className="mini-reset" onClick={resetFilters} disabled={!activeCount}>清空筛选</button>
            </div>
          </div>

          <form className="catalog-search" onSubmit={submitSearch}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="search"
              value={searchText}
              onChange={event => setSearchText(event.target.value)}
              placeholder="搜索教材名称、学科或版本"
              aria-label="搜索教材"
            />
            <button type="submit">搜索</button>
          </form>

          {visibleGroups.length > 0 ? (
            <div className="filter-groups">
              {visibleGroups.map((group, index) => {
                const previousKey = index > 0 ? visibleGroups[index - 1].key : null
                if (index > 0 && !selected[previousKey]) return null

                const options = filters?.[group.field] || []
                const selectedValue = selected[group.key]
                return (
                  <div className="filter-group" key={group.kind}>
                    <div className="group-label">
                      <span>{group.label}</span>
                    </div>
                    <div className="chip-wrap">
                      {facetLoading && <span className="muted">正在加载可选项…</span>}
                      {!facetLoading && options.map(option => (
                        <button
                          key={option.id}
                          className={`chip ${String(option.id) === selectedValue ? 'active' : ''}`}
                          onClick={() => selectCondition(group.key, option.id)}
                        >
                          {option.name}
                        </button>
                      ))}
                      {!facetLoading && options.length === 0 && <span className="muted">当前组合暂无可选项</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="filter-empty">当前暂无可筛选条件</div>
          )}
        </aside>

        <section className="result-area" aria-live="polite">
          <div className="result-head">
            <h2>课本列表</h2>
            {books && <span className="result-count">共 {books.total} 本</span>}
          </div>

          {error && <div className="alert error">{error}</div>}
          {loading && !books && <SkeletonGrid />}
          {!loading && books?.items.length === 0 && (
            <div className="empty-state">
              <strong>没有找到匹配教材</strong>
              <p>请尝试减少筛选条件，或更换关键词。</p>
              <button onClick={resetFilters}>重置筛选</button>
            </div>
          )}

          <div className="book-grid">
            {books?.items.map(book => (
              <article className="book-card" key={book.id}>
                <Link
                  to={`/books/${book.id}`}
                  state={{ from: listUrl }}
                  className="cover-wrap book-cover-link"
                  aria-label={`查看《${book.title}》详情`}
                >
                  <img src={book.cover_url} alt={book.title} loading="lazy" />
                </Link>
                <div className="book-body">
                  <h3 title={book.title}>{book.title}</h3>
                  <div className="tag-row">
                    {book.period && <span>{book.period}</span>}
                    {book.subject && <span>{book.subject}</span>}
                    {book.grade && <span>{book.grade}</span>}
                  </div>
                  <div className="meta-row">
                    <span>{book.version || '未标注版本'}</span>
                    <span>{book.term || '未标注册别'}</span>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {books && books.pages > 1 && (
            <nav className="pagination" aria-label="分页">
              <button
                disabled={books.page <= 1}
                onClick={() => updateParams(next => next.set('page', '1'), false)}
              >首页</button>
              <button
                disabled={books.page <= 1}
                onClick={() => updateParams(next => next.set('page', String(books.page - 1)), false)}
              >上一页</button>
              {Array.from({ length: Math.min(7, books.pages) }).map((_, index) => {
                const start = Math.max(1, Math.min(books.page - 3, books.pages - 6))
                const pageNumber = start + index
                if (pageNumber > books.pages) return null
                return (
                  <button
                    key={pageNumber}
                    className={pageNumber === books.page ? 'active' : ''}
                    onClick={() => updateParams(next => next.set('page', String(pageNumber)), false)}
                  >{pageNumber}</button>
                )
              })}
              <button
                disabled={books.page >= books.pages}
                onClick={() => updateParams(next => next.set('page', String(books.page + 1)), false)}
              >下一页</button>
              <button
                disabled={books.page >= books.pages}
                onClick={() => updateParams(next => next.set('page', String(books.pages)), false)}
              >末页</button>
            </nav>
          )}
        </section>
      </div>

    </>
  )
}
