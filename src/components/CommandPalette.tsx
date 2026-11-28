import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Award, CalendarDays, FolderOpen, House, LayoutGrid, Search, Settings, Trophy, UserRound } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useWorkspace } from '../store/WorkspaceContext'
import { DialogShell } from './ui'

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { competitions } = useWorkspace()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [open])

  const results = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    const pages = [
      { id: 'page-home', title: '序光首页', detail: '继续对话与查看产物', icon: House, path: '/' },
      { id: 'page-spaces', title: '学习与就业空间', detail: '查看课程、求职与执行待办', icon: LayoutGrid, path: '/spaces' },
      { id: 'page-profile', title: '我的资料', detail: '模型、记忆与隐私设置', icon: UserRound, path: '/me' },
      { id: 'page-overview', title: '竞赛总览', detail: '查找赛事与报名公告', icon: Trophy, path: '/workspace/competition' },
      { id: 'page-calendar', title: '备赛日历', detail: '查看节点与参赛确认', icon: CalendarDays, path: '/workspace/competition/calendar' },
      { id: 'page-projects', title: '我的项目', detail: '推进作品与项目 Agent', icon: FolderOpen, path: '/workspace/competition/projects' },
      { id: 'page-awards', title: '获奖记录', detail: '整理奖项与赛后复盘', icon: Award, path: '/workspace/competition/awards' },
      { id: 'page-settings', title: '竞赛设置', detail: '外观、上下文与数据管理', icon: Settings, path: '/workspace/competition/settings' },
    ]
    const matchedPages = pages.filter((item) => !needle || `${item.title}${item.detail}`.toLocaleLowerCase().includes(needle))
    const matchedCompetitions = competitions.filter((item) => needle && `${item.title}${item.shortTitle}${item.category}`.toLocaleLowerCase().includes(needle)).slice(0, 6)
      .map((item) => ({ id: item.id, title: item.shortTitle, detail: `${item.category} · ${item.title}`, icon: Trophy, path: `/workspace/competition?open=${encodeURIComponent(item.id)}` }))
    return [...matchedPages, ...matchedCompetitions].slice(0, 9)
  }, [competitions, query])

  const choose = (path: string) => { onOpenChange(false); navigate(path) }

  return <DialogShell open={open} onOpenChange={onOpenChange} title="快速前往" description="搜索页面、赛事名称或学科类别" className="command-dialog">
    <div className="command-search"><Search size={19} aria-hidden="true" /><input ref={inputRef} value={query} onChange={(event) => { setQuery(event.target.value); setActive(0) }} placeholder="输入关键词…" aria-label="搜索工作台" onKeyDown={(event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); setActive((current) => Math.min(results.length - 1, current + 1)) }
      if (event.key === 'ArrowUp') { event.preventDefault(); setActive((current) => Math.max(0, current - 1)) }
      if (event.key === 'Enter' && results[active]) { event.preventDefault(); choose(results[active].path) }
    }} /><kbd>ESC</kbd></div>
    <div className="command-results" role="listbox" aria-label="搜索结果">
      {results.map((item, index) => <button key={item.id} role="option" aria-selected={index === active} className={index === active ? 'is-active' : ''} onMouseEnter={() => setActive(index)} onClick={() => choose(item.path)}>
        <span className="command-results__icon"><item.icon size={17} /></span><span><strong>{item.title}</strong><small>{item.detail}</small></span><ArrowUpRight size={15} aria-hidden="true" />
      </button>)}
      {!results.length && <p className="command-empty">没有找到相关内容，试试“蓝桥杯”或“计算机”。</p>}
    </div>
    <div className="command-footer"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span>赛事事实请以官网公告为准</span></div>
  </DialogShell>
}
