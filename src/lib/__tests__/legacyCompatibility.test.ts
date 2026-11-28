import { beforeEach, describe, expect, it } from 'vitest'
import { PersistentStore, prepareWorkspaceBackup } from '../storage'
import type { AwardRecord, CompetitionProject, WorkspaceExport } from '../types'

const legacyProject = {
  id: 'project-8e4bbb5b-f868-43ea-b18a-92551a5c2510',
  competitionId: 'lanqiao',
  title: '蓝桥杯 · 新项目',
  summary: '从赛事要求出发，逐步明确问题、作品形态与验证方式。',
  stage: '明确问题',
  role: '项目负责人',
  updatedAt: '刚刚',
  links: [],
  files: [],
  milestones: [
    { id: 'project-8e4bbb5b-f868-43ea-b18a-92551a5c2510-m1', title: '拆解赛题与评审标准', done: false },
    { id: 'project-8e4bbb5b-f868-43ea-b18a-92551a5c2510-m2', title: '确定作品形态与最小范围', done: false },
    { id: 'project-8e4bbb5b-f868-43ea-b18a-92551a5c2510-m3', title: '完成作品并保留验证证据', done: false },
  ],
  messages: [],
  skills: ['小样本试点设计'],
}

const legacyAward = {
  id: 'reflection-1795752000000',
  projectId: legacyProject.id,
  competition: '蓝桥杯全国软件和信息技术专业人才大赛',
  title: '蓝桥杯 · 新项目',
  award: '参赛复盘',
  date: '',
  generated: true,
  reflection: '这次参赛留下了 0 条专属对话、0 份项目资料和 0 个已完成里程碑。',
  evidence: ['0 条项目对话', '0 份方法沉淀'],
  strengths: ['已经建立清晰的项目档案'],
  improvements: ['优先补齐：拆解赛题与评审标准'],
  resume: '在蓝桥杯中负责项目负责人。',
}

const currentProject: CompetitionProject = {
  id: 'current-project', competitionId: 'lanqiao', title: '当前项目', summary: '当前摘要', stage: '进行中', role: '开发者', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z', links: [], files: [], milestones: [], messages: [],
}

const currentAward: AwardRecord = {
  id: 'current-award', projectId: currentProject.id, competitionId: 'lanqiao', competition: '蓝桥杯', projectTitle: '当前项目', type: '具体奖项', award: '当前奖项', date: '2026-11-02', reflection: '当前复盘', evidence: [], strengths: [], improvements: [], resume: '', createdAt: '2026-11-02T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z',
}

function currentBackup(): WorkspaceExport {
  return {
    version: 1,
    exportedAt: '2026-11-27T00:00:00Z',
    settings: { competitionContext: false, reduceMotion: true, theme: 'light' },
    follows: ['keep-follow'],
    schedules: {},
    participation: { keep: { title: '另一条报名', catalogDeadline: '2026-12-01T14:00' } },
    projects: [currentProject],
    awards: [currentAward],
  }
}

beforeEach(() => localStorage.clear())

describe('UNI 旧档案读取迁移', () => {
  it('按随附样例的原始键值读取，保留 ID、标题、方法、引用和未知时间', () => {
    const projectWithReferences = {
      ...legacyProject,
      messages: [{ id: 'old-message', role: 'assistant', content: '旧回复', references: [{ label: 'S2 · 推进节点', target: 'project-s2' }, { label: '证书', target: 'https://example.edu.cn/certificate' }] }],
    }
    localStorage.setItem('uni-competition-projects-v1', JSON.stringify([projectWithReferences]))
    localStorage.setItem('uni-competition-awards-v1', JSON.stringify([legacyAward]))
    localStorage.setItem('uni-competition-calendar-v1', '[]')

    const projects = new PersistentStore<CompetitionProject[]>('uni-competition-projects-v1', [], (value): value is CompetitionProject[] => Array.isArray(value)).getSnapshot()
    const awards = new PersistentStore<AwardRecord[]>('uni-competition-awards-v1', [], (value): value is AwardRecord[] => Array.isArray(value)).getSnapshot()
    expect(projects).toHaveLength(1)
    expect(projects[0].id).toBe(legacyProject.id)
    expect(projects[0].createdAt).toBe('')
    expect(projects[0].updatedAt).toBe('刚刚')
    expect(projects[0].skills).toEqual(['小样本试点设计'])
    expect(projects[0].messages[0].references?.[1].target).toBe('https://example.edu.cn/certificate')
    expect(projects[0].messages[0].sources).toEqual(['S2'])
    expect(awards).toHaveLength(1)
    expect(awards[0].projectTitle).toBe('蓝桥杯 · 新项目')
    expect(awards[0].competitionId).toBe('lanqiao')
    expect(awards[0].type).toBe('参赛复盘')
    expect(localStorage.getItem('uni-competition-projects-v1')).toBe(JSON.stringify([projectWithReferences]))

    const refreshed = new PersistentStore<CompetitionProject[]>('uni-competition-projects-v1', [], (value): value is CompetitionProject[] => Array.isArray(value)).getSnapshot()
    expect(refreshed.map((item) => item.id)).toEqual([legacyProject.id])
  })
})

describe('两种备份形状', () => {
  it('嵌套 UNI 备份缺少报名时保留当前报名，空关注数组仍按显式清空处理', () => {
    const prepared = prepareWorkspaceBackup(JSON.stringify({ version: 1, competition: { calendar: [], projects: [legacyProject], awards: [legacyAward], schedules: {} } }), currentBackup())
    expect(prepared.format).toBe('UNI 嵌套备份')
    expect(prepared.projectCount).toBe(1)
    expect(prepared.awardCount).toBe(1)
    expect(prepared.data.follows).toEqual([])
    expect(prepared.data.participation).toEqual(currentBackup().participation)
    expect(prepared.data.awards[0].projectTitle).toBe('蓝桥杯 · 新项目')

    const roundTrip = prepareWorkspaceBackup(JSON.stringify(prepared.data), currentBackup())
    expect(roundTrip.data.projects.map((item) => item.id)).toEqual([legacyProject.id])
    expect(roundTrip.data.awards.map((item) => item.id)).toEqual([legacyAward.id])
  })

  it('旧包缺失字段保留当前数据，显式空数组执行替换', () => {
    const missing = prepareWorkspaceBackup(JSON.stringify({ version: 1, competition: { projects: [] } }), currentBackup())
    expect(missing.data.projects).toEqual([])
    expect(missing.data.awards).toEqual([currentAward])
    expect(missing.data.follows).toEqual(['keep-follow'])
    expect(missing.data.participation).toEqual(currentBackup().participation)

    const empty = prepareWorkspaceBackup(JSON.stringify({ version: 1, follows: [], schedules: {}, participation: {}, projects: [], awards: [] }), currentBackup())
    expect(empty.data.follows).toEqual([])
    expect(empty.data.participation).toEqual({})
    expect(empty.data.projects).toEqual([])
    expect(empty.data.awards).toEqual([])
  })

  it('同一 ID 在两种形状中合并，不重复也不丢字段', () => {
    const prepared = prepareWorkspaceBackup(JSON.stringify({
      version: 1,
      competition: { projects: [legacyProject], awards: [legacyAward] },
      projects: [{ id: legacyProject.id, summary: '更新的摘要' }],
      awards: [{ id: legacyAward.id, projectId: legacyProject.id, reflection: '更新的复盘' }],
    }), currentBackup())
    expect(prepared.format).toBe('混合备份')
    expect(prepared.data.projects).toHaveLength(1)
    expect(prepared.data.awards).toHaveLength(1)
    expect(prepared.data.projects[0].title).toBe('蓝桥杯 · 新项目')
    expect(prepared.data.projects[0].skills).toEqual(['小样本试点设计'])
    expect(prepared.data.projects[0].summary).toBe('更新的摘要')
    expect(prepared.data.awards[0].reflection).toBe('更新的复盘')
    expect(prepared.data.awards[0].projectTitle).toBe('蓝桥杯 · 新项目')
  })

  it('缺少稳定 ID 时拒绝恢复，避免静默丢记录', () => {
    expect(() => prepareWorkspaceBackup(JSON.stringify({ version: 1, projects: [{ title: '没有 ID' }], awards: [] }), currentBackup())).toThrow('稳定 ID')
  })
})
