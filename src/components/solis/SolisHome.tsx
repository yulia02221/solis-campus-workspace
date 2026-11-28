import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowUp, Check, ChevronDown, Download, FileText, Gem, LoaderCircle, Paperclip, Plus, Square, X } from 'lucide-react'
import { useSolis } from '../../store/SolisContext'
import type { Message } from '../../lib/solis'
import { SolisHeader } from './SolisHeader'
import { ArtifactPanel } from './ArtifactPanel'

function downloadConversation(messages: Message[], title: string) {
  const content = [`# ${title}`, '', ...messages.map((message) => `## ${message.role === 'user' ? '我' : '序光'}\n\n${message.content}`)].join('\n\n')
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${title.replace(/[\\/:*?"<>|]/g, '-')}-对话.md`
  anchor.click()
  URL.revokeObjectURL(url)
}

function inline(text: string): ReactNode[] {
  const pattern = /(\[[^\]]+\]\((?:solis-file:\d+|https?:\/\/[^)]+)\)|\*\*[^*]+\*\*)/g
  return text.split(pattern).filter(Boolean).map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\((solis-file:\d+|https?:\/\/[^)]+)\)$/)
    if (link) return link[2].startsWith('solis-file:')
      ? <a className="solis-file-link" href={`/api/files/${link[2].split(':')[1]}?download=1`} key={index}><FileText size={14} />{link[1]}<Download size={13} /></a>
      : <a href={link[2]} target="_blank" rel="noreferrer" key={index}>{link[1]}</a>
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    return <Fragment key={index}>{part}</Fragment>
  })
}

function MessageBody({ content }: { content: string }) {
  const lines = content.split('\n')
  const blocks: ReactNode[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index++; continue }
    if (line.startsWith('|') && lines[index + 1]?.includes('---')) {
      const table: string[][] = []
      while (index < lines.length && lines[index].startsWith('|')) {
        if (!lines[index].includes('---')) table.push(lines[index].split('|').slice(1, -1).map((cell) => cell.trim()))
        index++
      }
      blocks.push(<div className="solis-table-wrap" key={`table-${index}`}><table><thead><tr>{table[0].map((cell, cellIndex) => <th key={cellIndex}>{inline(cell)}</th>)}</tr></thead><tbody>{table.slice(1).map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{inline(cell)}</td>)}</tr>)}</tbody></table></div>)
      continue
    }
    if (/^[-*]\s/.test(line)) {
      const items: string[] = []
      while (index < lines.length && /^[-*]\s/.test(lines[index])) { items.push(lines[index].replace(/^[-*]\s/, '')); index++ }
      blocks.push(<ul key={`list-${index}`}>{items.map((item, itemIndex) => <li key={itemIndex}>{inline(item)}</li>)}</ul>)
      continue
    }
    const paragraph = [line]
    index++
    while (index < lines.length && lines[index].trim() && !lines[index].startsWith('|') && !/^[-*]\s/.test(lines[index])) { paragraph.push(lines[index]); index++ }
    blocks.push(<p key={`p-${index}`}>{paragraph.map((part, partIndex) => <Fragment key={partIndex}>{partIndex > 0 && <br />}{inline(part)}</Fragment>)}</p>)
  }
  return <div className="solis-message-body">{blocks}</div>
}

function RunTrace() {
  const { activeRun, stopRun } = useSolis()
  if (!activeRun) return null
  const running = ['running', 'stopping'].includes(activeRun.status)
  const statusLabel = activeRun.status === 'running' ? '正在执行' : activeRun.status === 'stopping' ? '正在停止' : activeRun.status === 'completed' ? '执行完成' : activeRun.status === 'cancelled' ? '已停止' : '执行失败'
  return <section className={`solis-run-trace is-${activeRun.status}`} aria-live="polite">
    <div className="solis-run-trace__head"><span>{running ? <LoaderCircle size={15} className="spin" /> : activeRun.status === 'completed' ? <Check size={15} /> : <Square size={14} />}</span><strong>{statusLabel}</strong><small>{activeRun.steps.filter((step) => step.state === 'done').length} 项已完成</small>{running && <button onClick={() => void stopRun()}><Square size={12} />停止</button>}</div>
    {running && activeRun.steps.length > 0 && <div className="solis-run-steps">{activeRun.steps.map((step) => <span key={step.id} className={`is-${step.state}`}>{step.state === 'done' ? <Check size={12} /> : step.state === 'active' ? <LoaderCircle size={12} className="spin" /> : <span className="step-dot" />}{step.label}</span>)}</div>}
  </section>
}

export function SolisHome({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const {
    panel, panelLoading, panelOpen, setPanelOpen, activeChat, projects, targetProjectId, draft, setDraft,
    attachment, setAttachment, attachFile, send, sendError, clearSendError, mode, setMode, agent, activeRun, pinChat,
  } = useSolis()
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const messagesRef = useRef<HTMLDivElement>(null)
  const [attachError, setAttachError] = useState('')
  const project = projects.find((item) => item.id === targetProjectId)
  const running = Boolean(activeRun && ['running', 'stopping'].includes(activeRun.status))
  const messages = panel?.messages || []
  const pendingRun = activeRun && !messages.some((message) => message.run_id === activeRun.id && message.role === 'user') ? activeRun : null
  const hasConversation = messages.length > 0 || Boolean(pendingRun)

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 150)}px`
  }, [draft])

  useEffect(() => {
    const element = messagesRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [panel?.messages.length, activeRun?.status, activeRun?.steps.length])

  const submit = () => { if (!running) void send() }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); submit() }
  }

  const exportChat = () => {
    if (!panel?.messages.length) return
    downloadConversation(panel.messages, activeChat?.title || '序光会话')
  }

  const startWithPrompt = (prompt: string) => {
    setDraft(prompt)
    textareaRef.current?.focus()
  }

  return <>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} actions={<button className={`solis-artifact-toggle${panelOpen ? ' is-active' : ''}`} onClick={() => setPanelOpen(!panelOpen)} aria-pressed={panelOpen} aria-label={panelOpen ? '收起产物区' : '展开产物区'}><Gem size={15} /><span>产物{panel?.versions.length ? ` · ${panel.versions.length}` : ''}</span></button>} />

    <div className={`solis-home${panelOpen ? ' has-panel' : ''}`}>
      <main className="solis-conversation">
        <div className="solis-messages" ref={messagesRef} aria-live="polite">
          {panelLoading && !hasConversation ? <div className="solis-message-loading"><span /><span /><span /></div> : hasConversation ? <div className="solis-message-list">{messages.map((message) => <article key={message.id} className={`solis-message is-${message.role}`}>
            {message.role === 'assistant' && <span className="solis-message__avatar" aria-hidden="true"><i /><i /><i /></span>}
            <div>{message.role === 'user' ? <div className="solis-user-bubble"><MessageBody content={message.content} /></div> : <MessageBody content={message.content} />}</div>
          </article>)}{pendingRun && <article className="solis-message is-user"><div className="solis-user-bubble"><MessageBody content={pendingRun.prompt || '正在处理附件…'} /></div></article>}<RunTrace /></div> : <div className="solis-empty-conversation" aria-label={project ? `${project.name}空白会话` : '空白会话'}>{project && <section className="solis-project-welcome" aria-label={`${project.name}会话起点`}>
            <span className="solis-project-welcome__mark" aria-hidden="true"><i /><i /><i /></span>
            <h2>继续推进「{project.name}」</h2>
            <p>从资料、赛程或待办开始，序光会保留本次会话的来源与产物。</p>
            <div>{['整理项目资料，列出下一步行动', '根据赛程安排本周任务', '检查截止日期与待办风险'].map((prompt) => <button key={prompt} onClick={() => startWithPrompt(prompt)}><span>{prompt}</span><ArrowUp size={15} /></button>)}</div>
          </section>}</div>}
        </div>

        <div className="solis-composer-zone">
          {(sendError || attachError) && <div className="solis-composer-error" role="alert"><span>{sendError || attachError}</span><button onClick={() => { setAttachError(''); clearSendError() }} aria-label="关闭提示"><X size={14} /></button></div>}
          {attachment && <div className="solis-attachment-chip"><Paperclip size={14} /><span>{attachment.name}</span><small>{(attachment.size / 1024).toFixed(0)} KB</small><button onClick={() => setAttachment(null)} aria-label="移除附件"><X size={13} /></button></div>}
          <div className="solis-composer">
            <textarea ref={textareaRef} value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={onKeyDown} placeholder={project ? `在「${project.name}」中开始新聊天…` : '给序光发消息…'} aria-label="给序光发消息" rows={1} maxLength={16000} />
            <div className="solis-composer__toolbar">
              <div className="solis-composer__tools">
                <input ref={fileRef} type="file" className="sr-only" accept=".txt,.md,.csv,.json,.ics,.docx,.pdf" onChange={(event) => { const file = event.target.files?.[0]; if (file) void attachFile(file).catch((error: Error) => setAttachError(error.message)); event.target.value = '' }} />
                <button className="solis-icon-button solis-composer-add" onClick={() => fileRef.current?.click()} aria-label="添加文本附件" title="添加文本附件"><Plus size={17} /></button>
                <label className="solis-mode-select"><span>{mode}</span><select value={mode} onChange={(event) => setMode(event.target.value)} aria-label="执行模式"><option>标准模式</option><option>快速模式</option><option>深入模式</option></select><ChevronDown size={12} /></label>
              </div>
              <button className="solis-send" onClick={submit} disabled={running || (!draft.trim() && !attachment)} aria-label="发送消息">{running ? <LoaderCircle size={18} className="spin" /> : <ArrowUp size={19} />}</button>
            </div>
          </div>
          <div className="solis-composer-meta"><span><i className={agent?.installed ? 'is-online' : ''} />{agent?.installed ? '本地执行器已连接' : '正在连接本地服务'}</span><span>Enter 发送 · Shift+Enter 换行</span></div>
        </div>
      </main>
      {panelOpen && <ArtifactPanel onExport={exportChat} onPin={() => activeChat && void pinChat(activeChat.id, !activeChat.pinned)} pinned={Boolean(activeChat?.pinned)} canPin={Boolean(activeChat)} canExport={Boolean(panel?.messages.length)} />}
    </div>
  </>
}
