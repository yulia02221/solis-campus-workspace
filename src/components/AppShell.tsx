import { useEffect, useRef, useState } from 'react'
import { Award, Bell, Bot, Building2, CalendarDays, FolderOpen, House, LibraryBig, Radar, Settings, Trophy, UserRound, WifiOff } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useWorkspace } from '../store/WorkspaceContext'
import { clsx } from 'clsx'
import { NotificationPanel } from './AttendanceDialog'
import { IconButton } from './ui'
import { SolisHeader } from './solis/SolisHeader'

const navigation = [
  { path: '/workspace/competition', label: '竞赛总览', icon: LibraryBig, end: true },
  { path: '/workspace/competition/calendar', label: '备赛日历', icon: CalendarDays },
  { path: '/workspace/competition/projects', label: '我的项目', icon: FolderOpen },
  { path: '/workspace/competition/awards', label: '获奖记录', icon: Award },
]

const mobileNavigation = [
  { path: '/', label: '首页', icon: House, end: true },
  { path: '/me', label: '我的', icon: UserRound },
  { path: '/workspace/competition', label: '竞赛', icon: Trophy, end: true },
  { path: '/workspace/competition/projects', label: 'Agent', icon: Bot },
  { path: '/workspace/competition/settings', label: '设置', icon: Settings },
]

export function CompetitionWorkspace({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const location = useLocation()
  const { pending, serviceOnline, refreshCatalog, catalogJob } = useWorkspace()
  const [notificationState, setNotificationState] = useState({ open: false, path: '' })
  const notificationsOpen = notificationState.open && notificationState.path === location.pathname
  const contentRef = useRef<HTMLElement>(null)

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [location.pathname])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setNotificationState((current) => current.open ? { ...current, open: false } : current) }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const notificationTrigger = <IconButton label={pending.length ? `通知，${pending.length} 条待确认` : '通知'} className="notification-trigger solis-header-notification" onClick={() => setNotificationState({ open: !notificationsOpen, path: location.pathname })} aria-expanded={notificationsOpen}><Bell size={18} />{pending.length > 0 && <span className="notification-badge" aria-hidden="true">{pending.length}</span>}</IconButton>

  return <>
    <a className="skip-link" href="#main-content">跳到主要内容</a>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} actions={<>
      <span className={clsx('solis-service-status', serviceOnline === false && 'is-offline')} title={serviceOnline === false ? '监控服务未连接，静态目录仍可使用' : catalogJob.running ? `正在检查 ${catalogJob.completed}/${catalogJob.total}` : '本地服务已连接'}><i aria-hidden="true" />{catalogJob.running ? '监控中' : serviceOnline === false ? '静态模式' : '本机模式'}</span>
      <NotificationPanel open={notificationsOpen} onOpenChange={(open) => setNotificationState({ open, path: location.pathname })} trigger={notificationTrigger} />
      <Link className="solis-icon-button solis-header-secondary" to="/spaces?space=competition&view=team" title="团队协作" aria-label="团队协作"><Building2 size={17} /></Link>
      <Link className="solis-icon-button solis-header-secondary" to="/spaces?space=competition&view=discovery" title="公告发现" aria-label="公告发现"><Radar size={17} /></Link>
      <Link className="solis-button is-primary is-small solis-header-agent" to="/workspace/competition/projects"><Bot size={16} /><span>项目 Agent</span></Link>
      <Link className="solis-icon-button solis-mobile-settings" to="/workspace/competition/settings" aria-label="竞赛设置"><Settings size={18} /></Link>
    </>} />

    <nav className="solis-workspace-tabs" aria-label="竞赛工作区">
      {navigation.map((item) => <NavLink key={item.path} to={item.path} end={item.end} className={({ isActive }) => isActive ? 'is-active' : undefined}><item.icon size={15} /><span>{item.label}</span></NavLink>)}
    </nav>

    {serviceOnline === false && <div className="solis-service-banner" role="status"><WifiOff size={15} /><span>官网监控服务未连接，赛事目录和个人记录仍可正常使用。</span><button onClick={() => void refreshCatalog()}>重新连接</button></div>}
    <main ref={contentRef} id="main-content" className="solis-workspace-content" tabIndex={-1}><Outlet /></main>

    <nav className="solis-mobile-workspace-nav" aria-label="移动端全局导航">{mobileNavigation.map((item) => {
      const active = item.path === '/workspace/competition'
        ? location.pathname === item.path || location.pathname.startsWith('/workspace/competition/calendar') || location.pathname.startsWith('/workspace/competition/awards')
        : item.end ? location.pathname === item.path : location.pathname.startsWith(item.path)
      return <Link key={item.path} to={item.path} className={clsx(active && 'is-active')} aria-current={active ? 'page' : undefined}><item.icon size={20} aria-hidden="true" /><span>{item.label}</span></Link>
    })}</nav>
  </>
}
