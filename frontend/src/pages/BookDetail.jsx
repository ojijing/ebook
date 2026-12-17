import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { getAudio, getTextbook, getTextbookToc } from '../services/api.js'

const SOURCE_LABELS = {
  catalog: '官方目录',
  pdf: 'PDF 目录',
  pages: '按页导航',
  none: '暂无目录',
}

export default function BookDetail() {
  const { id } = useParams()
  const location = useLocation()
  const backTo = location.state?.from || '/'
  const [book, setBook] = useState(null)
  const [toc, setToc] = useState({ items: [], page_count: 0, source: 'none' })
  const [audioGroups, setAudioGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [tocLoading, setTocLoading] = useState(true)
  const [audioLoading, setAudioLoading] = useState(true)
  const [pdfReady, setPdfReady] = useState(false)
  const [error, setError] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [activeTocId, setActiveTocId] = useState(null)
  const [activeTab, setActiveTab] = useState('toc')
  const [activeTrackIndex, setActiveTrackIndex] = useState(null)
  const [playRequest, setPlayRequest] = useState(0)
  const audioRef = useRef(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setTocLoading(true)
    setAudioLoading(true)
    setPdfReady(false)
    setError('')
    setBook(null)
    setToc({ items: [], page_count: 0, source: 'none' })
    setAudioGroups([])
    setCurrentPage(1)
    setActiveTocId(null)
    setActiveTab('toc')
    setActiveTrackIndex(null)

    getTextbook(id)
      .then(data => { if (alive) setBook(data) })
      .catch(err => { if (alive) setError(err.message) })
      .finally(() => { if (alive) setLoading(false) })

    getTextbookToc(id)
      .then(data => {
        if (alive) setToc(data || { items: [], page_count: 0, source: 'none' })
      })
      .catch(() => {})
      .finally(() => {
        if (alive) {
          setTocLoading(false)
          setPdfReady(true)
        }
      })

    getAudio(id)
      .then(data => { if (alive) setAudioGroups(Array.isArray(data) ? data : []) })
      .catch(() => {})
      .finally(() => { if (alive) setAudioLoading(false) })

    return () => { alive = false }
  }, [id])

  const tracks = useMemo(() => {
    const result = []
    audioGroups.forEach((group, groupIndex) => {
      ;(group.resources || []).forEach((resource, resourceIndex) => {
        const url = resource.urls?.[0]
        if (!url) return
        result.push({
          key: `${groupIndex}-${resourceIndex}`,
          title: resource.title || group.title || `音频 ${result.length + 1}`,
          group: group.title || '',
          url,
        })
      })
    })
    return result
  }, [audioGroups])

  const activeTrack = activeTrackIndex == null ? null : tracks[activeTrackIndex] || null

  useEffect(() => {
    if (!activeTrack || !audioRef.current) return
    const audio = audioRef.current
    audio.load()
    audio.play().catch(() => {})
  }, [activeTrackIndex, playRequest])

  function playTrack(index) {
    setActiveTab('audio')
    setActiveTrackIndex(index)
    setPlayRequest(value => value + 1)
  }

  function playNext() {
    if (activeTrackIndex != null && activeTrackIndex < tracks.length - 1) {
      setActiveTrackIndex(activeTrackIndex + 1)
      setPlayRequest(value => value + 1)
    }
  }

  function jumpToPage(item) {
    setCurrentPage(item.page)
    setActiveTocId(item.id)
  }

  if (loading) {
    return (
      <div className="detail-page">
        <div className="container detail-loading">正在加载书籍详情…</div>
      </div>
    )
  }

  if (error || !book) {
    return (
      <div className="detail-page">
        <div className="container detail-loading">
          <div className="alert error">{error || '书籍不存在'}</div>
          <Link className="detail-back" to={backTo}>← 返回课本列表</Link>
        </div>
      </div>
    )
  }

  const pdfDownloadUrl = `/api/textbooks/${book.id}/pdf`
  const pdfInlineUrl = `/api/textbooks/${book.id}/pdf?inline=1#page=${currentPage}&view=FitH`

  return (
    <div className="detail-page">
      <div className="container">
        <Link className="detail-back" to={backTo}>← 返回课本列表</Link>

        <section className="detail-hero">
          <img className="detail-cover" src={book.cover_url} alt={`${book.title} 封面`} />
          <div className="detail-hero-main">
            <span className="detail-kicker">
              {book.period || '电子课本'}{book.subject ? ` · ${book.subject}` : ''}
            </span>
            <h1>{book.title}</h1>
            <div className="detail-tags">
              {book.period && <span>{book.period}</span>}
              {book.subject && <span>{book.subject}</span>}
              {book.grade && <span>{book.grade}</span>}
              {book.version && <span>{book.version}</span>}
            </div>
            <div className="detail-meta">
              <span>册别：{book.term || '未标注'}</span>
              <span>更新时间：{book.update_time || '—'}</span>
            </div>
          </div>
          <div className="detail-actions">
            <a className="detail-primary" href={pdfDownloadUrl}>下载 PDF</a>
            {tracks.length > 0 && (
              <button type="button" className="detail-secondary" onClick={() => setActiveTab('audio')}>
                听力资源 {tracks.length}
              </button>
            )}
          </div>
        </section>

        <div className="detail-layout">
          <aside className="detail-sidebar">
            <div className="sidebar-tabs">
              <button
                type="button"
                className={activeTab === 'toc' ? 'active' : ''}
                onClick={() => setActiveTab('toc')}
              >目录</button>
              {tracks.length > 0 && (
                <button
                  type="button"
                  className={activeTab === 'audio' ? 'active' : ''}
                  onClick={() => setActiveTab('audio')}
                >听力 {tracks.length}</button>
              )}
            </div>

            {activeTrack && (
              <div className="audio-player">
                <div className="audio-now" title={activeTrack.title}>{activeTrack.title}</div>
                <audio ref={audioRef} controls src={activeTrack.url} onEnded={playNext} />
              </div>
            )}

            <div className="sidebar-scroll">
              {activeTab === 'toc' ? (
                tocLoading ? (
                  <div className="sidebar-empty">正在生成目录…</div>
                ) : toc.items.length > 0 ? (
                  <div className="toc-list">
                    {toc.items.map(item => (
                      <button
                        type="button"
                        key={item.id}
                        className={`toc-item level-${item.level} ${activeTocId === item.id ? 'active' : ''}`}
                        onClick={() => jumpToPage(item)}
                      >
                        <span>{item.title}</span>
                        <small>{item.page}</small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="sidebar-empty">暂无目录</div>
                )
              ) : audioLoading ? (
                <div className="sidebar-empty">正在加载听力资源…</div>
              ) : tracks.length > 0 ? (
                <div className="audio-list">
                  {tracks.map((track, index) => (
                    <button
                      type="button"
                      key={track.key}
                      className={`audio-track ${activeTrackIndex === index ? 'active' : ''}`}
                      onClick={() => playTrack(index)}
                    >
                      <span className="audio-track-icon">{activeTrackIndex === index ? '❚❚' : '▶'}</span>
                      <span className="audio-track-text">
                        <strong>{track.title}</strong>
                        {track.group && track.group !== track.title && <small>{track.group}</small>}
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="sidebar-empty">这本教材暂无听力资源</div>
              )}
            </div>
          </aside>

          <section className="pdf-viewer-card">
            <div className="pdf-toolbar">
              <div className="pdf-toolbar-info">
                <span className="pdf-page-pill">第 {currentPage} 页</span>
                <span className="pdf-hint">
                  {toc.page_count ? `共 ${toc.page_count} 页 · ` : ''}
                  {SOURCE_LABELS[toc.source] || '目录'}
                </span>
              </div>
              <div className="pdf-toolbar-actions">
                <a href={pdfInlineUrl} target="_blank" rel="noreferrer">新窗口打开</a>
                <a href={pdfDownloadUrl}>下载 PDF</a>
              </div>
            </div>
            <div className="pdf-frame-wrap">
              {pdfReady ? (
                <iframe
                  key={book.id}
                  title={`${book.title} PDF 预览`}
                  src={pdfInlineUrl}
                />
              ) : (
                <div className="pdf-loading">正在准备 PDF 预览…</div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
