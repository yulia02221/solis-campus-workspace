import { useState } from 'react'
import { ArrowRight, CalendarDays, Check, CheckCircle2, Download, FileText, GraduationCap, ListTodo, Sparkles } from 'lucide-react'
import { Link } from 'react-router'
import { calendarUrl, type Task } from '../../lib/solis'
import { useSolis } from '../../store/SolisContext'

export function SpaceTasks({ domain, domainTasks, createTask }: { domain: 'study' | 'career'; domainTasks: Task[]; createTask: () => void }) {
  const { projects, updateTask } = useSolis()
  const [error, setError] = useState('')
  const open = domainTasks.filter((task) => !task.done)
  const done = domainTasks.filter((task) => task.done)
  const study = domain === 'study'
  async function toggleTask(task: Task) {
    setError('')
    try { await updateTask(task.id, { done: !task.done }) }
    catch (reason) { setError(reason instanceof Error ? reason.message : '暂时无法更新待办。') }
  }
  return <div className="solis-space-grid">
    <section className="solis-space-card solis-task-card">
      <header><div><ListTodo size={18} /><h2>我的执行待办</h2></div><span>{open.length} 项进行中</span></header>
      {domainTasks.length ? <div className="solis-task-list">{domainTasks.map((task) => <article key={task.id} className={task.done ? 'is-done' : ''}>
        <label><input type="checkbox" checked={task.done} onChange={() => void toggleTask(task)} /><i>{task.done && <Check size={13} />}</i><span><strong>{task.title}</strong><small>{task.project_key ? `关联项目 · ${task.project_key}` : '来自序光会话'}{task.due_at ? ` · ${task.due_at.slice(0, 10)}` : ''}</small></span></label>
        {(task.due_at || task.remind_at) && <a href={calendarUrl(task.id)} title="加入日历" aria-label={`将${task.title}加入日历`}><CalendarDays size={16} /></a>}
      </article>)}</div> : <div className="solis-space-empty"><Sparkles size={25} /><h3>{study ? '从一次真实对话开始' : '暂无求职待办'}</h3>{study && <p>在首页说“把……加入学习待办”，序光会创建可核验的任务。</p>}<button onClick={createTask}>{study ? '创建第一条待办' : '新建求职待办'}</button></div>}
      {error && <p className="solis-error" role="alert">{error}</p>}
    </section>

    <aside className="solis-space-card solis-space-progress">
      <header><div><CheckCircle2 size={18} /><h2>推进概况</h2></div></header>
      <div className="solis-progress-number"><strong>{domainTasks.length ? Math.round(done.length / domainTasks.length * 100) : 0}<small>%</small></strong><span>待办完成率</span></div>
      <div className="solis-linear-progress"><i style={{ width: `${domainTasks.length ? done.length / domainTasks.length * 100 : 0}%` }} /></div>
      <dl><div><dt>已完成动作</dt><dd>{done.length}</dd></div><div><dt>待完成动作</dt><dd>{open.length}</dd></div><div><dt>项目空间</dt><dd>{projects.length}</dd></div></dl>
      <Link to="/me"><FileText size={15} />管理个人资料与记忆<ArrowRight size={14} /></Link>
      <Link to="/spaces?space=competition"><GraduationCap size={15} />查看竞赛空间<ArrowRight size={14} /></Link>
      <button onClick={() => { const blob = new Blob([JSON.stringify(domainTasks, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${study ? '学习' : '就业'}待办.json`; anchor.click(); URL.revokeObjectURL(url) }}><Download size={15} />导出当前待办</button>
    </aside>
  </div>
}
