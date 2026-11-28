import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDownUp, ArrowRight, ArrowUpRight, Bookmark, CalendarDays, Check, ChevronDown, CircleAlert, ExternalLink, FolderPlus, Grid2X2, List, RefreshCw, Search, SlidersHorizontal } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { clsx } from 'clsx'
import { useWorkspace } from '../store/WorkspaceContext'
import { categories, filterCompetitions, getCalendarNodes, getCompetition, getSummaryDeadline, isOpenForRegistration, type DirectoryView, type SortDirection } from '../lib/competitions'
import { nextOfficialDeadline as findNextDeadline } from '../lib/officialRegistration'
import { beijingDate, countdownLabel, formatDate, formatDateTime, formatShortDate } from '../lib/dates'
import { createProjectFromCompetition } from '../lib/projects'
import type { Competition } from '../lib/types'
import { Button, EmptyState, IconButton, SegmentedControl, StatusDot } from '../components/ui'
import { CompetitionDetail, RegistrationWindowList } from '../components/CompetitionDetail'
import '../styles/overview.css'

const viewOptions: { value: DirectoryView; label: string }[] = [
  { value: 'all', label: '全部赛事' }, { value: 'open', label: '报名中' }, { value: 'followed', label: '我的关注' }, { value: 'review', label: '待复核' },
]

const posterToneByCategory: Record<string, number> = {
  创新创业: 2,
  计算机: 0,
  数学建模: 1,
  电子与智能: 5,
  医学与生命: 4,
  机械与工程: 2,
  设计与传媒: 3,
  外语与文科: 4,
  综合竞赛: 0,
  理学与基础: 1,
}

function CompetitionCard({ competition, onSelect }: { competition: Competition; onSelect: () => void }) {
  const { follows, toggleFollow, schedules, now } = useWorkspace()
  const followed = follows.includes(competition.id)
  const summary = getSummaryDeadline(competition, schedules, now)
  const index = String(competition.sourceIndex).padStart(2, '0')
  const posterTone = posterToneByCategory[competition.category] ?? competition.sourceIndex % 6
  const resetTilt = (event: ReactPointerEvent<HTMLElement>) => {
    event.currentTarget.style.removeProperty('--tilt-x')
    event.currentTarget.style.removeProperty('--tilt-y')
    event.currentTarget.style.removeProperty('--pointer-x')
    event.currentTarget.style.removeProperty('--pointer-y')
  }
  return <article className="competition-card" onPointerMove={(event) => {
    if (event.pointerType === 'touch' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'reduced') return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = (event.clientX - rect.left) / rect.width
    const y = (event.clientY - rect.top) / rect.height
    event.currentTarget.style.setProperty('--tilt-x', `${(0.5 - y) * 7}deg`)
    event.currentTarget.style.setProperty('--tilt-y', `${(x - 0.5) * 7}deg`)
    event.currentTarget.style.setProperty('--pointer-x', `${x * 100}%`)
    event.currentTarget.style.setProperty('--pointer-y', `${y * 100}%`)
  }} onPointerLeave={resetTilt}>
    <h3 className="competition-card__heading"><button className="competition-card__main" onClick={onSelect}>
      <span className={clsx('competition-card__poster', `competition-card__poster--${posterTone}`)}>
        <span className="competition-card__poster-meta"><span>{competition.category}</span><span>赛事档案</span></span>
        <span className="competition-card__poster-index" aria-hidden="true">{index}</span>
        <span className="competition-card__poster-orbit" aria-hidden="true"><i /><i /><i /></span>
        <span className="competition-card__poster-footer" aria-hidden="true"><span>UNI / SOLIS</span><span>NO. {index}</span></span>
      </span>
      <span className="competition-card__content">
        <span className="competition-card__title">{competition.shortTitle}</span>
        <span className="competition-card__description">{competition.title}</span>
        <span className="competition-card__deadline"><small>{summary.personal ? '我的赛程' : '最近报名截止'}</small><strong>{summary.value ? formatDateTime(summary.value) : '待核实'}</strong></span>
      </span>
    </button></h3>
    <footer><StatusDot tone={isOpenForRegistration(competition, now) ? 'success' : summary.value ? 'neutral' : 'warning'}>{isOpenForRegistration(competition, now) ? '报名中' : summary.value ? '查看窗口' : competition.officialUrl ? '官网可查' : '待补资料'}</StatusDot>{competition.officialUrl && <a className="competition-card__source" href={competition.officialUrl} target="_blank" rel="noreferrer" aria-label={`前往${competition.shortTitle}官网`}><ExternalLink size={14} /></a>}<IconButton label={followed ? `取消关注${competition.shortTitle}` : `关注${competition.shortTitle}`} className={followed ? 'is-selected' : ''} onClick={() => toggleFollow(competition.id)}><Bookmark size={17} fill={followed ? 'currentColor' : 'none'} /></IconButton></footer>
  </article>
}

function CompetitionPreview({ competition, onOpen }: { competition: Competition; onOpen: () => void }) {
  const { follows, toggleFollow, registered, toggleRegistration, schedules, addProject, now } = useWorkspace()
  const navigate = useNavigate()
  const followed = follows.includes(competition.id)
  const isRegistered = registered.some((item) => item.id === competition.id)
  const summary = getSummaryDeadline(competition, schedules, now)
  const registration = competition.officialRegistration
  const createProject = () => { const project = createProjectFromCompetition(competition); addProject(project); navigate(`/workspace/competition/projects?project=${project.id}`) }
  return <aside className="competition-preview" aria-label={`${competition.shortTitle}预览`}>
    <div className="preview-topline"><span className="preview-reference">目录 {String(competition.sourceIndex).padStart(2, '0')}</span><IconButton label={followed ? '取消关注' : '关注赛事'} className={followed ? 'is-selected' : ''} onClick={() => toggleFollow(competition.id)}><Bookmark size={18} fill={followed ? 'currentColor' : 'none'} /></IconButton></div>
    <span className="preview-category">{competition.category}</span><h2>{competition.shortTitle}</h2><p className="preview-full-title">{competition.title}</p>
    <div className="preview-deadline"><span>{summary.personal ? '我的报名截止' : summary.window?.label ?? '报名截止'}</span><strong>{summary.value ? formatDate(summary.value) : '日期待核实'}</strong>{summary.value && <small>{countdownLabel(summary.value, now)}{summary.value.includes('T') ? ` · ${summary.value.slice(11, 16)} 北京时间` : ' · 截止日当天有效'}</small>}</div>
    <RegistrationWindowList competition={competition} compact />
    <p className="preview-note">{registration?.note ?? competition.description}</p>
    <div className="preview-actions"><Button variant="primary" className="full-width" icon={isRegistered ? <Check size={16} /> : <CalendarDays size={16} />} onClick={() => toggleRegistration(competition)}>{isRegistered ? '已标记报名 · 点击撤销' : '标记已报名'}</Button><div><Button variant="secondary" icon={<FolderPlus size={15} />} onClick={createProject}>创建项目</Button><Button variant="secondary" onClick={onOpen}>完整资料 <ArrowUpRight size={15} /></Button></div></div>
    <div className="preview-source">{competition.officialUrl ? <a href={competition.officialUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} />前往赛事官网</a> : <span><CircleAlert size={13} />官网待补充</span>}<span>事实以官方公告为准</span></div>
  </aside>
}

export default function OverviewPage() {
  const { competitions, schedules, follows, registered, toggleFollow, now, catalogJob, startMonitor, serviceOnline, notify } = useWorkspace()
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('全部')
  const [view, setView] = useState<DirectoryView>('all')
  const [sort, setSort] = useState<SortDirection>('source')
  const [layout, setLayout] = useState<'list' | 'cards'>('cards')
  const [visible, setVisible] = useState(12)
  const [selectedId, setSelectedId] = useState('')
  const [detailId, setDetailId] = useState<string | null>(searchParams.get('open'))
  const [monitoring, setMonitoring] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)

  const filtered = useMemo(() => filterCompetitions({ competitions, schedules, query, category, view, follows, sort, now }), [competitions, schedules, query, category, view, follows, sort, now])
  const selected = getCompetition(selectedId, filtered) ?? filtered[0]
  const detailCompetition = getCompetition(detailId ?? '', competitions)
  const next = useMemo(() => findNextDeadline(competitions, now), [competitions, now])
  const nextCompetition = next ? getCompetition(next.competitionId, competitions) : undefined
  const followedUpcoming = useMemo(() => {
    const all = follows.flatMap((id) => { const item = getCompetition(id, competitions); return item ? getCalendarNodes(item, schedules) : [] })
    return all.filter((node) => `${node.date}T${node.time ?? '00:00'}` >= `${beijingDate(now)}T00:00`).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 2)
  }, [follows, competitions, schedules, now])

  useEffect(() => { setVisible(12) }, [query, category, view, sort])
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === '/' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) { event.preventDefault(); searchRef.current?.focus() } }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const openDetail = (id: string) => { setDetailId(id); setSearchParams((current) => { const next = new URLSearchParams(current); next.set('open', id); return next }, { replace: true }) }
  const closeDetail = () => { setDetailId(null); setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('open'); return next }, { replace: true }) }
  const selectCompetition = (id: string) => { if (window.matchMedia('(max-width: 1000px)').matches) openDetail(id); else setSelectedId(id) }
  const runMonitor = async () => { setMonitoring(true); try { await startMonitor(); notify('已开始检查赛事官网，可在顶部查看进度。') } catch (error) { notify(error instanceof Error ? error.message : '无法开始检查') } finally { setMonitoring(false) } }

  return <div className="page overview-page">
    <header className="page-header"><div className="page-header__copy"><h1 className="page-title">竞赛总览</h1><p className="page-description">从 {competitions.length} 场赛事中找到适合你的方向。先核实时间，再决定投入。</p></div><div className="page-actions"><Button variant="secondary" loading={monitoring} disabled={serviceOnline === false || catalogJob.running} icon={<RefreshCw size={15} />} onClick={() => void runMonitor()}>{catalogJob.running ? `检查中 ${catalogJob.completed}/${catalogJob.total}` : '检查官网动态'}</Button></div></header>

    <section className="deadline-feature" aria-label="最近官方报名截止">
      <div className="deadline-feature__date"><span>{next ? formatShortDate(next.window.end).split('月')[0] : '—'}<small>月</small></span><strong>{next ? next.window.end.slice(8, 10) : '--'}</strong><em>{next ? new Intl.DateTimeFormat('zh-CN', { weekday: 'short', timeZone: 'Asia/Shanghai' }).format(new Date(next.window.end.includes('T') ? next.window.end : `${next.window.end}T12:00:00+08:00`)) : '待发布'}</em></div>
      <div className="deadline-feature__copy"><h2>{nextCompetition?.shortTitle ?? '暂无未来截止'}</h2><p>{next?.window.label ?? '新的报名安排待官方发布'}<span>·</span>{next ? formatDateTime(next.window.end) : '可先关注赛事'}</p>{next && <span className="deadline-feature__countdown">{countdownLabel(next.window.end, now)}</span>}</div>
      <div className="deadline-feature__stats"><div><strong>{competitions.filter((item) => isOpenForRegistration(item, now)).length}</strong><span>正在报名</span></div><div><strong>{follows.length}</strong><span>我的关注</span></div><div><strong>{registered.length}</strong><span>已标记报名</span></div></div>
      {nextCompetition && <button className="deadline-feature__open" onClick={() => openDetail(nextCompetition.id)} aria-label={`查看${nextCompetition.shortTitle}完整资料`}><ArrowUpRight size={20} /></button>}
    </section>

    <section className="directory" aria-labelledby="directory-title">
      <div className="directory__header"><h2 id="directory-title">赛事目录</h2><SegmentedControl label="目录视图" value={view} onChange={setView} options={viewOptions.map((option) => ({ ...option, icon: option.value === 'review' && competitions.some((item) => item.monitorStatus === 'changed') ? <CircleAlert size={13} /> : undefined }))} /></div>
      <div className="directory-toolbar"><label className="directory-search"><Search size={18} aria-hidden="true" /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索全称、简称、分类或标签" aria-label="搜索赛事" /><kbd>/</kbd></label><label className="category-select"><SlidersHorizontal size={15} /><select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="赛事分类"><option>全部</option>{categories.map((item) => <option key={item}>{item}</option>)}</select><ChevronDown size={14} /></label><button className="sort-button" onClick={() => setSort((current) => current === 'source' ? 'asc' : current === 'asc' ? 'desc' : 'source')}><ArrowDownUp size={15} /><span>{sort === 'source' ? '目录顺序' : sort === 'asc' ? '最早截止' : '最晚截止'}</span></button><SegmentedControl label="展示方式" value={layout} onChange={setLayout} options={[{ value: 'list', label: '列表', icon: <List size={14} /> }, { value: 'cards', label: '卡片', icon: <Grid2X2 size={14} /> }]} /></div>
      <div className="category-chips" aria-label="按分类筛选"><button className={category === '全部' ? 'is-active' : ''} onClick={() => setCategory('全部')}>全部<span>{competitions.length}</span></button>{categories.map((item) => <button key={item} className={category === item ? 'is-active' : ''} onClick={() => setCategory(item)}>{item}<span>{competitions.filter((competition) => competition.category === item).length}</span></button>)}</div>
      <div className={clsx('directory-body', layout === 'cards' && 'is-card-layout')}>
        <div className="directory-results">
          <div className="results-meta"><span>找到 <strong>{filtered.length}</strong> 场赛事</span><span>{query || category !== '全部' || view !== 'all' ? '筛选已生效' : sort === 'source' ? '按官方目录顺序排列' : sort === 'asc' ? '按最近截止时间排列' : '按最晚截止时间排列'}</span></div>
          {filtered.length ? <>
            {layout === 'list' ? <div className="competition-list">{filtered.slice(0, visible).map((competition) => {
              const summary = getSummaryDeadline(competition, schedules, now)
              const followed = follows.includes(competition.id)
              const isRegistered = registered.some((item) => item.id === competition.id)
              return <article key={competition.id} className={clsx('competition-row', selected?.id === competition.id && 'is-selected')}>
                <button className="competition-row__main" onClick={() => selectCompetition(competition.id)}>
                  <span className="competition-row__number">{String(competition.sourceIndex).padStart(2, '0')}</span>
                  <span className="competition-row__copy"><span className="competition-row__meta">{competition.category}{isRegistered && <i><Check size={10} />已报名</i>}{competition.monitorStatus === 'changed' && <i className="is-warning"><CircleAlert size={10} />页面有变化</i>}</span><strong>{competition.shortTitle}</strong><small>{competition.title}</small></span>
                  <span className="competition-row__date"><small>{summary.personal ? '我的赛程' : summary.window?.label ?? '报名截止'}</small><strong>{summary.value ? formatDateTime(summary.value) : '待核实'}</strong><em>{summary.value ? countdownLabel(summary.value, now) : competition.officialUrl ? '前往官网核对' : '待补资料'}</em></span>
                  <ArrowRight className="competition-row__arrow" size={17} />
                </button>
                <IconButton label={followed ? `取消关注${competition.shortTitle}` : `关注${competition.shortTitle}`} className={clsx('competition-row__bookmark', followed && 'is-selected')} onClick={() => toggleFollow(competition.id)}><Bookmark size={17} fill={followed ? 'currentColor' : 'none'} /></IconButton>
              </article>
            })}</div> : <div className="competition-grid">{filtered.slice(0, visible).map((competition) => <CompetitionCard key={competition.id} competition={competition} onSelect={() => openDetail(competition.id)} />)}</div>}
            {visible < filtered.length && <button className="load-more" onClick={() => setVisible((current) => current + 12)}><span>加载更多</span><small>还有 {filtered.length - visible} 场赛事</small><ChevronDown size={16} /></button>}
          </> : <EmptyState icon={<Search size={25} />} title="没有匹配的赛事" description="试试缩短关键词、切换分类，或清除当前筛选。" action={<Button onClick={() => { setQuery(''); setCategory('全部'); setView('all') }}>清除筛选</Button>} />}
        </div>
        {selected && layout === 'list' && <CompetitionPreview competition={selected} onOpen={() => openDetail(selected.id)} />}
      </div>
    </section>

    {followedUpcoming.length > 0 && <section className="upcoming-strip"><div className="upcoming-strip__title"><CalendarDays size={18} /><div><strong>接下来的赛程</strong><span>来自你关注的赛事</span></div></div>{followedUpcoming.map((node) => { const competition = getCompetition(node.competitionId, competitions); return <button key={node.id} onClick={() => competition && openDetail(competition.id)}><span>{formatShortDate(node.date)}</span><strong>{competition?.shortTitle}</strong><small>{node.track ?? '赛程节点'}</small></button> })}<button className="upcoming-strip__all" onClick={() => window.location.hash = '#/workspace/competition/calendar'}>查看日历 <ArrowRight size={14} /></button></section>}

    <CompetitionDetail competition={detailCompetition ?? null} open={Boolean(detailCompetition)} onOpenChange={(open) => { if (!open) closeDetail() }} />
  </div>
}
