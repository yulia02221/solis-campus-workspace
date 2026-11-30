import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowUpRight, CalendarDays, Download, PencilLine, Save } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import guides from '../../../data/career-guides.json'
import { downloadText } from '../../lib/calendar'
import { blankReview, extractRequirements, preparationChanges, resumeMaterials, reviewLabels, type Material, type Preparation, type RequirementReview, type ResumeFile } from '../../lib/careerPreparation'
import { api, readFileBase64, type CareerApplication } from '../../lib/solis'
import { useWorkspace } from '../../store/WorkspaceContext'
import { Button } from '../ui'
import { CareerEvidence } from './CareerEvidence'

const recordsUrl = '/spaces?space=career&view=applications'
interface SavedDraft { preparation: Preparation; resumeFile: ResumeFile | null }
interface GuideMaterial { guide: string; content: string }
interface Props { job: CareerApplication; onEdit: () => void; onInterview: () => void }

export function CareerJobPreparation({ job, onEdit, onInterview }: Props) {
  const { awards } = useWorkspace()
  const navigate = useNavigate()
  const endpoint = '/api/career/applications/' + job.id
  const [saved, setSaved] = useState<SavedDraft | null>(null)
  const [draft, setDraft] = useState<Preparation | null>(null)
  const [guideMaterials, setGuideMaterials] = useState<GuideMaterial[]>([])
  const [fileChange, setFileChange] = useState<File | null>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    api<SavedDraft & { materials: GuideMaterial[] }>(endpoint + '/preparation', { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      setSaved(result)
      setDraft(result.preparation)
      setGuideMaterials(result.materials)
    }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [endpoint, reload])

  const attached = fileChange === undefined ? saved?.resumeFile ?? null : null
  const materials = useMemo<Material[]>(() => [
    ...guideMaterials.map((item) => ({ id: 'guide:' + item.guide, title: (guides.find((guide) => guide.id === item.guide)?.name ?? item.guide) + '手册', text: item.content })),
    ...awards.flatMap((award) => (award.resume.trim().match(/[\s\S]{1,4000}/g) ?? []).map((text, index) => ({
      id: 'award:' + award.id + ':' + index, title: (award.projectTitle || award.competition || '竞赛复盘').slice(0, 240), text,
    }))),
    ...resumeMaterials(attached),
  ], [guideMaterials, awards, attached])
  const changes = saved && draft ? preparationChanges(saved.preparation, draft) : null
  const dirty = Boolean(changes && (Object.keys(changes.fields).length || changes.reviews.length || fileChange !== undefined))
  const evidence = [...new Set(draft?.reviews.filter((row) => row.status === 'confirmed' && row.evidence.trim()).map((row) => row.evidence.trim()))]
  const unusedEvidence = evidence.filter((text) => !draft?.resume_text.includes(text))

  function edit(fields: Partial<Preparation>) {
    setDraft((current) => current && { ...current, ...fields })
    setNotice('')
    setError('')
  }

  function changeReview(row: RequirementReview) {
    if (!draft) return
    const next = draft.reviews.filter((item) => item.requirement !== row.requirement)
    if (row.evidence || row.status !== 'pending') next.push(row)
    edit({ reviews: next })
  }

  function chooseFile(file: File) {
    if (!/\.(pdf|docx)$/i.test(file.name) || file.size > 4 * 1024 * 1024) { setError('请选择 4 MiB 以内的 PDF 或 DOCX。'); return }
    setFileChange(file)
    setError('')
    setNotice('')
  }

  async function save() {
    if (busy || !changes) return false
    if (!dirty) return true
    const missing = changes.reviews.find((row) => row.status === 'confirmed' && !row.evidence.trim())
    if (missing) { setError('请为“' + missing.requirement + '”填写依据。'); return false }
    setBusy(true)
    setError('')
    try {
      const attachment = fileChange ? { name: fileChange.name, base64: await readFileBase64(fileChange) } : fileChange
      const result = await api<SavedDraft>(endpoint + '/preparation', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...changes, attachment }),
      })
      setSaved(result)
      setDraft(result.preparation)
      setFileChange(undefined)
      setNotice('准备稿已保存')
      return true
    } catch (reason) { setError(reason instanceof Error ? reason.message : '准备稿保存失败。'); return false }
    finally { setBusy(false) }
  }

  function exportDraft() {
    if (!draft) return
    const lines = ['# ' + job.company + ' · ' + job.position, '', job.url, '', '## 招聘原文', draft.description, '', '## 要求与经历对照']
    const byRequirement = new Map(draft.reviews.map((row) => [row.requirement, row]))
    for (const requirement of new Set([...extractRequirements(draft.description), ...byRequirement.keys()])) {
      const row = byRequirement.get(requirement) ?? blankReview(requirement)
      lines.push('', '### ' + requirement, reviewLabels[row.status], row.evidence)
      if (row.source) lines.push('素材来源：' + row.source)
    }
    lines.push('', '## 投递材料', draft.resume_version, fileChange?.name ?? attached?.name ?? '', draft.resume_text, '', '## 面试想问', draft.questions)
    downloadText(job.company + '-' + job.position + '-岗位准备稿.md', lines.join('\n'), 'text/markdown;charset=utf-8')
  }

  return <>
    <header className="page-header">
      <div className="page-header__copy">
        <Link className="career-back" to={recordsUrl} onClick={(event) => {
          if (!dirty || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          void save().then((ok) => { if (ok) navigate(recordsUrl) })
        }}><ArrowLeft size={13} />返回投递记录</Link>
        <h1 className="page-title">{job.position}</h1><p className="page-description">{job.company} · {job.stage}
          {job.url && <a className="career-job-link" href={job.url} target="_blank" rel="noreferrer">招聘链接<ArrowUpRight size={13} /></a>}</p>
      </div>
      <div className="page-actions"><Button disabled={busy} icon={<PencilLine size={15} />} onClick={onEdit}>编辑岗位</Button>
        <Button disabled={!draft || busy} icon={<CalendarDays size={15} />} onClick={async () => { if (await save()) onInterview() }}>安排面试</Button></div>
    </header>
    {!draft ? <div role={error ? 'alert' : 'status'}>{error || '正在读取岗位准备稿…'}{error && <button className="text-button" onClick={() => { setError(''); setReload((n) => n + 1) }}>重试</button>}</div> :
      <form className="career-job-prep" onSubmit={(event) => { event.preventDefault(); void save() }}>
        <fieldset className="career-job-prep__grid" disabled={busy}>
          <div className="career-guide__column">
            <section className="career-paper"><h2><label htmlFor="career-job-description">招聘原文</label></h2>
              <textarea id="career-job-description" rows={4} maxLength={24000} value={draft.description}
                onChange={(event) => edit({ description: event.target.value })} placeholder="粘贴岗位职责和任职要求" /></section>
            <CareerEvidence description={draft.description} reviews={draft.reviews} materials={materials} change={changeReview} />
          </div>
          <div className="career-guide__column">
            <section className="career-paper"><h2>投递材料</h2>
              <label className="career-prep-field">简历版本<input maxLength={120} value={draft.resume_version} onChange={(event) => edit({ resume_version: event.target.value })} placeholder="例如：秋招数据分析版" /></label>
              <div className="career-resume-file">
                {attached && <a className="text-button" href={endpoint + '/resume'} download><Download size={14} />{attached.name}</a>}
                {fileChange && <span>{fileChange.name} · 等待保存</span>}
                {fileChange === null && saved?.resumeFile && <span>保存后移除 {saved.resumeFile.name}</span>}
                <div className="career-upload-line">
                  <label className="career-file-control">{attached || fileChange ? '替换简历原件' : '上传简历原件'}
                    <input type="file" accept=".pdf,.docx" onChange={(event) => {
                      const file = event.target.files?.[0]
                      if (file) chooseFile(file)
                      event.target.value = ''
                    }} /></label>
                  {fileChange !== undefined ? <button type="button" className="text-button" onClick={() => { setFileChange(undefined); setError('') }}>撤销文件改动</button> :
                    attached && <button type="button" className="text-button" onClick={() => { setFileChange(null); setNotice('') }}>移除原件</button>}
                </div>
                <small>{attached && !attached.text ? '已保留原件，文件中没有可引用的文字。' : 'PDF 或 DOCX，最大 4 MiB。'}</small>
              </div>
              <label className="career-prep-field">投递版项目经历<textarea rows={4} maxLength={24000} value={draft.resume_text} onChange={(event) => edit({ resume_text: event.target.value })} /></label>
              {unusedEvidence.length > 0 && <button type="button" className="text-button" onClick={() => {
                const text = [draft.resume_text, ...unusedEvidence].filter(Boolean).join('\n\n')
                if (text.length > 24000) setError('项目经历超过 24000 字，请先精简正文。')
                else edit({ resume_text: text })
              }}>带入已确认的经历</button>}
            </section>
            <section className="career-paper"><h2><label htmlFor="career-job-questions">面试想问</label></h2>
              <textarea id="career-job-questions" rows={3} maxLength={4000} value={draft.questions} onChange={(event) => edit({ questions: event.target.value })} placeholder="记下想向这家公司核实的问题" /></section>
          </div>
        </fieldset>
        <div className="career-job-prep__footer">
          {error ? <span role="alert" className="career-save-error">{error}</span> : <span role="status">{busy ? '正在保存…' : dirty ? '有未保存的修改' : notice}</span>}
          <Button type="button" icon={<Download size={15} />} onClick={exportDraft}>导出准备稿</Button>
          <Button type="submit" variant="primary" icon={<Save size={15} />} disabled={!dirty || busy}>保存准备稿</Button>
        </div>
      </form>}
  </>
}
