import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, BookOpen, BriefcaseBusiness, CalendarDays, ChevronDown, FileText, FileUp, ListTodo, NotebookPen, PencilLine, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import guides from '../../../data/career-guides.json'
import { api, type CareerApplication, type CareerRecords } from '../../lib/solis'
import { useSolis } from '../../store/SolisContext'
import { Button } from '../ui'
import { CareerApplicationDialog } from './CareerApplicationDialog'
import { CareerDirectory } from './CareerDirectory'
import { CareerCsvImport } from './CareerCsvImport'
import { CareerJobPreparation } from './CareerJobPreparation'
import { CareerGuide } from './CareerGuide'
import { CareerInterviewDialog, CareerInterviews, type InterviewEditor } from './CareerInterviews'
import { SolisHeader } from './SolisHeader'
import { SpaceTasks } from './SpaceTasks'
import '../../styles/overview.css'
import '../../styles/career.css'

const views = [
  { key: 'channels', label: '就业总览', icon: BookOpen },
  { key: 'applications', label: '投递记录', icon: BriefcaseBusiness },
  { key: 'interviews', label: '面试日程', icon: CalendarDays },
  { key: 'tasks', label: '求职待办', icon: ListTodo },
]

interface CareerData extends CareerRecords { stages: string[]; rounds: string[] }
const pageSize = 30

export function CareerSpace({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { workspace, tasks, startNew } = useSolis()
  const [params, setParams] = useSearchParams()
  const view = views.find((item) => item.key === params.get('view')) ?? views[0]
  const jobId = view.key === 'applications' ? params.get('job') : null
  const guide = view.key === 'channels' ? guides.find((item) => item.id === params.get('role')) : undefined
  const [data, setData] = useState<CareerData | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [stage, setStage] = useState('')
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState(pageSize)
  const [importing, setImporting] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  const [editing, setEditing] = useState<CareerApplication | 'new' | null>(null)
  const [interviewEditor, setInterviewEditor] = useState<InterviewEditor | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const contentRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const controller = new AbortController()
    api<CareerData>('/api/career/applications', { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result) })
      .catch((reason: Error) => { if (!controller.signal.aborted) setError(reason.message) })
    return () => controller.abort()
  }, [reload])
  useEffect(() => { contentRef.current?.scrollTo({ top: 0 }) }, [view.key, guide?.id, jobId])
  useEffect(() => {
    if (!data?.interviews.length) return
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [data?.interviews.length])

  const applications = data?.applications ?? []
  const preparing = applications.find((job) => job.id === jobId)
  const term = query.trim().toLowerCase()
  const visible = applications.filter((job) => (!stage || job.stage === stage) && (job.company + ' ' + job.position).toLowerCase().includes(term))
  const next = applications.filter((job) => job.follow_up && job.stage !== '已结束' && job.stage !== '已录用')
    .sort((a, b) => a.follow_up.localeCompare(b.follow_up))[0]
  const nextInterview = data?.interviews.find((item) => Date.parse(item.starts_at) >= now)
  const followUpDate = next ? new Date(next.follow_up + 'T00:00:00') : undefined
  const interview = nextInterview && (!followUpDate || Date.parse(nextInterview.starts_at) < followUpDate.getTime()) ? nextInterview : undefined
  const interviewJob = interview && applications.find((job) => job.id === interview.application_id)
  const date = interview ? new Date(interview.starts_at) : followUpDate ?? new Date(now)
  const careerTasks = tasks.filter((task) => task.domain === 'career' && !task.dismissed)
  const createTask = () => startNew('', '把修改简历项目描述加入求职待办')
  const createResume = (material = '') => {
    const prompt = ['生成 简历.docx：教育背景、项目经历、技能与求职目标。']
    if (guide) prompt.push('目标岗位：' + guide.name)
    if (material) prompt.push('我的项目素材：\n' + material)
    startNew('', prompt.join('\n\n'))
  }
  const recordsUrl = '/spaces?space=career&view=applications'
  const directoryParams = new URLSearchParams(params)
  directoryParams.delete('role')

  function saved(records: CareerRecords, destination: 'applications' | 'interviews', prepareId?: string) {
    setData((current) => current && { ...current, ...records })
    setEditing(null)
    setInterviewEditor(null)
    setImporting(false)
    setImportNotice('')
    setStage('')
    setQuery('')
    setShown(pageSize)
    setParams({ space: 'career', view: destination, ...(prepareId ? { job: prepareId } : {}) })
  }

  return <>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} actions={<a className="solis-button is-secondary is-small" href="./?view=career"><ArrowLeft size={14} />返回就业空间</a>} />
    <nav className="solis-workspace-tabs" aria-label="就业工作区">
      {views.map(({ key, label, icon: Icon }) => <Link key={key} to={`/spaces?space=career&view=${key}`} className={view.key === key ? 'is-active' : undefined} aria-current={view.key === key ? 'page' : undefined}>
        <Icon size={15} /><span>{label}</span>
      </Link>)}
    </nav>
    <main ref={contentRef} className="solis-workspace-content" tabIndex={-1}>
      <div className="page overview-page career-workspace">
        {!guide && !jobId && <header className="page-header">
          <div className="page-header__copy">
            <h1 className="page-title">{view.label}</h1>
            {view.key === 'channels' && <p className="page-description">{workspace?.profile.goal || '校园招聘与实习'}</p>}
          </div>
          <div className="page-actions">
            <Button icon={<FileText size={15} />} onClick={() => createResume()}>准备简历</Button>
            {view.key === 'tasks' ? <Button variant="primary" icon={<Plus size={15} />} onClick={createTask}>新建求职待办</Button> :
              view.key === 'interviews' && applications.length > 0 ? <Button variant="primary" icon={<Plus size={15} />} onClick={() => setInterviewEditor({ applicationId: applications.length === 1 ? applications[0].id : '' })}>安排面试</Button> :
              <Button variant="primary" disabled={!data} icon={<Plus size={15} />} onClick={() => setEditing('new')}>记录岗位</Button>}
          </div>
        </header>}
        {error && <div className="inline-notice inline-notice--warning" role="alert">{error}<button className="text-button" onClick={() => { setError(''); setReload((value) => value + 1) }}>重试</button></div>}

        {guide && <CareerGuide key={guide.id} guide={guide} directorySearch={directoryParams.toString()} canRecord={Boolean(data)}
          onRecord={() => setEditing('new')} onResume={createResume} />}
        {view.key === 'channels' && !guide && <>
          <section className="deadline-feature career-summary" aria-label="求职日程">
            <div className="deadline-feature__date">
              <span>{date.getMonth() + 1}<small>月</small></span><strong>{String(date.getDate()).padStart(2, '0')}</strong>
              <em>{new Intl.DateTimeFormat('zh-CN', { weekday: 'short' }).format(date)}</em>
            </div>
            <div className="deadline-feature__copy"><h2>{interviewJob?.position || next?.position || '求职日程'}</h2>
              <p>{interview && interviewJob ? [interviewJob.company, date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }), interview.location].filter(Boolean).join(' · ') :
                next ? `${next.company} · ${next.follow_up} 跟进` : data ? '暂无待跟进的岗位或面试' : error ? '暂时无法读取跟进安排' : '正在读取跟进安排…'}</p>
              {(interview || next) && <span className="deadline-feature__countdown">{interview?.round ?? next?.stage}</span>}
            </div>
            <div className="deadline-feature__stats">
              {['待投递', '已投递', '面试中'].map((name) => <div key={name}><strong>{data ? applications.filter((job) => job.stage === name).length : '—'}</strong><span>{name}</span></div>)}
            </div>
            {interview ? <button className="deadline-feature__open" aria-label="编辑最近的面试" onClick={() => setInterviewEditor({ applicationId: interview.application_id, interview })}><ArrowUpRight size={19} /></button> :
              next ? <button className="deadline-feature__open" aria-label={`编辑${next.position}的跟进安排`} onClick={() => setEditing(next)}><ArrowUpRight size={19} /></button> :
              <Link className="deadline-feature__open" to={recordsUrl} aria-label="查看投递记录"><ArrowUpRight size={19} /></Link>}
          </section>
          <CareerDirectory />
        </>}
        {jobId && (preparing ? <CareerJobPreparation key={preparing.id} job={preparing} onEdit={() => setEditing(preparing)}
          onInterview={() => setInterviewEditor({ applicationId: preparing.id })} /> :
          <div className="registration-empty"><div><strong>{data ? '找不到这个岗位' : error ? '无法读取岗位' : '正在读取岗位…'}</strong>
            <Link className="career-back" to={recordsUrl}>返回投递记录</Link></div></div>)}
        {view.key === 'applications' && !jobId && <section className="directory" aria-labelledby="career-jobs-title">
          <div className="directory__header"><h2 id="career-jobs-title">我的岗位</h2>
            {data && <Button icon={<FileUp size={15} />} onClick={() => setImporting(true)}>导入 CSV</Button>}
          </div>
          {data && applications.length > 0 && <div className="directory-toolbar career-record-filters">
            <label className="directory-search"><Search size={16} /><input type="search" value={query} placeholder="搜索公司或岗位" aria-label="搜索投递记录"
              onChange={(event) => { setQuery(event.target.value); setShown(pageSize) }} /></label>
            <label className="category-select"><SlidersHorizontal size={15} /><select value={stage} onChange={(event) => { setStage(event.target.value); setShown(pageSize) }} aria-label="筛选投递阶段">
              <option value="">全部阶段</option>{data.stages.map((name) => <option key={name}>{name}</option>)}
            </select><ChevronDown size={14} /></label>
          </div>}
          {importNotice && <p role="status" className="results-meta">{importNotice}</p>}
          {!data ? <p role="status">{error ? '无法读取岗位记录。' : '正在读取岗位…'}</p> : visible.length ?
            <div className="competition-list">{visible.slice(0, shown).map((job) => <article className="competition-row career-job-row" key={job.id}>
              <button className="competition-row__main" onClick={() => setEditing(job)}>
                <span className="competition-row__copy"><span className="competition-row__meta">{job.stage}</span><strong>{job.position}</strong><small>{job.company}</small></span>
                <span className="competition-row__date">{job.follow_up && <><small>跟进日期</small><strong>{job.follow_up}</strong></>}</span>
                <PencilLine size={15} />
              </button>
              <Link className="button button--small button--ghost" aria-label={`查看${job.company}的${job.position}岗位准备稿`} to={recordsUrl + '&job=' + encodeURIComponent(job.id)}><NotebookPen size={15} />岗位准备</Link>
              <Button size="small" variant="ghost" icon={<CalendarDays size={15} />} onClick={() => setInterviewEditor({ applicationId: job.id })} aria-label={`为${job.company}的${job.position}安排面试`}>安排面试</Button>
              {job.url && <a className="competition-card__source" href={job.url} target="_blank" rel="noreferrer" aria-label={`打开${job.company}的${job.position}岗位链接`}><ArrowUpRight size={17} /></a>}
            </article>)}</div> :
            <div className="registration-empty"><BriefcaseBusiness size={18} /><div><strong>{term ? '没有匹配的岗位' : stage ? '这个阶段还没有岗位' : '还没有记录岗位'}</strong>
              {term || stage ? <button className="text-button" onClick={() => { setStage(''); setQuery(''); setShown(pageSize) }}>清除筛选</button> :
                <p>记录一份招聘说明，就能对照自己的简历和竞赛经历。</p>}
            </div></div>}
          {visible.length > shown && <button type="button" className="load-more" onClick={() => setShown((count) => count + pageSize)}>
            显示更多岗位<small>{shown} / {visible.length}</small></button>}
        </section>}
        {view.key === 'interviews' && (data ? <CareerInterviews applications={applications} interviews={data.interviews} now={now} onEdit={setInterviewEditor} /> :
          <p role="status">{error ? '无法读取面试日程。' : '正在读取面试日程…'}</p>)}
        {view.key === 'tasks' && <SpaceTasks domain="career" domainTasks={careerTasks} createTask={createTask} />}
      </div>
    </main>
    {editing && data && <CareerApplicationDialog application={editing === 'new' ? null : editing} initialPosition={guide?.name}
      interviewCount={editing === 'new' ? 0 : data.interviews.filter((item) => item.application_id === editing.id).length}
      stages={data.stages} onClose={() => setEditing(null)} onSaved={(records, created) => {
        const keepId = jobId && records.applications.some((job) => job.id === jobId) ? jobId : undefined
        saved(records, 'applications', created ?? keepId)
      }} />}
    {importing && <CareerCsvImport onClose={() => setImporting(false)} onImported={(records, message) => { saved(records, 'applications'); setImportNotice(message) }} />}
    {interviewEditor && data && <CareerInterviewDialog editor={interviewEditor} applications={applications} rounds={data.rounds}
      onClose={() => setInterviewEditor(null)} onSaved={(records) => saved(records, 'interviews')} />}
  </>
}
