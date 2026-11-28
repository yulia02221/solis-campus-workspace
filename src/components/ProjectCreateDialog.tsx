import { useState, type FormEvent } from 'react'
import { FolderPlus } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useWorkspace } from '../store/WorkspaceContext'
import { isValidHttpUrl, uid } from '../lib/dates'
import type { CompetitionProject } from '../lib/types'
import { Button, DialogShell, Field } from './ui'

export function ProjectCreateDialog({ onClose }: { onClose: () => void }) {
  const { competitions, addProject } = useWorkspace()
  const navigate = useNavigate()
  const [competitionId, setCompetitionId] = useState(competitions[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [role, setRole] = useState('')
  const [workUrl, setWorkUrl] = useState('')
  const [error, setError] = useState('')

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!competitionId || !competitions.some((item) => item.id === competitionId)) { setError('请选择所属赛事。'); return }
    if (!title.trim() || !summary.trim()) { setError('项目名称和一句话简介为必填项。'); return }
    if (workUrl && !isValidHttpUrl(workUrl)) { setError('作品链接需为不含账号密码的 HTTP(S) 地址。'); return }
    const now = new Date().toISOString()
    const project: CompetitionProject = {
      id: uid('project'), competitionId, title: title.trim(), summary: summary.trim(), role: role.trim() || '项目负责人', stage: '筹备中', createdAt: now, updatedAt: now,
      links: workUrl ? [{ id: uid('link'), label: '作品链接', url: workUrl }] : [], files: [], milestones: [], messages: [],
    }
    addProject(project)
    onClose()
    navigate(`/workspace/competition/projects?project=${project.id}`)
  }

  return <DialogShell open onOpenChange={(open) => { if (!open) onClose() }} title="新建项目档案" description="同一赛事可以建立多个项目，例如算法作品与视觉设计分别管理。">
    <form className="project-create-form" onSubmit={submit}>
      <Field label="所属赛事" required><select value={competitionId} onChange={(event) => setCompetitionId(event.target.value)}>{competitions.map((item) => <option key={item.id} value={item.id}>{item.shortTitle} · {item.category}</option>)}</select></Field>
      <Field label="项目名称" required><input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：校园旧物循环小程序" maxLength={80} /></Field>
      <Field label="一句话简介" required hint="说明要解决的问题或最终作品"><textarea value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="用一句话说清楚这个项目要做什么。" maxLength={240} /></Field>
      <div className="form-grid"><Field label="我的角色" hint="留空默认为项目负责人"><input value={role} onChange={(event) => setRole(event.target.value)} placeholder="项目负责人" maxLength={40} /></Field><Field label="作品链接" hint="可选，HTTP(S)"><input type="url" value={workUrl} onChange={(event) => setWorkUrl(event.target.value)} placeholder="https://github.com/…" /></Field></div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog__actions"><Button type="button" variant="ghost" onClick={onClose}>取消</Button><Button type="submit" variant="primary" icon={<FolderPlus size={16} />}>创建档案</Button></div>
    </form>
  </DialogShell>
}
