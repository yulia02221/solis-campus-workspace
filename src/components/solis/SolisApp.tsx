import { lazy, Suspense, useEffect, useState } from 'react'
import { Bell, CalendarDays, X } from 'lucide-react'
import { Navigate, Route, Routes } from 'react-router'
import { api, calendarUrl, type Task } from '../../lib/solis'
import { SolisProvider, useSolis } from '../../store/SolisContext'
import { useWorkspace } from '../../store/WorkspaceContext'
import { AttendanceDialog } from '../AttendanceDialog'
import { CommandPalette } from '../CommandPalette'
import { Toast } from '../ui'
import { CompetitionWorkspace } from '../AppShell'
import { SolisSidebar } from './SolisSidebar'
import { SolisHome } from './SolisHome'
import { SolisSpaces } from './SolisSpaces'
import { SolisProfile } from './SolisProfile'

const OverviewPage = lazy(() => import('../../pages/OverviewPage'))
const CalendarPage = lazy(() => import('../../pages/CalendarPage'))
const ProjectsPage = lazy(() => import('../../pages/ProjectsPage'))
const AwardsPage = lazy(() => import('../../pages/AwardsPage'))
const SettingsPage = lazy(() => import('../../pages/SettingsPage'))

function PageLoading() {
  return <div className="page-loading" role="status"><span className="page-loading__mark">序光</span><span className="loading-line" /><p>正在整理竞赛工作区…</p></div>
}

function ReminderNotifications() {
  const [reminders, setReminders] = useState<Task[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const check = async () => {
      try {
        const data = await api<{ reminders: Task[] }>('/api/reminders')
        if (active) {
          setReminders(data.reminders)
          setError('')
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : '提醒同步失败。')
      }
    }
    void check()
    const timer = window.setInterval(() => void check(), 15_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const dismiss = async (id: number) => {
    try {
      await api(`/api/reminders/${id}/dismiss`, { method: 'POST' })
      setReminders((items) => items.filter((item) => item.id !== id))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '暂时无法关闭提醒。')
    }
  }

  if (!reminders.length && !error) return null
  return <aside className="solis-reminders" aria-label="到期提醒" aria-live="polite">
    <header><span><Bell size={16} />到期提醒</span><small>{reminders.length} 项</small></header>
    {error && <p className="solis-reminders__error">{error}</p>}
    {reminders.map((task) => <article className="solis-reminders__item" key={task.id}>
      <CalendarDays size={17} />
      <div><strong>{task.title}</strong><span>{new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(task.remind_at || task.due_at))}</span></div>
      {task.due_at && <a href={calendarUrl(task.id)} target="_blank" rel="noreferrer">日历</a>}
      <button type="button" onClick={() => void dismiss(task.id)} aria-label={`关闭提醒：${task.title}`}><X size={15} /></button>
    </article>)}
  </aside>
}

function SolisShell() {
  const { loading, loadError } = useSolis()
  const { notice } = useWorkspace()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen((current) => !current)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const openMenu = () => setMobileOpen(true)
  const openSearch = () => setCommandOpen(true)

  return <div className="solis-app">
    <div className="solis-optical-background" aria-hidden="true" />
    <SolisSidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
    <div className="solis-main-shell">
      {loading ? <div className="solis-boot" role="status"><span className="solis-boot__mark"><i /><i /><i /></span><strong>序光</strong><p>正在整理你的工作区…</p></div> : loadError ? <div className="solis-boot is-error" role="alert"><strong>本地服务尚未连接</strong><p>{loadError}</p><button onClick={() => window.location.reload()}>重新连接</button><small>请使用 npm run dev 启动项目。</small></div> : <Routes>
        <Route path="/" element={<SolisHome onMenu={openMenu} onSearch={openSearch} />} />
        <Route path="/spaces" element={<SolisSpaces onMenu={openMenu} onSearch={openSearch} />} />
        <Route path="/me" element={<SolisProfile onMenu={openMenu} onSearch={openSearch} />} />
        <Route path="/workspace/competition" element={<CompetitionWorkspace onMenu={openMenu} onSearch={openSearch} />}>
          <Route index element={<Suspense fallback={<PageLoading />}><OverviewPage /></Suspense>} />
          <Route path="calendar" element={<Suspense fallback={<PageLoading />}><CalendarPage /></Suspense>} />
          <Route path="projects" element={<Suspense fallback={<PageLoading />}><ProjectsPage /></Suspense>} />
          <Route path="awards" element={<Suspense fallback={<PageLoading />}><AwardsPage /></Suspense>} />
          <Route path="settings" element={<Suspense fallback={<PageLoading />}><SettingsPage /></Suspense>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>}
    </div>
    <ReminderNotifications />
    <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
    <AttendanceDialog />
    <Toast message={notice} />
  </div>
}

export function SolisApp() {
  return <SolisProvider><SolisShell /></SolisProvider>
}
