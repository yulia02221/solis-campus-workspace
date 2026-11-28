import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { addMonths, format, startOfMonth } from 'date-fns'
import { CalendarDays, Check, ChevronLeft, ChevronRight, CircleAlert, Clock3, Download, ExternalLink, LocateFixed, X } from 'lucide-react'
import { clsx } from 'clsx'
import { useWorkspace } from '../store/WorkspaceContext'
import { getCalendarNodes, getCompetition, getNodesFor, nodeMeta } from '../lib/competitions'
import { beijingDate, formatDate, formatDateTime, formatShortDate, formatTime, parseDateKey } from '../lib/dates'
import { buildCalendarIcs, chooseCalendarFocus, downloadText, getSixWeekDays, nodesForMonth } from '../lib/calendar'
import type { CalendarNodeType, Competition, ParticipationItem } from '../lib/types'
import { Button, EmptyState, IconButton, SegmentedControl, StatusDot } from '../components/ui'
import { CompetitionDetail } from '../components/CompetitionDetail'
import '../styles/calendar.css'

const nodeTypes = Object.keys(nodeMeta) as CalendarNodeType[]
type TypeFilter = CalendarNodeType | 'all'

function participationHint(item: ParticipationItem) {
  if (item.status === 'missing') return '待录入作品截止时间'
  if (item.status === 'upcoming') return `作品截止 ${formatDateTime(item.deadline)}`
  if (item.status === 'pending') return '作品已截止 · 待确认'
  return item.status === 'attended' ? '已确认参加' : '已确认未参加'
}

export default function CalendarPage() {
  const { competitions, schedules, follows, registered, now, requestPrompt, notify } = useWorkspace()
  const [scope, setScope] = useState<'registered' | 'followed'>('registered')
  const [month, setMonth] = useState(() => startOfMonth(parseDateKey(beijingDate(now))))
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [activeType, setActiveType] = useState<TypeFilter>('all')
  const [focusedCompetitionId, setFocusedCompetitionId] = useState<string | null>(null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<{ date: string; sequence: number } | null>(null)
  const focusSequence = useRef(0)
  const dayButtons = useRef(new Map<string, HTMLButtonElement>())
  const ids = useMemo(() => scope === 'registered' ? registered.map((item) => item.id) : follows, [scope, registered, follows])
  const allNodes = useMemo(() => getNodesFor(ids, competitions, schedules), [ids, competitions, schedules])
  const gridNodes = useMemo(() => activeType === 'all' ? allNodes : allNodes.filter((node) => node.type === activeType), [allNodes, activeType])
  const agendaNodes = useMemo(() => {
    const focused = focusedCompetitionId ? gridNodes.filter((node) => node.competitionId === focusedCompetitionId) : gridNodes
    return selectedDate ? focused.filter((node) => node.date === selectedDate) : nodesForMonth(focused, month)
  }, [gridNodes, focusedCompetitionId, selectedDate, month])
  const days = useMemo(() => getSixWeekDays(month), [month])
  const today = beijingDate(now)
  const detailCompetition = getCompetition(detailId ?? '', competitions)
  const focusedCompetition = getCompetition(focusedCompetitionId ?? '', competitions)

  useLayoutEffect(() => {
    if (focusRequest) dayButtons.current.get(focusRequest.date)?.focus()
  }, [focusRequest])

  const requestDayFocus = (date: string) => setFocusRequest({ date, sequence: ++focusSequence.current })

  const selectDate = (date: string) => {
    setSelectedDate(date)
    setFocusedCompetitionId(null)
  }

  const showToday = () => {
    setMonth(startOfMonth(parseDateKey(today)))
    setSelectedDate(today)
    setFocusedCompetitionId(null)
    requestDayFocus(today)
  }

  const changeMonth = (amount: number) => {
    setMonth(addMonths(month, amount))
    setSelectedDate(null)
    setFocusedCompetitionId(null)
  }

  const selectType = (type: TypeFilter) => setActiveType(type)

  const locate = (competition: Competition) => {
    const nodes = getCalendarNodes(competition, schedules)
    const target = chooseCalendarFocus(nodes, now)
    if (!target) { setDetailId(competition.id); return }
    setScope('registered')
    setActiveType('all')
    setFocusedCompetitionId(competition.id)
    setMonth(startOfMonth(parseDateKey(target.date)))
    setSelectedDate(target.date)
    requestDayFocus(target.date)
  }

  const exportIcs = () => {
    const ics = buildCalendarIcs(competitions, ids, schedules)
    if (!ics) return
    downloadText('UNI-备赛日历.ics', ics, 'text/calendar;charset=utf-8')
    notify(`已导出 ${scope === 'registered' ? '已报名' : '已关注'}范围的全部已知节点。`)
  }

  return <div className="page calendar-page">
    <header className="page-header"><div className="page-header__copy"><h1 className="page-title">备赛日历</h1><p className="page-description">把报名、提交与开赛放在同一条时间线上。参赛确认只取决于作品提交截止。</p></div><div className="page-actions"><Button variant="primary" icon={<Download size={16} />} disabled={!allNodes.length} onClick={exportIcs}>导出日历</Button></div></header>

    <div className="calendar-summary"><SegmentedControl label="日历范围" value={scope} onChange={(value) => { setScope(value); setSelectedDate(null); setFocusedCompetitionId(null) }} options={[{ value: 'registered', label: `已报名 · ${registered.length}` }, { value: 'followed', label: `已关注 · ${follows.length}` }]} /><div className="calendar-summary__note"><span><i className="summary-dot summary-dot--deadline" />{allNodes.filter((node) => node.type === 'registration-end').length} 个报名截止</span><span><i className="summary-dot summary-dot--submission" />{allNodes.filter((node) => node.type === 'submission-end').length} 个作品截止</span><span>导出不受月份或筛选影响</span></div></div>

    <div className="calendar-layout">
      <section className="calendar-paper" aria-label="月历">
        <div className="calendar-paper__binding" aria-hidden="true" />
        <header className="calendar-paper__header"><div><h2>{format(month, 'yyyy 年 M 月')}</h2></div><div className="calendar-nav"><IconButton label="上个月" onClick={() => changeMonth(-1)}><ChevronLeft size={18} /></IconButton><button onClick={showToday}>今天</button><IconButton label="下个月" onClick={() => changeMonth(1)}><ChevronRight size={18} /></IconButton></div></header>
        <div className="calendar-weekdays">{['一', '二', '三', '四', '五', '六', '日'].map((day) => <span key={day}>周{day}</span>)}</div>
        <div className="calendar-grid">{days.map((day) => {
          const key = format(day, 'yyyy-MM-dd')
          const outside = day.getMonth() !== month.getMonth()
          const dayNodes = gridNodes.filter((node) => node.date === key)
          return <div key={key} data-date={key} className={clsx('calendar-day', outside && 'is-outside', key === today && 'is-today', key === selectedDate && 'is-selected')}>
            <button ref={(element) => { if (element) dayButtons.current.set(key, element); else dayButtons.current.delete(key) }} className="calendar-day__button" data-date={key} onClick={() => selectDate(key)} aria-label={`${formatDate(key)}${dayNodes.length ? `，${dayNodes.length} 个节点` : ''}`} aria-pressed={key === selectedDate}><span>{day.getDate()}</span>{key === today && <small>今天</small>}</button>
            <div className="calendar-day__nodes">{dayNodes.slice(0, 2).map((node) => {
              const competition = getCompetition(node.competitionId, competitions)
              return <span key={node.id} data-node-type={node.type} title={`${competition?.shortTitle ?? node.competitionId} · ${nodeMeta[node.type].label}`} style={{ '--node-color': nodeMeta[node.type].color } as CSSProperties}><i /><strong>{competition?.shortTitle ?? node.competitionId}</strong><small>{nodeMeta[node.type].short}</small></span>
            })}{dayNodes.length > 2 && <em>+{dayNodes.length - 2}</em>}</div>
            <div className="calendar-day__dots">{nodeTypes.filter((type) => dayNodes.some((node) => node.type === type)).map((type) => <i key={type} style={{ background: nodeMeta[type].color }} />)}</div>
          </div>
        })}</div>
        <footer className="calendar-legend"><span>节点类型</span><button className={clsx(activeType === 'all' && 'is-active')} aria-pressed={activeType === 'all'} onClick={() => selectType('all')}>全部</button>{nodeTypes.map((type) => <button key={type} className={clsx(activeType === type && 'is-active')} aria-pressed={activeType === type} onClick={() => selectType(type)}><i style={{ background: nodeMeta[type].color }} />{nodeMeta[type].label}</button>)}</footer>
      </section>

      <aside className="calendar-side">
        <section className="agenda-panel"><header><div><h2>{selectedDate ? formatDate(selectedDate) : `${format(month, 'M 月')}赛程`}</h2>{focusedCompetition && selectedDate && <p className="agenda-panel__filter">仅显示 {focusedCompetition.shortTitle}</p>}</div>{selectedDate && <IconButton label="返回整月" onClick={() => { setSelectedDate(null); setFocusedCompetitionId(null) }}><X size={17} /></IconButton>}</header>
          {selectedDate && <div className="agenda-day-sheet"><span className="agenda-day-sheet__binding" aria-hidden="true" /><time className="agenda-day-sheet__date" dateTime={selectedDate}><span>{format(parseDateKey(selectedDate), 'M 月')}</span><strong>{format(parseDateKey(selectedDate), 'd')}</strong><small>{format(parseDateKey(selectedDate), 'yyyy')}</small></time><div className="agenda-day-sheet__summary"><span>{agendaNodes.length ? `${agendaNodes.length} 个赛程节点` : '当天没有节点'}</span><strong>{focusedCompetition?.shortTitle ?? (agendaNodes.length ? '查看当天安排' : '暂无赛程节点')}</strong><small>{agendaNodes.length ? '报名、提交与开赛均按已核实日期展示。' : '可切换节点类型，或返回整月查看。'}</small></div></div>}
          {agendaNodes.length ? <div className="agenda-list">{agendaNodes.map((node) => {
            const competition = getCompetition(node.competitionId, competitions)
            return <article className="agenda-item" key={node.id}><span className="agenda-item__line" style={{ background: nodeMeta[node.type].color }} /><div className="agenda-item__date"><strong>{formatShortDate(node.date)}</strong><span>{formatTime(node.time)}</span></div><div className="agenda-item__copy"><span style={{ color: nodeMeta[node.type].color }}>{nodeMeta[node.type].label}{node.track ? ` · ${node.track}` : ''}</span><strong>{competition?.shortTitle}</strong>{node.source && <a href={node.source} target="_blank" rel="noreferrer">公告来源 <ExternalLink size={11} /></a>}</div></article>
          })}</div> : <EmptyState icon={<CalendarDays size={24} />} title={selectedDate ? '这一天没有节点' : allNodes.length ? '没有符合筛选的节点' : '这个范围还没有赛程'} description={selectedDate ? '返回整月查看其他日期，或切换节点类型。' : allNodes.length ? '打开其他节点类型，查看当前月份的赛程。' : '关注赛事或标记报名后，有日期的节点会出现在这里。'} action={selectedDate ? <Button size="small" onClick={() => { setSelectedDate(null); setFocusedCompetitionId(null) }}>返回整月</Button> : undefined} />}
        </section>

        <section className="participation-panel"><header><div><h2>已报名名单</h2></div><span className="count-badge">{registered.length}</span></header>
          {registered.length ? <div className="participation-list">{registered.map((item) => {
            const competition = getCompetition(item.id, competitions)
            const status = item.status
            const canAnswer = status === 'pending' || status === 'attended' || status === 'absent'
            return <div className="participation-row" key={item.id}><label className={clsx('attendance-check', status === 'attended' && 'is-checked', !canAnswer && 'is-disabled')}><input type="checkbox" checked={status === 'attended'} disabled={!canAnswer} onChange={() => requestPrompt(item.id)} aria-label={`确认参加${item.title}`} /><span>{status === 'attended' && <Check size={13} />}</span></label><button className="participation-row__main" disabled={!competition} onClick={() => competition && locate(competition)}><strong>{item.title}</strong><small>{participationHint(item)}</small></button><IconButton label={`定位${item.title}`} disabled={!competition} onClick={() => competition && locate(competition)}><LocateFixed size={15} /></IconButton></div>
          })}</div> : <div className="participation-empty"><CircleAlert size={20} /><p>还没有报名记录。关注和报名是独立操作。</p></div>}
          <footer><StatusDot tone={registered.some((item) => item.status === 'pending') ? 'warning' : 'neutral'}>{registered.filter((item) => item.status === 'pending').length} 项待确认</StatusDot><span>截止后由本人确认</span></footer>
        </section>
      </aside>
    </div>
    <div className="calendar-footnote"><Clock3 size={14} /><span>只录入日期的作品截止，按北京时间次日 00:00 起可确认；填写时刻的，到达该时刻即可确认。</span></div>
    <CompetitionDetail competition={detailCompetition ?? null} open={Boolean(detailCompetition)} onOpenChange={(open) => { if (!open) setDetailId(null) }} />
  </div>
}
