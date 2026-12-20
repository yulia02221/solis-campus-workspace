import { useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { api, type CareerApplication, type CareerRecords } from '../../lib/solis'
import { SolisDialog } from './SolisDialog'

interface Props {
  application: CareerApplication | null
  initialPosition?: string
  interviewCount: number
  stages: string[]
  onClose: () => void
  onSaved: (records: CareerRecords, prepareId?: string) => void
}

export function CareerApplicationDialog({ application, initialPosition, interviewCount, stages, onClose, onSaved }: Props) {
  const [id] = useState(() => application?.id ?? crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(false)
  const companyRef = useRef<HTMLInputElement>(null)
  const close = () => { if (!busy) onClose() }

  async function persist(remove: boolean, fields: Record<string, FormDataEntryValue> = {}) {
    setError('')
    setBusy(true)
    try {
      const path = remove ? '/api/career/applications/remove' : '/api/career/applications'
      const result = await api<CareerRecords>(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...fields }),
      })
      const openPreparation = !remove && !application && typeof fields.description === 'string' && fields.description.trim()
      onSaved(result, openPreparation ? id : undefined)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '岗位记录保存失败。')
      setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || removing) return
    void persist(false, Object.fromEntries(new FormData(event.currentTarget)))
  }

  return <SolisDialog titleId="career-editor-title" onClose={close} initialFocusRef={companyRef} className="career-dialog">
    <div className="solis-dialog__header">
      <h2 id="career-editor-title">{application ? '编辑岗位' : '记录岗位'}</h2>
      <button className="solis-icon-button" type="button" onClick={close} disabled={busy} aria-label="关闭"><X size={18} /></button>
    </div>
    <form onSubmit={submit}>
      <fieldset disabled={busy || removing}>
        <label className="solis-field"><span>公司名称</span><input name="company" ref={companyRef} defaultValue={application?.company} required maxLength={100} /></label>
        <label className="solis-field"><span>岗位名称</span><input name="position" defaultValue={application?.position ?? initialPosition} required maxLength={100} /></label>
        <div className="solis-field-row">
          <label className="solis-field"><span>投递阶段</span><select name="stage" defaultValue={application?.stage ?? stages[0]}>{stages.map((stage) => <option key={stage}>{stage}</option>)}</select></label>
          <label className="solis-field"><span>跟进日期（选填）</span><input type="date" name="follow_up" defaultValue={application?.follow_up} /></label>
        </div>
        <label className="solis-field"><span>岗位链接（选填）</span><input name="url" type="url" placeholder="https://" maxLength={2048} defaultValue={application?.url} /></label>
        {!application && <label className="solis-field"><span>招聘原文（选填）</span><textarea name="description" rows={4} maxLength={24000} placeholder="粘贴岗位职责和任职要求，保存后对照自己的经历" /></label>}
      </fieldset>
      {error && <p className="solis-error" role="alert">{error}</p>}
      {removing ? <>
        <p className="career-remove-question" role="alert">删除「{application?.company} · {application?.position}」及其准备稿和简历原件？{interviewCount > 0 && `关联的 ${interviewCount} 场面试及笔记也会删除。`}</p>
        <div className="solis-dialog__actions">
          <button type="button" className="solis-button is-ghost" disabled={busy} onClick={() => setRemoving(false)}>保留记录</button>
          <button type="button" className="solis-button career-delete" disabled={busy} onClick={() => void persist(true)}>确认删除</button>
        </div>
      </> : <div className="solis-dialog__actions">
        {application && <button type="button" className="solis-button career-remove" disabled={busy} onClick={() => { setError(''); setRemoving(true) }}>删除记录</button>}
        <button type="button" className="solis-button is-ghost" disabled={busy} onClick={close}>取消</button>
        <button className="solis-button is-primary" disabled={busy}>{busy ? '保存中…' : '保存岗位'}</button>
      </div>}
    </form>
  </SolisDialog>
}
