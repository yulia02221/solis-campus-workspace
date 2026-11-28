import { describe, expect, it } from 'vitest'
import { buildSkillDraft, createProjectFromCompetition, createReviewDraft, isCodeProject, isConcreteAward, isDocumentProject, normalizeAwardRecord, normalizeCompetitionProject, projectContext, projectMarkdown, projectProgress } from '../projects'
import { staticCompetitions } from '../competitions'
import type { ChatMessage, CompetitionProject } from '../types'

function project(): CompetitionProject {
  const created = createProjectFromCompetition(staticCompetitions[0])
  return { ...created, id: 'project-test', title: '测试项目', role: '前端开发', summary: '解决真实问题', milestones: [{ id: '1', title: '完成原型', done: true }, { id: '2', title: '整理证据', done: false }], files: [{ id: 'f1', name: '方案.pdf', kind: 'pdf' }], links: [{ id: 'l1', label: '仓库', url: 'https://github.com/example/project' }] }
}

describe('项目与复盘模板', () => {
  it('从赛事建档默认进入明确问题阶段', () => {
    expect(createProjectFromCompetition(staticCompetitions[0]).stage).toBe('明确问题')
  })

  it('项目进度只依据里程碑', () => {
    expect(projectProgress(project())).toBe(50)
    expect(projectProgress({ ...project(), milestones: [] })).toBe(0)
  })

  it('代码与文档分类依据真实索引', () => {
    const item = project()
    expect(isCodeProject(item)).toBe(true)
    expect(isDocumentProject(item)).toBe(true)
    expect(isCodeProject({ ...item, links: [] })).toBe(false)
    expect(isDocumentProject({ ...item, files: [] })).toBe(false)
  })

  it('复盘草稿不虚构奖项、结果或证据，并保留所选类型', () => {
    const draft = createReviewDraft(project(), staticCompetitions[0])
    expect(draft.type).toBe('参赛复盘')
    expect(draft.award).toBe('')
    expect(draft.date).toBe('')
    expect(draft.reflection).toContain('前端开发')
    expect(draft.reflection).toContain('完成原型')
    expect(draft.evidence).toContain('资料索引：方案.pdf')
    expect(draft.resume).toContain('解决真实问题')
    expect(createReviewDraft(project(), staticCompetitions[0], '具体奖项').type).toBe('具体奖项')
  })

  it('旧版项目保留方法条目、引用目标与未知时间', () => {
    const migrated = normalizeCompetitionProject({
      ...project(),
      id: 'legacy-project',
      createdAt: undefined,
      updatedAt: '刚刚',
      skills: ['小样本试点设计', '路演问题拆解'],
      messages: [{ id: 'legacy-message', role: 'assistant', content: '旧回复', references: [{ label: 'S1 · 项目档案', target: 'project-s1' }, { label: '外部资料', target: 'https://example.edu.cn/evidence' }] }],
    })
    expect(migrated.id).toBe('legacy-project')
    expect(migrated.createdAt).toBe('')
    expect(migrated.updatedAt).toBe('刚刚')
    expect(migrated.skills).toEqual(['小样本试点设计', '路演问题拆解'])
    expect(migrated.messages[0].references).toEqual([{ label: 'S1 · 项目档案', target: 'project-s1' }, { label: '外部资料', target: 'https://example.edu.cn/evidence' }])
    expect(migrated.messages[0].sources).toEqual(['S1'])
    expect(buildSkillDraft(migrated, staticCompetitions[0])).toContain('小样本试点设计')
  })

  it('旧版奖项回退标题，并按显式类型或奖名归类', () => {
    const migratedProject = normalizeCompetitionProject({ ...project(), id: 'legacy-project', title: '蓝桥杯 · 新项目', competitionId: 'lanqiao' })
    const legacy = { id: 'legacy-award', projectId: 'legacy-project', competition: '蓝桥杯', title: '蓝桥杯 · 新项目', award: '参赛复盘', generated: true }
    const review = normalizeAwardRecord(legacy, [migratedProject])
    expect(review.projectTitle).toBe('蓝桥杯 · 新项目')
    expect(review.competitionId).toBe('lanqiao')
    expect(review.type).toBe('参赛复盘')
    expect((review as unknown as Record<string, unknown>).title).toBe('蓝桥杯 · 新项目')
    expect((review as unknown as Record<string, unknown>).generated).toBe(true)
    expect(isConcreteAward(normalizeAwardRecord({ ...legacy, id: 'award', award: '测试奖' }, [migratedProject]))).toBe(true)
    expect(normalizeAwardRecord({ ...legacy, id: 'explicit', type: '具体奖项', award: '' }, [migratedProject]).type).toBe('具体奖项')
    expect(normalizeAwardRecord({ ...legacy, id: 'unknown', award: '' }, [migratedProject]).type).toBe('待核对')
  })

  it('Skill 只吸收带模型标记的最近建议', () => {
    const messages: ChatMessage[] = [
      { id: '1', role: 'assistant', content: '旧规则建议', createdAt: '2026-01-01T00:00:00Z' },
      { id: '2', role: 'assistant', content: '# 新模型建议\n第二行', createdAt: '2026-01-02T00:00:00Z', model: 'qwen3' },
    ]
    const skill = buildSkillDraft({ ...project(), messages }, staticCompetitions[0])
    expect(skill).not.toContain('旧规则建议')
    expect(skill).toContain('新模型建议')
    expect(skill).toContain('下载不会安装')
  })

  it('项目 Agent 的 S4 同时包含个人赛程与官方来源', () => {
    const item = project()
    const context = projectContext(item, staticCompetitions[0], { [item.competitionId]: { dates: { registrationStart: '', registrationEnd: '2026-08-20', submissionEnd: '2026-08-31', competitionStart: '' }, submissionTime: '14:00', source: 'https://example.edu.cn/personal', confirmedAt: '2026-08-01T00:00:00Z', history: [] } })
    const source = context.find((entry) => entry.id === 'S4')!.content
    expect(source).toContain('个人核实')
    expect(source).toContain('2026-08-20')
    expect(source).toContain('2026-08-31 14:00')
    expect(source).toContain('https://example.edu.cn/personal')
    expect(source).toContain('官方')
  })

  it('导出的对话明确区分本机模型与旧回复', () => {
    const messages: ChatMessage[] = [{ id: '1', role: 'assistant', content: '内容', createdAt: '2026-01-01T00:00:00Z' }, { id: '2', role: 'assistant', content: '模型内容', createdAt: '2026-01-02T00:00:00Z', model: 'qwen3' }]
    const markdown = projectMarkdown({ ...project(), messages }, staticCompetitions[0])
    expect(markdown).toContain('旧版示例或规则回复')
    expect(markdown).toContain('qwen3')
  })
})
