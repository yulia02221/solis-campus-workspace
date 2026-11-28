import { describe, expect, it } from 'vitest'
import { filterCompetitions, getCalendarNodes, getSummaryDeadline, getSubmissionDeadline, isOpenForRegistration, resolveCompetitionDates, staticCompetitions, validateSchedule } from '../competitions'
import { beijingEpoch } from '../dates'
import type { Competition, CompetitionSchedules } from '../types'

function competition(overrides: Partial<Competition>): Competition {
  return { ...structuredClone(staticCompetitions[0]), officialRegistration: undefined, monitorStatus: 'unchecked', ...overrides }
}

const emptyDates = { registrationStart: '', registrationEnd: '', submissionEnd: '', competitionStart: '' }

describe('个人赛程与目录', () => {
  it('填写任一报名日期后只使用个人报名节点', () => {
    const item = competition({ id: 'test', officialRegistration: { edition: '2026', source: { label: '官方', url: 'https://example.edu.cn/notice' }, windows: [{ id: 'official', label: '官方赛项', start: '2026-08-01', end: '2026-09-01' }], competitionStart: '2026-10-01', submissionEnd: '2026-10-02T12:00' } })
    const schedules: CompetitionSchedules = { test: { dates: { ...emptyDates, registrationEnd: '2026-08-20' }, source: 'https://example.edu.cn/personal', confirmedAt: '2026-08-01T00:00:00Z', history: [] } }
    const nodes = getCalendarNodes(item, schedules)
    expect(nodes.filter((node) => node.type === 'registration-start')).toHaveLength(0)
    expect(nodes.filter((node) => node.type === 'registration-end')).toEqual([expect.objectContaining({ date: '2026-08-20', track: '我的赛程' })])
    expect(nodes.find((node) => node.type === 'competition-start')).toEqual(expect.objectContaining({ date: '2026-10-01', track: undefined }))
    expect(nodes.find((node) => node.type === 'submission-end')).toBeUndefined()
    expect(getSubmissionDeadline(item, schedules)).toBe('')
  })

  it('比赛与提交优先个人日期，报名摘要优先个人截止', () => {
    const item = competition({ id: 'test', registrationEnd: '2026-09-01', competitionStart: '2026-10-01', submissionEnd: '2026-10-02' })
    const schedules: CompetitionSchedules = { test: { dates: { registrationStart: '2026-08-01', registrationEnd: '2026-08-20', competitionStart: '2026-10-05', submissionEnd: '2026-10-06' }, submissionTime: '18:30', source: 'https://example.edu.cn/personal', confirmedAt: '2026-08-01T00:00:00Z', history: [] } }
    expect(getSummaryDeadline(item, schedules, beijingEpoch('2026-08-10'))).toEqual(expect.objectContaining({ value: '2026-08-20', personal: true }))
    expect(getSubmissionDeadline(item, schedules)).toBe('2026-10-06T18:30')
    expect(getCalendarNodes(item, schedules).map((node) => node.date)).toEqual(['2026-08-01', '2026-08-20', '2026-10-05', '2026-10-06'])
  })

  it('蓝桥杯在验收时钟显示最近活跃窗口，详情仍保留三个窗口', () => {
    const item = staticCompetitions.find((candidate) => candidate.id === 'lanqiao')!
    const now = beijingEpoch('2026-11-27', '12:00')
    expect(getSummaryDeadline(item, {}, now)).toEqual(expect.objectContaining({ value: '2026-11-30T14:00', personal: false, window: expect.objectContaining({ id: 'visual' }) }))
    expect(item.officialRegistration?.windows).toHaveLength(3)
    expect(item.lastChecked).toBeNull()
    expect(item.monitorStatus).toBe('unchecked')
  })

  it('只填写个人报名开始时，摘要保持未知且不混入官方窗口', () => {
    const item = competition({ id: 'test', officialRegistration: { edition: '2026', source: { label: '官方', url: 'https://example.edu.cn/notice' }, windows: [{ id: 'official', label: '官方赛项', start: '2026-08-01', end: '2026-09-01' }] } })
    const schedules: CompetitionSchedules = { test: { dates: { ...emptyDates, registrationStart: '2026-08-10' }, source: 'https://example.edu.cn/personal', confirmedAt: '2026-08-01T00:00:00Z', history: [] } }
    expect(getSummaryDeadline(item, schedules, beijingEpoch('2026-08-15'))).toEqual({ value: '', window: undefined, personal: true })
    expect(getCalendarNodes(item, schedules).filter((node) => node.type.startsWith('registration-'))).toEqual([
      expect.objectContaining({ type: 'registration-start', date: '2026-08-10', track: '我的赛程', source: 'https://example.edu.cn/personal' }),
    ])
  })

  it('两个个人报名字段均空时恢复官方窗口，但已保存的清空提交截止保持未知', () => {
    const item = competition({ id: 'test', registrationEnd: '2026-07-01', submissionEnd: '2026-07-02T12:00', submissionTime: '12:00', officialRegistration: { edition: '2026', source: { label: '官方', url: 'https://example.edu.cn/notice' }, windows: [{ id: 'official', label: '官方赛项', start: '2026-08-01', end: '2026-09-01' }], submissionEnd: '2026-10-02T12:00' } })
    const previous = { dates: { ...emptyDates, submissionEnd: '2026-10-02' }, submissionTime: '12:00', source: 'https://example.edu.cn/old', confirmedAt: '2026-09-01T00:00:00Z' }
    const schedules: CompetitionSchedules = { test: { dates: { ...emptyDates }, source: 'https://example.edu.cn/personal', confirmedAt: '2026-10-01T00:00:00Z', history: [previous] } }
    const before = structuredClone(schedules)
    const resolved = resolveCompetitionDates(item, schedules)
    expect(resolved.hasPersonalSnapshot).toBe(true)
    expect(resolved.hasPersonalRegistration).toBe(false)
    expect(resolved.submissionEnd).toBeUndefined()
    expect(getSubmissionDeadline(item, schedules)).toBe('')
    expect(getCalendarNodes(item, schedules).some((node) => node.type === 'submission-end')).toBe(false)
    expect(getCalendarNodes(item, schedules).filter((node) => node.type === 'registration-end')).toEqual([
      expect.objectContaining({ date: '2026-09-01', track: '官方赛项', source: 'https://example.edu.cn/notice' }),
    ])
    expect(schedules).toEqual(before)
    expect(schedules.test.history).toEqual([previous])
  })

  it('个人提交截止保留分钟精度和来源，日期精度不继承底表时刻', () => {
    const item = competition({ id: 'test', submissionEnd: '2026-07-02T12:00', submissionTime: '12:00' })
    const minuteSchedule: CompetitionSchedules = { test: { dates: { ...emptyDates, submissionEnd: '2026-10-06' }, submissionTime: '18:30', source: 'https://example.edu.cn/personal', confirmedAt: '2026-10-01T00:00:00Z', history: [] } }
    expect(getSubmissionDeadline(item, minuteSchedule)).toBe('2026-10-06T18:30')
    expect(getCalendarNodes(item, minuteSchedule).find((node) => node.type === 'submission-end')).toEqual(expect.objectContaining({ date: '2026-10-06', time: '18:30', track: '我的赛程', source: 'https://example.edu.cn/personal' }))
    const dateSchedule = structuredClone(minuteSchedule)
    delete dateSchedule.test.submissionTime
    expect(getSubmissionDeadline(item, dateSchedule)).toBe('2026-10-06')
    expect(getCalendarNodes(item, dateSchedule).find((node) => node.type === 'submission-end')?.time).toBeUndefined()
  })

  it('仅有截止的官方窗口不标记为报名中', () => {
    const item = competition({ id: 'test', officialRegistration: { edition: '2026', source: { label: '官方', url: 'https://example.edu.cn/notice' }, windows: [{ id: 'deadline-only', label: '仅公布截止', end: '2026-12-01T14:00' }] } })
    expect(isOpenForRegistration(item, beijingEpoch('2026-11-27', '12:00'))).toBe(false)
  })

  it('日期缺失项在升序和降序中都置后', () => {
    const early = competition({ id: 'early', sourceIndex: 1, registrationEnd: '2026-09-01' })
    const late = competition({ id: 'late', sourceIndex: 2, registrationEnd: '2026-12-01' })
    const missing = competition({ id: 'missing', sourceIndex: 3, registrationEnd: '' })
    const input = [missing, late, early]
    const options = { schedules: {}, query: '', category: '全部', view: 'all' as const, follows: [], now: beijingEpoch('2026-08-01') }
    expect(filterCompetitions({ ...options, competitions: input, sort: 'asc' }).map((item) => item.id)).toEqual(['early', 'late', 'missing'])
    expect(filterCompetitions({ ...options, competitions: input, sort: 'desc' }).map((item) => item.id)).toEqual(['late', 'early', 'missing'])
    expect(filterCompetitions({ ...options, competitions: input, sort: 'source' }).map((item) => item.id)).toEqual(['early', 'late', 'missing'])
  })

  it('搜索、关注、变化复核和分类筛选互不污染', () => {
    const match = competition({ id: 'match', shortTitle: '校园设计赛', category: '设计', tags: ['创新'], registrationEnd: '2026-12-01', monitorStatus: 'changed' })
    const other = competition({ id: 'other', shortTitle: '算法挑战', category: '算法', registrationEnd: '2026-12-01' })
    const options = { schedules: {}, query: '设计', category: '设计', view: 'review' as const, follows: ['match'], sort: 'asc' as const, now: beijingEpoch('2026-08-01') }
    expect(filterCompetitions({ ...options, competitions: [other, match] }).map((item) => item.id)).toEqual(['match'])
  })

  it('拒绝无效公告地址、倒置日期和缺少日期的提交时刻', () => {
    const dates = { registrationStart: '2026-09-01', registrationEnd: '2026-08-01', submissionEnd: '', competitionStart: '' }
    expect(validateSchedule(dates, '', 'https://example.edu.cn/notice')).toContain('报名截止')
    expect(validateSchedule({ ...emptyDates, submissionEnd: '2026-09-01' }, '14:00', 'https://user:pass@example.edu.cn')).toContain('HTTP(S)')
    expect(validateSchedule({ ...emptyDates, submissionEnd: '2026-09-01' }, '14:00', 'https://example.edu.cn')).toBe('')
    expect(validateSchedule(emptyDates, '14:00', 'https://example.edu.cn')).toContain('提交截止日期')
    expect(validateSchedule({ ...emptyDates, submissionEnd: '2026-02-30' }, '', 'https://example.edu.cn')).toContain('有效的日期')
    expect(validateSchedule({ ...emptyDates, submissionEnd: '2026-09-01' }, '24:00', 'https://example.edu.cn')).toContain('北京时间')
  })

  it('新建快照至少需要一个日期，已保存快照可明确清空全部日期', () => {
    expect(validateSchedule(emptyDates, '', 'https://example.edu.cn')).toContain('至少填写一个')
    expect(validateSchedule(emptyDates, '', ' https://example.edu.cn ', { allowEmpty: true })).toBe('')
  })
})
