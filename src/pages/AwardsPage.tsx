import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Award, Check, Clipboard, Download, FilePlus2, FileText, Medal, Plus, Quote, Sparkles, Trash2, Trophy, X } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { clsx } from 'clsx'
import { useWorkspace } from '../store/WorkspaceContext'
import type { AwardRecord, AwardType } from '../lib/types'
import { awardMarkdown, createReviewDraft, isConcreteAward } from '../lib/projects'
import { downloadText } from '../lib/calendar'
import { formatDate, uid } from '../lib/dates'
import { Button, DialogShell, EmptyState, Field, IconButton, SegmentedControl } from '../components/ui'
import '../styles/awards.css'

type ReviewFilter = 'all' | AwardType
type CreateRecordType = '参赛复盘' | '具体奖项'

const editorTypeOptions: { value: AwardType; label: string }[] = [
  { value: '参赛复盘', label: '参赛复盘' },
  { value: '具体奖项', label: '具体奖项' },
  { value: '待核对', label: '待核对' },
]

function reviewTitle(record: AwardRecord) {
  return record.award && record.award !== '参赛复盘' ? record.award : record.type
}

function ListEditor({ label, items, onChange, placeholder }: { label: string; items: string[]; onChange: (items: string[]) => void; placeholder: string }) {
  return <div className="review-list-editor"><span>{label}</span>{items.map((item, index) => <div key={index}><em>{String(index + 1).padStart(2, '0')}</em><input value={item} onChange={(event) => onChange(items.map((entry, itemIndex) => itemIndex === index ? event.target.value : entry))} placeholder={placeholder} /><IconButton label={`删除${label}第${index + 1}项`} onClick={() => onChange(items.filter((_, itemIndex) => itemIndex !== index))}><X size={14} /></IconButton></div>)}<button type="button" className="text-action" onClick={() => onChange([...items, ''])}><Plus size={13} />添加一项</button></div>
}

function ReviewEditor({ record, draft = false, onBack, onSave }: { record: AwardRecord; draft?: boolean; onBack: () => void; onSave?: (record: AwardRecord) => void }) {
  const { updateAward, removeAward, notify } = useWorkspace()
  const [edited, setEdited] = useState(record)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const current = draft ? edited : record
  const update = (patch: Partial<AwardRecord>) => draft ? setEdited((previous) => ({ ...previous, ...patch })) : updateAward(record.id, patch)
  const saveDisabled = current.type === '具体奖项' && !current.award.trim()
  const save = () => {
    if (!draft || saveDisabled) return
    onSave?.(edited)
  }
  const copyResume = async () => {
    try { await navigator.clipboard.writeText(current.resume); notify('简历表达已复制。') }
    catch { notify('浏览器未允许复制，请在简历素材框中手动选择。') }
  }

  return <div className="review-editor page">
    <button className="back-link" onClick={onBack}><ArrowLeft size={15} />{draft ? '放弃草稿并返回' : '返回成长档案'}</button>
    <header className="review-editor__header"><div><h1>{reviewTitle(current)}</h1><p>{current.competition} · {current.projectTitle || '未命名项目'}</p></div><div><Button variant="secondary" icon={<Clipboard size={15} />} onClick={() => void copyResume()}>复制简历表达</Button>{draft ? <Button variant="primary" icon={<Check size={15} />} disabled={saveDisabled} onClick={save}>保存到成长档案</Button> : <Button variant="primary" icon={<Download size={15} />} onClick={() => { downloadText(`uni-${current.id}-复盘.md`, awardMarkdown(current), 'text/markdown;charset=utf-8'); notify('复盘 Markdown 已导出。') }}>导出复盘</Button>}</div></header>
    <div className="review-editor__grid"><div className="review-editor__main">
      <section className="review-paper"><div className="review-paper__meta"><SegmentedControl label="记录类型" value={current.type} onChange={(type) => update({ type, award: type === '参赛复盘' ? '' : current.award === '参赛复盘' ? '' : current.award })} options={editorTypeOptions} /><span>{draft ? '未保存草稿' : `最后修改 ${formatDate(current.updatedAt.slice(0, 10))}`}</span></div><div className="review-result-row"><Field label="奖项名称" hint="仅具体奖项填写；以获奖通知为准"><input value={current.award} onChange={(event) => update({ award: event.target.value })} placeholder="例如：全国一等奖" disabled={current.type === '参赛复盘'} /></Field><Field label="结果日期"><input type="date" value={current.date} onChange={(event) => update({ date: event.target.value })} /></Field></div><Field label="参赛总结" hint="已根据项目节点生成草稿，请补充真实结果"><textarea value={current.reflection} onChange={(event) => update({ reflection: event.target.value })} className="review-reflection" /></Field><ListEditor label="做得好的地方" items={current.strengths} onChange={(strengths) => update({ strengths })} placeholder="具体行动与证据" /><ListEditor label="下次改进项" items={current.improvements} onChange={(improvements) => update({ improvements })} placeholder="下一次可以做得更好的事" /><ListEditor label="证据清单" items={current.evidence} onChange={(evidence) => update({ evidence })} placeholder="证书、作品链接或原始材料索引" /><Field label="简历素材" hint="请核对事实后复制"><textarea value={current.resume} onChange={(event) => update({ resume: event.target.value })} className="review-resume" /></Field></section>
    </div><aside className="review-editor__aside"><div className="review-evidence-note"><Quote size={22} /><h3>{draft ? '草稿尚未进入成长档案' : '证据索引不是成果证明'}</h3><p>{draft ? '修改只保留在当前编辑页。点击“保存到成长档案”才会新增记录；返回或放弃不会保存。' : '文件名和链接只帮你找回材料。导出前，请核对证书、获奖通知与最终作品。'}</p></div><div className="review-snapshot"><h3>记录概览</h3><dl><div><dt>赛事</dt><dd>{current.competition}</dd></div><div><dt>项目</dt><dd>{current.projectTitle || '未命名项目'}</dd></div><div><dt>记录类型</dt><dd>{current.type}</dd></div><div><dt>条目数量</dt><dd>{current.strengths.length + current.improvements.length + current.evidence.length}</dd></div></dl></div>{!draft && (confirmDelete ? <div className="delete-confirm"><strong>删除这条复盘？</strong><p>操作只影响本地成长档案，不会删除项目。</p><Button variant="danger" size="small" onClick={() => { removeAward(current.id); setConfirmDelete(false); onBack(); notify('复盘已删除，项目档案仍保留。') }}>确认删除</Button><Button variant="ghost" size="small" onClick={() => setConfirmDelete(false)}>取消</Button></div> : <button className="delete-review" onClick={() => setConfirmDelete(true)}><Trash2 size={13} />删除这条复盘</button>)}</aside></div>
  </div>
}

export default function AwardsPage() {
  const { awards, projects, competitions, addAward } = useWorkspace()
  const [searchParams, setSearchParams] = useSearchParams()
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [draft, setDraft] = useState<AwardRecord | null>(null)
  const savedDraftIds = useRef(new Set<string>())
  const [projectId, setProjectId] = useState(searchParams.get('project') ?? projects[0]?.id ?? '')
  const [recordType, setRecordType] = useState<CreateRecordType>('参赛复盘')
  const [awardName, setAwardName] = useState('')
  const [resultDate, setResultDate] = useState('')
  const [error, setError] = useState('')
  const selected = awards.find((record) => record.id === searchParams.get('review'))
  const filtered = useMemo(() => awards.filter((record) => filter === 'all' || record.type === filter), [awards, filter])
  const awardCount = awards.filter(isConcreteAward).length
  const evidenceCount = awards.reduce((sum, record) => sum + record.evidence.length, 0)
  const filterOptions: { value: ReviewFilter; label: string }[] = [
    { value: 'all', label: '全部记录' },
    { value: '参赛复盘', label: '参赛复盘' },
    { value: '具体奖项', label: '具体奖项' },
    ...(awards.some((record) => record.type === '待核对') ? [{ value: '待核对' as const, label: '待核对' }] : []),
  ]

  if (draft) return <ReviewEditor key={`draft-${draft.id}`} record={draft} draft onBack={() => setDraft(null)} onSave={(record) => {
    if (savedDraftIds.current.has(record.id) || awards.some((item) => item.id === record.id)) return
    savedDraftIds.current.add(record.id)
    addAward(record)
    setDraft(null)
    setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('project'); next.set('review', record.id); return next })
  }} />

  if (selected) return <ReviewEditor key={selected.id} record={selected} onBack={() => setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('review'); return next })} />

  const createReview = () => {
    const project = projects.find((item) => item.id === projectId)
    if (!project) { setError('请选择一个项目。'); return }
    if (recordType === '具体奖项' && !awardName.trim()) { setError('请填写奖项名称，或改为参赛复盘。'); return }
    const competition = competitions.find((item) => item.id === project.competitionId)
    const now = new Date().toISOString()
    const record: AwardRecord = {
      ...createReviewDraft(project, competition, recordType),
      ...(recordType === '具体奖项' ? { award: awardName.trim() } : {}),
      date: resultDate,
      id: uid('review'),
      createdAt: now,
      updatedAt: now,
    }
    setDraft(record)
    setCreateOpen(false)
    setAwardName('')
    setResultDate('')
    setError('')
    setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('project'); return next })
  }
  const openReview = (id: string) => setSearchParams((current) => { const next = new URLSearchParams(current); next.set('review', id); return next })

  return <div className="page awards-page">
    <header className="page-header"><div className="page-header__copy"><h1 className="page-title">获奖与复盘</h1><p className="page-description">不是另一张奖状墙，而是一套能追溯到项目、证据与下一次行动的成长档案。</p></div><div className="page-actions"><Button variant="primary" icon={<FilePlus2 size={16} />} onClick={() => setCreateOpen(true)}>新增参赛复盘</Button></div></header>
    <section className="award-stats"><div><span className="award-stats__icon"><Trophy size={19} /></span><span>已记录奖项<strong>{awardCount}</strong><small>以本人记录为准</small></span></div><div><span className="award-stats__icon"><FileText size={19} /></span><span>参赛复盘<strong>{awards.filter((record) => record.type === '参赛复盘').length}</strong><small>未获奖也值得沉淀</small></span></div><div><span className="award-stats__icon"><Medal size={19} /></span><span>证据线索<strong>{evidenceCount}</strong><small>索引，不代表已核验</small></span></div><div><span className="award-stats__icon"><Sparkles size={19} /></span><span>简历素材<strong>{awards.filter((record) => record.resume.trim()).length}</strong><small>复制前请再次核对</small></span></div></section>
    <div className="award-library-toolbar"><SegmentedControl label="复盘分类" value={filter} onChange={setFilter} options={filterOptions} /><span>{filtered.length} 条记录</span></div>
    {filtered.length ? <div className="review-timeline">{filtered.map((record) => <article className={clsx('review-card', record.type === '具体奖项' && 'review-card--award')} key={record.id}><div className="review-card__date"><strong>{record.date ? record.date.slice(8, 10) : '—'}</strong><span>{record.date ? `${record.date.slice(0, 4)}.${record.date.slice(5, 7)}` : '日期待补'}</span></div><button className="review-card__body" onClick={() => openReview(record.id)}><div className="review-card__type"><span>{record.type === '具体奖项' ? <Trophy size={13} /> : <FileText size={13} />}{reviewTitle(record)}</span><small>{record.type}</small></div><h2>{record.competition}</h2><h3>{record.projectTitle || '未命名项目'}</h3><p>{record.reflection.split('\n').find((line) => line.trim())}</p><footer><span>{record.strengths.length} 个优点 <i /> {record.improvements.length} 项改进 <i /> {record.evidence.length} 条证据</span><span>打开复盘 <ArrowRight size={13} /></span></footer></button></article>)}</div> : <EmptyState icon={<Award size={26} />} title={awards.length ? '这个分类还没有记录' : '把一次参赛变成可复用的经验'} description={awards.length ? '可以补充具体奖项，或保留未获奖项目的完整复盘。' : '从项目档案生成草稿，只整理已有事实，再由你补充结果与证据。'} action={<Button variant="primary" icon={<FilePlus2 size={16} />} onClick={() => setCreateOpen(true)}>新增参赛复盘</Button>} />}
    {createOpen && <DialogShell open onOpenChange={(open) => { if (!open) setCreateOpen(false) }} title="新增参赛复盘" description="仅生成可编辑草稿，放弃不会入档；核对项目事实后再点击“保存到成长档案”。"><div className="review-create"><Field label="来源项目" required><select value={projectId} onChange={(event) => setProjectId(event.target.value)}>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select></Field><SegmentedControl label="复盘类型" value={recordType} onChange={setRecordType} options={[{ value: '参赛复盘', label: '参赛复盘' }, { value: '具体奖项', label: '具体奖项' }]} />{recordType === '具体奖项' && <Field label="奖项名称" required><input value={awardName} onChange={(event) => setAwardName(event.target.value)} placeholder="例如：全国一等奖" /></Field>}<Field label="结果日期" hint="可稍后补录"><input type="date" value={resultDate} onChange={(event) => setResultDate(event.target.value)} /></Field>{!projects.length && <p className="form-error">请先到「我的项目」建立项目档案。</p>}{error && <p className="form-error" role="alert">{error}</p>}<div className="dialog__actions"><Button variant="ghost" onClick={() => setCreateOpen(false)}>取消</Button><Button variant="primary" icon={<Sparkles size={15} />} disabled={!projects.length} onClick={createReview}>生成并编辑草稿</Button></div></div></DialogShell>}
  </div>
}
