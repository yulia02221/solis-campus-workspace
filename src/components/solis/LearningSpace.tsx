import { ArrowRight, CalendarDays, Check, CheckCircle2, Download, FileText, GraduationCap, ListTodo, Plus, Sparkles, Target } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { useSolis } from '../../store/SolisContext'
import { calendarUrl } from '../../lib/solis'
import { SolisHeader } from './SolisHeader'

export function LearningSpace({ domain, onMenu, onSearch }: { domain: 'study' | 'career'; onMenu: () => void; onSearch: () => void }) {
  const { tasks, projects, updateTask, startNew, setDraft } = useSolis()
  const navigate = useNavigate()
  const domainTasks = tasks.filter((task) => task.domain === domain && !task.dismissed)
  const open = domainTasks.filter((task) => !task.done)
  const done = domainTasks.filter((task) => task.done)
  const study = domain === 'study'
  const createTask = () => {
    startNew(study ? '线性代数' : '求职准备')
    setDraft(study ? '把整理本周错题加入学习待办' : '把修改简历项目描述加入求职待办')
    navigate('/')
  }
  const createDocument = () => {
    startNew()
    setDraft(study ? '根据我的学习待办生成 复习计划.md：先复习概率论，再订正线代错题。' : '生成 简历.docx：教育背景、项目经历、技能与求职目标')
    navigate('/')
  }

  return <>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} />
    <main className="solis-scroll-page solis-space-page">
      <header className="solis-space-heading"><div><h1>{study ? '学习空间' : '就业空间'}</h1><p>{study ? '把课程、复习和真实执行待办放在同一条轨道上。' : '从目标到简历，再到每一次可以完成的求职动作。'}</p></div><button className="solis-button is-primary" onClick={createTask}><Plus size={15} />新建待办</button></header>

      <section className={`solis-optical-banner${study ? '' : ' is-career'}`}>
        <div className="solis-optical-banner__orbit" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="solis-optical-banner__copy"><span>{study ? <GraduationCap size={20} /> : <Target size={20} />}</span><h2>{study ? '让每次学习都有下一步' : '把求职目标拆成可执行动作'}</h2><p>{study ? '序光会把对话中承诺的待办写在这里；完成状态实时回到项目与会话。' : '在首页生成简历或提出修改任务，文件留在会话产物中，行动留在这里。'}</p><button onClick={createDocument}>{study ? '生成本周复习计划' : '生成求职简历'}<ArrowRight size={15} /></button></div>
        <div className="solis-optical-banner__stats"><div><strong>{open.length}</strong><span>待完成</span></div><div><strong>{done.length}</strong><span>已完成</span></div><div><strong>{projects.length}</strong><span>关联项目</span></div></div>
      </section>

      <div className="solis-space-grid">
        <section className="solis-space-card solis-task-card">
          <header><div><ListTodo size={18} /><h2>我的执行待办</h2></div><span>{open.length} 项进行中</span></header>
          {domainTasks.length ? <div className="solis-task-list">{domainTasks.map((task) => <article key={task.id} className={task.done ? 'is-done' : ''}>
            <label><input type="checkbox" checked={task.done} onChange={() => void updateTask(task.id, { done: !task.done })} /><i>{task.done && <Check size={13} />}</i><span><strong>{task.title}</strong><small>{task.project_key ? `关联项目 · ${task.project_key}` : '来自序光会话'}{task.due_at ? ` · ${task.due_at.slice(0, 10)}` : ''}</small></span></label>
            <a href={calendarUrl(task.id)} title="加入日历" aria-label={`将${task.title}加入日历`}><CalendarDays size={16} /></a>
          </article>)}</div> : <div className="solis-space-empty"><Sparkles size={25} /><h3>从一次真实对话开始</h3><p>在首页说“把……加入{study ? '学习' : '求职'}待办”，序光会创建可核验的任务。</p><button onClick={createTask}>创建第一条待办</button></div>}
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
    </main>
  </>
}
