import type { AwardRecord, AwardType, ChatMessage, ChatReference, ChatSource, Competition, CompetitionProject, CompetitionSchedules, ProjectFile, ProjectLink, ProjectMilestone } from './types'
import { formatDate, uid } from './dates'

function asRecord(value: unknown): Record<string, unknown> | null {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function referenceSource(reference: ChatReference): ChatSource | undefined {
  const match = `${reference.target ?? ''} ${reference.label}`.match(/S([1-4])/i)
  return match ? `S${match[1]}` as ChatSource : undefined
}

function normalizeMessage(value: unknown): ChatMessage | null {
  const item = asRecord(value)
  if (!item) return null
  const references = Array.isArray(item.references) ? item.references.flatMap((entry): ChatReference[] => {
    const reference = asRecord(entry)
    return reference && typeof reference.label === 'string' ? [{ ...reference, label: reference.label, ...(typeof reference.target === 'string' ? { target: reference.target } : {}) }] : []
  }) : undefined
  const sources = [...new Set([
    ...stringList(item.sources).filter((source): source is ChatSource => /^S[1-4]$/.test(source)),
    ...(references ?? []).map(referenceSource).filter((source): source is ChatSource => Boolean(source)),
  ])]
  return {
    ...item,
    id: text(item.id),
    role: item.role === 'user' ? 'user' : 'assistant',
    content: text(item.content),
    createdAt: text(item.createdAt),
    ...(typeof item.model === 'string' ? { model: item.model } : {}),
    ...(references ? { references } : {}),
    ...(sources.length ? { sources } : {}),
  }
}

function normalizeLink(value: unknown): ProjectLink | null {
  const item = asRecord(value)
  return item ? { ...item, id: text(item.id), label: text(item.label), url: text(item.url) } : null
}

function normalizeFile(value: unknown): ProjectFile | null {
  const item = asRecord(value)
  return item ? { ...item, id: text(item.id), name: text(item.name), kind: text(item.kind), ...(typeof item.size === 'number' ? { size: item.size } : {}) } : null
}

function normalizeMilestone(value: unknown): ProjectMilestone | null {
  const item = asRecord(value)
  return item ? { ...item, id: text(item.id), title: text(item.title), done: item.done === true } : null
}

export function normalizeCompetitionProject(value: Record<string, unknown>): CompetitionProject {
  return {
    ...value,
    id: text(value.id),
    competitionId: text(value.competitionId),
    title: text(value.title),
    summary: text(value.summary),
    stage: text(value.stage) || '明确问题',
    role: text(value.role),
    createdAt: text(value.createdAt),
    updatedAt: text(value.updatedAt),
    links: Array.isArray(value.links) ? value.links.flatMap((item) => { const link = normalizeLink(item); return link ? [link] : [] }) : [],
    files: Array.isArray(value.files) ? value.files.flatMap((item) => { const file = normalizeFile(item); return file ? [file] : [] }) : [],
    milestones: Array.isArray(value.milestones) ? value.milestones.flatMap((item) => { const milestone = normalizeMilestone(item); return milestone ? [milestone] : [] }) : [],
    messages: Array.isArray(value.messages) ? value.messages.flatMap((item) => { const message = normalizeMessage(item); return message ? [message] : [] }) : [],
    skills: stringList(value.skills),
    ...(typeof value.skillDraft === 'string' ? { skillDraft: value.skillDraft } : {}),
  }
}

export function normalizeAwardRecord(value: Record<string, unknown>, projects: CompetitionProject[] = []): AwardRecord {
  const project = projects.find((item) => item.id === value.projectId)
  const explicitType = value.type
  const award = text(value.award)
  const type: AwardType = explicitType === '参赛复盘' || explicitType === '具体奖项' || explicitType === '待核对'
    ? explicitType
    : award && award !== '参赛复盘' ? '具体奖项' : award === '参赛复盘' ? '参赛复盘' : '待核对'
  return {
    ...value,
    id: text(value.id),
    projectId: text(value.projectId),
    competitionId: text(value.competitionId) || project?.competitionId || '',
    competition: text(value.competition),
    projectTitle: text(value.projectTitle) || text(value.title) || project?.title || '',
    type,
    award,
    date: text(value.date),
    reflection: text(value.reflection),
    evidence: stringList(value.evidence),
    strengths: stringList(value.strengths),
    improvements: stringList(value.improvements),
    resume: text(value.resume),
    createdAt: text(value.createdAt),
    updatedAt: text(value.updatedAt),
  }
}

export function isConcreteAward(record: AwardRecord): boolean {
  return record.type === '具体奖项' && Boolean(record.award.trim()) && record.award !== '参赛复盘'
}

export function projectProgress(project: CompetitionProject) {
  if (!project.milestones.length) return 0
  return Math.round(project.milestones.filter((item) => item.done).length / project.milestones.length * 100)
}

export function isCodeProject(project: CompetitionProject) {
  return project.links.some((link) => {
    try { return new URL(link.url).hostname === 'github.com' } catch { return false }
  })
}

export function isDocumentProject(project: CompetitionProject) {
  return project.files.length > 0
}

export function createProjectFromCompetition(competition: Competition): CompetitionProject {
  const now = new Date().toISOString()
  return {
    id: uid('project'),
    competitionId: competition.id,
    title: `${competition.shortTitle} · 项目档案`,
    summary: `围绕${competition.shortTitle}建立作品、资料与推进计划。`,
    stage: '明确问题',
    role: '项目负责人',
    createdAt: now,
    updatedAt: now,
    links: [],
    files: [],
    milestones: [
      { id: uid('milestone'), title: '选题与规则确认', done: false },
      { id: uid('milestone'), title: '作品与证据整理', done: false },
      { id: uid('milestone'), title: '提交与答辩准备', done: false },
    ],
    messages: [],
  }
}

export function createReviewDraft(project: CompetitionProject, competition?: Competition, recordType: '参赛复盘' | '具体奖项' = '参赛复盘'): Omit<AwardRecord, 'id' | 'createdAt' | 'updatedAt'> {
  const completed = project.milestones.filter((item) => item.done).map((item) => item.title)
  const pending = project.milestones.filter((item) => !item.done).map((item) => item.title)
  const evidence = [
    ...project.files.map((file) => `资料索引：${file.name}`),
    ...project.links.map((link) => `作品链接：${link.label}`),
    `项目对话：${project.messages.filter((message) => message.role === 'assistant').length} 条`,
  ]
  const reflection = [
    `我以${project.role}的角色推进「${project.title}」。`,
    project.summary,
    completed.length ? `目前已完成：${completed.join('、')}。` : '项目仍处于早期阶段，关键成果需要在赛后补充。',
    pending.length ? `后续需要继续完善：${pending.join('、')}。` : '预设里程碑已全部完成，仍需核对最终提交与获奖事实。',
    competition ? `赛事：${competition.title}。实际参赛与结果以本人记录为准。` : '',
  ].filter(Boolean).join('\n')
  const resume = `在「${competition?.shortTitle ?? project.title}」中担任${project.role}，${completed.length ? `完成${completed.join('、')}` : '推进项目筹备与资料整理'}。${project.summary}`
  return {
    projectId: project.id,
    competitionId: project.competitionId,
    competition: competition?.title ?? '待关联赛事',
    projectTitle: project.title,
    type: recordType,
    award: '',
    date: '',
    reflection,
    evidence,
    strengths: completed.length ? completed.map((item) => `已完成「${item}」，可进一步说明具体行动与结果。`) : ['已建立项目档案，明确角色与推进方向。'],
    improvements: pending.length ? pending : ['补充可量化的成果、反馈与下一次改进动作。'],
    resume,
  }
}

export function buildSkillDraft(project: CompetitionProject, competition?: Competition) {
  const completed = project.milestones.filter((item) => item.done).map((item) => item.title)
  const recentReplies = project.messages.filter((message) => message.role === 'assistant' && message.model).slice(-3)
    .map((message) => message.content.split('\n').find((line) => line.trim())?.replace(/^#+\s*/, '') ?? '').filter(Boolean)
  return `---\nname: ${project.title}\ndescription: ${competition?.shortTitle ?? project.title}的项目推进方法草稿\n---\n\n# ${project.title}\n\n## 赛事场景\n${competition?.title ?? project.competitionId}\n\n## 我的角色\n${project.role}\n\n## 已完成节点\n${completed.length ? completed.map((item) => `- ${item}`).join('\n') : '- 暂未完成，保存前请补充真实进展。'}\n\n## 最近的项目助手建议\n${recentReplies.length ? recentReplies.map((item) => `- ${item}`).join('\n') : '- 暂无带模型标记的回复。'}\n\n## 已有方法条目\n${project.skills?.length ? project.skills.map((item) => `- ${item}`).join('\n') : '- 暂无旧版方法条目。'}\n\n## 可复用方法\n<!-- 请人工审阅并补充步骤、判断标准和证据。下载不会安装此 Skill。 -->\n\n1. \n2. \n3. \n`
}

export function projectMarkdown(project: CompetitionProject, competition?: Competition) {
  const messages = project.messages.length
    ? project.messages.map((message) => `### ${message.role === 'user' ? '我' : `项目 Agent${message.model ? ` · ${message.model}` : ' · 旧版示例或规则回复'}`}\n\n${message.content}${message.sources?.length ? `\n\n引用：${message.sources.join(' ')}` : ''}`).join('\n\n')
    : '暂无对话。'
  return `# ${project.title}\n\n- 赛事：${competition?.title ?? project.competitionId}\n- 角色：${project.role}\n- 阶段：${project.stage}\n- 简介：${project.summary}\n\n## 推进节点\n\n${project.milestones.map((item) => `- [${item.done ? 'x' : ' '}] ${item.title}`).join('\n')}\n\n## 资料与作品\n\n${[...project.files.map((file) => `- 文件索引：${file.name}`), ...project.links.map((link) => `- [${link.label}](${link.url})`)].join('\n') || '- 暂无资料索引。'}\n\n## 方法条目\n\n${project.skills?.map((item) => `- ${item}`).join('\n') || '- 暂无方法条目。'}\n\n## 项目对话\n\n${messages}\n`
}

export function awardMarkdown(record: AwardRecord) {
  return `# ${record.award || record.type} · ${record.competition}\n\n- 项目：${record.projectTitle}\n- 记录类型：${record.type}\n- 结果日期：${record.date ? formatDate(record.date) : '待补录'}\n- 导出时间：${formatDate(new Date().toISOString().slice(0, 10))}\n\n## 参赛总结\n\n${record.reflection}\n\n## 做得好的地方\n\n${record.strengths.map((item) => `- ${item}`).join('\n') || '- 待补充。'}\n\n## 改进项\n\n${record.improvements.map((item) => `- ${item}`).join('\n') || '- 待补充。'}\n\n## 证据清单\n\n${record.evidence.map((item) => `- ${item}`).join('\n') || '- 暂无索引。证据仅代表线索，请核对原始材料。'}\n\n## 简历素材\n\n${record.resume}\n`
}

export function projectContext(project: CompetitionProject, competition?: Competition, schedules?: CompetitionSchedules): { id: ChatSource; label: string; content: string }[] {
  const saved = competition ? schedules?.[competition.id] : undefined
  const personalSchedule = saved
    ? `个人核实：报名开始 ${saved.dates.registrationStart || '未填'}；报名截止 ${saved.dates.registrationEnd || '未填'}；作品提交 ${saved.dates.submissionEnd || '未填'}${saved.submissionTime ? ` ${saved.submissionTime}` : ''}；比赛开始 ${saved.dates.competitionStart || '未填'}；来源 ${saved.source}；核实于 ${saved.confirmedAt}。`
    : '个人核实：暂无个人赛程，使用下方官方来源。'
  const officialSchedule = competition
    ? `官方：${competition.title}；${competition.officialRegistration?.edition ?? '届次待核实'}；${competition.officialRegistration?.windows?.map((window) => `${window.label} ${window.start || '待公布'} 至 ${window.end}`).join('；') ?? '报名窗口待核实'}；作品提交 ${competition.officialRegistration?.submissionEnd || competition.submissionEnd || '待核实'}；来源 ${competition.officialRegistration?.source.url || competition.officialUrl || '待补充'}。`
    : '赛事资料待关联。'
  return [
    { id: 'S1', label: '项目档案', content: `项目：${project.title}；角色：${project.role}；阶段：${project.stage}；简介：${project.summary}` },
    { id: 'S2', label: '推进节点', content: project.milestones.map((item) => `${item.done ? '已完成' : '待完成'}：${item.title}`).join('；') },
    { id: 'S3', label: '作品与资料', content: [...project.files.map((file) => file.name), ...project.links.map((link) => `${link.label} ${link.url}`)].join('；') || '暂无资料索引' },
    { id: 'S4', label: '赛事来源', content: `${personalSchedule}${officialSchedule}` },
  ]
}
