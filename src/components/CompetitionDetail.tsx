import { useState } from 'react'
import { ArrowUpRight, Bookmark, CalendarClock, Check, ExternalLink, FileCheck2, FolderPlus, Globe2, History, RefreshCw, ShieldCheck } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useWorkspace } from '../store/WorkspaceContext'
import type { Competition } from '../lib/types'
import { getRegistrationState } from '../lib/officialRegistration'
import { getSubmissionDeadline } from '../lib/competitions'
import { formatDate, formatDateTime, formatTimestamp } from '../lib/dates'
import { createProjectFromCompetition } from '../lib/projects'
import { Button, DialogShell, IconButton, StatusDot } from './ui'
import { ScheduleEditor } from './ScheduleEditor'

const monitorLabels = {
  unchecked: '等待检查', checking: '正在检查', online: '访问正常', changed: '页面有变化', unreachable: '暂时无法访问', 'no-url': '待补充官网',
}

export function RegistrationWindowList({ competition, compact = false }: { competition: Competition; compact?: boolean }) {
  const registration = competition.officialRegistration
  if (!registration?.windows?.length) return <div className="registration-empty"><CalendarClock size={18} /><div><strong>{registration?.status ?? '尚无已核实报名信息'}</strong><p>{registration?.note ?? '可前往官网核对，或录入已核实的个人赛程。'}</p></div></div>
  return <div className={compact ? 'window-list window-list--compact' : 'window-list'}>
    {registration.windows.map((window) => {
      const state = getRegistrationState(window)
      return <div className="window-row" key={window.id}>
        <span className={`window-row__state window-row__state--${state}`}>{state}</span>
        <div><strong>{window.label}</strong><span>{window.start ? `${formatDateTime(window.start)} 起` : '开始时间未公布'} · {formatDateTime(window.end)} 截止</span></div>
        <a href={registration.source.url} target="_blank" rel="noreferrer" aria-label={`查看${window.label}公告`}><ArrowUpRight size={15} /></a>
      </div>
    })}
  </div>
}

export function CompetitionDetail({ competition, open, onOpenChange }: { competition: Competition | null; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { follows, toggleFollow, registered, toggleRegistration, schedules, addProject, checkOne, serviceOnline, notify } = useWorkspace()
  const navigate = useNavigate()
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  if (!competition) return null
  const isFollowed = follows.includes(competition.id)
  const isRegistered = registered.some((item) => item.id === competition.id)
  const schedule = schedules[competition.id]
  const registration = competition.officialRegistration
  const status = monitorLabels[competition.monitorStatus]

  const createProject = () => {
    const project = createProjectFromCompetition(competition)
    addProject(project)
    onOpenChange(false)
    navigate(`/workspace/competition/projects?project=${encodeURIComponent(project.id)}`)
  }

  const runCheck = async () => {
    setChecking(true)
    try { await checkOne(competition.id); notify('官网检查完成，请在监控记录中核对结果。') }
    catch (error) { notify(error instanceof Error ? error.message : '官网检查失败') }
    finally { setChecking(false) }
  }

  return <>
    <DialogShell open={open} onOpenChange={onOpenChange} title={competition.shortTitle} description={`${competition.category} · ${competition.level} · 目录第 ${competition.sourceIndex} 项`} wide drawer className="competition-detail">
      <div className="detail-hero">
        <div><span className="detail-hero__category">{competition.category}</span><h3>{competition.title}</h3><p>{competition.description}</p></div>
        <IconButton label={isFollowed ? '取消关注' : '关注赛事'} className={isFollowed ? 'is-selected' : ''} onClick={() => toggleFollow(competition.id)}><Bookmark size={19} fill={isFollowed ? 'currentColor' : 'none'} /></IconButton>
      </div>
      <div className="detail-facts">
        <div><span>主办 / 层级</span><strong>{competition.organizer} · {competition.level}</strong></div>
        <div><span>赛事官网</span>{competition.officialUrl ? <a href={competition.officialUrl} target="_blank" rel="noreferrer">前往官方来源 <ExternalLink size={13} /></a> : <strong>待补充</strong>}</div>
        <div><span>报名记录</span><strong>{isRegistered ? '已标记报名' : '尚未标记'}</strong></div>
        <div><span>作品提交截止</span><strong>{getSubmissionDeadline(competition, schedules) ? formatDateTime(getSubmissionDeadline(competition, schedules)) : '待核实'}</strong></div>
      </div>

      <section className="detail-section">
        <div className="section-heading"><div><h2>官方报名安排</h2></div>{registration && <span className="edition-label">{registration.edition}</span>}</div>
        {registration ? <><RegistrationWindowList competition={competition} /><a className="source-link" href={registration.source.url} target="_blank" rel="noreferrer"><FileCheck2 size={14} />{registration.source.label}<ArrowUpRight size={13} /></a>{registration.note && <p className="detail-note">{registration.note}</p>}</> : <RegistrationWindowList competition={competition} />}
      </section>

      <section className="detail-section">
        <div className="section-heading"><div><h2>我的已核实赛程</h2></div><Button size="small" variant="secondary" icon={<CalendarClock size={15} />} onClick={() => setScheduleOpen(true)}>{schedule ? '更新已核实赛程' : '录入已核实赛程'}</Button></div>
        {schedule ? <div className="verified-schedule">
          <div className="verified-schedule__status"><ShieldCheck size={17} /><span>本人核实 · {formatTimestamp(schedule.confirmedAt)}</span></div>
          <dl>{[
            ['报名开始', schedule.dates.registrationStart], ['报名截止', schedule.dates.registrationEnd], ['作品提交截止', `${schedule.dates.submissionEnd}${schedule.submissionTime ? `T${schedule.submissionTime}` : ''}`], ['比赛开始', schedule.dates.competitionStart],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ? formatDateTime(value) : '未填写'}</dd></div>)}</dl>
          <a href={schedule.source} target="_blank" rel="noreferrer">核对公告来源 <ArrowUpRight size={13} /></a>
          {schedule.history.length > 0 && <details className="history-details"><summary><History size={14} />核实记录（{schedule.history.length}）</summary><div>{schedule.history.slice(0, 6).map((entry) => <p key={`${entry.confirmedAt}-${entry.source}`}><strong>{formatTimestamp(entry.confirmedAt)}</strong><span>报名截止 {entry.dates.registrationEnd ? formatDate(entry.dates.registrationEnd) : '未填写'} · 作品截止 {entry.dates.submissionEnd ? formatDate(entry.dates.submissionEnd) : '未填写'}</span></p>)}</div></details>}
        </div> : <p className="detail-note">尚未录入个人赛程。日历会优先使用已核实记录，其次展开官方赛项窗口。</p>}
      </section>

      <section className="detail-section">
        <div className="section-heading"><div><h2>官网监控</h2></div><StatusDot tone={competition.monitorStatus === 'online' ? 'success' : competition.monitorStatus === 'changed' ? 'warning' : competition.monitorStatus === 'unreachable' ? 'danger' : 'neutral'}>{status}</StatusDot></div>
        <div className="monitor-summary"><div><Globe2 size={18} /><span><strong>{competition.checkCount ? `累计检查 ${competition.checkCount} 次` : '尚未检查'}</strong><small>最近检查：{formatTimestamp(competition.lastChecked)}</small></span></div><Button size="small" variant="secondary" loading={checking} disabled={!competition.officialUrl || serviceOnline === false} icon={<RefreshCw size={14} />} onClick={() => void runCheck()}>立即检查</Button></div>
        {competition.monitorError && <p className="monitor-error">{competition.monitorError}</p>}
        {competition.monitorHistory.length > 0 && <div className="monitor-history">{competition.monitorHistory.slice(0, 6).map((entry, index) => <div key={`${entry.checkedAt}-${index}`}><i className={`monitor-history__dot monitor-history__dot--${entry.status}`} /><span><strong>{entry.message}</strong><small>{formatTimestamp(entry.checkedAt)}{entry.httpStatus ? ` · HTTP ${entry.httpStatus}` : ''}</small></span></div>)}</div>}
      </section>

      <div className="detail-actions"><Button variant="secondary" icon={isRegistered ? <Check size={16} /> : <FileCheck2 size={16} />} onClick={() => toggleRegistration(competition)}>{isRegistered ? '撤销报名记录' : '标记已报名'}</Button><Button variant="primary" icon={<FolderPlus size={16} />} onClick={createProject}>创建项目档案</Button></div>
    </DialogShell>
    <ScheduleEditor competition={competition} open={scheduleOpen} onOpenChange={setScheduleOpen} />
  </>
}
