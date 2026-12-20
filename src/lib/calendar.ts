import { addDays as addCalendarDays, eachDayOfInterval, format, startOfMonth, startOfWeek } from 'date-fns'
import type { CalendarNode, CalendarNodeOrigin, Competition, CompetitionSchedules } from './types'
import type { CareerApplication, CareerInterview } from './solis'
import { addDays, beijingDate, beijingEpoch, isValidHttpUrl } from './dates'
import { getNodesFor, nodeMeta } from './competitions'

type IdentifiedCalendarNode = CalendarNode & Required<Pick<CalendarNode, 'origin' | 'edition' | 'windowId'>>

function compareNodes(a: Pick<CalendarNode, 'date' | 'time'>, b: Pick<CalendarNode, 'date' | 'time'>) {
  return a.date.localeCompare(b.date) || (a.time || '00:00').localeCompare(b.time || '00:00')
}

function isNodePast(node: Pick<CalendarNode, 'date' | 'time'>, now: number) {
  return node.time ? beijingEpoch(node.date, node.time) <= now : node.date < beijingDate(now)
}

export function chooseCalendarFocus<T extends Pick<CalendarNode, 'competitionId' | 'type' | 'date' | 'time'>>(nodes: T[], now = Date.now()): T | undefined {
  const ordered = [...nodes].sort(compareNodes)
  return ordered.find((node) => node.type === 'competition-start')
    ?? ordered.find((node) => !isNodePast(node, now))
    ?? ordered.at(-1)
}

export function getSixWeekDays(month: Date) {
  const firstMonday = startOfWeek(startOfMonth(month), { weekStartsOn: 1 })
  return eachDayOfInterval({ start: firstMonday, end: addCalendarDays(firstMonday, 41) })
}

export function identifyCalendarNode(node: CalendarNode, competition: Competition): IdentifiedCalendarNode {
  const registration = competition.officialRegistration
  const officialWindow = registration?.windows?.find((window) => window.label === node.track)
  const origin: CalendarNodeOrigin = node.origin
    ?? (node.track === '我的赛程' ? 'personal' : officialWindow || (node.source && node.source === registration?.source.url) ? 'official' : 'catalog')
  const edition = node.edition ?? (origin === 'personal' ? 'personal' : registration?.edition ?? 'catalog')
  const windowId = node.windowId ?? (origin === 'personal' ? 'personal' : officialWindow?.id ?? (origin === 'official' ? node.type : 'catalog'))
  return { ...node, origin, edition, windowId }
}

export function calendarNodeUid(node: CalendarNode, competition: Competition) {
  const identified = identifyCalendarNode(node, competition)
  return `${encodeURIComponent([identified.competitionId, identified.edition, identified.windowId, identified.type].join(':'))}@uni.local`
}

function escapeIcs(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;')
}

function foldLine(line: string) {
  const lines: string[] = []
  let current = ''
  let bytes = 0
  for (const character of line) {
    const size = new TextEncoder().encode(character).length
    if (bytes + size > 75) {
      lines.push(current)
      current = ` ${character}`
      bytes = size + 1
    } else {
      current += character
      bytes += size
    }
  }
  lines.push(current)
  return lines.join('\r\n')
}

function utcStamp(value: number) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

export function nodesForMonth<T extends { date: string }>(nodes: T[], month: Date) {
  const monthKey = format(month, 'yyyy-MM')
  return nodes.filter((node) => node.date.startsWith(`${monthKey}-`))
}

export function buildCalendarIcs(competitions: Competition[], ids: string[], schedules: CompetitionSchedules, now = new Date()) {
  const nodes = getNodesFor(ids, competitions, schedules)
  if (!nodes.length) return ''
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UNI//Competition Workspace//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:UNI 备赛日历',
  ]
  for (const node of nodes) {
    const competition = competitions.find((item) => item.id === node.competitionId)
    if (!competition) continue
    const summary = [competition.shortTitle, node.track, nodeMeta[node.type].label].filter(Boolean).join(' · ')
    lines.push('BEGIN:VEVENT')
    lines.push(`UID:${calendarNodeUid(node, competition)}`)
    lines.push(`DTSTAMP:${utcStamp(now.getTime())}`)
    if (node.time) {
      const start = beijingEpoch(node.date, node.time)
      lines.push(`DTSTART:${utcStamp(start)}`)
      lines.push(`DTEND:${utcStamp(start + 30 * 60 * 1000)}`)
      lines.push('X-UNI-DISPLAY-DURATION:PT30M')
    } else {
      lines.push(`DTSTART;VALUE=DATE:${node.date.replaceAll('-', '')}`)
      lines.push(`DTEND;VALUE=DATE:${addDays(node.date, 1).replaceAll('-', '')}`)
    }
    const description = `${competition.title} · ${nodeMeta[node.type].label}${node.time ? ' · 30 分钟结束时间仅为日历显示占位，不代表公告时长。' : ''}`
    lines.push(`SUMMARY:${escapeIcs(summary)}`)
    lines.push(`DESCRIPTION:${escapeIcs(description)}`)
    const source = node.source || competition.officialRegistration?.source.url || competition.officialUrl
    if (source && isValidHttpUrl(source)) lines.push(`URL:${new URL(source).toString()}`)
    lines.push('STATUS:CONFIRMED', 'TRANSP:TRANSPARENT', 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return `${lines.map(foldLine).join('\r\n')}\r\n`
}

export function buildInterviewIcs(interview: CareerInterview, job: CareerApplication) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Solis//Career//ZH', 'BEGIN:VEVENT',
    `UID:${interview.id}@career.solis.local`, `DTSTAMP:${utcStamp(Date.now())}`, `DTSTART:${utcStamp(Date.parse(interview.starts_at))}`,
    `SUMMARY:${escapeIcs([job.company, job.position, interview.round].join(' · '))}`]
  if (interview.location) lines.push('LOCATION:' + escapeIcs(interview.location))
  if (interview.notes) lines.push('DESCRIPTION:' + escapeIcs(interview.notes))
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(foldLine).join('\r\n') + '\r\n'
}

export function downloadText(filename: string, content: string, type = 'text/plain;charset=utf-8') {
  const blob = new Blob(['\ufeff', content], { type })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
