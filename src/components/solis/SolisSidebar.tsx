import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { BookOpen, BriefcaseBusiness, ChevronDown, Database, FileText, Folder, FolderOpen, KeyRound, LayoutGrid, MessageSquare, PanelLeftClose, PanelLeftOpen, Pin, Plus, SquarePen, Trophy, UserRound, X } from 'lucide-react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { useSolis } from '../../store/SolisContext'
import { fileUrl } from '../../lib/solis'
import { SolisDialog } from './SolisDialog'

const mobileQuery = '(max-width: 680px)'
const subscribeMobile = (onChange: () => void) => {
  const media = window.matchMedia(mobileQuery)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
const getMobileSnapshot = () => window.matchMedia(mobileQuery).matches

export function SolisSidebar({ mobileOpen, onClose }: { mobileOpen: boolean; onClose: () => void }) {
  const {
    chats, projects, workspace, activeChatId, targetProjectId, sidebarCollapsed, sidebarWidth, expandedProjects,
    projectMaterials, setSidebarCollapsed, setSidebarWidth, toggleProject, selectChat, startNew, createProject,
  } = useSolis()
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const isMobile = useSyncExternalStore(subscribeMobile, getMobileSnapshot, () => false)
  const isProfile = location.pathname === '/me'
  const isSpace = location.pathname === '/spaces' || location.pathname.startsWith('/workspace/competition')
  const currentSpace = params.get('space') || (location.pathname.startsWith('/workspace/competition') ? 'competition' : 'study')
  const profileSection = params.get('section') || 'profile'
  const [projectOpen, setProjectOpen] = useState(false)
  const [projectName, setProjectName] = useState('')
  const [projectError, setProjectError] = useState('')
  const drag = useRef<{ x: number; width: number } | null>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const mobileCloseRef = useRef<HTMLButtonElement>(null)
  const projectNameRef = useRef<HTMLInputElement>(null)
  const pinned = chats.filter((chat) => chat.pinned)
  const recent = chats.filter((chat) => !chat.pinned)

  useEffect(() => {
    if (!mobileOpen) return
    const sidebar = sidebarRef.current
    if (!sidebar) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusable = () => Array.from(sidebar.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'))
      .filter((element) => element.tabIndex >= 0 && window.getComputedStyle(element).visibility !== 'hidden')
    mobileCloseRef.current?.focus()
    const focusFrame = window.requestAnimationFrame(() => mobileCloseRef.current?.focus())
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); onClose(); return }
      if (event.key !== 'Tab') return
      const elements = focusable()
      if (!elements.length) { event.preventDefault(); sidebar.focus(); return }
      const first = elements[0]
      const last = elements[elements.length - 1]
      const active = document.activeElement
      if (active === first && event.shiftKey) { event.preventDefault(); last.focus() }
      else if (active === last && !event.shiftKey) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
      if (opener?.isConnected) opener.focus()
    }
  }, [mobileOpen, onClose])

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    drag.current = { x: event.clientX, width: sidebarWidth }
    const move = (next: PointerEvent) => setSidebarWidth(drag.current!.width + next.clientX - drag.current!.x)
    const end = () => {
      drag.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
  }

  const submitProject = async (event: FormEvent) => {
    event.preventDefault()
    if (!projectName.trim()) return
    setProjectError('')
    try { await createProject(projectName.trim()); setProjectName(''); setProjectOpen(false) }
    catch (error) { setProjectError(error instanceof Error ? error.message : '项目创建失败。') }
  }

  const openChat = (id: string) => { selectChat(id); onClose() }

  return <>
    {mobileOpen && <button className="solis-drawer-scrim" aria-label="关闭导航" tabIndex={-1} onClick={onClose} />}
    <aside ref={sidebarRef} className={`solis-sidebar${sidebarCollapsed ? ' is-collapsed' : ''}${mobileOpen ? ' is-mobile-open' : ''}${isSpace || isProfile ? ' is-context-nav' : ''}`} style={{ '--sidebar-width': `${sidebarCollapsed ? 64 : sidebarWidth}px` } as React.CSSProperties} aria-label="序光导航" inert={isMobile && !mobileOpen} role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen ? true : undefined}>
      <div className="solis-sidebar__brand">
        <button className="solis-brand" onClick={() => { startNew(); onClose() }} aria-label="序光首页">
          <span className="solis-brand__mark" aria-hidden="true"><i /><i /><i /></span>
          <span className="solis-brand__name">序光 <small>SOLIS</small></span>
        </button>
        <button className="solis-icon-button sidebar-collapse" onClick={() => setSidebarCollapsed(!sidebarCollapsed)} aria-label={sidebarCollapsed ? '展开侧栏' : '收起侧栏'} title={sidebarCollapsed ? '展开侧栏' : '收起侧栏'}>
          {sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
        <button ref={mobileCloseRef} className="solis-icon-button mobile-sidebar-close" onClick={onClose} aria-label="关闭导航"><X size={18} /></button>
      </div>

      {!isProfile && !isSpace && <div className="solis-sidebar__actions">
        <button className="solis-new-chat" onClick={() => { startNew(); onClose() }} title="新聊天"><SquarePen size={16} /><span>新聊天</span></button>
        <button className="solis-new-project" onClick={() => setProjectOpen(true)} title="新建项目"><FolderOpen size={16} /><span>新建项目</span></button>
      </div>}

      <div className="solis-sidebar__scroll">
        {isSpace ? <section className="solis-nav-group" aria-label="我的空间">
          <h2><LayoutGrid size={12} /><span>我的空间</span></h2>
          <Link className={`solis-chat-link${currentSpace === 'study' ? ' is-active' : ''}`} to="/spaces?space=study" onClick={onClose}><BookOpen size={14} /><span>学习</span></Link>
          <Link className={`solis-chat-link${currentSpace === 'competition' ? ' is-active' : ''}`} to="/spaces?space=competition" onClick={onClose}><Trophy size={14} /><span>竞赛</span></Link>
          <Link className={`solis-chat-link${currentSpace === 'career' ? ' is-active' : ''}`} to="/spaces?space=career" onClick={onClose}><BriefcaseBusiness size={14} /><span>就业</span></Link>
        </section> : isProfile ? <section className="solis-nav-group" aria-label="个人设置">
          <h2><UserRound size={12} /><span>个人设置</span></h2>
          <Link className={`solis-chat-link${profileSection === 'profile' ? ' is-active' : ''}`} to="/me?section=profile" onClick={onClose}><UserRound size={14} /><span>个人资料</span></Link>
          <Link className={`solis-chat-link${profileSection === 'model' ? ' is-active' : ''}`} to="/me?section=model" onClick={onClose}><KeyRound size={14} /><span>模型设置</span></Link>
          <Link className={`solis-chat-link${profileSection === 'memory' ? ' is-active' : ''}`} to="/me?section=memory" onClick={onClose}><Database size={14} /><span>Agent 记忆</span></Link>
        </section> : <>
          {pinned.length > 0 && <section className="solis-nav-group">
            <h2><Pin size={12} /><span>置顶</span></h2>
            {pinned.map((chat) => <button key={chat.id} className={`solis-chat-link${activeChatId === chat.id ? ' is-active' : ''}`} onClick={() => openChat(chat.id)} title={chat.title}><MessageSquare size={14} /><span>{chat.title}</span></button>)}
          </section>}

          {projects.length > 0 && <section className="solis-nav-group">
            <h2><Folder size={12} /><span>项目</span></h2>
            {projects.map((project) => {
              const expanded = expandedProjects.has(project.id)
              const projectChats = chats.filter((chat) => chat.project_id === project.id)
              return <div className="solis-project" key={project.id}>
                <button className={`solis-project__toggle${targetProjectId === project.id && !activeChatId ? ' is-active' : ''}`} onClick={() => toggleProject(project.id)} aria-expanded={expanded} title={project.name}>
                  <ChevronDown size={13} className={expanded ? '' : 'is-closed'} /><FolderOpen size={14} /><span>{project.name}</span>
                </button>
                {expanded && <div className="solis-project__children">
                  <button onClick={() => { startNew(project.id); onClose() }}><Plus size={13} /><span>项目内新聊天</span></button>
                  <div className="solis-project__materials"><span><FileText size={12} />项目资料</span>
                    {(projectMaterials[project.id] || []).map((material) => <a key={material.id} href={fileUrl(material.version)} target="_blank" rel="noreferrer"><FileText size={12} /><span>{material.name}</span></a>)}
                    {!projectMaterials[project.id]?.length && <small>暂无归入文件</small>}
                  </div>
                  {projectChats.map((chat) => <button key={chat.id} className={activeChatId === chat.id ? 'is-active' : ''} onClick={() => openChat(chat.id)}><MessageSquare size={13} /><span>{chat.title}</span></button>)}
                </div>}
              </div>
            })}
          </section>}

          {recent.length > 0 && <section className="solis-nav-group solis-nav-group--recent">
            <h2><MessageSquare size={12} /><span>最近聊天</span></h2>
            {recent.map((chat) => <button key={chat.id} className={`solis-chat-link${activeChatId === chat.id ? ' is-active' : ''}`} onClick={() => openChat(chat.id)} title={chat.title}><MessageSquare size={14} /><span>{chat.title}</span></button>)}
          </section>}
        </>}
      </div>

      <button className="solis-account" onClick={() => { navigate('/me'); onClose() }} title="我的资料">
        <span className="solis-account__avatar">{workspace?.profile.name?.slice(0, 1) || '我'}</span>
        <span><strong>{workspace?.profile.name || '我的资料'}</strong><small>个人工作区</small></span>
        <UserRound size={15} />
      </button>
      {!sidebarCollapsed && <div className="solis-sidebar__resizer" onPointerDown={beginResize} aria-hidden="true" />}
    </aside>

    {projectOpen && <SolisDialog titleId="new-project-title" onClose={() => setProjectOpen(false)} initialFocusRef={projectNameRef}>
      <form onSubmit={submitProject}>
        <div className="solis-dialog__header"><div><h2 id="new-project-title">新建项目</h2><p>为一场比赛、一门课或一个长期目标建立空间。</p></div><button type="button" className="solis-icon-button" onClick={() => setProjectOpen(false)} aria-label="关闭"><X size={17} /></button></div>
        <label className="solis-field"><span>项目名称</span><input ref={projectNameRef} value={projectName} onChange={(event) => setProjectName(event.target.value)} maxLength={60} placeholder="例如：数学建模备赛" /></label>
        {projectError && <p className="solis-error" role="alert">{projectError}</p>}
        <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setProjectOpen(false)}>取消</button><button className="solis-button is-primary" disabled={!projectName.trim()}>创建项目</button></div>
      </form>
    </SolisDialog>}
  </>
}
