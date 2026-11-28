import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  AlertCircle,
  Archive,
  Bot,
  CalendarDays,
  CalendarPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Crown,
  Download,
  FileCheck2,
  FileText,
  Flag,
  FolderOpen,
  LayoutGrid,
  LoaderCircle,
  LockKeyhole,
  LogIn,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Upload,
  UserRoundSearch,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import { api } from '../../lib/solis'
import { SolisDialog } from './SolisDialog'
import '../../styles/fieldwork.css'

type Stage = 'todo' | 'active' | 'done'
type Surface = 'plaza' | 'room' | 'archive'
type RoomTab = 'board' | 'chat' | 'files' | 'agent'
type AgentIntent = 'ask' | 'summary' | 'delivery'
type DialogKind = 'team' | 'seeker' | 'file' | 'proof' | null

interface TeamMember {
  account: string
  name: string
  role: string
  created?: number
}

interface TeamTask {
  id: number
  team: string
  text: string
  stage: Stage
  creator: string
  created: number
  updated: number
}

interface TeamMessage {
  id: number
  team: string
  account: string
  author: string
  body: string
  created: number
}

interface TeamFile {
  id: number
  team?: string
  name: string
  mime: string
  sha256: string
  author: string
  origin: string
  version: number
  final: number | boolean
  created: number
  size: number
  event?: string
  team_title?: string
}

interface Team {
  id: string
  event: string
  title: string
  description: string
  capacity: number
  leader: string
  created: number
  members: TeamMember[]
  tasks: TeamTask[]
  messages: TeamMessage[]
  files: TeamFile[]
}

interface Seeker {
  owner: string
  event: string
  title: string
  roles: string
  availability: string
  note: string
  status: string
  name: string
  created: number
}

interface Invitation {
  id: string
  team: string
  invitee: string
  inviter: string
  status: string
  created: number
  responded: number | null
  team_title: string
  event: string
  inviter_name: string
}

interface Plan {
  event: string
  date: string
  time: string
  label: string
  owner?: string
  created?: number
}

interface FieldworkState {
  teams: Team[]
  seekers: Seeker[]
  invitations: Invitation[]
  planned: Plan[]
  revision: number
}

interface ArchiveTeam {
  id: string
  event: string
  title: string
  description?: string
  capacity?: number
  leader?: string
  created: number
}

interface Proof {
  id: number
  event: string
  team: string | null
  title: string
  contribution: string
  name: string
  mime: string
  created: number
}

interface ArchiveData {
  teams: ArchiveTeam[]
  files: TeamFile[]
  proofs: Proof[]
}

interface AgentSuggestion {
  id: string
  text: string
  status: string
}

interface AgentThread {
  id: string
  team: string
  account: string
  title: string
  created: number
}

interface AgentRun {
  id: string
  team: string
  thread: string
  account: string
  token: string
  prompt: string
  intent: AgentIntent
  input_file: number | null
  status: 'queued' | 'running' | 'ready' | 'failed' | 'applied'
  result: string
  suggestions: AgentSuggestion[] | string | null
  error: string
  created: number
  finished: number | null
  applied_by: string | null
  archive_file: number | null
}

interface AgentData {
  threads: AgentThread[]
  runs: AgentRun[]
}

const stageOptions: Array<{ value: Stage; label: string }> = [
  { value: 'todo', label: '待办' },
  { value: 'active', label: '进行中' },
  { value: 'done', label: '已完成' },
]

const roomTabs: Array<{ value: RoomTab; label: string; icon: LucideIcon }> = [
  { value: 'board', label: '看板', icon: LayoutGrid },
  { value: 'chat', label: '聊天', icon: MessageSquare },
  { value: 'files', label: '文件', icon: FolderOpen },
  { value: 'agent', label: '项目 Agent', icon: Bot },
]

const intentOptions: Array<{ value: AgentIntent; label: string; icon: LucideIcon; hint: string }> = [
  { value: 'ask', label: '提问', icon: MessageSquare, hint: '基于当前房间数据回答' },
  { value: 'summary', label: '摘要', icon: FileText, hint: '汇总任务与最终产物' },
  { value: 'delivery', label: '交付检查', icon: FileCheck2, hint: '对照所选文件检查要求' },
]

function errorMessage(reason: unknown) {
  return reason instanceof Error ? reason.message : '操作失败，请稍后重试。'
}

function statusOf(reason: unknown) {
  return typeof reason === 'object' && reason !== null && 'status' in reason ? Number((reason as { status: unknown }).status) : 0
}

function requestToken() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10240 ? 1 : 0)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function formatTime(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return '时间待定'
  const date = new Date(typeof value === 'number' ? value * 1000 : value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
}

function suggestionsOf(run: AgentRun): AgentSuggestion[] {
  if (Array.isArray(run.suggestions)) return run.suggestions
  if (typeof run.suggestions === 'string') {
    try {
      const parsed: unknown = JSON.parse(run.suggestions)
      return Array.isArray(parsed) ? parsed as AgentSuggestion[] : []
    } catch {
      return []
    }
  }
  return []
}

function normalizedRun(run: AgentRun): AgentRun {
  return { ...run, suggestions: suggestionsOf(run) }
}

function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || '').split(',').pop() || '')
    reader.onerror = () => reject(new Error('文件读取失败，请重新选择。'))
    reader.readAsDataURL(file)
  })
}

function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' }) {
  return <span className={`fw-badge is-${tone}`}>{children}</span>
}

function Notice({ children, tone = 'error' }: { children: ReactNode; tone?: 'error' | 'success' | 'info' }) {
  return <div className={`fw-notice is-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{tone === 'error' ? <AlertCircle size={16} /> : tone === 'success' ? <CheckCircle2 size={16} /> : <LockKeyhole size={16} />}<div>{children}</div></div>
}

function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="fw-empty"><Icon size={23} aria-hidden="true" /><h3>{title}</h3><p>{children}</p>{action}</div>
}

function LoadingState({ label }: { label: string }) {
  return <div className="fw-loading" role="status"><LoaderCircle size={17} className="fw-spin" aria-hidden="true" />{label}</div>
}

function agentStatus(run: AgentRun) {
  if (run.status === 'queued') return <Badge tone="neutral"><Clock3 size={12} />排队中</Badge>
  if (run.status === 'running') return <Badge tone="info"><LoaderCircle size={12} className="fw-spin" />运行中</Badge>
  if (run.status === 'failed') return <Badge tone="danger">失败</Badge>
  if (run.status === 'applied') return <Badge tone="success">已采纳</Badge>
  return <Badge tone="success">已完成</Badge>
}

export function FieldworkWorkspace({ account, onRequireAuth, planRevision }: { account: { name: string } | null; onRequireAuth: () => void; planRevision: string }) {
  const [surface, setSurface] = useState<Surface>('plaza')
  const [data, setData] = useState<FieldworkState | null>(null)
  const [loading, setLoading] = useState(true)
  const [plazaError, setPlazaError] = useState('')
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [roomTab, setRoomTab] = useState<RoomTab>('board')
  const [room, setRoom] = useState<Team | null>(null)
  const [roomLoading, setRoomLoading] = useState(false)
  const [roomError, setRoomError] = useState('')
  const [taskError, setTaskError] = useState('')
  const [chatError, setChatError] = useState('')
  const [fileError, setFileError] = useState('')
  const [agentError, setAgentError] = useState('')
  const [taskText, setTaskText] = useState('')
  const [taskStage, setTaskStage] = useState<Stage>('todo')
  const [messageText, setMessageText] = useState('')
  const [agents, setAgents] = useState<AgentData | null>(null)
  const [agentsLoading, setAgentsLoading] = useState(false)
  const [agentThreadId, setAgentThreadId] = useState('')
  const [threadTitle, setThreadTitle] = useState('')
  const [agentIntent, setAgentIntent] = useState<AgentIntent>('ask')
  const [agentPrompt, setAgentPrompt] = useState('')
  const [deliveryFileId, setDeliveryFileId] = useState('')
  const [archive, setArchive] = useState<ArchiveData | null>(null)
  const [archiveLoading, setArchiveLoading] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [dialog, setDialog] = useState<DialogKind>(null)
  const [dialogError, setDialogError] = useState('')
  const [teamForm, setTeamForm] = useState({ event: '', title: '', capacity: '4', description: '' })
  const [seekerForm, setSeekerForm] = useState({ event: '', title: '', roles: '', availability: '', note: '' })
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [uploadFinal, setUploadFinal] = useState(false)
  const [proofForm, setProofForm] = useState({ title: '', contribution: '', team: '' })
  const [proofFile, setProofFile] = useState<File | null>(null)

  const teamTitleRef = useRef<HTMLInputElement>(null)
  const seekerTitleRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const proofTitleRef = useRef<HTMLInputElement>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef(true)
  const accountRef = useRef(account)
  const authHandlerRef = useRef(onRequireAuth)
  const authNotifiedRef = useRef(false)
  const surfaceRef = useRef<Surface>('plaza')
  const roomTabRef = useRef<RoomTab>('board')
  const selectedTeamIdRef = useRef('')
  const previousPlanRevisionRef = useRef(planRevision)
  const stateSeqRef = useRef(0)
  const roomSeqRef = useRef(0)
  const agentSeqRef = useRef(0)
  const archiveSeqRef = useRef(0)

  const accountName = account?.name || ''
  const signedIn = account !== null

  accountRef.current = account
  authHandlerRef.current = onRequireAuth
  surfaceRef.current = surface
  roomTabRef.current = roomTab
  selectedTeamIdRef.current = selectedTeamId

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stateSeqRef.current += 1
      roomSeqRef.current += 1
      agentSeqRef.current += 1
      archiveSeqRef.current += 1
    }
  }, [])

  const request = useCallback(async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
    try {
      return await api<T>(path, options)
    } catch (reason) {
      if (statusOf(reason) === 401 && !authNotifiedRef.current) {
        authNotifiedRef.current = true
        authHandlerRef.current()
      }
      throw reason
    }
  }, [])

  const perform = useCallback(async <T,>(key: string, task: () => Promise<T>, onError: (message: string) => void) => {
    if (!accountRef.current) {
      authHandlerRef.current()
      return undefined
    }
    setBusy(current => ({ ...current, [key]: true }))
    try {
      return await task()
    } catch (reason) {
      if (statusOf(reason) === 401 && !authNotifiedRef.current) {
        authNotifiedRef.current = true
        authHandlerRef.current()
      }
      onError(statusOf(reason) === 401 ? '登录状态已失效，请重新登录后重试。' : errorMessage(reason))
      return undefined
    } finally {
      if (mountedRef.current) {
        setBusy(current => {
          const next = { ...current }
          delete next[key]
          return next
        })
      }
    }
  }, [])

  const refreshState = useCallback(async (quiet = false) => {
    if (!accountRef.current) return
    const seq = ++stateSeqRef.current
    if (!quiet) setLoading(true)
    try {
      const next = await request<FieldworkState>('/api/fieldwork/state')
      if (mountedRef.current && seq === stateSeqRef.current) {
        setData(next)
        setPlazaError('')
      }
    } catch (reason) {
      if (mountedRef.current && seq === stateSeqRef.current) setPlazaError(statusOf(reason) === 401 ? '登录状态已失效，请重新登录。' : errorMessage(reason))
    } finally {
      if (mountedRef.current && seq === stateSeqRef.current) setLoading(false)
    }
  }, [request])

  useEffect(() => {
    stateSeqRef.current += 1
    roomSeqRef.current += 1
    agentSeqRef.current += 1
    archiveSeqRef.current += 1
    authNotifiedRef.current = false
    setData(null)
    setRoom(null)
    setAgents(null)
    setArchive(null)
    setSelectedTeamId('')
    selectedTeamIdRef.current = ''
    setSurface('plaza')
    surfaceRef.current = 'plaza'
    setRoomTab('board')
    roomTabRef.current = 'board'
    setDialog(null)
    setBusy({})
    setPlazaError('')
    if (!signedIn) {
      setLoading(false)
      return
    }
    void refreshState()
    return () => { stateSeqRef.current += 1 }
  }, [accountName, signedIn, refreshState])

  useEffect(() => {
    if (previousPlanRevisionRef.current === planRevision) return
    previousPlanRevisionRef.current = planRevision
    if (signedIn) void refreshState()
  }, [planRevision, signedIn, refreshState])

  const loadRoom = useCallback(async (teamId: string, quiet = false) => {
    const seq = ++roomSeqRef.current
    if (!quiet) {
      setRoomLoading(true)
      setRoomError('')
    }
    try {
      const response = await request<{ team: Team }>(`/api/fieldwork/teams/${encodeURIComponent(teamId)}`)
      if (mountedRef.current && seq === roomSeqRef.current && selectedTeamIdRef.current === teamId && surfaceRef.current === 'room') {
        setRoom(response.team)
        setRoomError('')
        setData(current => current ? { ...current, teams: current.teams.map(team => team.id === teamId ? response.team : team) } : current)
      }
    } catch (reason) {
      if (mountedRef.current && seq === roomSeqRef.current && selectedTeamIdRef.current === teamId && surfaceRef.current === 'room') {
        setRoomError(statusOf(reason) === 401 ? '登录状态已失效，请重新登录。' : errorMessage(reason))
      }
    } finally {
      if (mountedRef.current && seq === roomSeqRef.current) setRoomLoading(false)
    }
  }, [request])

  useEffect(() => {
    if (surface !== 'room' || !selectedTeamId || !signedIn) {
      roomSeqRef.current += 1
      return
    }
    setRoom(null)
    void loadRoom(selectedTeamId)
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadRoom(selectedTeamId, true)
    }, 6000)
    return () => {
      window.clearInterval(timer)
      roomSeqRef.current += 1
    }
  }, [surface, selectedTeamId, accountName, signedIn, loadRoom])

  const loadAgents = useCallback(async (teamId: string, quiet = false) => {
    const seq = ++agentSeqRef.current
    if (!quiet) {
      setAgentsLoading(true)
      setAgentError('')
    }
    try {
      const next = await request<AgentData>(`/api/fieldwork/teams/${encodeURIComponent(teamId)}/agents`)
      if (mountedRef.current && seq === agentSeqRef.current && selectedTeamIdRef.current === teamId && surfaceRef.current === 'room' && roomTabRef.current === 'agent') {
        setAgents({ threads: next.threads, runs: next.runs.map(normalizedRun) })
        setAgentThreadId(current => next.threads.some(thread => thread.id === current) ? current : next.threads[0]?.id || '')
        setAgentError('')
      }
    } catch (reason) {
      if (mountedRef.current && seq === agentSeqRef.current && !quiet) setAgentError(statusOf(reason) === 401 ? '登录状态已失效，请重新登录。' : errorMessage(reason))
    } finally {
      if (mountedRef.current && seq === agentSeqRef.current) setAgentsLoading(false)
    }
  }, [request])

  useEffect(() => {
    if (surface !== 'room' || roomTab !== 'agent' || !selectedTeamId || !signedIn) {
      agentSeqRef.current += 1
      setAgents(null)
      return
    }
    void loadAgents(selectedTeamId)
    return () => { agentSeqRef.current += 1 }
  }, [surface, roomTab, selectedTeamId, accountName, signedIn, loadAgents])

  const agentPending = Boolean(agents?.runs.some(run => run.status === 'queued' || run.status === 'running'))
  useEffect(() => {
    if (surface !== 'room' || roomTab !== 'agent' || !selectedTeamId || !agentPending) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadAgents(selectedTeamId, true)
    }, 2500)
    return () => window.clearInterval(timer)
  }, [surface, roomTab, selectedTeamId, agentPending, loadAgents])

  const loadArchive = useCallback(async () => {
    const seq = ++archiveSeqRef.current
    setArchiveLoading(true)
    setArchiveError('')
    try {
      const next = await request<ArchiveData>('/api/fieldwork/archive')
      if (mountedRef.current && seq === archiveSeqRef.current && surfaceRef.current === 'archive') setArchive(next)
    } catch (reason) {
      if (mountedRef.current && seq === archiveSeqRef.current) setArchiveError(statusOf(reason) === 401 ? '登录状态已失效，请重新登录。' : errorMessage(reason))
    } finally {
      if (mountedRef.current && seq === archiveSeqRef.current) setArchiveLoading(false)
    }
  }, [request])

  useEffect(() => {
    if (surface !== 'archive' || !signedIn) {
      archiveSeqRef.current += 1
      return
    }
    void loadArchive()
    return () => { archiveSeqRef.current += 1 }
  }, [surface, accountName, signedIn, loadArchive])

  const roomMessageCount = room?.messages.length || 0
  useEffect(() => {
    if (surface === 'room' && roomTab === 'chat' && chatEndRef.current) chatEndRef.current.scrollIntoView({ block: 'nearest' })
  }, [surface, roomTab, roomMessageCount])

  const planned = useMemo(() => data?.planned || [], [data?.planned])
  const teams = useMemo(() => data?.teams || [], [data?.teams])
  const plannedEvents = useMemo(() => new Set(planned.map(plan => plan.event)), [planned])
  const visibleSeekers = useMemo(() => (data?.seekers || []).filter(seeker => plannedEvents.has(seeker.event)), [data?.seekers, plannedEvents])
  const pendingInvitations = useMemo(() => (data?.invitations || []).filter(invitation => invitation.status === 'pending'), [data?.invitations])
  const eligiblePlans = useMemo(() => planned.filter(plan => !teams.some(team => team.event === plan.event)), [planned, teams])
  const selectedTeam = room?.id === selectedTeamId ? room : null
  const activeThreadId = agentThreadId || agents?.threads[0]?.id || ''
  const visibleRuns = agents?.runs.filter(run => run.thread === activeThreadId) || []
  const threadBusy = visibleRuns.some(run => run.status === 'queued' || run.status === 'running')

  const navigate = (next: Surface) => {
    if (!account) {
      onRequireAuth()
      return
    }
    surfaceRef.current = next
    setSurface(next)
    if (next === 'plaza') void refreshState(true)
  }

  const openTeam = (teamId: string) => {
    if (!account) {
      onRequireAuth()
      return
    }
    roomSeqRef.current += 1
    agentSeqRef.current += 1
    selectedTeamIdRef.current = teamId
    surfaceRef.current = 'room'
    roomTabRef.current = 'board'
    setSelectedTeamId(teamId)
    setSurface('room')
    setRoomTab('board')
    setRoom(null)
    setAgents(null)
    setAgentThreadId('')
    setTaskError('')
    setChatError('')
    setFileError('')
    setAgentError('')
  }

  const changeRoomTab = (next: RoomTab) => {
    roomTabRef.current = next
    setRoomTab(next)
  }

  const openTeamDialog = (event = eligiblePlans[0]?.event || '') => {
    if (!account) return onRequireAuth()
    if (!event && !eligiblePlans.length) return
    setTeamForm({ event, title: '', capacity: '4', description: '' })
    setDialogError('')
    setDialog('team')
  }

  const openSeekerDialog = (event: string) => {
    if (!account) return onRequireAuth()
    const existing = data?.seekers.find(seeker => seeker.event === event && seeker.name === account.name)
    setSeekerForm({
      event,
      title: existing?.title || '',
      roles: existing?.roles || '',
      availability: existing?.availability || '',
      note: existing?.note || '',
    })
    setDialogError('')
    setDialog('seeker')
  }

  const openFileDialog = () => {
    if (!account) return onRequireAuth()
    setUploadFile(null)
    setUploadFinal(false)
    setDialogError('')
    setDialog('file')
  }

  const openProofDialog = () => {
    if (!account) return onRequireAuth()
    setProofForm({ title: '', contribution: '', team: '' })
    setProofFile(null)
    setDialogError('')
    setDialog('proof')
  }

  const submitTeam = async (event: FormEvent) => {
    event.preventDefault()
    setDialogError('')
    await perform('create-team', async () => {
      const response = await request<{ team: Team }>('/api/fieldwork/teams', {
        method: 'POST',
        body: JSON.stringify({ event: teamForm.event, title: teamForm.title, capacity: Number(teamForm.capacity), description: teamForm.description }),
      })
      await refreshState(true)
      if (mountedRef.current) {
        setDialog(null)
        openTeam(response.team.id)
      }
    }, setDialogError)
  }

  const submitSeeker = async (event: FormEvent) => {
    event.preventDefault()
    setDialogError('')
    await perform('save-seeker', async () => {
      await request('/api/fieldwork/seekers', { method: 'POST', body: JSON.stringify(seekerForm) })
      await refreshState(true)
      if (mountedRef.current) setDialog(null)
    }, setDialogError)
  }

  const respondInvitation = async (invitation: Invitation, accept: boolean) => {
    setPlazaError('')
    await perform(`invitation:${invitation.id}:${accept ? 'accept' : 'decline'}`, async () => {
      await request(`/api/fieldwork/invitations/${encodeURIComponent(invitation.id)}/respond`, { method: 'POST', body: JSON.stringify({ accept }) })
      await refreshState(true)
    }, setPlazaError)
  }

  const inviteSeeker = async (team: Team, seeker: Seeker) => {
    setPlazaError('')
    await perform(`invite:${team.id}:${seeker.owner}`, async () => {
      await request('/api/fieldwork/invitations', { method: 'POST', body: JSON.stringify({ team: team.id, invitee: seeker.owner }) })
      await refreshState(true)
    }, setPlazaError)
  }

  const addTask = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedTeamId) return
    setTaskError('')
    await perform('create-task', async () => {
      const response = await request<{ task: TeamTask }>(`/api/fieldwork/teams/${encodeURIComponent(selectedTeamId)}/tasks`, {
        method: 'POST',
        body: JSON.stringify({ text: taskText, stage: taskStage }),
      })
      setRoom(current => current?.id === selectedTeamId ? { ...current, tasks: [...current.tasks, response.task] } : current)
      setTaskText('')
      setTaskStage('todo')
    }, setTaskError)
  }

  const moveTask = async (task: TeamTask, stage: Stage) => {
    if (!selectedTeamId || task.stage === stage) return
    const teamId = selectedTeamId
    const previous = task.stage
    setTaskError('')
    setRoom(current => current?.id === teamId ? { ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, stage } : item) } : current)
    await perform(`task:${task.id}`, async () => {
      await request(`/api/fieldwork/teams/${encodeURIComponent(teamId)}/tasks/${task.id}`, { method: 'POST', body: JSON.stringify({ stage }) })
    }, message => {
      setTaskError(message)
      if (mountedRef.current) setRoom(current => current?.id === teamId ? { ...current, tasks: current.tasks.map(item => item.id === task.id ? { ...item, stage: previous } : item) } : current)
    })
  }

  const postMessage = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedTeamId) return
    setChatError('')
    await perform('post-message', async () => {
      const response = await request<{ message: TeamMessage }>(`/api/fieldwork/teams/${encodeURIComponent(selectedTeamId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: messageText }),
      })
      setRoom(current => current?.id === selectedTeamId ? { ...current, messages: [...current.messages, response.message] } : current)
      setMessageText('')
    }, setChatError)
  }

  const selectUploadFile = (file: File | null) => {
    if (file && file.size > 10 * 1024 * 1024) {
      setUploadFile(null)
      setDialogError('文件超过 10 MiB，请选择更小的文件。')
      return
    }
    setUploadFile(file)
    setDialogError('')
  }

  const submitFile = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedTeamId || !uploadFile) {
      setDialogError('请选择要上传的文件。')
      return
    }
    setDialogError('')
    await perform('upload-file', async () => {
      const base64 = await readBase64(uploadFile)
      await request(`/api/fieldwork/teams/${encodeURIComponent(selectedTeamId)}/files`, {
        method: 'POST',
        body: JSON.stringify({ name: uploadFile.name, mime: uploadFile.type || 'application/octet-stream', base64, final: uploadFinal }),
      })
      if (mountedRef.current) setDialog(null)
      await loadRoom(selectedTeamId, true)
    }, setDialogError)
  }

  const markFinal = async (file: TeamFile) => {
    if (!selectedTeamId) return
    setFileError('')
    await perform(`file:${file.id}:final`, async () => {
      await request(`/api/fieldwork/files/${file.id}/final`, { method: 'POST' })
      await loadRoom(selectedTeamId, true)
    }, setFileError)
  }

  const createThread = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedTeamId) return
    setAgentError('')
    await perform('agent-thread', async () => {
      const response = await request<{ thread: AgentThread }>(`/api/fieldwork/teams/${encodeURIComponent(selectedTeamId)}/agents/threads`, {
        method: 'POST',
        body: JSON.stringify({ title: threadTitle }),
      })
      setAgents(current => current ? { ...current, threads: [...current.threads, response.thread] } : current)
      setAgentThreadId(response.thread.id)
      setThreadTitle('')
    }, setAgentError)
  }

  const runAgent = async (event: FormEvent) => {
    event.preventDefault()
    if (!selectedTeamId) return
    if (!agentPrompt.trim()) {
      setAgentError('请填写要交给项目 Agent 的问题或要求。')
      return
    }
    if (agentIntent === 'delivery' && !deliveryFileId) {
      setAgentError('交付检查必须选择当前房间的一份文件版本。')
      return
    }
    setAgentError('')
    await perform('agent-run', async () => {
      const response = await request<{ run: AgentRun; thread: AgentThread }>(`/api/fieldwork/teams/${encodeURIComponent(selectedTeamId)}/agents`, {
        method: 'POST',
        body: JSON.stringify({
          thread: activeThreadId,
          prompt: agentPrompt,
          intent: agentIntent,
          fileId: agentIntent === 'delivery' ? Number(deliveryFileId) : undefined,
          token: requestToken(),
        }),
      })
      const run = normalizedRun(response.run)
      setAgents(current => ({
        threads: current?.threads.some(thread => thread.id === response.thread.id) ? current.threads : [...(current?.threads || []), response.thread],
        runs: [run, ...(current?.runs || []).filter(item => item.id !== run.id)],
      }))
      setAgentThreadId(response.thread.id)
      setAgentPrompt('')
    }, setAgentError)
  }

  const applySuggestion = async (run: AgentRun, suggestion: AgentSuggestion) => {
    setAgentError('')
    await perform(`agent:${run.id}:apply:${suggestion.id}`, async () => {
      await request(`/api/fieldwork/agents/${encodeURIComponent(run.id)}/apply`, { method: 'POST', body: JSON.stringify({ suggestionId: suggestion.id }) })
      await Promise.all([loadAgents(run.team, true), loadRoom(run.team, true)])
    }, setAgentError)
  }

  const archiveRun = async (run: AgentRun) => {
    setAgentError('')
    await perform(`agent:${run.id}:archive`, async () => {
      await request(`/api/fieldwork/agents/${encodeURIComponent(run.id)}/archive`, { method: 'POST' })
      await Promise.all([loadAgents(run.team, true), loadRoom(run.team, true)])
    }, setAgentError)
  }

  const selectProofFile = (file: File | null) => {
    if (file && file.size > 4 * 1024 * 1024) {
      setProofFile(null)
      setDialogError('证明文件超过 4 MiB，请选择更小的文件。')
      return
    }
    setProofFile(file)
    setDialogError('')
  }

  const submitProof = async (event: FormEvent) => {
    event.preventDefault()
    if (!proofFile) {
      setDialogError('请选择证明或作品文件。')
      return
    }
    setDialogError('')
    await perform('upload-proof', async () => {
      const team = data?.teams.find(item => item.id === proofForm.team)
      const base64 = await readBase64(proofFile)
      await request('/api/fieldwork/proofs', {
        method: 'POST',
        body: JSON.stringify({
          title: proofForm.title,
          contribution: proofForm.contribution,
          team: proofForm.team || undefined,
          event: team?.event || '',
          name: proofFile.name,
          mime: proofFile.type || 'application/octet-stream',
          base64,
        }),
      })
      if (mountedRef.current) setDialog(null)
      await loadArchive()
    }, setDialogError)
  }

  if (!account) {
    return <section className="fw-workspace" aria-label="竞野 FIELDWORK 协作工作台">
      <header className="fw-heading"><div><span className="fw-eyebrow">FIELDWORK · 竞野协作</span><h1>把参赛计划变成共同交付</h1><p>找队、分工、聊天、文件版本与项目 Agent，都在同一个团队房间里。</p></div></header>
      <div className="fw-auth-gate"><LockKeyhole size={28} aria-hidden="true" /><h2>登录后进入协作工作台</h2><p>队伍、邀请和私密成果证明都与你的竞野账号绑定。</p><button className="solis-button is-primary" onClick={onRequireAuth}><LogIn size={15} />登录竞野</button></div>
    </section>
  }

  return <section className="fw-workspace" aria-label="竞野 FIELDWORK 协作工作台">
    <header className="fw-heading">
      <div><span className="fw-eyebrow">FIELDWORK · 竞野协作</span><h1>参赛，不再独自推进</h1><p>从公开找队到最终交付，保留真实的成员、任务、文件与个人贡献。</p></div>
      <div className="fw-heading-actions">
        <span className="fw-account"><i />{account.name}</span>
        <button className="solis-button is-secondary is-small" onClick={() => void refreshState(true)} disabled={loading}><RefreshCw size={14} className={loading ? 'fw-spin' : ''} />刷新</button>
        <button className="solis-button is-primary is-small" onClick={() => openTeamDialog()} disabled={!eligiblePlans.length}><Plus size={14} />创建队伍</button>
      </div>
    </header>

    <div className="fw-overview" aria-label="协作概览">
      <div><strong>{teams.length}</strong><span>我的队伍</span></div>
      <div><strong>{pendingInvitations.length}</strong><span>待处理邀请</span></div>
      <div><strong>{planned.length}</strong><span>参赛计划</span></div>
    </div>

    <div className="fw-surface-tabs" role="tablist" aria-label="协作视图">
      <button type="button" role="tab" id="fw-tab-plaza" aria-controls="fw-panel-plaza" aria-selected={surface === 'plaza'} className={surface === 'plaza' ? 'is-active' : ''} onClick={() => navigate('plaza')}><Users size={15} />队伍广场</button>
      <button type="button" role="tab" id="fw-tab-room" aria-controls="fw-panel-room" aria-selected={surface === 'room'} className={surface === 'room' ? 'is-active' : ''} onClick={() => navigate('room')}><LayoutGrid size={15} />团队房间{teams.length > 0 && <span>{teams.length}</span>}</button>
      <button type="button" role="tab" id="fw-tab-archive" aria-controls="fw-panel-archive" aria-selected={surface === 'archive'} className={surface === 'archive' ? 'is-active' : ''} onClick={() => navigate('archive')}><Archive size={15} />成果档案</button>
    </div>

    {surface === 'plaza' && <div id="fw-panel-plaza" role="tabpanel" aria-labelledby="fw-tab-plaza" className="fw-surface">
      {plazaError && <Notice>{plazaError}</Notice>}
      {loading && !data ? <LoadingState label="正在读取队伍与邀请…" /> : !data ? <EmptyState icon={AlertCircle} title="协作数据暂时不可用" action={<button className="solis-button is-secondary is-small" onClick={() => void refreshState()}>重新加载</button>}>请检查登录状态或稍后重试。</EmptyState> : <>
        {pendingInvitations.length > 0 && <section className="fw-panel fw-invitations" aria-labelledby="fw-invitations-title">
          <header className="fw-panel-header"><div><Mail size={17} /><h2 id="fw-invitations-title">待处理邀请</h2></div><Badge tone="info">{pendingInvitations.length} 条</Badge></header>
          <div className="fw-invitation-list">{pendingInvitations.map(invitation => <article className="fw-invitation" key={invitation.id}>
            <div className="fw-invitation-main"><strong>{invitation.team_title}</strong><p>{invitation.inviter_name} 邀请你加入 · {invitation.event}</p><small>{formatTime(invitation.created)}</small></div>
            <div className="fw-row-actions"><button className="solis-button is-ghost is-small" disabled={Boolean(busy[`invitation:${invitation.id}:decline`] || busy[`invitation:${invitation.id}:accept`])} onClick={() => void respondInvitation(invitation, false)}>{busy[`invitation:${invitation.id}:decline`] ? <LoaderCircle size={14} className="fw-spin" /> : <X size={14} />}婉拒</button><button className="solis-button is-primary is-small" disabled={Boolean(busy[`invitation:${invitation.id}:accept`] || busy[`invitation:${invitation.id}:decline`])} onClick={() => void respondInvitation(invitation, true)}>{busy[`invitation:${invitation.id}:accept`] ? <LoaderCircle size={14} className="fw-spin" /> : <Check size={14} />}接受邀请</button></div>
          </article>)}</div>
          <p className="fw-footnote">接受时会再次校验赛事与容量；若最后一个席位已被占用，会明确提示队伍已满。</p>
        </section>}

        <div className="fw-plaza-grid">
          <section className="fw-panel" aria-labelledby="fw-teams-title">
            <header className="fw-panel-header"><div><Users size={17} /><h2 id="fw-teams-title">我的队伍</h2></div><span>{teams.length} 支</span></header>
            {teams.length ? <div className="fw-team-list">{teams.map(team => {
              const count = team.members.length
              const remaining = Math.max(0, team.capacity - count)
              const leader = team.members.some(member => member.name === account.name && member.role === 'leader')
              const matches = visibleSeekers.filter(seeker => seeker.event === team.event && seeker.name !== account.name)
              return <article className="fw-team-row" key={team.id}>
                <div className="fw-team-row-main">
                  <div className="fw-team-title-line"><h3>{team.title}</h3>{remaining === 0 ? <Badge tone="danger">已满</Badge> : remaining === 1 ? <Badge tone="warning">仅剩 1 席</Badge> : leader ? <Badge tone="info"><Crown size={12} />队长</Badge> : null}</div>
                  <p>{team.event}</p>
                  {team.description && <p className="fw-description">{team.description}</p>}
                  <div className="fw-team-meta"><span><Users size={13} />{count}/{team.capacity} 人</span><span>{team.tasks.filter(task => task.stage === 'done').length}/{team.tasks.length} 任务完成</span><span>{team.files.filter(file => file.final).length} 个最终文件</span></div>
                </div>
                <button className="solis-button is-secondary is-small" onClick={() => openTeam(team.id)}>进入房间<ChevronRight size={14} /></button>
                {leader && <div className="fw-match-list">
                  <div className="fw-match-heading"><UserRoundSearch size={14} /><strong>同赛事公开找队</strong><span>{remaining ? `还可邀请 ${remaining} 人` : '容量已满，暂不可邀请'}</span></div>
                  {remaining === 0 ? <p className="fw-footnote">队伍已满。新的成员无法接受邀请。</p> : matches.length ? matches.map(seeker => <div className="fw-match-row" key={seeker.owner}>
                    <div><strong>{seeker.name}</strong><p>{seeker.title}{seeker.roles ? ` · ${seeker.roles}` : ''}</p>{seeker.availability && <small>{seeker.availability}</small>}</div>
                    <button className="solis-button is-ghost is-small" disabled={Boolean(busy[`invite:${team.id}:${seeker.owner}`])} onClick={() => void inviteSeeker(team, seeker)}>{busy[`invite:${team.id}:${seeker.owner}`] ? <LoaderCircle size={14} className="fw-spin" /> : <Mail size={14} />}邀请</button>
                  </div>) : <p className="fw-footnote">当前没有同赛事的公开找队学生。</p>}
                </div>}
              </article>
            })}</div> : <EmptyState icon={Users} title="还没有团队房间" action={eligiblePlans.length ? <button className="solis-button is-primary is-small" onClick={() => openTeamDialog()}><Plus size={14} />创建第一支队伍</button> : undefined}>先加入一场参赛计划，再创建队伍或等待邀请。</EmptyState>}
          </section>

          <div className="fw-plaza-side">
            <section className="fw-panel" aria-labelledby="fw-seekers-title">
              <header className="fw-panel-header"><div><UserRoundSearch size={17} /><h2 id="fw-seekers-title">公开找队</h2></div><span>仅显示已计划赛事</span></header>
              {visibleSeekers.length ? <div className="fw-seeker-list">{visibleSeekers.map(seeker => <article className="fw-seeker-row" key={`${seeker.owner}:${seeker.event}`}>
                <div className="fw-seeker-heading"><strong>{seeker.name}</strong>{seeker.name === account.name && <Badge tone="info">我</Badge>}<span>{seeker.event}</span></div>
                <h3>{seeker.title}</h3>
                {seeker.roles && <p>{seeker.roles}</p>}
                {seeker.availability && <p><Clock3 size={12} />{seeker.availability}</p>}
                {seeker.note && <p className="fw-description">{seeker.note}</p>}
              </article>)}</div> : <EmptyState icon={UserRoundSearch} title="暂时没有公开找队信息">你可以先发布自己的方向，让同赛事队长找到你。</EmptyState>}
            </section>

            <section className="fw-panel" aria-labelledby="fw-plans-title">
              <header className="fw-panel-header"><div><CalendarDays size={17} /><h2 id="fw-plans-title">我的参赛计划</h2></div><span>{planned.length} 场</span></header>
              {planned.length ? <div className="fw-plan-list">{planned.map(plan => {
                const joined = teams.some(team => team.event === plan.event)
                const ownSeeker = data.seekers.find(seeker => seeker.event === plan.event && seeker.name === account.name)
                return <article className="fw-plan-row" key={plan.event}><div><strong>{plan.event}</strong><p>{plan.label}{plan.date ? ` · ${plan.date} ${plan.time}` : ''}</p></div><div className="fw-row-actions">
                  {joined ? <Badge tone="success">已组队</Badge> : <><button className="solis-button is-ghost is-small" onClick={() => openSeekerDialog(plan.event)}>{ownSeeker ? '更新找队' : '发布找队'}</button><button className="solis-button is-secondary is-small" onClick={() => openTeamDialog(plan.event)}><Plus size={13} />建队</button></>}
                </div></article>
              })}</div> : <EmptyState icon={CalendarPlus} title="还没有参赛计划">回到竞赛空间加入计划后，才能创建队伍或发布找队信息。</EmptyState>}
            </section>
          </div>
        </div>
      </>}
    </div>}

    {surface === 'room' && <div id="fw-panel-room" role="tabpanel" aria-labelledby="fw-tab-room" className="fw-surface">
      {teams.length ? <div className="fw-room-layout">
        <aside className="fw-team-switcher" aria-label="切换团队"><div className="fw-switcher-label">我的队伍 <span>{teams.length}</span></div><div className="fw-switcher-list">{teams.map(team => <button type="button" key={team.id} className={selectedTeamId === team.id ? 'is-active' : ''} aria-pressed={selectedTeamId === team.id} onClick={() => openTeam(team.id)}><span className="fw-switcher-event">{team.event}</span><strong>{team.title}</strong><small>{team.members.length}/{team.capacity} 人</small></button>)}</div></aside>
        <div className="fw-room-main">
          {roomLoading && !selectedTeam ? <LoadingState label="正在进入团队房间…" /> : roomError && !selectedTeam ? <Notice>{roomError}</Notice> : selectedTeam ? <>
            <header className="fw-room-header"><div className="fw-room-title"><span>{selectedTeam.event}</span><h2>{selectedTeam.title}</h2>{selectedTeam.description && <p>{selectedTeam.description}</p>}<div className="fw-room-members" aria-label={`成员 ${selectedTeam.members.length} 人，容量 ${selectedTeam.capacity} 人`}><Users size={14} /><strong>{selectedTeam.members.length}/{selectedTeam.capacity}</strong><span>{selectedTeam.members.map(member => `${member.name}${member.role === 'leader' ? '（队长）' : ''}`).join('、')}</span></div></div><div className="fw-room-actions"><a className={`solis-button is-primary is-small${selectedTeam.files.some(file => file.final) ? '' : ' is-disabled'}`} href={`/api/fieldwork/teams/${encodeURIComponent(selectedTeam.id)}/export`} download aria-disabled={!selectedTeam.files.some(file => file.final)} onClick={event => { if (!selectedTeam.files.some(file => file.final)) { event.preventDefault(); setRoomError('请先在文件页将至少一份文件标记为最终版，再导出 ZIP。') } }}><Download size={14} />最终 ZIP</a><button className="solis-button is-secondary is-small" onClick={() => void loadRoom(selectedTeam.id, true)} disabled={roomLoading}><RefreshCw size={14} className={roomLoading ? 'fw-spin' : ''} />刷新</button></div></header>
            {roomError && <Notice>{roomError}</Notice>}
            <div className="fw-room-tabs" role="tablist" aria-label="团队房间功能">{roomTabs.map(tab => { const Icon = tab.icon; return <button type="button" role="tab" key={tab.value} id={`fw-room-tab-${tab.value}`} aria-controls={`fw-room-panel-${tab.value}`} aria-selected={roomTab === tab.value} className={roomTab === tab.value ? 'is-active' : ''} onClick={() => changeRoomTab(tab.value)}><Icon size={15} />{tab.label}{tab.value === 'chat' && selectedTeam.messages.length > 0 && <span>{selectedTeam.messages.length}</span>}</button> })}</div>

            {roomTab === 'board' && <div id="fw-room-panel-board" role="tabpanel" aria-labelledby="fw-room-tab-board" className="fw-room-panel">
              <form className="fw-task-composer" onSubmit={addTask}><label className="fw-field fw-task-input"><span>新任务</span><input value={taskText} onChange={event => setTaskText(event.target.value)} maxLength={240} required placeholder="写清要交付的结果" /></label><label className="fw-field"><span>初始阶段</span><select value={taskStage} onChange={event => setTaskStage(event.target.value as Stage)}>{stageOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label><button className="solis-button is-primary is-small" disabled={busy['create-task'] || !taskText.trim()}>{busy['create-task'] ? <LoaderCircle size={14} className="fw-spin" /> : <Plus size={14} />}添加任务</button></form>
              {taskError && <Notice>{taskError}</Notice>}
              <div className="fw-board">{stageOptions.map(option => {
                const tasks = selectedTeam.tasks.filter(task => task.stage === option.value)
                return <section className={`fw-board-column is-${option.value}`} key={option.value} aria-labelledby={`fw-stage-${option.value}`}><header><h3 id={`fw-stage-${option.value}`}>{option.value === 'todo' ? <Clock3 size={15} /> : option.value === 'active' ? <Flag size={15} /> : <CheckCircle2 size={15} />}{option.label}</h3><span>{tasks.length}</span></header><div className="fw-task-list">{tasks.length ? tasks.map(task => <article className="fw-task" key={task.id}><p>{task.text}</p><div className="fw-task-meta"><span>{formatTime(task.created)}</span><label><span className="fw-sr-only">调整“{task.text}”的阶段</span><select value={task.stage} disabled={Boolean(busy[`task:${task.id}`])} onChange={event => void moveTask(task, event.target.value as Stage)}>{stageOptions.map(stage => <option key={stage.value} value={stage.value}>{stage.label}</option>)}</select></label></div></article>) : <p className="fw-column-empty">{option.value === 'todo' ? '在上方添加第一项任务。' : option.value === 'active' ? '把正在推进的任务移到这里。' : '完成的任务会归档在这里。'}</p>}</div></section>
              })}</div>
            </div>}

            {roomTab === 'chat' && <div id="fw-room-panel-chat" role="tabpanel" aria-labelledby="fw-room-tab-chat" className="fw-room-panel fw-chat-panel">
              <div className="fw-chat-log" aria-live="polite">{selectedTeam.messages.length ? selectedTeam.messages.map(message => <article className={`fw-message${message.author === account.name ? ' is-own' : ''}`} key={message.id}><div className="fw-message-avatar" aria-hidden="true">{message.author.slice(0, 1)}</div><div><header><strong>{message.author}{message.author === account.name ? '（你）' : ''}</strong><time>{formatTime(message.created)}</time></header><p>{message.body}</p></div></article>) : <EmptyState icon={MessageSquare} title="还没有聊天记录">用一条消息确认分工、时间或需要队友帮忙的事项。</EmptyState>}<div ref={chatEndRef} /></div>
              {chatError && <Notice>{chatError}</Notice>}
              <form className="fw-chat-composer" onSubmit={postMessage}><label className="fw-field"><span>发送到团队</span><textarea value={messageText} onChange={event => setMessageText(event.target.value)} maxLength={4000} required rows={3} placeholder="同步进展，或 @ 成员名字请对方协助" /></label><div><span>{messageText.length}/4000</span><button className="solis-button is-primary is-small" disabled={busy['post-message'] || !messageText.trim()}>{busy['post-message'] ? <LoaderCircle size={14} className="fw-spin" /> : <Send size={14} />}发送</button></div></form>
            </div>}

            {roomTab === 'files' && <div id="fw-room-panel-files" role="tabpanel" aria-labelledby="fw-room-tab-files" className="fw-room-panel">
              <div className="fw-section-toolbar"><div><h3>团队文件</h3><p>同名文件自动生成新版本；每个文件名只能保留一个最终版。</p></div><button className="solis-button is-primary is-small" onClick={openFileDialog}><Upload size={14} />上传文件</button></div>
              {fileError && <Notice>{fileError}</Notice>}
              {selectedTeam.files.length ? <div className="fw-file-list">{selectedTeam.files.map(file => <article className="fw-file-row" key={file.id}><div className="fw-file-icon"><FileText size={19} aria-hidden="true" /></div><div className="fw-file-main"><div className="fw-file-title"><strong title={file.name}>{file.name}</strong><Badge>v{file.version}</Badge>{Boolean(file.final) && <Badge tone="success"><Check size={11} />最终版</Badge>}{file.origin === 'agent' && <Badge tone="info">Agent 归档</Badge>}</div><p>{formatBytes(file.size)} · {file.mime} · {file.author} · {formatTime(file.created)}</p><small title={file.sha256}>SHA-256 {file.sha256.slice(0, 12)}…</small></div><div className="fw-row-actions"><a className="solis-icon-button" href={`/api/fieldwork/files/${file.id}`} download aria-label={`下载 ${file.name} v${file.version}`}><Download size={16} /></a>{!file.final && <button className="solis-button is-secondary is-small" disabled={Boolean(busy[`file:${file.id}:final`])} onClick={() => void markFinal(file)}>{busy[`file:${file.id}:final`] ? <LoaderCircle size={14} className="fw-spin" /> : <Flag size={14} />}设为最终版</button>}</div></article>)}</div> : <EmptyState icon={FolderOpen} title="团队仓库还是空的" action={<button className="solis-button is-primary is-small" onClick={openFileDialog}><Upload size={14} />上传第一份文件</button>}>上传文件后可下载、生成新版本，并标记最终交付物。</EmptyState>}
            </div>}

            {roomTab === 'agent' && <div id="fw-room-panel-agent" role="tabpanel" aria-labelledby="fw-room-tab-agent" className="fw-room-panel">
              {agentError && <Notice>{agentError}</Notice>}
              {agentsLoading && !agents ? <LoadingState label="正在读取项目 Agent…" /> : <div className="fw-agent-layout">
                <aside className="fw-agent-threads" aria-label="Agent 对话线程"><form onSubmit={createThread}><label className="fw-field"><span>新线程名称</span><input value={threadTitle} onChange={event => setThreadTitle(event.target.value)} maxLength={80} placeholder="例如：交付前核对" /></label><button className="solis-button is-secondary is-small" disabled={busy['agent-thread'] || !threadTitle.trim()}>{busy['agent-thread'] ? <LoaderCircle size={14} className="fw-spin" /> : <Plus size={14} />}新建线程</button></form><div className="fw-thread-list">{agents?.threads.length ? agents.threads.map(thread => <button type="button" key={thread.id} className={activeThreadId === thread.id ? 'is-active' : ''} aria-pressed={activeThreadId === thread.id} onClick={() => setAgentThreadId(thread.id)}><MessageSquare size={14} /><span>{thread.title}</span></button>) : <p className="fw-footnote">创建线程后，可围绕一个主题连续检查。</p>}</div></aside>
                <div className="fw-agent-main">
                  <form className="fw-agent-composer" onSubmit={runAgent}>
                    <div className="fw-intent-switch" aria-label="Agent 意图">{intentOptions.map(option => { const Icon = option.icon; return <button type="button" key={option.value} className={agentIntent === option.value ? 'is-active' : ''} aria-pressed={agentIntent === option.value} onClick={() => setAgentIntent(option.value)}><Icon size={14} />{option.label}</button> })}</div>
                    <p className="fw-intent-hint">{intentOptions.find(option => option.value === agentIntent)?.hint}</p>
                    <label className="fw-field"><span>{agentIntent === 'delivery' ? '交付要求与检查重点' : agentIntent === 'summary' ? '摘要范围' : '你的问题'}</span><textarea value={agentPrompt} onChange={event => setAgentPrompt(event.target.value)} maxLength={8000} required rows={4} placeholder={agentIntent === 'delivery' ? '说明需要核对的提交要求或检查重点' : agentIntent === 'summary' ? '例如：聚焦尚未完成的任务和最终文件' : '基于当前房间真实数据提问'} /></label>
                    {agentIntent === 'delivery' && <label className="fw-field"><span>输入文件版本</span><select value={deliveryFileId} onChange={event => setDeliveryFileId(event.target.value)} required disabled={!selectedTeam.files.length}><option value="">{selectedTeam.files.length ? '选择一份房间文件' : '请先到文件页上传文本要求'}</option>{selectedTeam.files.map(file => <option key={file.id} value={file.id}>{file.name} · v{file.version}{file.final ? ' · 最终版' : ''}</option>)}</select></label>}
                    <div className="fw-agent-submit"><span>结果由当前房间数据生成，重要结论仍需人工复核。</span><button className="solis-button is-primary is-small" disabled={busy['agent-run'] || threadBusy || !agentPrompt.trim() || (agentIntent === 'delivery' && !deliveryFileId)}>{busy['agent-run'] ? <LoaderCircle size={14} className="fw-spin" /> : <Bot size={14} />}{threadBusy ? '当前线程执行中' : '开始运行'}</button></div>
                  </form>
                  <div className="fw-run-list" aria-live="polite">{visibleRuns.length ? visibleRuns.map(run => <article className="fw-run" key={run.id}><header><div><span>{intentOptions.find(option => option.value === run.intent)?.label || '项目 Agent'}</span><h3>{run.prompt}</h3></div>{agentStatus(run)}</header><p className="fw-run-time">{formatTime(run.created)}{run.input_file ? ` · 输入文件 #${run.input_file}` : ''}</p>{run.status === 'failed' ? <Notice>{run.error || '项目 Agent 执行失败。'}</Notice> : (run.status === 'ready' || run.status === 'applied') && <><pre className="fw-agent-result">{run.result || '运行已完成，但没有返回正文。'}</pre>{suggestionsOf(run).length > 0 && <div className="fw-suggestions"><h4>待处理建议</h4>{suggestionsOf(run).map(suggestion => <div className="fw-suggestion" key={suggestion.id}><p>{suggestion.text}</p>{suggestion.status === 'applied' ? <Badge tone="success"><Check size={11} />已加入看板</Badge> : <button className="solis-button is-secondary is-small" disabled={Boolean(busy[`agent:${run.id}:apply:${suggestion.id}`])} onClick={() => void applySuggestion(run, suggestion)}>{busy[`agent:${run.id}:apply:${suggestion.id}`] ? <LoaderCircle size={14} className="fw-spin" /> : <Plus size={14} />}采纳为任务</button>}</div>)}</div>}<div className="fw-run-actions">{run.archive_file ? <a className="solis-button is-secondary is-small" href={`/api/fieldwork/files/${run.archive_file}`} download><Download size={14} />下载归档</a> : <button className="solis-button is-secondary is-small" disabled={Boolean(busy[`agent:${run.id}:archive`])} onClick={() => void archiveRun(run)}>{busy[`agent:${run.id}:archive`] ? <LoaderCircle size={14} className="fw-spin" /> : <Archive size={14} />}归档为最终文件</button>}</div></>}</article>) : <EmptyState icon={Bot} title={activeThreadId ? '这个线程还没有运行记录' : '先建立一个检查线程'}>选择提问、摘要或交付检查。排队与运行状态会自动刷新，完成后可采纳建议或归档结果。</EmptyState>}</div>
                </div>
              </div>}
            </div>}
          </> : <EmptyState icon={LayoutGrid} title="选择一支队伍进入房间">使用左侧或上方的队伍切换器，查看任务、聊天、文件与项目 Agent。</EmptyState>}
        </div>
      </div> : <EmptyState icon={Users} title="还没有可进入的团队房间" action={eligiblePlans.length ? <button className="solis-button is-primary is-small" onClick={() => { navigate('plaza'); openTeamDialog() }}><Plus size={14} />去创建队伍</button> : undefined}>在队伍广场创建队伍，或先接受一条邀请。</EmptyState>}
    </div>}

    {surface === 'archive' && <div id="fw-panel-archive" role="tabpanel" aria-labelledby="fw-tab-archive" className="fw-surface">
      <div className="fw-section-toolbar fw-archive-toolbar"><div><h2>成果档案</h2><p>团队最终文件与个人私密证明分开保存，互不公开。</p></div><button className="solis-button is-primary is-small" onClick={openProofDialog}><Upload size={14} />上传私密证明</button></div>
      {archiveError && <Notice>{archiveError}</Notice>}
      {archiveLoading && !archive ? <LoadingState label="正在读取成果档案…" /> : archive ? <div className="fw-archive-grid">
        <section className="fw-panel" aria-labelledby="fw-final-files-title"><header className="fw-panel-header"><div><FileCheck2 size={17} /><h2 id="fw-final-files-title">团队最终文件</h2></div><Badge tone="success">{archive.files.length} 份</Badge></header>{archive.files.length ? <div className="fw-archive-file-list">{archive.files.map(file => <article className="fw-archive-file" key={file.id}><div className="fw-file-icon"><FileText size={18} aria-hidden="true" /></div><div><strong title={file.name}>{file.name}</strong><p>{file.team_title || '团队文件'} · v{file.version} · {formatBytes(file.size)}</p><small>{file.event} · {formatTime(file.created)}</small></div><a className="solis-icon-button" href={`/api/fieldwork/files/${file.id}`} download aria-label={`下载 ${file.name}`}><Download size={16} /></a></article>)}</div> : <EmptyState icon={FileCheck2} title="还没有最终团队文件">在团队房间的文件页标记最终版，这里会自动汇总。</EmptyState>}</section>
        <section className="fw-panel" aria-labelledby="fw-proofs-title"><header className="fw-panel-header"><div><LockKeyhole size={17} /><h2 id="fw-proofs-title">我的私密证明</h2></div><Badge tone="info">仅自己可见</Badge></header><Notice tone="info">证明仅供上传者本人查看和下载，不会出现在团队房间或其他成员的档案中。</Notice>{archive.proofs.length ? <div className="fw-proof-list">{archive.proofs.map(proof => <article className="fw-proof" key={proof.id}><div><div className="fw-proof-title"><h3>{proof.title}</h3>{proof.team && <Badge>关联团队</Badge>}</div>{proof.contribution && <p>{proof.contribution}</p>}<small>{proof.name} · {formatTime(proof.created)}{proof.event ? ` · ${proof.event}` : ''}</small></div><a className="solis-button is-secondary is-small" href={`/api/fieldwork/proofs/${proof.id}`} download><Download size={14} />下载</a></article>)}</div> : <EmptyState icon={LockKeyhole} title="还没有私密证明" action={<button className="solis-button is-secondary is-small" onClick={openProofDialog}><Upload size={14} />上传证明</button>}>记录你的具体贡献、作品或获奖证明，仅自己可访问。</EmptyState>}</section>
      </div> : <EmptyState icon={Archive} title="成果档案暂时不可用" action={<button className="solis-button is-secondary is-small" onClick={() => void loadArchive()}>重新加载</button>}>请稍后重试。</EmptyState>}
    </div>}

    {dialog === 'team' && <SolisDialog titleId="fw-create-team-title" onClose={() => setDialog(null)} className="fw-dialog" initialFocusRef={teamTitleRef}>
      <form onSubmit={submitTeam}><div className="solis-dialog__header"><div><h2 id="fw-create-team-title">创建团队</h2><p>创建后你会成为队长，并可以在广场邀请同赛事的公开找队学生。</p></div><button type="button" className="solis-icon-button" onClick={() => setDialog(null)} aria-label="关闭创建队伍对话框"><X size={17} /></button></div>
        <label className="solis-field fw-field"><span>关联参赛计划</span><select value={teamForm.event} onChange={event => setTeamForm(current => ({ ...current, event: event.target.value }))} required>{eligiblePlans.map(plan => <option key={plan.event} value={plan.event}>{plan.event} · {plan.label}</option>)}</select></label>
        <label className="solis-field fw-field"><span>队名</span><input ref={teamTitleRef} value={teamForm.title} onChange={event => setTeamForm(current => ({ ...current, title: event.target.value }))} maxLength={80} required placeholder="让成员能快速认出队伍" /></label>
        <label className="solis-field fw-field"><span>队伍容量（2–20 人）</span><input type="number" min={2} max={20} step={1} value={teamForm.capacity} onChange={event => setTeamForm(current => ({ ...current, capacity: event.target.value }))} required /></label>
        <label className="solis-field fw-field"><span>队伍说明</span><textarea value={teamForm.description} onChange={event => setTeamForm(current => ({ ...current, description: event.target.value }))} maxLength={1000} rows={4} placeholder="方向、分工或希望队友具备的能力" /></label>
        {dialogError && <Notice>{dialogError}</Notice>}<div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setDialog(null)}>取消</button><button className="solis-button is-primary" disabled={busy['create-team']}>{busy['create-team'] ? <LoaderCircle size={15} className="fw-spin" /> : <Plus size={15} />}创建并进入</button></div>
      </form>
    </SolisDialog>}

    {dialog === 'seeker' && <SolisDialog titleId="fw-seeker-title" onClose={() => setDialog(null)} className="fw-dialog" initialFocusRef={seekerTitleRef}>
      <form onSubmit={submitSeeker}><div className="solis-dialog__header"><div><h2 id="fw-seeker-title">发布找队信息</h2><p>{seekerForm.event} · 信息仅对同赛事有参赛计划的同学公开。</p></div><button type="button" className="solis-icon-button" onClick={() => setDialog(null)} aria-label="关闭找队信息对话框"><X size={17} /></button></div>
        <label className="solis-field fw-field"><span>找队方向</span><input ref={seekerTitleRef} value={seekerForm.title} onChange={event => setSeekerForm(current => ({ ...current, title: event.target.value }))} maxLength={80} required placeholder="例如：负责数据分析与可视化" /></label>
        <label className="solis-field fw-field"><span>可承担角色</span><input value={seekerForm.roles} onChange={event => setSeekerForm(current => ({ ...current, roles: event.target.value }))} maxLength={160} placeholder="研究、设计、开发、写作等" /></label>
        <label className="solis-field fw-field"><span>可投入时间</span><input value={seekerForm.availability} onChange={event => setSeekerForm(current => ({ ...current, availability: event.target.value }))} maxLength={160} placeholder="例如：每周 10 小时，周末可协作" /></label>
        <label className="solis-field fw-field"><span>补充说明</span><textarea value={seekerForm.note} onChange={event => setSeekerForm(current => ({ ...current, note: event.target.value }))} maxLength={500} rows={4} placeholder="希望加入的团队方向或已有经验" /></label>
        {dialogError && <Notice>{dialogError}</Notice>}<div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setDialog(null)}>取消</button><button className="solis-button is-primary" disabled={busy['save-seeker']}>{busy['save-seeker'] ? <LoaderCircle size={15} className="fw-spin" /> : <Check size={15} />}保存找队信息</button></div>
      </form>
    </SolisDialog>}

    {dialog === 'file' && <SolisDialog titleId="fw-upload-file-title" onClose={() => setDialog(null)} className="fw-dialog" initialFocusRef={fileInputRef}>
      <form onSubmit={submitFile}><div className="solis-dialog__header"><div><h2 id="fw-upload-file-title">上传团队文件</h2><p>单文件最大 10 MiB。同名文件会自动进入下一版本。</p></div><button type="button" className="solis-icon-button" onClick={() => setDialog(null)} aria-label="关闭上传文件对话框"><X size={17} /></button></div>
        <label className="fw-field fw-file-picker"><span>选择文件</span><input ref={fileInputRef} type="file" onChange={event => selectUploadFile(event.target.files?.[0] || null)} required /></label>
        {uploadFile && <p className="fw-selected-file"><FileText size={14} />{uploadFile.name} · {formatBytes(uploadFile.size)}</p>}
        <label className="fw-checkbox"><input type="checkbox" checked={uploadFinal} onChange={event => setUploadFinal(event.target.checked)} /><span>上传后直接标记为最终版</span></label>
        <p className="fw-footnote">标记最终版会取消同名文件旧版本的最终标记。历史版本仍保留并可下载。</p>
        {dialogError && <Notice>{dialogError}</Notice>}<div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setDialog(null)}>取消</button><button className="solis-button is-primary" disabled={busy['upload-file'] || !uploadFile}>{busy['upload-file'] ? <LoaderCircle size={15} className="fw-spin" /> : <Upload size={15} />}上传文件</button></div>
      </form>
    </SolisDialog>}

    {dialog === 'proof' && <SolisDialog titleId="fw-upload-proof-title" onClose={() => setDialog(null)} className="fw-dialog" initialFocusRef={proofTitleRef}>
      <form onSubmit={submitProof}><div className="solis-dialog__header"><div><h2 id="fw-upload-proof-title">上传私密证明</h2><p>仅你本人可以查看和下载，不会共享给团队成员。</p></div><button type="button" className="solis-icon-button" onClick={() => setDialog(null)} aria-label="关闭私密证明对话框"><X size={17} /></button></div>
        <Notice tone="info">这是你的个人贡献档案。请勿上传他人的私密信息。</Notice>
        <label className="solis-field fw-field"><span>作品或证明名称</span><input ref={proofTitleRef} value={proofForm.title} onChange={event => setProofForm(current => ({ ...current, title: event.target.value }))} maxLength={120} required placeholder="例如：负责数据分析与报告撰写" /></label>
        <label className="solis-field fw-field"><span>具体贡献</span><textarea value={proofForm.contribution} onChange={event => setProofForm(current => ({ ...current, contribution: event.target.value }))} maxLength={2000} rows={4} placeholder="说明你完成的工作、承担的责任或取得的成果" /></label>
        <label className="solis-field fw-field"><span>关联团队（可选）</span><select value={proofForm.team} onChange={event => setProofForm(current => ({ ...current, team: event.target.value }))}><option value="">不关联团队</option>{teams.map(team => <option key={team.id} value={team.id}>{team.title} · {team.event}</option>)}</select></label>
        <label className="fw-field fw-file-picker"><span>证明文件（最大 4 MiB）</span><input type="file" onChange={event => selectProofFile(event.target.files?.[0] || null)} required /></label>
        {proofFile && <p className="fw-selected-file"><FileText size={14} />{proofFile.name} · {formatBytes(proofFile.size)}</p>}
        {dialogError && <Notice>{dialogError}</Notice>}<div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" onClick={() => setDialog(null)}>取消</button><button className="solis-button is-primary" disabled={busy['upload-proof'] || !proofFile}>{busy['upload-proof'] ? <LoaderCircle size={15} className="fw-spin" /> : <LockKeyhole size={15} />}私密保存</button></div>
      </form>
    </SolisDialog>}
  </section>
}
