import { CalendarCheck, CalendarX, Clock3 } from 'lucide-react'
import { useWorkspace } from '../store/WorkspaceContext'
import { formatDateTime } from '../lib/dates'
import { Button, DialogShell } from './ui'

export function AttendanceDialog() {
  const { prompt, closePrompt, answerPrompt, registered, competitions } = useWorkspace()
  if (!prompt) return null
  const item = registered.find((candidate) => candidate.id === prompt.id && candidate.deadline === prompt.deadline)
  const competition = competitions.find((candidate) => candidate.id === prompt.id)
  if (!item || !['pending', 'attended', 'absent'].includes(item.status)) return null
  const title = competition?.title ?? item.title
  return <DialogShell open onOpenChange={(open) => { if (!open) closePrompt() }} title="作品提交已截止" description="请根据实际情况确认是否参加，项目进度不会代替这项记录。">
    <div className="attendance-dialog__event"><span className="attendance-dialog__icon"><CalendarCheck size={24} /></span><div><strong>{title}</strong><span><Clock3 size={14} />作品提交截止：{formatDateTime(item.deadline)}</span></div></div>
    {item.status === 'attended' && <p className="inline-notice inline-notice--success">当前记录为「已确认参加」，可以更正为未参加。</p>}
    {item.status === 'absent' && <p className="inline-notice">当前记录为「已确认未参加」，可以更正为已参加。</p>}
    <div className="dialog__actions"><Button variant="ghost" onClick={closePrompt}>稍后处理</Button><Button variant="secondary" icon={<CalendarX size={16} />} onClick={() => answerPrompt(false)}>未参加</Button><Button variant="primary" icon={<CalendarCheck size={16} />} onClick={() => answerPrompt(true)}>确认参加</Button></div>
  </DialogShell>
}

export function NotificationPanel({ open, onOpenChange, trigger }: { open: boolean; onOpenChange: (open: boolean) => void; trigger: React.ReactNode }) {
  const { pending, requestPrompt } = useWorkspace()
  return <div className="notification-anchor">
    {trigger}
    {open && <>
      <button className="popover-scrim" aria-label="关闭通知" onClick={() => onOpenChange(false)} />
      <section className="notification-panel" aria-label="通知" data-overlay-open="true">
        <header><div><h2>通知</h2></div>{pending.length > 0 && <span className="count-badge">{pending.length}</span>}</header>
        {pending.length ? <div className="notification-list">{pending.map((item) => <button key={item.id} onClick={() => { onOpenChange(false); window.setTimeout(() => requestPrompt(item.id), 0) }}><span className="notification-list__icon"><Clock3 size={17} /></span><span><strong>确认参赛 · {item.title}</strong><small>作品提交已截止 · {formatDateTime(item.deadline)}</small></span><span className="notification-list__action">去确认</span></button>)}</div> : <div className="notification-empty"><CalendarCheck size={26} /><strong>没有待办</strong><p>错过截止的参赛询问会保留在这里。</p></div>}
        <footer>提醒只保存在本机，不发送外部消息。</footer>
      </section>
    </>}
  </div>
}
