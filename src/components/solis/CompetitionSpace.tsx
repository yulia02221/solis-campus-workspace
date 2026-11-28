import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Archive, ArrowUpRight, Bookmark, CalendarDays, CalendarPlus, Check, ChevronRight, ExternalLink, FolderKanban, LogIn, Plus, Radar, RefreshCw, Search, ShieldCheck, UserPlus, UsersRound, X } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { api, type CompetitionData, type CompetitionEvent, type OfficialDeadline } from '../../lib/solis'
import { useSolis } from '../../store/SolisContext'
import { SolisDialog } from './SolisDialog'
import { SolisHeader } from './SolisHeader'

const DiscoveryPanel = lazy(() => import('./DiscoveryPanel').then((module) => ({ default: module.DiscoveryPanel })))
const FieldworkWorkspace = lazy(() => import('./FieldworkWorkspace').then((module) => ({ default: module.FieldworkWorkspace })))

function shortDate(value: string | null) {
  if (!value) return '待核实'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(date)
}

function officialDate(value: string | null, instant: string | null = null) {
  if (!value) return '待核实'
  const time = instant?.match(/T(\d{2}:\d{2})/)?.[1]
  return `${value.replace(/-/g, '.')}${time ? ` ${time}` : ''}`
}

function deadlineState(fact: OfficialDeadline, today: string) {
  if (!fact.confirmed) return '待复核'
  const ended = fact.instant ? Date.parse(fact.instant) <= Date.now() : fact.day < today
  return ended ? '已截止' : '截止'
}

function DeadlineFacts({ facts }: { facts: OfficialDeadline[] }) {
  return <div className="solis-deadline-list">{facts.map((fact) => <div className={`solis-deadline-row${fact.confirmed ? '' : ' is-stale'}`} key={fact.id}>
    <span><strong>{fact.label}</strong><small>{fact.kind.startsWith('registration') ? '报名截止' : '提交截止'}{fact.open ? ` · ${officialDate(fact.open)} 开放` : ''}</small></span>
    <time dateTime={fact.instant || fact.day}>{officialDate(fact.day, fact.instant)}</time>
    <a href={fact.url} target="_blank" rel="noreferrer" title={fact.evidence} aria-label={`查看${fact.label}公告证据`}><ExternalLink size={12} /><span>{fact.confirmed ? '证据' : '待复核'}</span></a>
  </div>)}</div>
}

export function CompetitionSpace({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { refreshWorkspace, tasks } = useSolis()
  const [params, setParams] = useSearchParams()
  const routeView = params.get('view')
  const view = routeView === 'plans' ? 'plans' : routeView === 'discovery' ? 'discoveries' : 'directory'
  const embedded = routeView === 'team'
  const setView = (next: 'directory' | 'plans' | 'discoveries') => {
    const value = next === 'discoveries' ? 'discovery' : next
    setParams((current) => { const updated = new URLSearchParams(current); updated.set('space', 'competition'); updated.set('view', value); return updated })
  }
  const toggleWorkspace = () => {
    setParams((current) => { const updated = new URLSearchParams(current); updated.set('space', 'competition'); updated.set('view', embedded ? 'directory' : 'team'); return updated })
  }
  const [data, setData] = useState<CompetitionData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('全部')
  const [deadlineFilter, setDeadlineFilter] = useState<'known' | 'upcoming' | 'unknown'>('known')
  const [savedOnly, setSavedOnly] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [selected, setSelected] = useState<CompetitionEvent | null>(null)
  const [planDate, setPlanDate] = useState(data?.today || new Date().toISOString().slice(0, 10))
  const [planTime, setPlanTime] = useState('09:00')
  const [planLabel, setPlanLabel] = useState('参赛准备')
  const [busy, setBusy] = useState(false)
  const [verifyingId, setVerifyingId] = useState<string | null>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const planLabelInputRef = useRef<HTMLInputElement>(null)
  const requireAuth = useCallback(() => { setAuthMode('login'); setAuthOpen(true) }, [])

  const load = async () => {
    setLoading(true); setError('')
    try { setData(await api<CompetitionData>('/api/competition')) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '赛事目录加载失败。') }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  const recordView = async (event: CompetitionEvent) => {
    try { await api('/api/competition/view', { method: 'POST', body: JSON.stringify({ event: event.id }) }) } catch { return }
  }

  const verifyOfficial = async (event: CompetitionEvent) => {
    setVerifyingId(event.id); setError('')
    try {
      const result = await api<{ event: CompetitionEvent }>(`/api/competition/${encodeURIComponent(event.id)}/verify`, { method: 'POST' })
      setData((current) => {
        if (!current) return current
        const events = current.events.map((item) => item.id === event.id ? result.event : item)
        return { ...current, events, deadlineCount: events.filter((item) => item.deadlines.some((fact) => fact.confirmed)).length }
      })
      setSelected((current) => current?.id === event.id ? result.event : current)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '官方来源核验失败。') }
    finally { setVerifyingId(null) }
  }

  const categories = useMemo(() => ['全部', ...new Set((data?.events || []).map((event) => event.category).filter(Boolean))], [data])
  const events = useMemo(() => (data?.events || []).filter((event) => {
    const matchesQuery = !query || `${event.name} ${event.title} ${event.category}`.toLowerCase().includes(query.toLowerCase())
    return matchesQuery && (category === '全部' || event.category === category) && (!savedOnly || data?.saved.includes(event.id))
  }), [data, query, category, savedOnly])
  const registrationRecords = useMemo(() => (data?.events || []).flatMap((event) => event.deadlines
    .filter((fact) => fact.kind.startsWith('registration') && fact.day)
    .map((fact) => ({ event, fact }))), [data])
  const unknownDeadlineEvents = useMemo(() => (data?.events || []).filter((event) => !event.deadlines.some((fact) => fact.kind.startsWith('registration') && fact.confirmed)), [data])
  const deadlineRecords = useMemo(() => {
    if (!data) return []
    const today = data.today
    const planned = new Set(data.planned.map((plan) => plan.event))
    const ended = ({ fact }: { fact: OfficialDeadline }) => fact.instant ? Date.parse(fact.instant) <= Date.now() : fact.day < today
    if (deadlineFilter === 'unknown') return []
    return registrationRecords.filter(({ fact }) => deadlineFilter === 'known' || (fact.confirmed && !ended({ fact }))).sort((a, b) => {
      const personal = Number(planned.has(b.event.id)) - Number(planned.has(a.event.id))
      const aEnded = ended(a)
      const bEnded = ended(b)
      return personal || Number(aEnded) - Number(bEnded) || (aEnded ? b.fact.day.localeCompare(a.fact.day) : a.fact.day.localeCompare(b.fact.day))
    })
  }, [data, deadlineFilter, registrationRecords])
  const openTasks = tasks.filter((task) => task.domain === 'contest' && !task.dismissed && !task.done)
  useEffect(() => {
    if (!loading && data && !registrationRecords.length) setDeadlineFilter('unknown')
  }, [loading, data, registrationRecords.length])

  const authenticate = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError('')
    try {
      await api(`/api/fieldwork/${authMode}`, { method: 'POST', body: JSON.stringify({ name, password }) })
      setAuthOpen(false); setPassword(''); await load()
    } catch (reason) { setError(reason instanceof Error ? reason.message : '账号操作失败。') }
    finally { setBusy(false) }
  }

  const act = async (event: CompetitionEvent, action: 'bookmark' | 'join' | 'leave', value?: boolean | { date: string; time: string; label: string }) => {
    if (!data?.account) { setSelected(event); setAuthOpen(true); return }
    setBusy(true); setError('')
    try {
      await api('/api/competition/action', { method: 'POST', body: JSON.stringify({ event: event.id, action, value }) })
      await Promise.all([load(), refreshWorkspace()])
      if (action === 'join') setSelected(null)
    } catch (reason) { setError(reason instanceof Error ? reason.message : '操作失败。') }
    finally { setBusy(false) }
  }

  return <>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} />
    <main className="solis-scroll-page solis-competition-page">
      <section className="solis-competition-hero">
        <div className="solis-competition-hero__copy">
          <h1>竞赛空间</h1>
          <p>竞野赛事目录、报名日历与参赛项目</p>
          <Link to="/workspace/competition">进入竞赛工作台<ArrowUpRight size={16} /></Link>
        </div>
      </section>

      <section className="solis-competition-metrics" aria-label="竞赛概况">
        <div><span>收录赛事</span><strong>{data ? data.catalogTotal || data.events.length : '—'}</strong><small>赛事档案持续更新</small></div>
        <div><span>有报名截止记录</span><strong>{data ? data.deadlineCount : '—'}</strong><small>以官方公告为准</small></div>
        <div><span>我的收藏</span><strong>{data?.account ? data.saved.length : '—'}</strong><small>{data?.account ? '同步到竞野账号' : '登录后同步'}</small></div>
        <div><span>参赛计划</span><strong>{data?.account ? data.planned.length : '—'}</strong><small>{openTasks.length} 项执行待办</small></div>
      </section>

      <div className="solis-competition-dashboard">
        <section className="solis-competition-card solis-competition-deadlines">
          <header><div><h2>报名截止记录</h2><p>已核验 {data?.deadlineCount || 0} 项 · 待核实 {unknownDeadlineEvents.length} 项</p></div><select value={deadlineFilter} onChange={(event) => setDeadlineFilter(event.target.value as typeof deadlineFilter)} aria-label="报名状态"><option value="known">全部有日期记录</option><option value="upcoming">截止日在未来</option><option value="unknown">日期待核实</option></select></header>
          <div className="solis-competition-deadline-list" aria-live="polite">
            {loading ? <><span className="solis-deadline-skeleton" /><span className="solis-deadline-skeleton" /><span className="solis-deadline-skeleton" /></> : deadlineFilter === 'unknown' ? unknownDeadlineEvents.slice(0, 6).map((event) => <a href={event.url} target="_blank" rel="noreferrer" key={event.id} onClick={() => void recordView(event)}><span><strong>{event.name}</strong><small>报名日期待核实</small></span><ChevronRight size={15} /></a>) : deadlineRecords.slice(0, 6).map(({ event, fact }) => {
              const group = fact.label && fact.label !== event.name ? `${fact.label} · ` : ''
              return <a href={fact.url || event.url} target="_blank" rel="noreferrer" key={fact.id} onClick={() => void recordView(event)}><span><strong>{event.name}</strong><small>{group}{officialDate(fact.day, fact.instant)} · {deadlineState(fact, data?.today || '')}</small></span><ChevronRight size={15} /></a>
            })}
            {!loading && deadlineFilter !== 'unknown' && !deadlineRecords.length && <p className="solis-competition-empty">当前条件下没有匹配的报名截止记录。</p>}
            {!loading && deadlineFilter === 'unknown' && !unknownDeadlineEvents.length && <p className="solis-competition-empty">所有赛事都已有报名日期记录。</p>}
          </div>
        </section>

        <section className="solis-competition-card solis-competition-workspace">
          <header><div><h2>竞赛工作台</h2><p>{data?.account ? `竞野账号 · ${data.account.name}` : '访客可浏览赛事，登录竞野后同步收藏与参赛计划。'}</p></div></header>
          <div className="solis-competition-workspace__links">
            <Link to="/workspace/competition/calendar"><CalendarDays size={17} /><span>竞赛日历</span><ChevronRight size={15} /></Link>
            <button type="button" onClick={toggleWorkspace}><UsersRound size={17} /><span>组队大厅</span><ChevronRight size={15} /></button>
            <Link to="/workspace/competition"><FolderKanban size={17} /><span>项目推进</span><ChevronRight size={15} /></Link>
            <Link to="/workspace/competition/projects"><Archive size={17} /><span>我的项目</span><ChevronRight size={15} /></Link>
          </div>
          <footer><span><i />{openTasks.length} 项执行待办</span><button type="button" onClick={() => setView('plans')}>查看参赛计划<ChevronRight size={13} /></button></footer>
        </section>
      </div>

      {embedded && <section className="solis-native-fieldwork" aria-label="竞野协作工作台"><header><div><strong>竞野协作工作台</strong><span>队伍、共享看板、聊天、文件版本、项目 Agent 与私密档案</span></div><button className="solis-icon-button" onClick={toggleWorkspace} aria-label="关闭工作台"><X size={17} /></button></header><Suspense fallback={<div className="solis-directory-loading" role="status" aria-label="正在打开竞野工作台"><span /></div>}><FieldworkWorkspace account={data?.account || null} onRequireAuth={requireAuth} planRevision={(data?.planned || []).map((plan) => `${plan.event}:${plan.label}:${plan.date}:${plan.time}`).join('|')} /></Suspense></section>}

      <div className="solis-competition-tabs" role="tablist" aria-label="竞赛视图">
        <button role="tab" aria-selected={view === 'directory'} className={view === 'directory' ? 'is-active' : ''} onClick={() => setView('directory')}>赛事目录</button>
        <button role="tab" aria-selected={view === 'plans'} className={view === 'plans' ? 'is-active' : ''} onClick={() => setView('plans')}>我的计划 <span>{data?.planned.length || 0}</span></button>
        <button role="tab" aria-selected={view === 'discoveries'} className={view === 'discoveries' ? 'is-active' : ''} onClick={() => setView('discoveries')}>新发现 <Radar size={14} /></button>
      </div>

      {error && <p className="solis-error" role="alert">{error}</p>}
      {view === 'directory' && <div className="solis-competition-directory" id="competition-directory">
        <header className="solis-competition-directory__heading"><div><h2>赛事目录</h2><p>先核实时间与资格，再决定投入。</p></div><span>{events.length} 场赛事</span></header>
        <div className="solis-directory-toolbar"><label className="solis-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索赛事、类别或关键词" /></label><select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="赛事类别">{categories.map((item) => <option key={item}>{item}</option>)}</select><button className={savedOnly ? 'is-active' : ''} onClick={() => setSavedOnly(!savedOnly)}><Bookmark size={15} fill={savedOnly ? 'currentColor' : 'none'} />只看收藏</button></div>
        {loading ? <div className="solis-directory-loading"><span /><span /><span /></div> : <div className="solis-event-grid">{events.map((event) => {
          const saved = data?.saved.includes(event.id)
          const planned = data?.planned.some((plan) => plan.event === event.id)
          const groupedRegistration = event.deadlines.some((fact) => fact.kind.startsWith('registration'))
          const groupedDelivery = event.deadlines.some((fact) => fact.kind.startsWith('delivery'))
          return <article className="solis-event-card" key={event.id}>
            <div className="solis-event-card__top"><span>{event.category}</span><button onClick={() => void act(event, 'bookmark', !saved)} aria-label={saved ? '取消收藏' : '收藏赛事'}><Bookmark size={16} fill={saved ? 'currentColor' : 'none'} /></button></div>
            <h3>{event.name}</h3><p>{event.title}</p>
            <dl><div><dt>报名截止</dt><dd>{groupedRegistration ? '分组见下' : shortDate(event.registrationEnd)}</dd></div><div><dt>提交截止</dt><dd>{groupedDelivery ? '分组见下' : shortDate(event.submissionEnd)}</dd></div></dl>
            {event.deadlines.length > 0 && <><DeadlineFacts facts={event.deadlines} /><details className="solis-deadline-evidence"><summary>查看公告原文证据</summary>{event.deadlines.map((fact) => <p key={fact.id}><strong>{fact.label}</strong>{fact.evidence}</p>)}</details></>}
            {event.previousDeadlines.length > 0 && <details className="solis-deadline-evidence"><summary>查看上届日期变更</summary><DeadlineFacts facts={event.previousDeadlines} /></details>}
            <div className="solis-event-card__source">{event.verified ? <ShieldCheck size={13} /> : <span className="date-dot" />}{event.verified ? '已有官方来源' : '日期待官方核实'}{event.url && <a href={event.url} target="_blank" rel="noreferrer" aria-label="打开赛事来源" onClick={() => void recordView(event)}><ExternalLink size={13} /></a>}<button className="solis-official-verify" onClick={() => void verifyOfficial(event)} disabled={verifyingId !== null} aria-label={`核验${event.name}官方日期`}><RefreshCw size={12} className={verifyingId === event.id ? 'spin' : ''} />{verifyingId === event.id ? '核验中' : event.verified ? '重新核验' : '核验日期'}</button></div>
            <footer><button className="solis-button is-secondary is-small" onClick={() => { setSelected(event); setPlanDate(data?.today || new Date().toISOString().slice(0, 10)); if (data?.account) setSelected(event) }}><CalendarPlus size={14} />{planned ? '调整计划' : '加入计划'}</button>{planned && <button className="solis-text-button" onClick={() => void act(event, 'leave')}>退出</button>}</footer>
          </article>
        })}</div>}
        {!loading && !events.length && <div className="solis-space-empty"><Search size={25} /><h3>没有匹配的赛事</h3><p>试试其他关键词或清除类别筛选。</p></div>}
        <p className="solis-directory-note">分组日期仅采用 24 小时内核验成功的官方公告；证据会冻结到本次对话。日期可能随届次变化，提交前请重新核验。</p>
      </div>}

      {view === 'plans' && <div className="solis-plan-list">{data?.planned.length ? data.planned.map((plan) => {
        const event = data.events.find((item) => item.id === plan.event)
        return <article key={plan.event}><span><CalendarPlus size={18} /></span><div><h3>{event?.name || plan.event}</h3><p>{plan.label} · {plan.date || '日期待定'} {plan.time || ''}</p></div><a href={event?.url} target="_blank" rel="noreferrer" onClick={() => event && void recordView(event)}>官方来源<ExternalLink size={13} /></a><button onClick={() => event && void act(event, 'leave')}>退出计划</button></article>
      }) : <div className="solis-space-empty"><CalendarPlus size={25} /><h3>还没有参赛计划</h3><p>从赛事目录选择一场比赛，设置准备节点；待办会同步到竞赛空间。</p></div>}</div>}

      {view === 'discoveries' && <Suspense fallback={<div className="solis-directory-loading" role="status" aria-label="正在打开发现流"><span /></div>}><DiscoveryPanel onRequireAuth={requireAuth} /></Suspense>}
    </main>

    {authOpen && <SolisDialog titleId="auth-title" onClose={() => setAuthOpen(false)} initialFocusRef={nameInputRef}>
      <form onSubmit={authenticate}>
        <div className="solis-dialog__header"><div><h2 id="auth-title">{authMode === 'login' ? '登录竞野' : '注册竞野账号'}</h2><p>账号用于收藏、计划和团队身份，不替代序光个人记忆。</p></div><button type="button" className="solis-icon-button" onClick={() => setAuthOpen(false)} aria-label="关闭"><X size={17} /></button></div>
        <div className="solis-auth-switch"><button type="button" className={authMode === 'login' ? 'is-active' : ''} onClick={() => setAuthMode('login')}><LogIn size={14} />登录</button><button type="button" className={authMode === 'register' ? 'is-active' : ''} onClick={() => setAuthMode('register')}><UserPlus size={14} />注册</button></div>
        <label className="solis-field"><span>昵称</span><input ref={nameInputRef} required minLength={2} maxLength={24} value={name} onChange={(event) => setName(event.target.value)} placeholder="竞野昵称" /></label>
        <label className="solis-field"><span>密码</span><input required type="password" minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="至少 8 位" autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} /></label>
        {error && <p className="solis-error" role="alert">{error}</p>}
        <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setAuthOpen(false)}>取消</button><button className="solis-button is-primary" disabled={busy}>{busy ? '处理中…' : authMode === 'login' ? '登录' : '创建账号'}</button></div>
      </form>
    </SolisDialog>}

    {selected && data?.account && <SolisDialog titleId="plan-title" onClose={() => setSelected(null)} initialFocusRef={planLabelInputRef}>
      <form onSubmit={(event) => { event.preventDefault(); void act(selected, 'join', { date: planDate, time: planTime, label: planLabel }) }}>
        <div className="solis-dialog__header"><div><h2 id="plan-title">加入参赛计划</h2><p>{selected.name}</p></div><button type="button" className="solis-icon-button" onClick={() => setSelected(null)} aria-label="关闭"><X size={17} /></button></div>
        <label className="solis-field"><span>计划名称</span><input ref={planLabelInputRef} value={planLabel} onChange={(event) => setPlanLabel(event.target.value)} maxLength={80} required /></label>
        <div className="solis-field-row"><label className="solis-field"><span>日期</span><input type="date" required value={planDate} onChange={(event) => setPlanDate(event.target.value)} /></label><label className="solis-field"><span>时间（北京时间）</span><input type="time" required value={planTime} onChange={(event) => setPlanTime(event.target.value)} /></label></div>
        <p className="solis-inline-note"><Check size={13} />保存后会创建一条竞赛待办，并生成可下载的日历提醒。</p>
        {error && <p className="solis-error" role="alert">{error}</p>}
        <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setSelected(null)}>取消</button><button className="solis-button is-primary" disabled={busy}><Plus size={15} />保存计划</button></div>
      </form>
    </SolisDialog>}
  </>
}
