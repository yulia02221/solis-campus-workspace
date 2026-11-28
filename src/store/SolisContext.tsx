import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, getVersionHistory, type AgentStatus, type Chat, type ChatPanel, type ModelConfig, type Project, type Run, type SolisProfile, type Source, type Task, type VersionDetail, type Workspace } from '../lib/solis'

interface Material { id: number; version: number; name: string; content: string; created: number }
interface SourceDetail extends Source { reads: Array<{ id: string; prompt: string; created: number }> }
interface Attachment { name: string; text: string; size: number }

interface SolisContextValue {
  workspace: Workspace | null
  agent: AgentStatus | null
  loading: boolean
  loadError: string
  chats: Chat[]
  projects: Project[]
  tasks: Task[]
  activeChatId: string | null
  activeChat: Chat | null
  targetProjectId: string
  panel: ChatPanel | null
  panelLoading: boolean
  panelOpen: boolean
  panelTab: 'files' | 'sources'
  draft: string
  attachment: Attachment | null
  mode: string
  activeRun: Run | null
  sendError: string
  clearSendError: () => void
  sidebarCollapsed: boolean
  sidebarWidth: number
  expandedProjects: Set<string>
  projectMaterials: Record<string, Material[]>
  versionDetail: VersionDetail | null
  versionHistory: VersionDetail[] | null
  historyLoading: boolean
  historyError: string
  selectedHistoryId: number | null
  sourceDetail: SourceDetail | null
  setPanelOpen: (value: boolean) => void
  setPanelTab: (value: 'files' | 'sources') => void
  setDraft: (value: string) => void
  setAttachment: (value: Attachment | null) => void
  setMode: (value: string) => void
  setSidebarCollapsed: (value: boolean) => void
  setSidebarWidth: (value: number) => void
  toggleProject: (id: string) => void
  refreshWorkspace: () => Promise<void>
  selectChat: (id: string) => void
  startNew: (projectId?: string) => void
  createProject: (name: string) => Promise<Project>
  pinChat: (id: string, pinned: boolean) => Promise<void>
  attachFile: (file: File) => Promise<void>
  send: (prompt?: string) => Promise<void>
  stopRun: () => Promise<void>
  updateTask: (id: number, value: { done?: boolean; dismissed?: boolean }) => Promise<void>
  forgetMemory: (id: number) => Promise<void>
  setMemoryEnabled: (enabled: boolean) => Promise<void>
  saveProfile: (profile: SolisProfile) => Promise<void>
  saveModel: (config: { provider: 'local' | 'compatible'; endpoint?: string; model?: string; key?: string }) => Promise<ModelConfig>
  showVersion: (id: number) => Promise<void>
  closeVersion: () => void
  loadVersionHistory: (id: number) => Promise<void>
  selectHistoryVersion: (id: number) => void
  closeVersionHistory: () => void
  showSource: (id: number) => Promise<void>
  closeSource: () => void
  loadProjectMaterials: (id: string) => Promise<void>
  removeMaterial: (projectId: string, id: number) => Promise<void>
  addMaterial: (projectId: string, versionId: number) => Promise<void>
  addSource: (url: string, title: string, note: string) => Promise<void>
}

const SolisContext = createContext<SolisContextValue | null>(null)
const draftKey = (chat: string | null, project: string) => chat ? `solis.draft.chat:${chat}` : `solis.draft.new:${project}`
const allowedFile = /\.(txt|md|csv|json|ics|docx|pdf)$/i
const extractedFile = /\.(docx|pdf)$/i

export function SolisProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [workspace, setWorkspace] = useState<Workspace | null>(null)
  const [agent, setAgent] = useState<AgentStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [activeChatId, setActiveChatId] = useState<string | null>(searchParams.get('chat'))
  const [targetProjectId, setTargetProjectId] = useState('')
  const [panel, setPanel] = useState<ChatPanel | null>(null)
  const [panelLoading, setPanelLoading] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelTab, setPanelTab] = useState<'files' | 'sources'>('files')
  const [draft, setDraftState] = useState('')
  const [attachment, setAttachment] = useState<Attachment | null>(null)
  const [mode, setMode] = useState('标准模式')
  const [activeRun, setActiveRun] = useState<Run | null>(null)
  const [sendError, setSendError] = useState('')
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(() => localStorage.getItem('solis.sidebar.collapsed') === '1')
  const [sidebarWidth, setSidebarWidthState] = useState(() => Number(localStorage.getItem('solis.sidebar.width')) || 252)
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set())
  const [projectMaterials, setProjectMaterials] = useState<Record<string, Material[]>>({})
  const [versionDetail, setVersionDetail] = useState<VersionDetail | null>(null)
  const [versionHistory, setVersionHistory] = useState<VersionDetail[] | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [selectedHistoryId, setSelectedHistoryId] = useState<number | null>(null)
  const [sourceDetail, setSourceDetail] = useState<SourceDetail | null>(null)
  const runIdRef = useRef<string | null>(null)
  const attachmentRequestRef = useRef(0)
  const versionRequestRef = useRef(0)
  const historyRequestRef = useRef(0)
  const sourceRequestRef = useRef(0)
  const attachmentRef = useRef<Attachment | null>(null)
  const draftRef = useRef(draft)
  const activeChatRef = useRef(activeChatId)
  const workspaceRef = useRef(workspace)
  attachmentRef.current = attachment
  draftRef.current = draft
  activeChatRef.current = activeChatId
  workspaceRef.current = workspace

  const closeVersionHistory = useCallback(() => {
    historyRequestRef.current += 1
    setVersionHistory(null)
    setHistoryLoading(false)
    setHistoryError('')
    setSelectedHistoryId(null)
  }, [])

  const refreshWorkspace = useCallback(async () => {
    const data = await api<Workspace>('/api/workspace')
    setWorkspace(data)
  }, [])

  const loadPanel = useCallback(async (chatId: string) => {
    if (activeChatRef.current !== chatId) return
    setPanelLoading(true)
    try {
      const result = await api<ChatPanel>(`/api/chats/${chatId}/panel`)
      if (activeChatRef.current === chatId) setPanel(result)
    } finally {
      if (activeChatRef.current === chatId) setPanelLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([api<Workspace>('/api/workspace'), api<AgentStatus>('/api/agent')])
      .then(([data, status]) => { if (!cancelled) { setWorkspace(data); setAgent(status) } })
      .catch((error: Error) => { if (!cancelled) setLoadError(error.message) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const id = searchParams.get('chat')
    const changed = activeChatRef.current !== id
    activeChatRef.current = id
    setActiveChatId(id)
    if (changed) {
      setActiveRun(null)
      runIdRef.current = null
      attachmentRequestRef.current += 1
      versionRequestRef.current += 1
      sourceRequestRef.current += 1
      setVersionDetail(null)
      closeVersionHistory()
      setSourceDetail(null)
    }
    const chat = workspace?.chats.find((item) => item.id === id)
    if (chat) setTargetProjectId(chat.project_id)
    if (!id) { setPanel(null); setPanelLoading(false); return }
    void loadPanel(id)
  }, [searchParams, workspace?.chats, loadPanel, closeVersionHistory])

  const currentDraftKey = draftKey(activeChatId, targetProjectId)
  useEffect(() => {
    setDraftState(localStorage.getItem(currentDraftKey) || '')
    setAttachment(null)
    setSendError('')
  }, [currentDraftKey])

  const setDraft = useCallback((value: string) => {
    setDraftState(value)
    localStorage.setItem(draftKey(activeChatRef.current, targetProjectId), value)
  }, [targetProjectId])

  const setSidebarCollapsed = useCallback((value: boolean) => {
    setSidebarCollapsedState(value)
    localStorage.setItem('solis.sidebar.collapsed', value ? '1' : '0')
  }, [])

  const setSidebarWidth = useCallback((value: number) => {
    const width = Math.min(360, Math.max(200, Math.round(value)))
    setSidebarWidthState(width)
    localStorage.setItem('solis.sidebar.width', String(width))
  }, [])

  const selectChat = useCallback((id: string) => {
    setSearchParams((current) => { const next = new URLSearchParams(current); next.set('chat', id); next.delete('project'); return next })
    navigate('/')
  }, [navigate, setSearchParams])

  const startNew = useCallback((projectId = '') => {
    setActiveChatId(null)
    activeChatRef.current = null
    setTargetProjectId(projectId)
    setPanel(null)
    setActiveRun(null)
    runIdRef.current = null
    attachmentRequestRef.current += 1
    versionRequestRef.current += 1
    sourceRequestRef.current += 1
    setVersionDetail(null)
    closeVersionHistory()
    setSourceDetail(null)
    setAttachment(null)
    setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('chat'); if (projectId) next.set('project', projectId); else next.delete('project'); return next })
    navigate('/')
  }, [navigate, setSearchParams, closeVersionHistory])

  useEffect(() => {
    const project = searchParams.get('project')
    if (project) setTargetProjectId(project)
  }, [searchParams])

  const createProject = useCallback(async (name: string) => {
    const result = await api<{ project: Project }>('/api/projects', { method: 'POST', body: JSON.stringify({ name }) })
    setWorkspace((current) => current ? { ...current, projects: [result.project, ...current.projects] } : current)
    setExpandedProjects((current) => new Set(current).add(result.project.id))
    return result.project
  }, [])

  const pinChat = useCallback(async (id: string, pinned: boolean) => {
    const result = await api<{ chat: Chat }>(`/api/chats/${id}`, { method: 'PATCH', body: JSON.stringify({ pinned }) })
    setWorkspace((current) => current ? { ...current, chats: current.chats.map((chat) => chat.id === id ? result.chat : chat) } : current)
    await loadPanel(id)
  }, [loadPanel])

  const attachFile = useCallback(async (file: File) => {
    if (!allowedFile.test(file.name)) throw new Error('请选择 txt、md、csv、json、ics、docx 或 pdf 文件。')
    const request = ++attachmentRequestRef.current
    if (extractedFile.test(file.name)) {
      if (file.size > 4 * 1024 * 1024) throw new Error('DOCX 或 PDF 附件不能超过 4 MiB。')
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '')
        reader.onerror = () => reject(new Error('附件读取失败。'))
        reader.readAsDataURL(file)
      })
      const result = await api<{ attachment: { name: string; text: string; size: number } }>('/api/attachment', { method: 'POST', body: JSON.stringify({ name: file.name, base64 }) })
      if (request === attachmentRequestRef.current) setAttachment({ name: result.attachment.name, text: result.attachment.text, size: result.attachment.size })
      return
    }
    if (file.size > 512 * 1024) throw new Error('文本附件不能超过 512 KiB。')
    const text = await file.text()
    if (request === attachmentRequestRef.current) setAttachment({ name: file.name, text, size: file.size })
  }, [])

  const send = useCallback(async (prompt?: string) => {
    const file = attachmentRef.current
    const text = (prompt ?? draftRef.current).trim() || (file ? `请处理附件 ${file.name}` : '')
    if ((!text && !file) || runIdRef.current) return
    setSendError('')
    const previousDraft = draftRef.current
    const originalDraftKey = draftKey(activeChatRef.current, targetProjectId)
    const currentWorkspace = workspaceRef.current
    let chatId = activeChatRef.current
    let ownedRunId: string | null = null
    let accepted = false
    try {
      if (!chatId) {
        const project = currentWorkspace?.projects.find((item) => item.id === targetProjectId)
        const result = await api<{ chat: Chat }>('/api/chats', { method: 'POST', body: JSON.stringify({ id: `chat-${crypto.randomUUID()}`, title: (text || file?.name || '新聊天').slice(0, 28), projectId: targetProjectId, projectName: project?.name || targetProjectId }) })
        chatId = result.chat.id
        activeChatRef.current = chatId
        setActiveChatId(chatId)
        setSearchParams((current) => { const next = new URLSearchParams(current); next.set('chat', chatId!); return next })
      }
      const runId = `run-${crypto.randomUUID()}`
      ownedRunId = runId
      if (activeChatRef.current === chatId) runIdRef.current = runId
      const response = await api<{ id: string; status: Run['status'] }>('/api/runs', { method: 'POST', body: JSON.stringify({
        id: runId,
        chat: chatId,
        prompt: text,
        mode,
        attachment: file || undefined,
        context: {
          projectId: targetProjectId,
          project: currentWorkspace?.projects.find((item) => item.id === targetProjectId)?.name || '',
          profile: currentWorkspace?.profile || {},
          memories: currentWorkspace?.memoryEnabled ? currentWorkspace.memories.slice(0, 20).map((item) => item.text) : [],
          valueColumn: '分钟',
          groupColumn: '课程',
        },
      }) })
      accepted = true
      localStorage.removeItem(originalDraftKey)
      localStorage.removeItem(draftKey(chatId, targetProjectId))
      attachmentRequestRef.current += 1
      if (activeChatRef.current === chatId) {
        setDraftState('')
        setAttachment(null)
        setActiveRun({ id: response.id, prompt: text, status: response.status, reply: '', error: '', steps: [], events: [], files: [], tasks: [], created: Math.floor(Date.now() / 1000), finished: null })
      }
      const readRun = async () => {
        let lastError: unknown
        for (let attempt = 0; attempt < 3; attempt++) {
          try { return await api<Run>(`/api/runs/${response.id}`) }
          catch (error) { lastError = error; if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 800)) }
        }
        throw lastError
      }
      let run = await readRun()
      while (['running', 'stopping'].includes(run.status)) {
        if (activeChatRef.current === chatId) setActiveRun(run)
        await new Promise((resolve) => window.setTimeout(resolve, 300))
        run = await readRun()
      }
      if (activeChatRef.current === chatId) {
        setActiveRun(run)
        if (run.status === 'failed' && run.error) setSendError(run.error)
      }
      await Promise.all([loadPanel(chatId), refreshWorkspace()])
    } catch (error) {
      localStorage.setItem(originalDraftKey, previousDraft)
      if (activeChatRef.current === chatId) {
        if (!accepted) setDraftState(previousDraft)
        setSendError(error instanceof Error ? error.message : '发送失败，请重试。')
      }
    } finally {
      if (ownedRunId && runIdRef.current === ownedRunId) runIdRef.current = null
    }
  }, [loadPanel, mode, refreshWorkspace, setSearchParams, targetProjectId])

  const stopRun = useCallback(async () => {
    if (!activeRun) return
    const result = await api<{ status: Run['status'] }>(`/api/runs/${activeRun.id}/stop`, { method: 'POST' })
    setActiveRun((current) => current ? { ...current, status: result.status } : current)
  }, [activeRun])

  const updateTask = useCallback(async (id: number, value: { done?: boolean; dismissed?: boolean }) => {
    const result = await api<{ task: Task }>(`/api/tasks/${id}`, { method: 'POST', body: JSON.stringify(value) })
    setWorkspace((current) => current ? { ...current, tasks: current.tasks.map((task) => task.id === id ? result.task : task) } : current)
    if (panel) setPanel({ ...panel, tasks: panel.tasks.map((task) => task.id === id ? result.task : task) })
  }, [panel])

  const forgetMemory = useCallback(async (id: number) => {
    await api(`/api/memories/${id}/forget`, { method: 'POST' })
    setWorkspace((current) => current ? { ...current, memories: current.memories.filter((memory) => memory.id !== id) } : current)
  }, [])

  const setMemoryEnabled = useCallback(async (enabled: boolean) => {
    await api('/api/memory-enabled', { method: 'POST', body: JSON.stringify({ enabled }) })
    setWorkspace((current) => current ? { ...current, memoryEnabled: enabled } : current)
  }, [])

  const saveProfile = useCallback(async (profile: SolisProfile) => {
    const result = await api<{ profile: SolisProfile }>('/api/profile', { method: 'POST', body: JSON.stringify({ profile }) })
    setWorkspace((current) => current ? { ...current, profile: result.profile } : current)
  }, [])

  const saveModel = useCallback(async (config: { provider: 'local' | 'compatible'; endpoint?: string; model?: string; key?: string }) => {
    const result = await api<{ config: ModelConfig }>('/api/model', { method: 'POST', body: JSON.stringify(config) })
    setWorkspace((current) => current ? { ...current, model: result.config } : current)
    setAgent((current) => current ? { ...current, config: result.config } : current)
    return result.config
  }, [])

  const showVersion = useCallback(async (id: number) => {
    closeVersionHistory()
    const request = ++versionRequestRef.current
    const chat = activeChatRef.current
    const result = await api<VersionDetail>(`/api/versions/${id}`)
    if (request === versionRequestRef.current && activeChatRef.current === chat) setVersionDetail(result)
  }, [closeVersionHistory])

  const loadVersionHistory = useCallback(async (id: number) => {
    const request = ++historyRequestRef.current
    const chat = activeChatRef.current
    versionRequestRef.current += 1
    setVersionDetail(null)
    setVersionHistory(null)
    setSelectedHistoryId(null)
    setHistoryError('')
    setHistoryLoading(true)
    if (!chat) {
      setHistoryLoading(false)
      setHistoryError('请先打开一个聊天。')
      return
    }
    try {
      const versions = await getVersionHistory(id)
      if (request === historyRequestRef.current && activeChatRef.current === chat) {
        setVersionHistory(versions)
        setSelectedHistoryId(id)
      }
    } catch (reason) {
      if (request === historyRequestRef.current && activeChatRef.current === chat) {
        setHistoryError(reason instanceof Error ? reason.message : '版本历史加载失败，请重试。')
      }
    } finally {
      if (request === historyRequestRef.current && activeChatRef.current === chat) setHistoryLoading(false)
    }
  }, [])

  const selectHistoryVersion = useCallback((id: number) => {
    if (versionHistory?.some((version) => version.id === id)) setSelectedHistoryId(id)
  }, [versionHistory])

  const showSource = useCallback(async (id: number) => {
    const request = ++sourceRequestRef.current
    const chat = activeChatRef.current
    const result = await api<SourceDetail>(`/api/sources/${id}`)
    if (request === sourceRequestRef.current && activeChatRef.current === chat) setSourceDetail(result)
  }, [])
  const loadProjectMaterials = useCallback(async (id: string) => {
    const result = await api<{ materials: Material[] }>(`/api/projects/${id}/materials`)
    setProjectMaterials((current) => ({ ...current, [id]: result.materials }))
  }, [])
  const removeMaterial = useCallback(async (projectId: string, id: number) => {
    await api(`/api/projects/${projectId}/materials`, { method: 'POST', body: JSON.stringify({ remove: id }) })
    await loadProjectMaterials(projectId)
  }, [loadProjectMaterials])

  const addMaterial = useCallback(async (projectId: string, versionId: number) => {
    await api(`/api/projects/${projectId}/materials`, { method: 'POST', body: JSON.stringify({ id: versionId }) })
    await loadProjectMaterials(projectId)
  }, [loadProjectMaterials])

  const addSource = useCallback(async (url: string, title: string, note: string) => {
    const chat = activeChatRef.current
    if (!chat) throw new Error('请先打开一个聊天。')
    await api(`/api/chats/${chat}/sources`, { method: 'POST', body: JSON.stringify({ url, title, note }) })
    await loadPanel(chat)
  }, [loadPanel])

  const toggleProject = useCallback((id: string) => {
    setExpandedProjects((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else { next.add(id); void loadProjectMaterials(id) }
      return next
    })
  }, [loadProjectMaterials])

  const value = useMemo<SolisContextValue>(() => ({
    workspace, agent, loading, loadError,
    chats: workspace?.chats || [], projects: workspace?.projects || [], tasks: workspace?.tasks || [],
    activeChatId, activeChat: workspace?.chats.find((chat) => chat.id === activeChatId) || null,
    targetProjectId, panel, panelLoading, panelOpen, panelTab, draft, attachment, mode, activeRun, sendError, clearSendError: () => setSendError(''),
    sidebarCollapsed, sidebarWidth, expandedProjects, projectMaterials, versionDetail, versionHistory, historyLoading, historyError, selectedHistoryId, sourceDetail,
    setPanelOpen, setPanelTab, setDraft, setAttachment, setMode, setSidebarCollapsed, setSidebarWidth, toggleProject,
    refreshWorkspace, selectChat, startNew, createProject, pinChat, attachFile, send, stopRun, updateTask,
    forgetMemory, setMemoryEnabled, saveProfile, saveModel, showVersion, closeVersion: () => { versionRequestRef.current += 1; setVersionDetail(null) },
    loadVersionHistory, selectHistoryVersion, closeVersionHistory, showSource, closeSource: () => { sourceRequestRef.current += 1; setSourceDetail(null) }, loadProjectMaterials, removeMaterial, addMaterial, addSource,
  }), [workspace, agent, loading, loadError, activeChatId, targetProjectId, panel, panelLoading, panelOpen, panelTab, draft, attachment, mode, activeRun, sendError, sidebarCollapsed, sidebarWidth, expandedProjects, projectMaterials, versionDetail, versionHistory, historyLoading, historyError, selectedHistoryId, sourceDetail, setDraft, setSidebarCollapsed, setSidebarWidth, toggleProject, refreshWorkspace, selectChat, startNew, createProject, pinChat, attachFile, send, stopRun, updateTask, forgetMemory, setMemoryEnabled, saveProfile, saveModel, showVersion, loadVersionHistory, selectHistoryVersion, closeVersionHistory, showSource, loadProjectMaterials, removeMaterial, addMaterial, addSource])

  return <SolisContext.Provider value={value}>{children}</SolisContext.Provider>
}

export function useSolis() {
  const context = useContext(SolisContext)
  if (!context) throw new Error('useSolis 必须在 SolisProvider 内使用')
  return context
}
