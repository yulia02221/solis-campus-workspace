import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowUp, Bot, CircleStop, LockKeyhole, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react'
import { Link } from 'react-router'
import { useWorkspace } from '../store/WorkspaceContext'
import type { ChatMessage, ChatSource, Competition, CompetitionProject } from '../lib/types'
import { projectContext } from '../lib/projects'
import { uid } from '../lib/dates'
import { Button, IconButton, StatusDot } from './ui'

const suggestions = ['根据已完成的里程碑，答辩前还缺哪份证据？', '帮我把下一步工作拆成三项可执行任务。', '检查项目资料索引，指出还需要补充的成果证明。']

function citations(content: string): ChatSource[] {
  return [...new Set([...content.matchAll(/\[(S[1-4])\]/g)].map((match) => match[1] as ChatSource))]
}

export function AgentChat({ project, competition, onNavigate }: { project: CompetitionProject; competition?: Competition; onNavigate: (source: ChatSource) => void }) {
  const { settings, schedules, updateProject } = useWorkspace()
  const [input, setInput] = useState('')
  const [modelStatus, setModelStatus] = useState<'idle' | 'loading' | 'ready' | 'missing' | 'error'>('idle')
  const [modelName, setModelName] = useState('')
  const [progress, setProgress] = useState('')
  const [streamText, setStreamText] = useState('')
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sources = projectContext(project, competition, schedules)

  useEffect(() => {
    const controller = new AbortController()
    if (!settings.competitionContext) { setModelStatus('idle'); return }
    setModelStatus('loading')
    const timeout = window.setTimeout(() => controller.abort(), 180_000)
    import('../lib/localAgent').then(({ getAgentStatus }) => getAgentStatus(controller.signal)).then((status) => {
      setModelName(status.model ?? '')
      setModelStatus(status.available ? 'ready' : 'missing')
    }).catch((reason) => {
      if (controller.signal.aborted) return
      setModelStatus('error')
      setError(reason instanceof Error ? reason.message : '模型状态探测失败')
    }).finally(() => window.clearTimeout(timeout))
    return () => { window.clearTimeout(timeout); controller.abort() }
  }, [settings.competitionContext, project.id])

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: settings.reduceMotion ? 'instant' : 'smooth' }) }, [project.messages, streamText, settings.reduceMotion])
  useEffect(() => { if (!settings.competitionContext) abortRef.current?.abort() }, [settings.competitionContext])
  useEffect(() => () => abortRef.current?.abort(), [])

  const send = async (raw: string, retry = false) => {
    const question = raw.trim()
    if (!question || generating || !settings.competitionContext || modelStatus !== 'ready') return
    setError('')
    setGenerating(true)
    setStreamText('')
    setProgress('正在准备本地模型')
    const controller = new AbortController()
    abortRef.current = controller
    const timeout = window.setTimeout(() => controller.abort(), 180_000)
    const userMessage: ChatMessage = { id: uid('message'), role: 'user', content: question, createdAt: new Date().toISOString() }
    const baseMessages = retry ? project.messages : [...project.messages, userMessage]
    if (!retry) updateProject(project.id, (current) => ({ ...current, messages: [...current.messages, userMessage] }))
    try {
      const { generateProjectReply } = await import('../lib/localAgent')
      const history = baseMessages.filter((message) => message.role === 'user' || message.model).slice(-5).map((message) => ({ role: message.role, content: message.content.slice(0, 600) }))
      const answer = await generateProjectReply(modelName, history, sources, controller.signal, setProgress, setStreamText)
      const assistant: ChatMessage = { id: uid('message'), role: 'assistant', content: answer, createdAt: new Date().toISOString(), model: modelName, sources: citations(answer) }
      updateProject(project.id, (current) => ({ ...current, messages: [...current.messages, assistant] }))
      setInput('')
    } catch (reason) {
      if (controller.signal.aborted) setError('已停止生成；你的问题仍保留在历史中。')
      else setError(reason instanceof Error ? reason.message : '生成失败，请重试。')
    } finally {
      window.clearTimeout(timeout)
      abortRef.current = null
      setGenerating(false)
      setStreamText('')
      setProgress('')
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void send(input) }
  }

  if (!settings.competitionContext) return <div className="agent-gate"><span className="agent-gate__icon"><LockKeyhole size={25} /></span><h3>项目 Agent 尚未获得上下文授权</h3><p>授权后，只会把项目档案、里程碑、资料索引和赛事来源提供给本机模型；不会上传文件正文或仓库代码。</p><Link className="button button--primary" to="/workspace/competition/settings"><ShieldCheck size={16} />前往设置授权</Link><small>授权默认关闭，可随时撤回。</small></div>

  return <section className="agent-chat" aria-label="项目 Agent 对话">
    <header className="agent-chat__header"><div className="agent-chat__identity"><span><Bot size={19} /></span><div><strong>项目 Agent</strong><small>{project.title}</small></div></div><StatusDot tone={modelStatus === 'ready' ? 'success' : modelStatus === 'missing' || modelStatus === 'error' ? 'danger' : 'neutral'}>{modelStatus === 'loading' ? '检测模型中' : modelStatus === 'ready' ? modelName || '模型可用' : modelStatus === 'missing' ? '缺少模型权重' : modelStatus === 'error' ? '服务未连接' : '等待授权'}</StatusDot></header>
    <div className="agent-context" aria-label="提供给模型的资料范围"><span>本次上下文</span>{sources.map((source) => <button key={source.id} onClick={() => onNavigate(source.id)} title={source.content}>[{source.id}] {source.label}</button>)}</div>
    {modelStatus === 'missing' && <div className="agent-model-notice"><Sparkles size={18} /><div><strong>本机还没有可用的 GGUF 模型</strong><p>将 Qwen3 GGUF 文件放入 data/models/ 后重启本地服务。支持 0.6B / 1.7B 的 Q4_K_M 与 Q8_0。</p></div></div>}
    {modelStatus === 'error' && <div className="agent-model-notice agent-model-notice--error"><CircleStop size={18} /><div><strong>无法连接模型服务</strong><p>{error}</p></div><Button size="small" onClick={() => window.location.reload()}>重新检测</Button></div>}
    <div className="agent-messages" ref={scrollRef} aria-live="polite">
      {!project.messages.length && !generating && <div className="agent-welcome"><span className="agent-welcome__mark"><Sparkles size={22} /></span><h3>从项目事实出发，给下一步建议</h3><p>我可以引用档案、节点、资料索引和赛事来源。文件名只代表索引，不会读取正文。</p><div>{suggestions.map((suggestion) => <button key={suggestion} disabled={modelStatus !== 'ready'} onClick={() => void send(suggestion)}>{suggestion}<ArrowUp size={13} /></button>)}</div></div>}
      {project.messages.map((message) => <article key={message.id} className={`chat-message chat-message--${message.role}`}><header><span>{message.role === 'user' ? '我' : '项目 Agent'}</span><small>{message.role === 'assistant' ? message.model ?? '旧版示例或规则回复' : new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(new Date(message.createdAt))}</small></header><p>{message.content}</p>{message.role === 'assistant' && message.sources?.length ? <footer>{message.sources.map((source) => <button key={source} onClick={() => onNavigate(source)}>[{source}] {sources.find((item) => item.id === source)?.label}</button>)}</footer> : null}</article>)}
      {generating && <article className="chat-message chat-message--assistant is-streaming"><header><span>项目 Agent</span><small>{progress}</small></header><p>{streamText || <span className="typing-indicator"><i /><i /><i /></span>}</p></article>}
    </div>
    {error && <div className="agent-error" role="alert"><span>{error}</span>{project.messages.at(-1)?.role === 'user' && <button onClick={() => void send(project.messages.at(-1)!.content, true)}><RotateCcw size={13} />重试</button>}</div>}
    <div className="agent-composer"><textarea value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={onKeyDown} placeholder="问一个与当前项目有关的问题…" maxLength={1200} disabled={generating || modelStatus === 'missing' || modelStatus === 'error'} aria-label="给项目 Agent 发送消息" /><div><span>Enter 发送 · Shift + Enter 换行<span> · {input.length}/1200</span></span>{generating ? <IconButton label="停止生成" onClick={() => abortRef.current?.abort()}><CircleStop size={18} /></IconButton> : <IconButton label="发送消息" className="agent-send" disabled={!input.trim() || modelStatus !== 'ready'} onClick={() => void send(input)}><ArrowUp size={18} /></IconButton>}</div></div>
    <footer className="agent-chat__footer"><LockKeyhole size={11} />推理在当前浏览器执行，模型建议不替代官方核实。</footer>
  </section>
}
