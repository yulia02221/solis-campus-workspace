import { ArrowRight, GraduationCap, Plus } from 'lucide-react'
import { useSolis } from '../../store/SolisContext'
import { SolisHeader } from './SolisHeader'
import { SpaceTasks } from './SpaceTasks'

export function LearningSpace({ onMenu, onSearch }: { onMenu: () => void; onSearch: () => void }) {
  const { tasks, projects, startNew } = useSolis()
  const studyTasks = tasks.filter((task) => task.domain === 'study' && !task.dismissed)
  const done = studyTasks.filter((task) => task.done).length
  const createTask = () => startNew('线性代数', '把整理本周错题加入学习待办')
  const createDocument = () => startNew('', '根据我的学习待办生成 复习计划.md：先复习概率论，再订正线代错题。')

  return <>
    <SolisHeader onMenu={onMenu} onSearch={onSearch} />
    <main className="solis-scroll-page solis-space-page">
      <header className="solis-space-heading"><div><h1>学习空间</h1><p>把课程、复习和真实执行待办放在同一条轨道上。</p></div><button className="solis-button is-primary" onClick={createTask}><Plus size={15} />新建待办</button></header>
      <section className="solis-optical-banner">
        <div className="solis-optical-banner__orbit" aria-hidden="true"><i /><i /><i /><i /></div>
        <div className="solis-optical-banner__copy"><span><GraduationCap size={20} /></span><h2>让每次学习都有下一步</h2><p>序光会把对话中承诺的待办写在这里；完成状态实时回到项目与会话。</p><button onClick={createDocument}>生成本周复习计划<ArrowRight size={15} /></button></div>
        <div className="solis-optical-banner__stats"><div><strong>{studyTasks.length - done}</strong><span>待完成</span></div><div><strong>{done}</strong><span>已完成</span></div><div><strong>{projects.length}</strong><span>关联项目</span></div></div>
      </section>
      <SpaceTasks domain="study" domainTasks={studyTasks} createTask={createTask} />
    </main>
  </>
}
