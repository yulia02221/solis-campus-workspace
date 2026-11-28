const formatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

const fullDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  weekday: 'short',
})

const shortDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'short',
  day: 'numeric',
})

const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function isDateKey(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day
}

export function addDays(value: string, amount: number) {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + amount))
  return date.toISOString().slice(0, 10)
}

export function beijingDateTime(date: Date | number = new Date()) {
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}

export function beijingDate(date: Date | number = new Date()) {
  return beijingDateTime(date).slice(0, 10)
}

export function beijingEpoch(date: string, time = '00:00') {
  const [year, month, day] = date.split('-').map(Number)
  return Date.UTC(year, month - 1, day, Number(time.slice(0, 2)), Number(time.slice(3, 5))) - 8 * 60 * 60 * 1000
}

export type DatePrecision = 'date' | 'minute'

export function isMinuteTime(value: string) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
}

export function datePrecision(value: string): DatePrecision | undefined {
  if (!value) return undefined
  const parts = value.split('T')
  if (parts.length > 2 || !isDateKey(parts[0])) return undefined
  if (parts.length === 1) return 'date'
  return isMinuteTime(parts[1]) ? 'minute' : undefined
}

export function registrationEndMillis(value: string, _now = Date.now()) {
  const precision = datePrecision(value)
  if (!precision) return Number.POSITIVE_INFINITY
  const [date, time] = value.split('T')
  return time ? beijingEpoch(date, time) : beijingEpoch(addDays(date, 1))
}

export function deadlineMillis(deadline: string, now = Date.now()) {
  return registrationEndMillis(deadline, now)
}

export function registrationStartMillis(value: string) {
  if (!value) return Number.NEGATIVE_INFINITY
  const precision = datePrecision(value)
  if (!precision) return Number.POSITIVE_INFINITY
  const [date, time] = value.split('T')
  return beijingEpoch(date, time || '00:00')
}

export function parseDateKey(value: string) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export function formatDate(value: string) {
  const date = value.split('T')[0]
  if (!isDateKey(date)) return '待核实'
  const [year, month, day] = date.split('-').map(Number)
  return fullDateFormatter.format(new Date(Date.UTC(year, month - 1, day, 12)))
}

export function formatShortDate(value: string) {
  const date = value.split('T')[0]
  if (!isDateKey(date)) return '待核实'
  const [year, month, day] = date.split('-').map(Number)
  return shortDateFormatter.format(new Date(Date.UTC(year, month - 1, day, 12)))
}

export function formatDateTime(value: string) {
  if (!value) return '待核实'
  if (/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    const timestamp = new Date(value)
    if (Number.isNaN(timestamp.getTime())) return '待核实'
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map((part) => [part.type, part.value]))
    return `${formatDate(`${parts.year}-${parts.month}-${parts.day}`)} ${parts.hour}:${parts.minute}`
  }
  const precision = datePrecision(value)
  if (!precision) return '待核实'
  const [date, time] = value.split('T')
  return `${formatDate(date)}${precision === 'minute' ? ` ${time}` : ''}`
}

export function formatTimestamp(value: string | null) {
  if (!value) return '尚未检查'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '尚未检查'
  return `${shortDateFormatter.format(date)} ${timeFormatter.format(date)}`
}

export function formatTime(value?: string) {
  return value ? value.slice(0, 5) : '全天'
}

export function daysBetween(from: string, to: string) {
  const start = parseDateKey(from)
  const end = parseDateKey(to)
  return Math.round((end.getTime() - start.getTime()) / 86_400_000)
}

export function countdownLabel(value: string, now = Date.now()) {
  const due = deadlineMillis(value, now)
  if (!Number.isFinite(due)) return '日期待核实'
  const remaining = due - now
  if (remaining <= 0) return '已截止'
  const days = Math.floor(remaining / 86_400_000)
  const hours = Math.floor((remaining % 86_400_000) / 3_600_000)
  if (days > 0) return `还剩 ${days} 天${hours ? ` ${hours} 小时` : ''}`
  if (hours > 0) return `还剩 ${hours} 小时`
  const minutes = Math.max(1, Math.ceil(remaining / 60_000))
  return `还剩 ${minutes} 分钟`
}

export function isValidHttpUrl(value: string) {
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
  } catch {
    return false
  }
}

export function uid(prefix: string) {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
}
