import { useEffect, useState } from 'react'
import { ArrowLeft, Download, FileText, Plus, Save } from 'lucide-react'
import { Link } from 'react-router'
import type guides from '../../../data/career-guides.json'
import { downloadText } from '../../lib/calendar'
import { api } from '../../lib/solis'
import { useWorkspace } from '../../store/WorkspaceContext'
import { Button } from '../ui'

type Guide = (typeof guides)[number]
type Notes = Record<string, string>

interface Props {
  guide: Guide
  directorySearch: string
  canRecord: boolean
  onRecord: () => void
  onResume: (material: string) => void
}

export function CareerGuide({ guide, directorySearch, canRecord, onRecord, onResume }: Props) {
  const { awards } = useWorkspace()
  const [saved, setSaved] = useState<Notes | null>(null)
  const [notes, setNotes] = useState<Notes>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [reload, setReload] = useState(0)
  const endpoint = '/api/career/guides/' + guide.id + '/notes'
  const materials = awards.filter((award) => award.resume.trim())
  const changes = Object.fromEntries(Object.entries(notes).filter(([key, value]) => value !== (saved?.[key] ?? '')))
  const dirty = Object.keys(changes).length > 0

  useEffect(() => {
    const controller = new AbortController()
    api<{ notes: Notes }>(endpoint, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return
      setSaved(result.notes)
      setNotes(result.notes)
    }).catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [endpoint, reload])

  function edit(key: string, value: string) {
    setNotes((current) => ({ ...current, [key]: value }))
    setJustSaved(false)
  }

  async function save() {
    if (busy) return false
    if (!dirty) return true
    setError('')
    setBusy(true)
    try {
      const result = await api<{ notes: Notes }>(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes),
      })
      setSaved(result.notes)
      setNotes(result.notes)
      setJustSaved(true)
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '笔记保存失败。')
      return false
    } finally { setBusy(false) }
  }

  function exportDraft() {
    const lines = ['# ' + guide.name + ' · 求职准备稿', '', '## 作品练习 · ' + guide.exercise, guide.brief, '', '交付物：' + guide.deliverable,
      '', '## 我的简历素材', notes.material || '', '', '## 面试自测']
    for (const question of guide.questions) lines.push('', '### ' + question.prompt, notes[question.id] || '', '', '参考思路：' + question.hint)
    downloadText(guide.name + '-求职准备稿.md', lines.join('\n'), 'text/markdown;charset=utf-8')
  }

  return <>
    <header className="page-header">
      <div className="page-header__copy"><Link className="career-back" to={{ search: directorySearch }}><ArrowLeft size={13} />返回岗位目录</Link>
        <h1 className="page-title">{guide.name}</h1><p className="page-description">{guide.work}</p>
      </div>
      <div className="page-actions">
        <Button icon={<FileText size={15} />} disabled={!saved || busy} onClick={async () => { if (await save()) onResume(notes.material?.trim() ?? '') }}>准备简历</Button>
        <Button variant="primary" icon={<Plus size={15} />} disabled={!canRecord || busy} onClick={async () => { if (await save()) onRecord() }}>记录岗位</Button>
      </div>
    </header>
    <form className="career-guide" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <div className="career-guide__columns">
        <div className="career-guide__column">
          <section className="career-paper">
            <h2>作品练习</h2><h3>{guide.exercise}</h3><p>{guide.brief}</p>
            <h4>交付物</h4><p>{guide.deliverable}</p>
          </section>
          <section className="career-paper">
            <h2><label htmlFor="career-material">我的简历素材</label></h2><p>{guide.evidence}</p>
            <textarea id="career-material" rows={4} maxLength={4000} disabled={!saved || busy} value={notes.material ?? ''}
              onChange={(event) => edit('material', event.target.value)} placeholder="写下你的行动、结果和能展示的作品" />
            {materials.length > 0 && <label className="career-import"><span>引用竞赛复盘</span>
              <select value="" disabled={!saved || busy} onChange={(event) => {
                const match = materials.find((item) => item.id === event.target.value)
                if (match) edit('material', [notes.material, match.resume].filter(Boolean).join('\n\n'))
              }}><option value="">选择已有简历素材</option>{materials.map((record) =>
                <option key={record.id} value={record.id} disabled={((notes.material?.length ?? 0) + record.resume.length + (notes.material ? 2 : 0)) > 4000}>{record.projectTitle || record.competition}</option>)}</select>
            </label>}
          </section>
        </div>
        <section className="career-paper career-practice">
          <h2>面试自测</h2>
          {guide.questions.map((question) => <div className="career-question" key={question.id}>
            <h3><label htmlFor={'answer-' + question.id}>{question.prompt}</label></h3>
            <details><summary>参考思路</summary><p>{question.hint}</p></details>
            <textarea id={'answer-' + question.id} rows={3} maxLength={4000} disabled={!saved || busy} value={notes[question.id] ?? ''}
              onChange={(event) => edit(question.id, event.target.value)} placeholder="写下你的回答" />
          </div>)}
        </section>
      </div>
      {error && <p className="inline-notice inline-notice--warning" role="alert">{error}
        {!saved && <button type="button" className="text-button" onClick={() => { setError(''); setReload((value) => value + 1) }}>重新读取笔记</button>}</p>}
      <div className="career-guide__actions">
        <span role="status">{busy ? '保存中…' : justSaved ? '笔记已保存' : dirty ? '有未保存的修改' : !saved && !error ? '正在读取笔记…' : ''}</span>
        <Button type="button" icon={<Download size={15} />} disabled={!saved} onClick={exportDraft}>导出准备稿</Button>
        <Button type="submit" variant="primary" icon={<Save size={15} />} disabled={!saved || !dirty || busy}>保存笔记</Button>
      </div>
    </form>
  </>
}
