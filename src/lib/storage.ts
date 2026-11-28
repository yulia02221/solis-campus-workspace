import type { AwardRecord, CompetitionProject, CompetitionSchedules, ParticipationRecord, VerifiedSchedule, WorkspaceExport, WorkspaceSettings } from './types'
import { normalizeAwardRecord, normalizeCompetitionProject } from './projects'

type Listener = () => void
type Update<T> = T | ((current: T) => T)

const memoryFallbacks = new Map<string, string>()
const defaultSettings: WorkspaceSettings = { competitionContext: false, reduceMotion: false, theme: 'light' }

function readRaw(key: string): string | undefined {
  const fallback = memoryFallbacks.get(key)
  if (fallback !== undefined) return fallback
  try { return globalThis.localStorage?.getItem(key) ?? undefined } catch { return undefined }
}

function normalizeSchedule(value: unknown): VerifiedSchedule | null {
  if (!isRecord(value)) return null
  const rawDates = isRecord(value.dates) ? value.dates : {}
  const dates = {
    registrationStart: text(rawDates.registrationStart),
    registrationEnd: text(rawDates.registrationEnd),
    submissionEnd: text(rawDates.submissionEnd),
    competitionStart: text(rawDates.competitionStart),
  }
  return {
    ...value,
    dates,
    source: text(value.source),
    confirmedAt: text(value.confirmedAt),
    ...(typeof value.submissionTime === 'string' ? { submissionTime: value.submissionTime } : {}),
  }
}

function normalizeSchedules(value: unknown): CompetitionSchedules {
  if (!isRecord(value)) throw new Error('赛程数据格式不正确。')
  return Object.fromEntries(Object.entries(value).map(([id, entry]) => {
    const schedule = normalizeSchedule(entry)
    if (!schedule) throw new Error('赛程数据格式不正确。')
    const history = isRecord(entry) && Array.isArray(entry.history) ? entry.history.flatMap((item) => { const previous = normalizeSchedule(item); return previous ? [previous] : [] }) : []
    return [id, { ...schedule, history }]
  }))
}

function normalizeParticipation(value: unknown): ParticipationRecord | null {
  if (!isRecord(value)) return null
  return {
    ...value,
    title: text(value.title),
    catalogDeadline: text(value.catalogDeadline),
    ...(typeof value.promptedFor === 'string' ? { promptedFor: value.promptedFor } : {}),
    ...(isRecord(value.response) ? { response: { ...value.response, deadline: text(value.response.deadline), attended: value.response.attended === true } } : {}),
  }
}

function normalizeSettings(value: unknown, current: WorkspaceSettings = defaultSettings): WorkspaceSettings {
  if (!isRecord(value)) return current
  return {
    ...current,
    ...value,
    competitionContext: typeof value.competitionContext === 'boolean' ? value.competitionContext : current.competitionContext,
    reduceMotion: typeof value.reduceMotion === 'boolean' ? value.reduceMotion : current.reduceMotion,
    theme: value.theme === 'dark' || value.theme === 'light' || value.theme === 'system' ? value.theme : current.theme,
  }
}

function companionProjects(): CompetitionProject[] {
  const raw = readRaw('uni-competition-projects-v1')
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.flatMap((item) => isRecord(item) && typeof item.id === 'string' ? [normalizeCompetitionProject(item)] : []) : []
  } catch { return [] }
}

function normalizeStoredValue(key: string, value: unknown): unknown {
  if (key === 'uni-competition-projects-v1' && Array.isArray(value)) {
    return value.map((item) => isRecord(item) ? normalizeCompetitionProject(item) : item)
  }
  if (key === 'uni-competition-awards-v1' && Array.isArray(value)) {
    const projects = companionProjects()
    return value.map((item) => isRecord(item) ? normalizeAwardRecord(item, projects) : item)
  }
  if (key === 'uni-competition-calendar-v1' && Array.isArray(value)) {
    return [...new Set(value.filter((item): item is string => typeof item === 'string'))]
  }
  if (key === 'uni-competition-schedules-v1') {
    try { return normalizeSchedules(value) } catch { return value }
  }
  if (key === 'uni-competition-participation-v1' && isRecord(value)) {
    return Object.fromEntries(Object.entries(value).flatMap(([id, entry]) => { const record = normalizeParticipation(entry); return record ? [[id, record]] : [] }))
  }
  if (key === 'uni-settings') return normalizeSettings(value)
  return value
}

export class PersistentStore<T> {
  private value: T
  private listeners = new Set<Listener>()

  constructor(private key: string, initial: T, private validate?: (value: unknown) => value is T) {
    this.value = this.read(initial)
  }

  private read(fallback: T): T {
    const raw = readRaw(this.key)
    if (!raw) return fallback
    try {
      const parsed: unknown = JSON.parse(raw)
      const normalized = normalizeStoredValue(this.key, parsed)
      if (this.validate ? this.validate(normalized) : normalized !== null && typeof normalized === 'object') return normalized as T
    } catch { /* Ignore damaged data and keep the application usable. */ }
    return fallback
  }

  getSnapshot = () => this.value

  subscribe = (listener: Listener) => {
    this.listeners.add(listener)
    const onStorage = (event: StorageEvent) => {
      if (event.key === this.key || event.key === null) {
        this.value = this.read(this.value)
        listener()
      }
    }
    globalThis.addEventListener?.('storage', onStorage)
    return () => {
      this.listeners.delete(listener)
      globalThis.removeEventListener?.('storage', onStorage)
    }
  }

  set = (update: Update<T>) => {
    const candidate = typeof update === 'function' ? (update as (current: T) => T)(this.value) : update
    const next = (this.key === 'uni-settings' && isRecord(candidate) ? { ...this.value, ...candidate } : normalizeStoredValue(this.key, candidate)) as T
    if (JSON.stringify(next) === JSON.stringify(this.value)) return
    this.value = next
    const raw = JSON.stringify(next)
    try {
      globalThis.localStorage?.setItem(this.key, raw)
      memoryFallbacks.delete(this.key)
    } catch {
      memoryFallbacks.set(this.key, raw)
    }
    this.listeners.forEach((listener) => listener())
    globalThis.dispatchEvent?.(new CustomEvent(`uni-store:${this.key}`, { detail: next }))
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function has(source: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key)
}

function suppliedArrays(data: Record<string, unknown>, nested: Record<string, unknown> | null, key: string): unknown[] | undefined {
  const values: unknown[] = []
  let supplied = false
  for (const source of [nested, data]) {
    if (!source || !has(source, key) || source[key] === null || source[key] === undefined) continue
    if (!Array.isArray(source[key])) throw new Error(`备份中的${key}格式不正确。`)
    supplied = true
    values.push(...source[key])
  }
  return supplied ? values : undefined
}

function suppliedObjects(data: Record<string, unknown>, nested: Record<string, unknown> | null, key: string): Record<string, unknown> | undefined {
  const merged: Record<string, unknown> = {}
  let supplied = false
  for (const source of [nested, data]) {
    if (!source || !has(source, key) || source[key] === null || source[key] === undefined) continue
    if (!isRecord(source[key])) throw new Error(`备份中的${key}格式不正确。`)
    supplied = true
    Object.assign(merged, source[key])
  }
  return supplied ? merged : undefined
}

function mergeRecordsById(values: unknown[], label: string): Record<string, unknown>[] {
  const records = new Map<string, Record<string, unknown>>()
  for (const value of values) {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id) throw new Error(`${label}缺少稳定 ID，未执行恢复。`)
    const previous = records.get(value.id)
    records.set(value.id, previous ? { ...previous, ...value } : value)
  }
  return [...records.values()]
}

function normalizeProjectRecords(values: unknown[]): CompetitionProject[] {
  return mergeRecordsById(values, '项目').map(normalizeCompetitionProject)
}

function normalizeAwardRecords(values: unknown[], projects: CompetitionProject[]): AwardRecord[] {
  return mergeRecordsById(values, '复盘').map((item) => {
    if (typeof item.projectId !== 'string') throw new Error('复盘缺少项目关联，未执行恢复。')
    return normalizeAwardRecord(item, projects)
  })
}

function normalizeParticipationRecords(value: Record<string, unknown>): Record<string, ParticipationRecord> {
  return Object.fromEntries(Object.entries(value).map(([id, entry]) => {
    const record = normalizeParticipation(entry)
    if (!record) throw new Error('报名数据格式不正确。')
    return [id, record]
  }))
}

export type PreparedWorkspaceBackup = {
  data: WorkspaceExport
  format: 'UNI 嵌套备份' | '当前工作台备份' | '混合备份'
  projectCount: number
  awardCount: number
}

export function prepareWorkspaceBackup(rawText: string, current: WorkspaceExport): PreparedWorkspaceBackup {
  let parsed: unknown
  try { parsed = JSON.parse(rawText) } catch { throw new Error('文件不是有效的 JSON。') }
  if (!isRecord(parsed) || parsed.version !== 1) throw new Error('不是有效的 UNI 工作台备份。')
  const nested = isRecord(parsed.competition) ? parsed.competition : null
  const hasTopLevel = has(parsed, 'projects') || has(parsed, 'awards') || has(parsed, 'follows') || has(parsed, 'participation')
  const hasNested = Boolean(nested && ['calendar', 'projects', 'awards', 'schedules'].some((key) => has(nested, key)))
  if (!hasTopLevel && !hasNested) throw new Error('备份中没有可恢复的项目或复盘数据。')

  const projectValues = suppliedArrays(parsed, nested, 'projects')
  const projects = projectValues ? normalizeProjectRecords(projectValues) : current.projects.map((item) => normalizeCompetitionProject({ ...item }))
  const awardValues = suppliedArrays(parsed, nested, 'awards')
  const awards = awardValues ? normalizeAwardRecords(awardValues, projects) : current.awards.map((item) => normalizeAwardRecord({ ...item }, projects))
  const calendarValues = suppliedArrays(parsed, nested, 'calendar')
  const topLevelFollows = suppliedArrays(parsed, nested, 'follows')
  const followValues = calendarValues || topLevelFollows ? [...(calendarValues ?? []), ...(topLevelFollows ?? [])] : undefined
  const follows = followValues ? [...new Set(followValues.map((item) => {
    if (typeof item !== 'string') throw new Error('关注数据格式不正确。')
    return item
  }))] : [...current.follows]
  const scheduleValues = suppliedObjects(parsed, nested, 'schedules')
  const schedules = scheduleValues ? normalizeSchedules(scheduleValues) : current.schedules
  const participationValues = suppliedObjects(parsed, nested, 'participation')
  const participation = participationValues ? normalizeParticipationRecords(participationValues) : current.participation
  const settings = normalizeSettings(parsed.settings, current.settings)
  const format = hasNested && hasTopLevel ? '混合备份' : hasNested ? 'UNI 嵌套备份' : '当前工作台备份'

  return {
    data: {
      version: 1,
      exportedAt: text(parsed.exportedAt) || new Date().toISOString(),
      settings,
      follows,
      schedules,
      participation,
      projects,
      awards,
    },
    format,
    projectCount: projects.length,
    awardCount: awards.length,
  }
}
