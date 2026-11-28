import { useState, type FormEvent } from 'react'
import { CalendarClock, ShieldCheck } from 'lucide-react'
import { useWorkspace } from '../store/WorkspaceContext'
import type { Competition, ScheduleDateKey, ScheduleRecord, VerifiedSchedule } from '../lib/types'
import { validateSchedule } from '../lib/competitions'
import { formatDateTime } from '../lib/dates'
import { Button, DialogShell, Field } from './ui'

const fields: { key: ScheduleDateKey; label: string; hint: string }[] = [
  { key: 'registrationStart', label: '报名开始', hint: '可留空' },
  { key: 'registrationEnd', label: '报名截止', hint: '可留空' },
  { key: 'submissionEnd', label: '作品提交截止', hint: '参赛确认只依据这一项' },
  { key: 'competitionStart', label: '比赛开始', hint: '可留空' },
]

function dateOnly(value: string | undefined) {
  return value?.split('T')[0] ?? ''
}

function ScheduleForm({ saved, onSave, onClose }: { saved?: ScheduleRecord; onSave: (schedule: VerifiedSchedule) => void; onClose: () => void }) {
  const [dates, setDates] = useState<Record<ScheduleDateKey, string>>(() => Object.fromEntries(fields.map((field) => [field.key, dateOnly(saved?.dates[field.key])])) as Record<ScheduleDateKey, string>)
  const [submissionTime, setSubmissionTime] = useState(() => saved?.submissionTime || saved?.dates.submissionEnd.split('T')[1]?.slice(0, 5) || '')
  const [source, setSource] = useState(saved?.source ?? '')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const normalizedSource = source.trim()
    const message = validateSchedule(dates, submissionTime, normalizedSource, { allowEmpty: Boolean(saved) })
    if (message) { setError(message); return }
    if (!confirmed) { setError('请确认已对照官方公告核对日期。'); return }
    onSave({ dates, submissionTime: submissionTime || undefined, source: normalizedSource, confirmedAt: new Date().toISOString() })
  }

  return <form onSubmit={submit} className="schedule-form">
    <div className="inline-notice"><ShieldCheck size={16} /><span>保存后优先使用这份个人赛程快照；旧版本会保留在核实记录中。两个报名日期均留空时才使用官方赛项窗口，作品截止留空则保持未知。</span></div>
    <div className="form-grid">
      {fields.map((field) => <Field key={field.key} label={field.label} hint={field.hint}><input type="date" value={dates[field.key]} onChange={(event) => setDates((current) => ({ ...current, [field.key]: event.target.value }))} /></Field>)}
      <Field label="作品提交时刻（北京时间）" hint="例如 14:00；只给日期时留空"><input type="time" value={submissionTime} onChange={(event) => setSubmissionTime(event.target.value)} /></Field>
    </div>
    <Field label="官方公告链接" required hint="仅接受不含内嵌用户名或密码的 HTTP(S) 地址"><input type="url" value={source} onChange={(event) => setSource(event.target.value)} placeholder="https://example.edu.cn/notice" aria-invalid={Boolean(error && !source)} /></Field>
    <label className="check-row"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>我已对照官方公告核对这些日期</span></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    {saved && <div className="schedule-current"><CalendarClock size={16} /><span>当前核实于 {formatDateTime(saved.confirmedAt)}，共有 {saved.history?.length ?? 0} 条历史记录。</span></div>}
    <div className="dialog__actions"><Button type="button" variant="ghost" onClick={onClose}>取消</Button><Button type="submit" variant="primary" icon={<ShieldCheck size={16} />}>保存核实赛程</Button></div>
  </form>
}

export function ScheduleEditor({ competition, open, onOpenChange }: { competition: Competition; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { schedules, saveSchedule } = useWorkspace()
  const saved = schedules[competition.id]
  return <DialogShell open={open} onOpenChange={onOpenChange} title={saved ? '更新已核实赛程' : '录入已核实赛程'} description={`${competition.shortTitle} · 日期按公告精度填写，时间均按北京时间。`} wide>
    {open && <ScheduleForm key={`${competition.id}-${saved?.confirmedAt ?? 'new'}`} saved={saved} onClose={() => onOpenChange(false)} onSave={(schedule) => { saveSchedule(competition.id, schedule); onOpenChange(false) }} />}
  </DialogShell>
}
