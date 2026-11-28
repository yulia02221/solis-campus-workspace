import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type {
  AttendanceStatus,
  AwardRecord,
  Competition,
  CompetitionProject,
  CompetitionSchedules,
  ParticipationItem,
  ParticipationRecord,
  VerifiedSchedule,
  WorkspaceExport,
  WorkspaceSettings,
} from '../lib/types'
import { PersistentStore, isRecord } from '../lib/storage'
import { deadlineMillis } from '../lib/dates'
import { getSubmissionDeadline } from '../lib/competitions'
import { useCatalog } from '../hooks/useCatalog'
import { WorkspaceContext } from './WorkspaceContext'

const followsStore = new PersistentStore<string[]>('uni-competition-calendar-v1', [], (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string'))
const schedulesStore = new PersistentStore<CompetitionSchedules>('uni-competition-schedules-v1', {}, (value): value is CompetitionSchedules => isRecord(value))
const participationStore = new PersistentStore<Record<string, ParticipationRecord>>('uni-competition-participation-v1', {}, (value): value is Record<string, ParticipationRecord> => isRecord(value))
const projectsStore = new PersistentStore<CompetitionProject[]>('uni-competition-projects-v1', [], (value): value is CompetitionProject[] => Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.title === 'string' && Array.isArray(item.milestones) && Array.isArray(item.messages)))
const awardsStore = new PersistentStore<AwardRecord[]>('uni-competition-awards-v1', [], (value): value is AwardRecord[] => Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.projectId === 'string'))
const settingsStore = new PersistentStore<WorkspaceSettings>('uni-settings', { competitionContext: false, reduceMotion: false, theme: 'light' }, (value): value is WorkspaceSettings => isRecord(value) && typeof value.competitionContext === 'boolean')

function useStore<T>(store: PersistentStore<T>) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

const answerableStatuses: AttendanceStatus[] = ['pending', 'attended', 'absent']
const maxTimerDelay = 2_147_483_647

function effectiveSubmissionDeadline(id: string, record: ParticipationRecord, competition: Competition | undefined, schedules: CompetitionSchedules) {
  if (!competition) return ''
  const resolvedDeadline = getSubmissionDeadline(competition, schedules)
  return schedules[id] ? resolvedDeadline : resolvedDeadline || record.catalogDeadline
}

function attendanceStatus(deadline: string, record: ParticipationRecord, now: number): AttendanceStatus {
  const dueAt = deadlineMillis(deadline, now)
  if (!deadline) return 'missing'
  if (now < dueAt) return 'upcoming'
  if (record.response?.deadline === deadline) return record.response.attended ? 'attended' : 'absent'
  return 'pending'
}

export type WorkspaceValue = {
  competitions: Competition[]
  catalogJob: ReturnType<typeof useCatalog>['job']
  serviceOnline: boolean | null
  catalogLoading: boolean
  refreshCatalog: ReturnType<typeof useCatalog>['refresh']
  startMonitor: ReturnType<typeof useCatalog>['startRefresh']
  checkOne: ReturnType<typeof useCatalog>['checkOne']
  follows: string[]
  schedules: CompetitionSchedules
  projects: CompetitionProject[]
  awards: AwardRecord[]
  settings: WorkspaceSettings
  registered: ParticipationItem[]
  pending: ParticipationItem[]
  prompt: { id: string; deadline: string } | null
  notice: string
  now: number
  toggleFollow: (id: string) => void
  toggleRegistration: (competition: Competition) => void
  saveSchedule: (id: string, schedule: VerifiedSchedule) => void
  requestPrompt: (id: string) => void
  closePrompt: () => void
  answerPrompt: (attended: boolean) => void
  addProject: (project: CompetitionProject) => void
  updateProject: (id: string, update: (project: CompetitionProject) => CompetitionProject) => void
  addAward: (record: AwardRecord) => void
  updateAward: (id: string, patch: Partial<AwardRecord>) => void
  removeAward: (id: string) => void
  updateSettings: (patch: Partial<WorkspaceSettings>) => void
  exportData: () => string
  importData: (text: string) => void
  notify: (message: string) => void
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const catalog = useCatalog()
  const follows = useStore(followsStore)
  const schedules = useStore(schedulesStore)
  const participation = useStore(participationStore)
  const projects = useStore(projectsStore)
  const awards = useStore(awardsStore)
  const settings = useStore(settingsStore)
  const [prompt, setPrompt] = useState<{ id: string; deadline: string } | null>(null)
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(Date.now)
  const noticeTimer = useRef<number | undefined>(undefined)
  const refreshClock = useCallback(() => setNow(Date.now()), [])

  const notify = useCallback((message: string) => {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3600)
  }, [])

  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  const registered = useMemo<ParticipationItem[]>(() => Object.entries(participation).map(([id, record]) => {
    const competition = catalog.competitions.find((item) => item.id === id)
    const deadline = effectiveSubmissionDeadline(id, record, competition, schedules)
    const status = attendanceStatus(deadline, record, now)
    return { id, title: record.title, deadline, status, prompted: record.promptedFor === deadline }
  }), [participation, catalog.competitions, schedules, now])

  const pending = useMemo(() => registered.filter((item) => item.status === 'pending'), [registered])
  const currentPrompt = useMemo(() => {
    if (!prompt) return null
    const item = registered.find((candidate) => candidate.id === prompt.id)
    return item && item.deadline === prompt.deadline && answerableStatuses.includes(item.status) ? prompt : null
  }, [prompt, registered])

  const nextDeadline = useMemo(() => {
    let nearest: number | undefined
    for (const item of registered) {
      const dueAt = deadlineMillis(item.deadline, now)
      if (Number.isFinite(dueAt) && dueAt > now && (nearest === undefined || dueAt < nearest)) nearest = dueAt
    }
    return nearest
  }, [registered, now])

  useEffect(() => {
    if (nextDeadline === undefined) return
    const timer = window.setTimeout(refreshClock, Math.min(nextDeadline - now, maxTimerDelay))
    return () => window.clearTimeout(timer)
  }, [nextDeadline, now, refreshClock])

  useEffect(() => {
    const onFocus = () => refreshClock()
    const onVisibility = () => refreshClock()
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith('uni-competition-')) refreshClock()
    }
    const onStore = (event: Event) => {
      if (event.type.startsWith('uni-store:uni-competition-')) refreshClock()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('storage', onStorage)
    window.addEventListener('uni-store:uni-competition-calendar-v1', onStore)
    window.addEventListener('uni-store:uni-competition-schedules-v1', onStore)
    window.addEventListener('uni-store:uni-competition-participation-v1', onStore)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('uni-store:uni-competition-calendar-v1', onStore)
      window.removeEventListener('uni-store:uni-competition-schedules-v1', onStore)
      window.removeEventListener('uni-store:uni-competition-participation-v1', onStore)
    }
  }, [refreshClock])

  const requestPrompt = useCallback((id: string) => {
    const record = participationStore.getSnapshot()[id]
    const competition = catalog.competitions.find((item) => item.id === id)
    if (!record || !competition) return
    const deadline = effectiveSubmissionDeadline(id, record, competition, schedulesStore.getSnapshot())
    const currentNow = Date.now()
    if (!answerableStatuses.includes(attendanceStatus(deadline, record, currentNow))) return
    setNow(currentNow)
    participationStore.set((current) => current[id]?.promptedFor === deadline ? current : { ...current, [id]: { ...current[id], promptedFor: deadline } })
    setPrompt({ id, deadline })
  }, [catalog.competitions])

  useEffect(() => {
    if (currentPrompt) return
    const active = document.activeElement
    if (document.hidden || !document.hasFocus() || document.querySelector('[data-overlay-open="true"]')) return
    if (active instanceof HTMLElement && (active.matches('input, textarea, select, [contenteditable="true"]') || active.closest('[role="menu"], [role="dialog"]'))) return
    const next = pending.find((item) => !item.prompted)
    if (!next) return
    const timer = window.setTimeout(() => {
      const active = document.activeElement
      if (document.hidden || !document.hasFocus() || document.querySelector('[data-overlay-open="true"]')) return
      if (active instanceof HTMLElement && (active.matches('input, textarea, select, [contenteditable="true"]') || active.closest('[role="menu"], [role="dialog"]'))) return
      requestPrompt(next.id)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [pending, currentPrompt, requestPrompt])

  const toggleFollow = useCallback((id: string) => {
    followsStore.set((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }, [])

  const toggleRegistration = useCallback((competition: Competition) => {
    participationStore.set((current) => {
      const next = { ...current }
      if (next[competition.id]) delete next[competition.id]
      else next[competition.id] = { title: competition.shortTitle, catalogDeadline: getSubmissionDeadline(competition, schedules) }
      return next
    })
    notify(participation[competition.id] ? '已撤销报名记录，关注关系保持不变。' : '已标记报名；实际参赛请在作品截止后确认。')
  }, [schedules, participation, notify])

  const saveSchedule = useCallback((id: string, schedule: VerifiedSchedule) => {
    schedulesStore.set((current) => {
      const previous = current[id]
      const history = previous ? [{ dates: previous.dates, source: previous.source, confirmedAt: previous.confirmedAt, submissionTime: previous.submissionTime }, ...previous.history].slice(0, 12) : []
      return { ...current, [id]: { ...schedule, history } }
    })
    notify('已保存核实赛程；参赛确认将按新的作品截止重新计算。')
  }, [notify])

  const answerPrompt = useCallback((attended: boolean) => {
    if (!prompt) return
    const currentNow = Date.now()
    const record = participationStore.getSnapshot()[prompt.id]
    const competition = catalog.competitions.find((item) => item.id === prompt.id)
    const currentDeadline = record && competition ? effectiveSubmissionDeadline(prompt.id, record, competition, schedulesStore.getSnapshot()) : ''
    const dueAt = deadlineMillis(prompt.deadline, currentNow)
    if (!record || currentDeadline !== prompt.deadline || !Number.isFinite(dueAt) || currentNow < dueAt) {
      setPrompt(null)
      if (record && currentDeadline !== prompt.deadline) notify('赛程已变化，请按最新作品截止重新确认。')
      return
    }
    participationStore.set((current) => current[prompt.id] ? { ...current, [prompt.id]: { ...current[prompt.id], response: { deadline: prompt.deadline, attended } } } : current)
    setPrompt(null)
    setNow(currentNow)
    notify(attended ? '已确认参加，记录已保存。' : '已记录未参加，仍保留完整参赛复盘。')
  }, [prompt, catalog.competitions, notify])

  const addProject = useCallback((project: CompetitionProject) => {
    projectsStore.set((current) => [project, ...current])
    notify('项目档案已创建。')
  }, [notify])

  const updateProject = useCallback((id: string, update: (project: CompetitionProject) => CompetitionProject) => {
    projectsStore.set((current) => current.map((project) => project.id === id ? { ...update(project), updatedAt: new Date().toISOString() } : project))
  }, [])

  const addAward = useCallback((record: AwardRecord) => {
    awardsStore.set((current) => [record, ...current])
    notify('复盘已保存到成长档案。')
  }, [notify])

  const updateAward = useCallback((id: string, patch: Partial<AwardRecord>) => {
    awardsStore.set((current) => current.map((record) => record.id === id ? { ...record, ...patch, updatedAt: new Date().toISOString() } : record))
  }, [])

  const removeAward = useCallback((id: string) => {
    awardsStore.set((current) => current.filter((record) => record.id !== id))
  }, [])

  const updateSettings = useCallback((patch: Partial<WorkspaceSettings>) => {
    settingsStore.set((current) => ({ ...current, ...patch }))
  }, [])

  const exportData = useCallback(() => JSON.stringify({
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    follows,
    schedules,
    participation,
    projects,
    awards,
  } satisfies WorkspaceExport, null, 2), [settings, follows, schedules, participation, projects, awards])

  const importData = useCallback((text: string) => {
    const data: unknown = JSON.parse(text)
    if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.follows) || !isRecord(data.schedules) || !isRecord(data.participation) || !Array.isArray(data.projects) || !Array.isArray(data.awards)) {
      throw new Error('文件不是有效的 UNI 工作台备份。')
    }
    if (!data.projects.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.title === 'string' && Array.isArray(item.milestones) && Array.isArray(item.messages))) throw new Error('项目数据不完整。')
    if (!data.awards.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.projectId === 'string')) throw new Error('复盘数据不完整。')
    followsStore.set(data.follows as string[])
    schedulesStore.set(data.schedules as CompetitionSchedules)
    participationStore.set(data.participation as Record<string, ParticipationRecord>)
    projectsStore.set(data.projects as CompetitionProject[])
    awardsStore.set(data.awards as AwardRecord[])
    if (isRecord(data.settings)) {
      settingsStore.set({
        competitionContext: data.settings.competitionContext === true,
        reduceMotion: data.settings.reduceMotion === true,
        theme: data.settings.theme === 'dark' || data.settings.theme === 'light' ? data.settings.theme : 'system',
      })
    }
    notify('工作台数据已恢复。')
  }, [notify])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const applyTheme = () => {
      const dark = settings.theme === 'dark' || (settings.theme === 'system' && media.matches)
      document.documentElement.dataset.theme = dark ? 'dark' : 'light'
      document.documentElement.dataset.motion = settings.reduceMotion ? 'reduced' : 'full'
    }
    applyTheme()
    media.addEventListener('change', applyTheme)
    return () => media.removeEventListener('change', applyTheme)
  }, [settings.theme, settings.reduceMotion])

  const value = useMemo<WorkspaceValue>(() => ({
    competitions: catalog.competitions,
    catalogJob: catalog.job,
    serviceOnline: catalog.serviceOnline,
    catalogLoading: catalog.loading,
    refreshCatalog: catalog.refresh,
    startMonitor: catalog.startRefresh,
    checkOne: catalog.checkOne,
    follows,
    schedules,
    projects,
    awards,
    settings,
    registered,
    pending,
    prompt: currentPrompt,
    notice,
    now,
    toggleFollow,
    toggleRegistration,
    saveSchedule,
    requestPrompt,
    closePrompt: () => setPrompt(null),
    answerPrompt,
    addProject,
    updateProject,
    addAward,
    updateAward,
    removeAward,
    updateSettings,
    exportData,
    importData,
    notify,
  }), [catalog, follows, schedules, projects, awards, settings, registered, pending, currentPrompt, notice, now, toggleFollow, toggleRegistration, saveSchedule, requestPrompt, answerPrompt, addProject, updateProject, addAward, updateAward, removeAward, updateSettings, exportData, importData, notify])

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}
