import { useRef, useState, type FormEvent } from 'react'
import { format } from 'date-fns'
import { CalendarDays, CalendarPlus, ChevronRight, MapPin, NotebookPen, Video, X } from 'lucide-react'
import { Link } from 'react-router'
import { buildInterviewIcs, downloadText } from '../../lib/calendar'
import { isValidHttpUrl } from '../../lib/dates'
import { api, type CareerApplication, type CareerInterview, type CareerRecords } from '../../lib/solis'
import { IconButton } from '../ui'
import { SolisDialog } from './SolisDialog'

export type InterviewEditor = { applicationId: string; interview?: CareerInterview }

interface AgendaProps extends CareerRecords {
  now: number
  onEdit: (editor: InterviewEditor) => void
}

export function CareerInterviews({ applications, interviews, now, onEdit }: AgendaProps) {
  if (!interviews.length) return <div className="registration-empty"><CalendarDays size={18} /><div>
    <strong>还没有面试日程</strong>{!applications.length && <p>先记录一个岗位，就可以为它安排笔试和各轮面试。</p>}
  </div></div>
  const jobs = new Map(applications.map((job) => [job.id, job]))
  const upcoming = interviews.filter((item) => Date.parse(item.starts_at) >= now)
  const past = interviews.filter((item) => Date.parse(item.starts_at) < now).reverse()

  return <div className="career-agenda">{[{ name: '即将开始', items: upcoming }, { name: '过往面试', items: past }].map(({ name, items }) =>
    items.length > 0 && <section className="directory" key={name} aria-label={name}><div className="directory__header"><h2>{name}</h2></div>
      <div className="competition-list">{items.map((item) => {
        const job = jobs.get(item.application_id)!
        const date = new Date(item.starts_at)
        return <article className="competition-row career-interview-row" key={item.id}>
          <button className="career-interview-open" onClick={() => onEdit({ applicationId: job.id, interview: item })}>
            <time dateTime={item.starts_at}><strong>{format(date, 'MM/dd')}</strong><span>{format(date, 'HH:mm')}</span></time>
            <span className="competition-row__copy"><span className="competition-row__meta">{item.round} · {date.getFullYear()}</span>
              <strong>{job.company} · {job.position}</strong>{item.location && <small><MapPin size={12} />{item.location}</small>}
            </span><ChevronRight size={16} />
          </button>
          <Link className="icon-button" to={'/spaces?space=career&view=applications&job=' + encodeURIComponent(job.id)} aria-label={'查看' + job.company + job.position + '的准备稿'} title="岗位准备稿"><NotebookPen size={17} /></Link>
          {isValidHttpUrl(item.location) && <a className="icon-button" href={item.location} target="_blank" rel="noreferrer" aria-label={'进入' + job.company + item.round + '会议'} title="进入会议"><Video size={17} /></a>}
          <IconButton label={'导出' + job.company + item.round + '日历'} onClick={() => downloadText(job.company + '-' + item.round + '.ics', buildInterviewIcs(item, job), 'text/calendar;charset=utf-8')}><CalendarPlus size={17} /></IconButton>
        </article>
      })}</div>
    </section>
  )}</div>
}

interface DialogProps {
  editor: InterviewEditor
  applications: CareerApplication[]
  rounds: string[]
  onClose: () => void
  onSaved: (records: CareerRecords) => void
}

export function CareerInterviewDialog({ editor, applications, rounds, onClose, onSaved }: DialogProps) {
  const item = editor.interview
  const [id] = useState(() => item?.id ?? crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const startsRef = useRef<HTMLInputElement>(null)
  const close = () => { if (!busy) onClose() }

  async function persist(fields?: Record<string, FormDataEntryValue>) {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const result = await api<CareerRecords>(fields ? '/api/career/interviews' : '/api/career/interviews/remove', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...fields }),
      })
      onSaved(result)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '面试日程保存失败。')
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (removing || busy) return
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    const time = new Date(String(fields.starts_at))
    if (!Number.isFinite(time.getTime()) || format(time, "yyyy-MM-dd'T'HH:mm") !== fields.starts_at) {
      setError('请填写有效的本地日期和时间。')
      return
    }
    void persist({ ...fields, starts_at: time.toISOString() })
  }

  return <SolisDialog titleId="interview-editor-title" onClose={close} initialFocusRef={startsRef} className="career-dialog">
    <div className="solis-dialog__header"><h2 id="interview-editor-title">{item ? '编辑面试' : '安排面试'}</h2>
      <button type="button" className="solis-icon-button" aria-label="关闭" disabled={busy} onClick={close}><X size={18} /></button>
    </div>
    <form onSubmit={submit}><fieldset disabled={removing || busy}>
      <label className="solis-field"><span>关联岗位</span><select name="application_id" required defaultValue={editor.applicationId}>
        <option value="" disabled>选择岗位</option>{applications.map((job) => <option value={job.id} key={job.id}>{job.company} · {job.position}</option>)}
      </select></label>
      <div className="solis-field-row">
        <label className="solis-field"><span>轮次</span><select name="round" defaultValue={item?.round ?? '初面'}>{rounds.map((round) => <option key={round}>{round}</option>)}</select></label>
        <label className="solis-field"><span>开始时间</span><input ref={startsRef} name="starts_at" type="datetime-local" required defaultValue={item ? format(new Date(item.starts_at), "yyyy-MM-dd'T'HH:mm") : ''} /></label>
      </div>
      <label className="solis-field"><span>地点或会议链接（选填）</span><input name="location" maxLength={500} defaultValue={item?.location} /></label>
      <label className="solis-field"><span>面试笔记（选填）</span><textarea name="notes" maxLength={4000} defaultValue={item?.notes} placeholder="待确认的问题、面试反馈或下一步" rows={3} /></label>
    </fieldset>
    {error && <p className="solis-error" role="alert">{error}</p>}
    {removing ? <><p className="career-remove-question" role="alert">删除这场{item?.round}及其笔记？</p>
      <div className="solis-dialog__actions"><button type="button" className="solis-button is-ghost" disabled={busy} onClick={() => setRemoving(false)}>保留面试</button>
        <button type="button" className="solis-button career-delete" disabled={busy} onClick={() => void persist()}>确认删除</button></div></> :
      <div className="solis-dialog__actions">
        {item && <button type="button" className="solis-button career-remove" disabled={busy} onClick={() => setRemoving(true)}>删除面试</button>}
        <button type="button" className="solis-button is-ghost" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="solis-button is-primary" disabled={busy}>{busy ? '保存中…' : '保存面试'}</button>
      </div>}
    </form>
  </SolisDialog>
}
