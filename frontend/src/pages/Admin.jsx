import { useEffect, useMemo, useState } from 'react'
import { bulkToggleDimension, getAdminOverview, getAdminTextbooks, getResourceAuth, getSyncStatus, startTextbookSync, startThumbnailSync, toggleDimension, toggleFilterGroup, toggleTextbook, updateResourceAuth } from '../services/api.js'

const CONDITION_TABS = [
  { kind: 'period', field: 'periods', label: '学段' },
  { kind: 'subject', field: 'subjects', label: '学科' },
  { kind: 'version', field: 'versions', label: '版本' },
  { kind: 'grade', field: 'grades', label: '年级' },
  { kind: 'term', field: 'terms', label: '册别' },
]

const ADMIN_SECTIONS = [
  { id: 'overview', label: '数据总览', desc: '查看教材可见性与资源认证状态' },
  { id: 'resource', label: '资源认证', desc: '更新电子教材 PDF 接口的 x-nd-auth' },
  { id: 'sync', label: '数据同步', desc: '获取最新教材列表并下载缺失缩略图' },
  { id: 'dimensions', label: '筛选显示', desc: '控制前台筛选栏与条件选项的展示' },
  { id: 'books', label: '教材记录', desc: '搜索、筛选并管理每一本教材' },
]

function Switch({ checked, disabled, onChange, label }) {
  return (
    <button
      className={`switch ${checked ? 'on' : ''}`}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      aria-pressed={checked}
      aria-label={label}
    ><i /></button>
  )
}

export default function Admin() {
  const [token, setToken] = useState(() => localStorage.getItem('textbookAdminToken') || '')
  const [tokenInput, setTokenInput] = useState(token)
  const [activeSection, setActiveSection] = useState('overview')
  const [overview, setOverview] = useState(null)
  const [activeKind, setActiveKind] = useState('period')
  const [busy, setBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [actionError, setActionError] = useState('')

  const [resourceAuth, setResourceAuth] = useState(null)
  const [resourceAuthInput, setResourceAuthInput] = useState('')
  const [resourceAuthBusy, setResourceAuthBusy] = useState(false)
  const [resourceAuthMessage, setResourceAuthMessage] = useState('')
  const [resourceAuthError, setResourceAuthError] = useState('')

  const [syncStatus, setSyncStatus] = useState(null)
  const [syncStarting, setSyncStarting] = useState(false)
  const [syncError, setSyncError] = useState('')

  const [bookQuery, setBookQuery] = useState('')
  const [bookKind, setBookKind] = useState('')
  const [bookDimensionId, setBookDimensionId] = useState('')
  const [bookPage, setBookPage] = useState(1)
  const [books, setBooks] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)

  const activeField = useMemo(() => CONDITION_TABS.find(item => item.kind === activeKind)?.field, [activeKind])
  const sectionMeta = ADMIN_SECTIONS.find(item => item.id === activeSection) || ADMIN_SECTIONS[0]
  const syncPercent = syncStatus?.total > 0 ? Math.min(100, Math.round((syncStatus.processed / syncStatus.total) * 100)) : 0

  async function loadOverview(value = token) {
    setAuthError(''); setActionError('')
    try {
      const data = await getAdminOverview(value)
      setOverview(data)
      return data
    } catch (error) {
      setAuthError(error.message)
      return null
    }
  }

  useEffect(() => {
    if (token) loadOverview(token)
  }, [token])

  async function loadResourceAuth(value = token) {
    setResourceAuthError('')
    try {
      const data = await getResourceAuth(value)
      setResourceAuth(data)
      return data
    } catch (error) {
      setResourceAuthError(error.message)
      return null
    }
  }

  useEffect(() => {
    if (token) loadResourceAuth(token)
  }, [token])

  async function loadSyncStatus(value = token) {
    setSyncError('')
    try {
      const data = await getSyncStatus(value)
      setSyncStatus(data)
      return data
    } catch (error) {
      setSyncError(error.message)
      return null
    }
  }

  useEffect(() => {
    if (token) loadSyncStatus(token)
  }, [token])

  useEffect(() => {
    if (!token || !syncStatus?.running) return
    const timer = setInterval(() => loadSyncStatus(token), 1500)
    return () => clearInterval(timer)
  }, [token, syncStatus?.running])

  useEffect(() => {
    if (!token || syncStatus?.running) return
    if (syncStatus?.status === 'success') {
      loadOverview(token)
      setRefreshTick(value => value + 1)
    }
  }, [syncStatus?.running, syncStatus?.status, syncStatus?.finished_at])

  async function startSync(kind) {
    setSyncStarting(true)
    setSyncError('')
    try {
      const data = kind === 'textbooks' ? await startTextbookSync(token) : await startThumbnailSync(token)
      setSyncStatus(data)
    } catch (error) {
      setSyncError(error.message)
    } finally {
      setSyncStarting(false)
    }
  }

  useEffect(() => {
    if (!token) return
    let alive = true
    setBusy(true)
    const params = new URLSearchParams({ page: bookPage, page_size: 25, include_hidden: 'true' })
    if (bookQuery) params.set('q', bookQuery)
    if (bookKind && bookDimensionId) {
      params.set('kind', bookKind)
      params.set('dimension_id', bookDimensionId)
    }
    getAdminTextbooks(params, token)
      .then(data => alive && setBooks(data))
      .catch(error => alive && setActionError(error.message))
      .finally(() => alive && setBusy(false))
    return () => { alive = false }
  }, [token, bookQuery, bookKind, bookDimensionId, bookPage, refreshTick])

  function saveToken(event) {
    event.preventDefault()
    const value = tokenInput.trim()
    localStorage.setItem('textbookAdminToken', value)
    setToken(value)
  }

  async function withRefresh(action) {
    setBusy(true); setActionError('')
    try {
      await action()
      await loadOverview(token)
      setRefreshTick(value => value + 1)
    } catch (error) {
      setActionError(error.message)
    } finally {
      setBusy(false)
    }
  }

  function conditionOptions() {
    if (!overview || !bookKind) return []
    const field = CONDITION_TABS.find(item => item.kind === bookKind)?.field
    return overview[field] || []
  }

  async function persistResourceAuth(value, message) {
    if (resourceAuthBusy) return
    setResourceAuthBusy(true)
    setResourceAuthError('')
    setResourceAuthMessage('')
    try {
      const data = await updateResourceAuth({ x_nd_auth: value }, token)
      setResourceAuth(data)
      setResourceAuthInput('')
      setResourceAuthMessage(message)
    } catch (error) {
      setResourceAuthError(error.message)
    } finally {
      setResourceAuthBusy(false)
    }
  }

  async function saveResourceAuth(event) {
    event.preventDefault()
    const value = resourceAuthInput.trim()
    if (!value) {
      setResourceAuthError('请输入新的 x-nd-auth')
      return
    }
    await persistResourceAuth(value, 'x-nd-auth 已更新，新的 PDF 请求会立即使用')
  }

  async function clearResourceAuth() {
    await persistResourceAuth('', '已清除数据库中的自定义值，将使用配置文件中的值')
  }

  if (!token || authError) {
    return (
      <div className="admin-login-screen">
        <div className="admin-login-card">
          <div className="admin-brand">
            <span>管</span>
            <div>
              <strong>内容后台</strong>
              <small>Textbook Admin Console</small>
            </div>
          </div>
          <h1>请登录管理后台</h1>
          <p>令牌保存在浏览器本地，对应服务端 <code>ADMIN_TOKEN</code>。</p>
          <form onSubmit={saveToken}>
            <input
              type="password"
              value={tokenInput}
              placeholder="输入 ADMIN_TOKEN"
              onChange={event => setTokenInput(event.target.value)}
            />
            <button type="submit">进入后台</button>
          </form>
          {authError && <div className="alert error login-alert">{authError}</div>}
        </div>
      </div>
    )
  }

  return (
    <div className="admin-workspace">
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <span>管</span>
          <div>
            <strong>内容后台</strong>
            <small>电子课本管理系统</small>
          </div>
        </div>

        <div className="admin-nav-group">
          <span>管理功能</span>
          <nav>
            {ADMIN_SECTIONS.map(item => (
              <button
                key={item.id}
                type="button"
                className={activeSection === item.id ? 'active' : ''}
                onClick={() => setActiveSection(item.id)}
              >
                <i>{item.label.slice(0, 1)}</i>
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="admin-side-status">
          <div>
            <span>教材总数</span>
            <strong>{overview?.total ?? '—'}</strong>
          </div>
          <div>
            <span>前台可见</span>
            <strong>{overview?.visible ?? '—'}</strong>
          </div>
        </div>

        <div className="admin-side-footer">
          <label>
            <span>访问令牌</span>
            <input
              type="password"
              value={tokenInput}
              placeholder="ADMIN_TOKEN"
              onChange={event => setTokenInput(event.target.value)}
            />
          </label>
          <div className="admin-side-actions">
            <button type="button" onClick={event => { event.preventDefault(); saveToken(event) }}>更新令牌</button>
            <a href="/" target="_blank" rel="noreferrer">前台</a>
          </div>
        </div>
      </aside>

      <main className="admin-content">
        <header className="admin-topbar">
          <div>
            <span>{sectionMeta.label}</span>
            <h1>{sectionMeta.desc}</h1>
          </div>
          <div className="admin-topbar-status">
            <span className={`status-pill ${resourceAuth?.configured ? 'on' : 'off'}`}>
              x-nd-auth {resourceAuth?.configured ? '已配置' : '未配置'}
            </span>
            {syncStatus?.running && <span className="status-pill on">同步中</span>}
          </div>
        </header>

        {(authError || actionError) && <div className="alert error">{authError || actionError}</div>}

        {activeSection === 'overview' && (
          <section className="admin-panel fade-in">
            <div className="section-head">
              <h2>运行概览</h2>
              <p>集中检查教材数量、可见状态与资源认证配置。</p>
            </div>
            <div className="overview-grid">
              <div className="overview-card">
                <span>教材总数</span>
                <strong>{overview?.total ?? '—'}</strong>
                <p>数据库中全部教材记录</p>
              </div>
              <div className="overview-card">
                <span>前台可见</span>
                <strong>{overview?.visible ?? '—'}</strong>
                <p>同时受教材和维度开关控制</p>
              </div>
              <div className="overview-card">
                <span>当前隐藏</span>
                <strong>{overview ? overview.total - overview.visible : '—'}</strong>
                <p>不会出现在前台课本列表</p>
              </div>
            </div>
            <div className="quick-nav">
              <button type="button" onClick={() => setActiveSection('resource')}>更新资源认证</button>
              <button type="button" onClick={() => setActiveSection('sync')}>同步教材数据</button>
              <button type="button" onClick={() => setActiveSection('dimensions')}>筛选显示设置</button>
              <button type="button" onClick={() => setActiveSection('books')}>管理教材记录</button>
            </div>
          </section>
        )}

        {activeSection === 'resource' && (
          <section className="admin-panel fade-in">
            <div className="section-head">
              <h2>资源认证</h2>
              <p>更新电子教材详情和 PDF 下载接口使用的 x-nd-auth 请求头。</p>
            </div>

            <form className="settings-form" onSubmit={saveResourceAuth}>
              <div className="settings-grid">
                <label className="resource-auth-field">
                  <span>新的 x-nd-auth</span>
                  <textarea
                    value={resourceAuthInput}
                    disabled={resourceAuthBusy}
                    placeholder='粘贴完整值，例如 MAC id="...",nonce="...",mac="..."'
                    onChange={event => setResourceAuthInput(event.target.value)}
                  />
                </label>
              </div>

              <div className="settings-actions">
                <span className="settings-status">
                  当前值：{resourceAuth?.preview || '未配置'}
                  {resourceAuth?.source === 'database' ? '（数据库）' : '（配置文件）'}
                </span>
                <div>
                  <button type="button" className="ghost" disabled={resourceAuthBusy} onClick={() => loadResourceAuth(token)}>重新读取</button>
                  <button type="button" className="ghost" disabled={resourceAuthBusy} onClick={clearResourceAuth}>恢复配置值</button>
                  <button type="submit" disabled={resourceAuthBusy || !resourceAuthInput.trim()}>保存并立即生效</button>
                </div>
              </div>

              {resourceAuthMessage && <div className="alert success">{resourceAuthMessage}</div>}
              {resourceAuthError && <div className="alert error">{resourceAuthError}</div>}
              <p className="settings-note">保存后会立即用于后续未缓存的 PDF 请求，无需重启服务；已缓存的 PDF 不受影响。</p>
            </form>
          </section>
        )}


        {activeSection === 'sync' && (
          <section className="admin-panel fade-in">
            <div className="section-head">
              <h2>数据同步</h2>
              <p>从国家中小学智慧教育平台获取最新教材列表，并下载服务器缺失的封面缩略图。</p>
            </div>

            <div className="sync-action-grid">
              <div className="sync-card">
                <span className="sync-card-icon">列</span>
                <div className="sync-card-body">
                  <h3>获取教材列表</h3>
                  <p>读取 data_version.json 和分片数据，更新 SQLite 中的教材、学段、学科、版本、年级和册别。已有显隐开关会保留。</p>
                </div>
                <button
                  type="button"
                  disabled={syncStatus?.running || syncStarting}
                  onClick={() => startSync('textbooks')}
                >开始获取教材列表</button>
              </div>

              <div className="sync-card">
                <span className="sync-card-icon">图</span>
                <div className="sync-card-body">
                  <h3>下载缩略图</h3>
                  <p>从最新教材列表获取封面地址，只下载本地缺失的缩略图，并更新数据库中的本地封面路径。</p>
                </div>
                <button
                  type="button"
                  disabled={syncStatus?.running || syncStarting}
                  onClick={() => startSync('thumbnails')}
                >下载缺失缩略图</button>
              </div>
            </div>

            {syncStatus && (
              <div className="sync-status-panel">
                <div className="sync-status-head">
                  <div>
                    <strong>
                      {syncStatus.running ? '同步进行中' : syncStatus.status === 'success' ? '上次同步成功' : syncStatus.status === 'error' ? '上次同步失败' : '暂无同步记录'}
                    </strong>
                    {syncStatus.kind && (
                      <span>任务：{syncStatus.kind === 'textbooks' ? '获取教材列表' : '下载缩略图'}</span>
                    )}
                  </div>
                  {syncStatus.running && <span className="sync-percent">{syncPercent}%</span>}
                </div>
                <div className="sync-progress-track">
                  <span style={{ width: `${syncPercent}%` }} />
                </div>
                <div className="sync-stats">
                  <span>进度：{syncStatus.processed} / {syncStatus.total || '—'}</span>
                  {syncStatus.kind === 'textbooks' && (
                    <><span>新增：{syncStatus.added}</span><span>更新：{syncStatus.updated}</span></>
                  )}
                  {syncStatus.kind === 'thumbnails' && (
                    <><span>下载：{syncStatus.downloaded}</span><span>已存在：{syncStatus.skipped}</span></>
                  )}
                  <span>跳过：{syncStatus.skipped}</span>
                  <span>失败：{syncStatus.failed}</span>
                </div>
                {syncStatus.message && <p className="sync-message">{syncStatus.message}</p>}
              </div>
            )}

            {syncError && <div className="alert error">{syncError}</div>}
          </section>
        )}

        {activeSection === 'dimensions' && (
          <section className="admin-panel fade-in">
            <div className="section-head">
              <h2>筛选显示设置</h2>
              <p>按需控制前台展示哪些筛选栏，以及各条件选项是否出现。</p>
            </div>

            <div className="subsection-head">
              <div>
                <h3>前台筛选栏</h3>
                <p>关闭后只隐藏对应筛选栏，不影响教材的正常显示。</p>
              </div>
            </div>

            <div className="filter-group-admin-grid">
              {CONDITION_TABS.map(item => {
                const visible = overview?.filter_groups?.find(group => group.kind === item.kind)?.is_visible ?? true
                return (
                  <div className={`filter-group-admin-card ${visible ? '' : 'off'}`} key={item.kind}>
                    <div>
                      <h3>{item.label}</h3>
                      <p>{visible ? '前台显示' : '前台隐藏'}</p>
                    </div>
                    <Switch
                      checked={visible}
                      disabled={busy || !overview}
                      label={`切换前台${item.label}筛选栏`}
                      onChange={nextVisible => withRefresh(() => toggleFilterGroup(item.kind, nextVisible, token))}
                    />
                  </div>
                )
              })}
            </div>

            <div className="subsection-divider" />

            <div className="subsection-head">
              <div>
                <h3>条件选项显示</h3>
                <p>关闭某项后，包含该条件的教材不会出现在前台列表。</p>
              </div>
            </div>

            <div className="admin-condition-tabs">
              {CONDITION_TABS.map(item => (
                <button
                  key={item.kind}
                  className={activeKind === item.kind ? 'active' : ''}
                  onClick={() => setActiveKind(item.kind)}
                >{item.label}</button>
              ))}
            </div>

            <div className="bulk-row">
              <strong>{CONDITION_TABS.find(item => item.kind === activeKind)?.label}批量开关</strong>
              <div>
                <button disabled={busy} onClick={() => withRefresh(() => bulkToggleDimension(activeKind, true, token))}>全部显示</button>
                <button className="danger" disabled={busy} onClick={() => withRefresh(() => bulkToggleDimension(activeKind, false, token))}>全部隐藏</button>
              </div>
            </div>

            <div className="dimension-grid">
              {(overview?.[activeField] || []).map(item => (
                <div className={`dimension-card ${item.is_visible ? '' : 'off'}`} key={item.id}>
                  <div>
                    <h3>{item.name}</h3>
                    <p>{item.textbook_count} 本教材</p>
                  </div>
                  <Switch
                    checked={item.is_visible}
                    disabled={busy}
                    label={`切换${item.name}`}
                    onChange={visible => withRefresh(() => toggleDimension(activeKind, item.id, visible, token))}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {activeSection === 'books' && (
          <section className="admin-panel fade-in">
            <div className="section-head">
              <h2>教材记录</h2>
              <p>按标题或分类筛选后，可单独控制每本教材的前台显示。</p>
            </div>

            <form className="admin-filter-row" onSubmit={event => { event.preventDefault(); setBookPage(1) }}>
              <input
                value={bookQuery}
                placeholder="搜索教材标题"
                onChange={event => { setBookQuery(event.target.value); setBookPage(1) }}
              />
              <select
                value={bookKind}
                onChange={event => { setBookKind(event.target.value); setBookDimensionId(''); setBookPage(1) }}
              >
                <option value="">全部条件</option>
                {CONDITION_TABS.map(item => <option value={item.kind} key={item.kind}>{item.label}</option>)}
              </select>
              {bookKind && (
                <select
                  value={bookDimensionId}
                  onChange={event => { setBookDimensionId(event.target.value); setBookPage(1) }}
                >
                  <option value="">不限</option>
                  {conditionOptions().map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
                </select>
              )}
            </form>

            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr><th>教材</th><th>分类</th><th>更新</th><th>前台</th></tr>
                </thead>
                <tbody>
                  {books?.items.map(book => (
                    <tr key={book.id}>
                      <td>
                        <div className="textbook-cell">
                          <img src={book.cover_url} alt="" loading="lazy" />
                          <div>
                            <strong title={book.title}>{book.title}</strong>
                            <span>{book.id}</span>
                          </div>
                        </div>
                      </td>
                      <td>{[book.period, book.subject, book.grade, book.version, book.term].filter(Boolean).join(' / ')}</td>
                      <td>{book.update_time}</td>
                      <td><Switch checked={book.is_visible} disabled={busy} label="切换教材显示" onChange={visible => withRefresh(() => toggleTextbook(book.id, visible, token))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {books && (
              <div className="admin-pagination">
                <span>共 {books.total} 条 · 第 {books.page} / {Math.max(books.pages, 1)} 页</span>
                <div>
                  <button disabled={books.page <= 1 || busy} onClick={() => setBookPage(page => page - 1)}>上一页</button>
                  <button disabled={books.page >= books.pages || busy} onClick={() => setBookPage(page => page + 1)}>下一页</button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  )
}
