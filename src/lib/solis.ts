export interface SolisProfile {
  name?: string
  major?: string
  grade?: string
  goal?: string
}

export interface ModelConfig {
  provider: 'local' | 'compatible'
  endpoint: string
  model: string
  hasKey: boolean
  local: boolean
}

export interface AgentStatus {
  config: ModelConfig
  engine: string
  installed: boolean
  live_search: boolean
  inspector: boolean
}

export interface Chat {
  id: string
  owner: string
  project_id: string
  title: string
  pinned: number
  created: number
  updated: number
}

export interface Project {
  id: string
  owner: string
  name: string
  created: number
}

export interface CareerApplication {
  id: string
  company: string
  position: string
  stage: string
  follow_up: string
  url: string
}

export interface CareerInterview {
  id: string
  application_id: string
  round: string
  starts_at: string
  location: string
  notes: string
}

export interface CareerRecords {
  applications: CareerApplication[]
  interviews: CareerInterview[]
}

export interface Memory {
  id: number
  text: string
  created: number
}

export interface Task {
  id: number
  owner: string
  chat: string
  run: string | null
  domain: 'study' | 'contest' | 'career'
  title: string
  project_key: string
  event_id: string
  due_at: string
  remind_at: string
  done: boolean
  dismissed: boolean
  created: number
}

export interface Workspace {
  profile: SolisProfile
  model: ModelConfig
  memoryEnabled: boolean
  chats: Chat[]
  projects: Project[]
  memories: Memory[]
  tasks: Task[]
}

export interface Message {
  id: string
  owner: string
  chat: string
  role: 'user' | 'assistant'
  content: string
  run_id: string | null
  created: number
}

export interface FileVersion {
  id: number
  name: string
  content: string
  mime: string
  previous: number | null
  baseline: boolean
  created: number
}

export interface Source {
  id: number
  kind: 'upload' | 'link' | 'official'
  name: string
  url: string | null
  excerpt: string
  consulted: number
  created: number
}

export interface ChatPanel {
  chat: Chat
  messages: Message[]
  versions: FileVersion[]
  sources: Source[]
  tasks: Task[]
}

export interface RunStep {
  id: number
  run: string
  item: string
  kind: string
  label: string
  state: 'active' | 'done' | 'error'
  started: number
  ended: number | null
}

export interface RunFile {
  id: number
  name: string
  mime: string
  size: number
}

export interface Run {
  id: string
  prompt: string
  status: 'running' | 'stopping' | 'completed' | 'partial' | 'failed' | 'cancelled'
  reply: string
  error: string
  steps: RunStep[]
  events: Array<{ id: number; item: string; kind: string; label: string; state: RunStep['state'] }>
  files: RunFile[]
  tasks: Task[]
  created: number
  finished: number | null
}

export interface VersionDetail extends Omit<FileVersion, 'previous'> {
  previous: FileVersion | null
  diff: string
}

export function isTextVersion(version: Pick<FileVersion, 'mime'>) {
  const mime = version.mime.toLowerCase()
  return mime.startsWith('text/') || ['json', 'csv', 'markdown', 'calendar'].some((type) => mime.includes(type))
}

export async function getVersionHistory(id: number): Promise<VersionDetail[]> {
  const versions: VersionDetail[] = []
  const visited = new Set<number>()
  let nextId: number | null = id

  while (nextId !== null) {
    if (visited.has(nextId)) throw new Error('版本链包含重复记录，无法加载完整历史。')
    visited.add(nextId)
    const detail: VersionDetail = await api<VersionDetail>(`/api/versions/${nextId}`)
    versions.push(detail)
    nextId = detail.previous?.id ?? null
  }

  return versions
}

export interface OfficialDeadline {
  id: number
  event: string
  kind: string
  edition: string
  label: string
  scope: string
  day: string
  instant: string | null
  open: string | null
  openInstant: string | null
  url: string
  evidence: string
  confirmed: boolean
  status: 'confirmed' | 'stale'
  verified: string | null
  previous: number | null
  sourceHealth: string
}

export interface CompetitionEvent {
  id: string
  name: string
  title: string
  category: string
  group: string
  url: string
  registrationStart: string | null
  registrationEnd: string | null
  submissionEnd: string | null
  verified: boolean
  source: string | null
  deadlines: OfficialDeadline[]
  previousDeadlines: OfficialDeadline[]
}

export interface CompetitionData {
  events: CompetitionEvent[]
  today: string
  account: { name: string } | null
  saved: string[]
  planned: Array<{ event: string; date: string; time: string; label: string }>
  port: number
  catalogTotal: number
  deadlineCount: number
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = options.method || 'GET'
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: { ...(method !== 'GET' ? { 'X-Solis-Request': '1' } : {}), ...options.headers },
  })
  if (!response.ok) {
    let message = `请求失败（${response.status}）`
    try { message = (await response.json()).error || message } catch { /* Keep the HTTP status fallback. */ }
    throw new ApiError(response.status, message)
  }
  return response.json() as Promise<T>
}

export function fileUrl(id: number) { return `/api/files/${id}?download=1` }
export function readFileBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '')
    reader.onerror = () => reject(new Error('附件读取失败。'))
    reader.readAsDataURL(file)
  })
}
export function calendarUrl(id: number) { return `/api/tasks/${id}/calendar` }
