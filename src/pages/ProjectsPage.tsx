import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Bot, CalendarDays, Check, ChevronRight, Download, ExternalLink, File, FileJson, FileText, FolderOpen, FolderPlus, Link2, MessageSquare, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react'
import { useNavigate, useSearchParams } from 'react-router'
import { clsx } from 'clsx'
import { useWorkspace } from '../store/WorkspaceContext'
import type { ChatSource, CompetitionProject, ProjectLink } from '../lib/types'
import { buildSkillDraft, isCodeProject, isDocumentProject, projectMarkdown, projectProgress } from '../lib/projects'
import { downloadText } from '../lib/calendar'
import { formatShortDate, isValidHttpUrl, uid } from '../lib/dates'
import { Button, DialogShell, EmptyState, Field, IconButton, ProgressBar, SegmentedControl, StatusDot } from '../components/ui'
import { ProjectCreateDialog } from '../components/ProjectCreateDialog'
import { AgentChat } from '../components/AgentChat'
import '../styles/projects.css'

type ProjectFilter = 'all' | 'code' | 'document'

function ProjectWorkspace({ project, onBack }: { project: CompetitionProject; onBack: () => void }) {
  const { competitions, schedules, updateProject, notify } = useWorkspace()
  const navigate = useNavigate()
  const competition = competitions.find((item) => item.id === project.competitionId)
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = searchParams.get('panel') === 'agent' ? 'agent' : 'workspace'
  const setTab = (next: 'workspace' | 'agent') => setSearchParams((current) => {
    const updated = new URLSearchParams(current)
    if (next === 'agent') updated.set('panel', 'agent')
    else updated.delete('panel')
    return updated
  })
  const [milestone, setMilestone] = useState('')
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkLabel, setLinkLabel] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [linkError, setLinkError] = useState('')
  const [skillOpen, setSkillOpen] = useState(false)
  const [skillDraft, setSkillDraft] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const progress = projectProgress(project)

  const addMilestone = (event: FormEvent) => {
    event.preventDefault()
    if (!milestone.trim()) return
    updateProject(project.id, (current) => ({ ...current, milestones: [...current.milestones, { id: uid('milestone'), title: milestone.trim(), done: false }] }))
    setMilestone('')
  }

  const addFiles = (files: FileList | null) => {
    if (!files?.length) return
    const indexed = Array.from(files).map((file) => ({ id: uid('file'), name: file.name, kind: file.name.split('.').pop()?.toLowerCase() || 'file', size: file.size }))
    updateProject(project.id, (current) => ({ ...current, files: [...current.files, ...indexed] }))
    notify(`已记录 ${indexed.length} 个文件索引；原文仍由你本地保管。`)
    if (fileRef.current) fileRef.current.value = ''
  }

  const addLink = (event: FormEvent) => {
    event.preventDefault()
    if (!linkLabel.trim() || !isValidHttpUrl(linkUrl)) { setLinkError('请填写名称和有效的 HTTP(S) 链接。'); return }
    const link: ProjectLink = { id: uid('link'), label: linkLabel.trim(), url: linkUrl }
    updateProject(project.id, (current) => ({ ...current, links: [...current.links, link] }))
    setLinkOpen(false); setLinkLabel(''); setLinkUrl(''); setLinkError('')
  }

  const exportProject = () => {
    downloadText(`uni-${project.id}.json`, JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), project }, null, 2), 'application/json;charset=utf-8')
    notify('项目档案 JSON 已导出。')
  }

  const openSkill = () => { setSkillDraft(project.skillDraft || buildSkillDraft(project, competition)); setSkillOpen(true) }
  const saveSkill = () => { updateProject(project.id, (current) => ({ ...current, skillDraft })); downloadText(`uni-${project.id}-SKILL.md`, skillDraft, 'text/markdown;charset=utf-8'); notify('Skill 草稿已下载；未安装到技能系统。') }

  const navigateSource = (source: ChatSource) => {
    setTab('workspace')
    window.setTimeout(() => document.getElementById(`project-${source.toLowerCase()}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  }

  return <div className="page project-workspace">
    <button className="back-link" onClick={onBack}><ArrowLeft size={15} />返回我的项目</button>
    <header className="project-workspace__header"><div className="project-workspace__title"><h1>{project.title}</h1><p>{project.summary}</p><div><button onClick={() => navigate(`/workspace/competition?open=${project.competitionId}`)}><CalendarDays size={13} />{competition?.shortTitle ?? project.competitionId}<ChevronRight size={13} /></button><span>更新于 {formatShortDate(project.updatedAt.slice(0, 10))}</span></div></div><div className="project-workspace__actions"><Button variant="secondary" icon={<Download size={15} />} onClick={() => { downloadText(`uni-${project.id}-对话.md`, projectMarkdown(project, competition), 'text/markdown;charset=utf-8'); notify('项目对话已导出。') }}>导出对话</Button><Button variant="secondary" icon={<FileJson size={15} />} onClick={exportProject}>导出档案</Button><Button variant="primary" icon={<Sparkles size={15} />} onClick={openSkill}>提炼 Skill</Button></div></header>

    <div className="project-overview-bar"><div className="project-progress-large"><span className="project-progress-large__number">{progress}<small>%</small></span><div><strong>项目完成度</strong><ProgressBar value={progress} label={`${project.title}完成度`} /><span>{project.milestones.filter((item) => item.done).length} / {project.milestones.length} 个节点完成</span></div></div><div className="project-quick-stats"><div><FileText size={16} /><strong>{project.files.length}</strong><span>资料索引</span></div><div><Link2 size={16} /><strong>{project.links.length}</strong><span>作品链接</span></div><div><MessageSquare size={16} /><strong>{project.messages.length}</strong><span>对话消息</span></div></div><label className="stage-select"><span>当前阶段</span><select value={project.stage} onChange={(event) => updateProject(project.id, (current) => ({ ...current, stage: event.target.value }))}><option>明确问题</option><option>筹备中</option><option>进行中</option><option>冲刺中</option><option>已归档</option></select></label></div>

    <div className="project-tabs"><SegmentedControl label="项目视图" value={tab} onChange={setTab} options={[{ value: 'workspace', label: '项目工作台', icon: <FolderOpen size={15} /> }, { value: 'agent', label: '项目 Agent', icon: <Bot size={15} /> }]} /><Button variant="secondary" size="small" icon={<FileText size={14} />} onClick={() => navigate(`/workspace/competition/awards?project=${project.id}`)}>整理复盘</Button></div>

    {tab === 'agent' ? <div className="project-agent-layout"><aside className="project-agent-context"><section className="project-section" id="project-s1"><header><div><span className="source-badge">S1</span><h2>项目档案</h2></div><StatusDot tone="info">{project.stage}</StatusDot></header><div className="profile-fields"><label><span>项目名称</span><input value={project.title} onChange={(event) => updateProject(project.id, (current) => ({ ...current, title: event.target.value }))} /></label><label><span>我的角色</span><input value={project.role} onChange={(event) => updateProject(project.id, (current) => ({ ...current, role: event.target.value }))} /></label><label className="profile-fields__summary"><span>一句话简介</span><textarea value={project.summary} onChange={(event) => updateProject(project.id, (current) => ({ ...current, summary: event.target.value }))} /></label></div><label className="stage-select"><span>当前阶段</span><select value={project.stage} onChange={(event) => updateProject(project.id, (current) => ({ ...current, stage: event.target.value }))}><option>明确问题</option><option>筹备中</option><option>进行中</option><option>冲刺中</option><option>已归档</option></select></label></section><section className="project-section" id="project-s4"><header><div><span className="source-badge">S4</span><h2>赛事来源</h2></div></header>{competition ? <><h3>{competition.shortTitle}</h3><p>{competition.officialRegistration?.note ?? competition.description}</p>{competition.officialRegistration && <span className="context-edition">{competition.officialRegistration.edition}</span>}{schedules[competition.id] ? <a href={schedules[competition.id].source} target="_blank" rel="noreferrer">已核实个人赛程 <ExternalLink size={12} /></a> : competition.officialRegistration ? <a href={competition.officialRegistration.source.url} target="_blank" rel="noreferrer">官方公告来源 <ExternalLink size={12} /></a> : competition.officialUrl ? <a href={competition.officialUrl} target="_blank" rel="noreferrer">赛事官网 <ExternalLink size={12} /></a> : null}</> : <p>关联赛事未找到。</p>}</section></aside><AgentChat project={project} competition={competition} onNavigate={navigateSource} /></div> : <div className="project-content-grid"><div className="project-main-column">
      <section className="project-section" id="project-s1"><header><div><span className="source-badge">S1</span><h2>项目档案</h2></div><StatusDot tone="info">{project.stage}</StatusDot></header><div className="profile-fields"><label><span>项目名称</span><input value={project.title} onChange={(event) => updateProject(project.id, (current) => ({ ...current, title: event.target.value }))} /></label><label><span>我的角色</span><input value={project.role} onChange={(event) => updateProject(project.id, (current) => ({ ...current, role: event.target.value }))} /></label><label className="profile-fields__summary"><span>一句话简介</span><textarea value={project.summary} onChange={(event) => updateProject(project.id, (current) => ({ ...current, summary: event.target.value }))} /></label></div></section>

      <section className="project-section" id="project-s2"><header><div><span className="source-badge">S2</span><h2>推进节点</h2></div><span className="section-count">{project.milestones.filter((item) => item.done).length}/{project.milestones.length}</span></header><div className="milestone-list">{project.milestones.map((item, index) => <div key={item.id} className={clsx('milestone-row', item.done && 'is-done')}><label><input type="checkbox" checked={item.done} onChange={() => updateProject(project.id, (current) => ({ ...current, milestones: current.milestones.map((entry) => entry.id === item.id ? { ...entry, done: !entry.done } : entry) }))} /><span>{item.done && <Check size={13} />}</span><em>{String(index + 1).padStart(2, '0')}</em><strong>{item.title}</strong></label><IconButton label={`删除节点${item.title}`} onClick={() => updateProject(project.id, (current) => ({ ...current, milestones: current.milestones.filter((entry) => entry.id !== item.id) }))}><Trash2 size={14} /></IconButton></div>)}</div><form className="add-milestone" onSubmit={addMilestone}><Plus size={15} /><input value={milestone} onChange={(event) => setMilestone(event.target.value)} placeholder="添加一个推进节点…" maxLength={80} /><Button type="submit" size="small" variant="ghost" disabled={!milestone.trim()}>添加</Button></form></section>

      <section className="project-section" id="project-s3"><header><div><span className="source-badge">S3</span><h2>资料与作品</h2></div><div className="row"><input ref={fileRef} type="file" multiple className="sr-only" onChange={(event) => addFiles(event.target.files)} /><Button size="small" variant="secondary" icon={<Upload size={14} />} onClick={() => fileRef.current?.click()}>添加文件索引</Button><Button size="small" variant="secondary" icon={<Link2 size={14} />} onClick={() => setLinkOpen(true)}>添加链接</Button></div></header><p className="section-hint">只保存文件名、类型和链接索引，不会上传或读取原文。</p>{project.files.length + project.links.length ? <div className="asset-list">{project.files.map((file) => <div className="asset-row" key={file.id}><span className="asset-row__icon"><File size={17} /></span><span><strong>{file.name}</strong><small>{file.kind.toUpperCase()}{file.size ? ` · ${(file.size / 1024).toFixed(0)} KB` : ''} · 本地索引</small></span><IconButton label={`移除${file.name}`} onClick={() => updateProject(project.id, (current) => ({ ...current, files: current.files.filter((entry) => entry.id !== file.id) }))}><X size={15} /></IconButton></div>)}{project.links.map((link) => <div className="asset-row" key={link.id}><span className="asset-row__icon"><Link2 size={17} /></span><a href={link.url} target="_blank" rel="noreferrer"><strong>{link.label}</strong><small>{link.url}</small></a><IconButton label={`移除${link.label}`} onClick={() => updateProject(project.id, (current) => ({ ...current, links: current.links.filter((entry) => entry.id !== link.id) }))}><X size={15} /></IconButton></div>)}</div> : <div className="asset-empty"><FolderOpen size={22} /><span>还没有资料索引或作品链接</span></div>}</section>
    </div><aside className="project-context-column"><section className="project-section" id="project-s4"><header><div><span className="source-badge">S4</span><h2>赛事来源</h2></div></header>{competition ? <><h3>{competition.shortTitle}</h3><p>{competition.officialRegistration?.note ?? competition.description}</p>{competition.officialRegistration && <span className="context-edition">{competition.officialRegistration.edition}</span>}{schedules[competition.id] ? <a href={schedules[competition.id].source} target="_blank" rel="noreferrer">已核实个人赛程 <ExternalLink size={12} /></a> : competition.officialRegistration ? <a href={competition.officialRegistration.source.url} target="_blank" rel="noreferrer">官方公告来源 <ExternalLink size={12} /></a> : competition.officialUrl ? <a href={competition.officialUrl} target="_blank" rel="noreferrer">赛事官网 <ExternalLink size={12} /></a> : null}</> : <p>关联赛事未找到。</p>}</section><section className="project-side-note"><Bot size={20} /><h3>让 Agent 基于事实提问</h3><p>例如：“根据已完成的里程碑，答辩前还缺哪份证据？”</p><button onClick={() => setTab('agent')}>进入项目对话 <ArrowRight size={14} /></button></section></aside></div>}

    <DialogShell open={linkOpen} onOpenChange={setLinkOpen} title="添加作品链接" description="可添加仓库、论文、原型或演示视频。"><form onSubmit={addLink} className="stack"><Field label="链接名称" required><input value={linkLabel} onChange={(event) => setLinkLabel(event.target.value)} placeholder="例如：GitHub 仓库" /></Field><Field label="链接地址" required><input type="url" value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} placeholder="https://…" /></Field>{linkError && <p className="form-error" role="alert">{linkError}</p>}<div className="dialog__actions"><Button type="button" variant="ghost" onClick={() => setLinkOpen(false)}>取消</Button><Button type="submit" variant="primary">添加链接</Button></div></form></DialogShell>
    <DialogShell open={skillOpen} onOpenChange={setSkillOpen} title="提炼可复用 Skill" description="这是基于项目数据生成的 Markdown 草稿，请人工审阅。下载不会注册或安装技能。" wide><div className="skill-editor"><div className="skill-editor__note"><Sparkles size={16} /><span>已预填赛事场景、角色、完成节点和最近三条带模型标记的建议。</span></div><textarea value={skillDraft} onChange={(event) => setSkillDraft(event.target.value)} aria-label="Skill Markdown 草稿" spellCheck={false} /><div className="dialog__actions"><Button variant="ghost" onClick={() => setSkillOpen(false)}>取消</Button><Button variant="primary" icon={<Download size={15} />} onClick={saveSkill}>下载 Markdown</Button></div></div></DialogShell>
  </div>
}

export default function ProjectsPage() {
  const { projects, competitions } = useWorkspace()
  const [searchParams, setSearchParams] = useSearchParams()
  const [filter, setFilter] = useState<ProjectFilter>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const selectedId = searchParams.get('project')
  const selected = projects.find((project) => project.id === selectedId)
  const filtered = useMemo(() => projects.filter((project) => filter === 'all' || (filter === 'code' && isCodeProject(project)) || (filter === 'document' && isDocumentProject(project))), [projects, filter])
  const average = projects.length ? Math.round(projects.reduce((sum, project) => sum + projectProgress(project), 0) / projects.length) : 0

  if (selected) return <ProjectWorkspace project={selected} onBack={() => setSearchParams((current) => { const next = new URLSearchParams(current); next.delete('project'); return next })} />
  const openProject = (id: string) => setSearchParams((current) => { const next = new URLSearchParams(current); next.set('project', id); return next })

  return <div className="page projects-page">
    <header className="page-header"><div className="page-header__copy"><h1 className="page-title">我的项目</h1><p className="page-description">一场比赛可以对应多个作品。把进度、资料和对话留在它们该在的位置。</p></div><div className="page-actions"><Button variant="primary" icon={<FolderPlus size={16} />} onClick={() => setCreateOpen(true)}>新建项目档案</Button></div></header>
    <section className="project-stats"><div><span>项目档案</span><strong>{projects.length}</strong><small>独立维护</small></div><div><span>平均完成度</span><strong>{average}<em>%</em></strong><small>按里程碑计算</small></div><div><span>资料索引</span><strong>{projects.reduce((sum, project) => sum + project.files.length, 0)}</strong><small>原文留在本地</small></div><div><span>项目对话</span><strong>{projects.reduce((sum, project) => sum + project.messages.length, 0)}</strong><small>按项目隔离</small></div></section>
    <div className="project-library-toolbar"><SegmentedControl label="项目分类" value={filter} onChange={setFilter} options={[{ value: 'all', label: '全部项目' }, { value: 'code', label: '代码项目' }, { value: 'document', label: '文档作品' }]} /><span>{filtered.length} 个项目</span></div>
    {filtered.length ? <div className="project-grid">{filtered.map((project) => {
      const competition = competitions.find((item) => item.id === project.competitionId)
      const progress = projectProgress(project)
      return <article className="project-card" key={project.id}><button className="project-card__main" onClick={() => openProject(project.id)}><div className="project-card__top"><span>{project.stage}</span><span>{project.id.slice(-6).toUpperCase()}</span></div><h2>{project.title}</h2><p>{project.summary}</p><div className="project-card__competition"><CalendarDays size={13} />{competition?.shortTitle ?? project.competitionId}</div><div className="project-card__progress"><span><strong>{progress}%</strong><small>{project.milestones.filter((item) => item.done).length}/{project.milestones.length} 节点</small></span><ProgressBar value={progress} /></div></button><footer><span><FileText size={13} />{project.files.length}<i /><MessageSquare size={13} />{project.messages.length}</span><button onClick={() => openProject(project.id)}>进入项目 <ArrowRight size={14} /></button></footer></article>
    })}</div> : <EmptyState icon={<FolderOpen size={26} />} title={projects.length ? '这个分类还没有项目' : '从一场比赛开始建立项目'} description={projects.length ? '代码项目需要 GitHub 链接，文档作品需要至少一个文件索引。' : '可以在赛事详情快速建档，也可以从零手工创建。报名之前就能开始。'} action={<Button variant="primary" icon={<FolderPlus size={16} />} onClick={() => setCreateOpen(true)}>新建项目档案</Button>} />}
    {createOpen && <ProjectCreateDialog onClose={() => setCreateOpen(false)} />}
  </div>
}
