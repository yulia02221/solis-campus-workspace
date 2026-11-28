import catalogJson from '../../data/competitions.json'
import type { CalendarNode, CalendarNodeType, Competition, CompetitionSchedules, MonitorStatus, RegistrationWindow, ScheduleDateKey } from './types'
import { getDisplayWindow, getRegistrationState, withOfficialRegistration } from './officialRegistration'
import { datePrecision, deadlineMillis, isDateKey, isMinuteTime, isValidHttpUrl, type DatePrecision } from './dates'

export type DirectoryView = 'all' | 'open' | 'followed' | 'review'
export type SortDirection = 'source' | 'asc' | 'desc'

export const nodeMeta: Record<CalendarNodeType, { label: string; short: string; color: string }> = {
  'registration-start': { label: '报名开始', short: '报名', color: 'var(--node-start)' },
  'registration-end': { label: '报名截止', short: '截止', color: 'var(--node-deadline)' },
  'competition-start': { label: '比赛开始', short: '开赛', color: 'var(--node-competition)' },
  'submission-end': { label: '作品提交截止', short: '提交', color: 'var(--node-submission)' },
}

const baseCatalog = catalogJson.competitions as unknown as Competition[]

export const staticCompetitions: Competition[] = baseCatalog.map((item) => withOfficialRegistration({
  ...item,
  monitorStatus: (item.monitorStatus || 'unchecked') as MonitorStatus,
  lastChecked: item.lastChecked ?? null,
  changedAt: item.changedAt ?? null,
  httpStatus: item.httpStatus ?? null,
  finalUrl: item.finalUrl ?? null,
  monitorError: item.monitorError ?? null,
  checkCount: item.checkCount ?? 0,
  monitorHistory: item.monitorHistory ?? [],
}))

export const categories = [...new Set(staticCompetitions.map((item) => item.category))]

export function getCompetition(id: string, competitions: Competition[]) {
  return competitions.find((item) => item.id === id)
}

export type DateOrigin = 'personal' | 'official' | 'catalog'

export type ResolvedScheduleDate = {
  value: string
  precision: DatePrecision
  origin: DateOrigin
  track?: string
  source?: string
}

export type ResolvedCompetitionDates = {
  hasPersonalSnapshot: boolean
  hasPersonalRegistration: boolean
  registrationRanges: { start?: ResolvedScheduleDate; end?: ResolvedScheduleDate; track?: string }[]
  competitionStart?: ResolvedScheduleDate
  submissionEnd?: ResolvedScheduleDate
}

function resolveDate(
  value: string | undefined,
  origin: DateOrigin,
  options: { track?: string; source?: string; fallbackTime?: string } = {},
): ResolvedScheduleDate | undefined {
  const precision = datePrecision(value ?? '')
  if (!precision || !value) return undefined
  const [date, embeddedTime] = value.split('T')
  const time = embeddedTime ?? options.fallbackTime
  const normalizedTime = time && isMinuteTime(time) ? time.slice(0, 5) : undefined
  return {
    value: normalizedTime ? `${date}T${normalizedTime}` : date,
    precision: normalizedTime ? 'minute' : 'date',
    origin,
    track: options.track,
    source: options.source,
  }
}

function officialWindowRange(registration: Competition['officialRegistration'], window: RegistrationWindow) {
  const start = resolveDate(window.start, 'official', { track: window.label, source: registration?.source.url })
  const end = resolveDate(window.end, 'official', { track: window.label, source: registration?.source.url })
  return end ? { start, end, track: window.label } : undefined
}

export function resolveCompetitionDates(competition: Competition, schedules: CompetitionSchedules): ResolvedCompetitionDates {
  const schedule = schedules[competition.id]
  const registration = competition.officialRegistration
  const hasPersonalSnapshot = Boolean(schedule)
  const hasPersonalRegistration = Boolean(schedule?.dates.registrationStart || schedule?.dates.registrationEnd)
  const personalOptions = { track: '我的赛程', source: schedule?.source }

  let registrationRanges: ResolvedCompetitionDates['registrationRanges']
  if (hasPersonalRegistration) {
    registrationRanges = [{
      start: resolveDate(schedule?.dates.registrationStart, 'personal', personalOptions),
      end: resolveDate(schedule?.dates.registrationEnd, 'personal', personalOptions),
      track: '我的赛程',
    }]
  } else if (registration?.windows?.length) {
    registrationRanges = registration.windows.flatMap((window) => {
      const range = officialWindowRange(registration, window)
      return range ? [range] : []
    })
  } else {
    const start = resolveDate(competition.registrationStart, 'catalog')
    const end = resolveDate(competition.registrationEnd, 'catalog')
    registrationRanges = start || end ? [{ start, end }] : []
  }

  const competitionStart = schedule?.dates.competitionStart
    ? resolveDate(schedule.dates.competitionStart, 'personal', personalOptions)
    : resolveDate(registration?.competitionStart, 'official', { source: registration?.source.url })
      ?? resolveDate(competition.competitionStart, 'catalog', { fallbackTime: competition.competitionTime })

  const submissionEnd = hasPersonalSnapshot
    ? resolveDate(schedule?.dates.submissionEnd, 'personal', { ...personalOptions, fallbackTime: schedule?.submissionTime })
    : resolveDate(registration?.submissionEnd, 'official', { source: registration?.source.url })
      ?? resolveDate(competition.submissionEnd, 'catalog', { fallbackTime: competition.submissionTime })

  return { hasPersonalSnapshot, hasPersonalRegistration, registrationRanges, competitionStart, submissionEnd }
}

export function getCalendarNodes(competition: Competition, schedules: CompetitionSchedules): CalendarNode[] {
  const resolved = resolveCompetitionDates(competition, schedules)
  const nodes: CalendarNode[] = []

  const add = (type: CalendarNodeType, value?: ResolvedScheduleDate) => {
    if (!value) return
    const [date, time] = value.value.split('T')
    nodes.push({
      id: `${competition.id}-${type}-${value.track ? `${value.track}-` : ''}${date}-${time || 'all-day'}`,
      competitionId: competition.id,
      type,
      date,
      time,
      track: value.track,
      source: value.source,
    })
  }

  for (const range of resolved.registrationRanges) {
    add('registration-start', range.start)
    add('registration-end', range.end)
  }
  add('competition-start', resolved.competitionStart)
  add('submission-end', resolved.submissionEnd)

  return nodes.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '00:00').localeCompare(b.time || '00:00'))
}

export function getNodesFor(ids: string[], competitions: Competition[], schedules: CompetitionSchedules) {
  return competitions.filter((item) => ids.includes(item.id)).flatMap((item) => getCalendarNodes(item, schedules))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time || '00:00').localeCompare(b.time || '00:00'))
}

export function getSummaryDeadline(competition: Competition, schedules: CompetitionSchedules, now = Date.now()) {
  const resolved = resolveCompetitionDates(competition, schedules)
  if (resolved.hasPersonalRegistration) {
    return { value: resolved.registrationRanges[0]?.end?.value ?? '', window: undefined, personal: true }
  }
  const window = getDisplayWindow(competition.officialRegistration, now)
  return { value: window?.end ?? competition.registrationEnd, window, personal: false }
}

export function isOpenForRegistration(competition: Competition, now = Date.now()) {
  return Boolean(competition.officialRegistration?.windows?.some((window) => getRegistrationState(window, now) === '报名中'))
}

export function getSubmissionDeadline(competition: Competition, schedules: CompetitionSchedules) {
  return resolveCompetitionDates(competition, schedules).submissionEnd?.value ?? ''
}

export function filterCompetitions(options: {
  competitions: Competition[]
  schedules: CompetitionSchedules
  query: string
  category: string
  view: DirectoryView
  follows: string[]
  sort: SortDirection
  now?: number
}) {
  const { competitions, schedules, query, category, view, follows, sort, now = Date.now() } = options
  const needle = query.trim().toLocaleLowerCase()
  return competitions.filter((item) => {
    if (category !== '全部' && item.category !== category) return false
    if (needle && ![item.title, item.shortTitle, item.category, ...item.tags].join(' ').toLocaleLowerCase().includes(needle)) return false
    if (view === 'open' && !isOpenForRegistration(item, now)) return false
    if (view === 'followed' && !follows.includes(item.id)) return false
    if (view === 'review' && item.monitorStatus !== 'changed') return false
    return true
  }).sort((a, b) => {
    if (sort === 'source') return a.sourceIndex - b.sourceIndex
    const aDeadline = getSummaryDeadline(a, schedules, now).value
    const bDeadline = getSummaryDeadline(b, schedules, now).value
    const aTime = aDeadline ? deadlineMillis(aDeadline, now) : Number.POSITIVE_INFINITY
    const bTime = bDeadline ? deadlineMillis(bDeadline, now) : Number.POSITIVE_INFINITY
    if (!Number.isFinite(aTime) && !Number.isFinite(bTime)) return a.sourceIndex - b.sourceIndex
    if (!Number.isFinite(aTime)) return 1
    if (!Number.isFinite(bTime)) return -1
    return sort === 'asc' ? aTime - bTime : bTime - aTime
  })
}

export function validateSchedule(
  dates: Record<ScheduleDateKey, string>,
  submissionTime: string,
  source: string,
  options: { allowEmpty?: boolean } = {},
) {
  const normalizedSource = source.trim()
  if (!isValidHttpUrl(normalizedSource)) return '请填写不含账号密码的 HTTP(S) 公告链接。'
  const keys: ScheduleDateKey[] = ['registrationStart', 'registrationEnd', 'submissionEnd', 'competitionStart']
  const filledKeys = keys.filter((key) => dates[key])
  if (filledKeys.some((key) => !isDateKey(dates[key]))) return '请填写有效的日期。'
  if (submissionTime && !dates.submissionEnd) return '填写提交时刻前，请先选择作品提交截止日期。'
  if (submissionTime && !isMinuteTime(submissionTime)) return '请填写有效的北京时间，例如 14:00。'
  if (!filledKeys.length && !options.allowEmpty) return '请至少填写一个已核实的日期。'
  if (dates.registrationStart && dates.registrationEnd && dates.registrationEnd < dates.registrationStart) return '报名截止不能早于报名开始。'
  return ''
}
