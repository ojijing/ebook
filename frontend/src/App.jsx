import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { useEffect } from 'react'
import Home from './pages/Home.jsx'
import Admin from './pages/Admin.jsx'
import BookDetail from './pages/BookDetail.jsx'

export default function App() {
  const location = useLocation()
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [location.pathname])

  const isAdminRoute = location.pathname === '/admin'

  if (isAdminRoute) {
    return (
      <div className="app-shell standalone-admin">
        <Routes>
          <Route path="/admin" element={<Admin />} />
        </Routes>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="container header-inner">
          <NavLink to="/" className="brand">
            <span className="brand-mark">课</span>
            <span>
              <strong>电子课本</strong>
              <small>现代教材导航</small>
            </span>
          </NavLink>

          <nav className="main-nav">
            <NavLink to="/" end>课本导航</NavLink>
            <NavLink to="/admin">内容后台</NavLink>
          </nav>
        </div>
      </header>

      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/books/:id" element={<BookDetail />} />
          <Route path="/admin" element={<Admin />} />
        </Routes>
      </main>

      <footer className="site-footer">
        <div className="container">
          <p>按学段、学科、版本、年级和册别组织内容 · React + FastAPI + SQLite</p>
          <p>教材数据来自本地数据库，PDF 由接口按需获取。</p>
        </div>
      </footer>
    </div>
  )
}
