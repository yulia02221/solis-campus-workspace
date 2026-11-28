export type MonitorStatus = 'unchecked' | 'checking' | 'online' | 'changed' | 'unreachable' | 'no-url'

export type RegistrationWindow = {
  id: string
  label: string
  start?: string
  end: string
}

export type OfficialRegistration = {
  edition: string
  source: { label: string; url: string }
  windows?: RegistrationWindow[]
  competitionStart?: string
  submissionEnd?: string
  status?: '按学校通知' | '按赛区通知' | '本届已结束'
  note?: string
}

export type MonitorHistoryEntry = {
  checkedAt: string
  status: MonitorStatus
  httpStatus?: number | null
  changed: boolean
  message: string
  durationMs?: number
}

export type MonitorJob = {
  running: boolean
  total: number
  completed: number
  currentIds: string[]
  startedAt: string | null
  finishedAt: string | null
  error: string | null
}

export type Competition = {
  id: string
  sourceIndex: number
  title: string
  shortTitle: string
  category: string
  level: string
  organizer: string
  description: string
  registrationStart: string
  registrationEnd: string
  competitionStart: string
  competitionTime?: string
  submissionEnd: string
  submissionTime?: string
  location: string
  officialUrl: string
  sourceLabel: string
  updatedAt: string
  monitor: string
  monitorStatus: MonitorStatus
  lastChecked: string | null
  changedAt: string | null
  httpStatus: number | null
  finalUrl: string | null
  monitorError: string | null
  checkCount: number
  monitorHistory: MonitorHistoryEntry[]
  tags: string[]
  officialRegistration?: OfficialRegistration
}

export type CalendarNodeType = 'registration-start' | 'registration-end' | 'competition-start' | 'submission-end'
export type CalendarNodeOrigin = 'official' | 'personal' | 'catalog'

export type CalendarNode = {
  id: string
  competitionId: string
  type: CalendarNodeType
  date: string
  time?: string
  track?: string
  source?: string
  origin?: CalendarNodeOrigin
  edition?: string
  windowId?: string
}

export type ScheduleDateKey = 'registrationStart' | 'registrationEnd' | 'submissionEnd' | 'competitionStart'

export type VerifiedSchedule = {
  dates: Record<ScheduleDateKey, string>
  submissionTime?: string
  source: string
  confirmedAt: string
}

export type ScheduleRecord = VerifiedSchedule & { history: VerifiedSchedule[] }
export type CompetitionSchedules = Record<string, ScheduleRecord>

export type AttendanceStatus = 'missing' | 'upcoming' | 'pending' | 'attended' | 'absent'

export type ParticipationRecord = {
  title: string
  catalogDeadline: string
  promptedFor?: string
  response?: { deadline: string; attended: boolean }
}

export type ParticipationItem = {
  id: string
  title: string
  deadline: string
  status: AttendanceStatus
  prompted: boolean
}

export type ChatSource = 'S1' | 'S2' | 'S3' | 'S4'
export type ChatReference = { label: string; target?: string }

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  model?: string
  sources?: ChatSource[]
  references?: ChatReference[]
  legacy?: boolean
}

export type ProjectLink = { id: string; label: string; url: string }
export type ProjectFile = { id: string; name: string; kind: string; size?: number }
export type ProjectMilestone = { id: string; title: string; done: boolean }

export type CompetitionProject = {
  id: string
  competitionId: string
  title: string
  summary: string
  stage: string
  role: string
  updatedAt: string
  createdAt: string
  links: ProjectLink[]
  files: ProjectFile[]
  milestones: ProjectMilestone[]
  messages: ChatMessage[]
  skills?: string[]
  skillDraft?: string
}

export type AwardType = '参赛复盘' | '具体奖项' | '待核对'

export type AwardRecord = {
  id: string
  projectId: string
  competitionId: string
  competition: string
  projectTitle: string
  type: AwardType
  award: string
  date: string
  reflection: string
  evidence: string[]
  strengths: string[]
  improvements: string[]
  resume: string
  createdAt: string
  updatedAt: string
}

export type WorkspaceSettings = {
  competitionContext: boolean
  reduceMotion: boolean
  theme: 'light' | 'dark' | 'system'
}

export type CatalogResponse = {
  total: number
  withOfficialUrl: number
  generatedAt: string
  competitions: Competition[]
  job: MonitorJob
}

export type WorkspaceExport = {
  version: 1
  exportedAt: string
  settings: WorkspaceSettings
  follows: string[]
  schedules: CompetitionSchedules
  participation: Record<string, ParticipationRecord>
  projects: CompetitionProject[]
  awards: AwardRecord[]
}
