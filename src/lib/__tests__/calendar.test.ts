import { format } from 'date-fns'
import { describe, expect, it } from 'vitest'
import { buildCalendarIcs, chooseCalendarFocus, getSixWeekDays, nodesForMonth } from '../calendar'
import { staticCompetitions } from '../competitions'
import type { CalendarNode, Competition, CompetitionSchedules } from '../types'

function fixture(): Competition {
  return { ...structuredClone(staticCompetitions[0]), id: 'fixture', shortTitle: '测试赛事', officialRegistration: undefined, registrationStart: '2026-08-01', registrationEnd: '2026-08-20', competitionStart: '2026-09-01T09:00', competitionTime: '09:00', submissionEnd: '2026-08-31T14:00', submissionTime: '14:00', officialUrl: 'https://example.edu.cn' }
}

function node(overrides: Partial<CalendarNode> = {}): CalendarNode {
  return { id: 'node', competitionId: 'fixture', type: 'registration-end', date: '2026-11-27', ...overrides }
}

describe('月历议程', () => {
  it('只展示当前月份的节点，不混入相邻月份', () => {
    const nodes = [{ date: '2026-10-31' }, { date: '2026-11-01' }, { date: '2026-11-30T14:00' }, { date: '2026-12-01' }]
    expect(nodesForMonth(nodes, new Date(2026, 10, 1)).map((node) => node.date)).toEqual(['2026-11-01', '2026-11-30T14:00'])
  })

  it('任何月份都固定为周一开始的六周', () => {
    const november = getSixWeekDays(new Date(2026, 10, 1))
    expect(november).toHaveLength(42)
    expect(format(november[0], 'yyyy-MM-dd')).toBe('2026-10-26')
    expect(format(november.at(-1)!, 'yyyy-MM-dd')).toBe('2026-12-06')
    const february = getSixWeekDays(new Date(2027, 1, 1))
    expect(february).toHaveLength(42)
    expect(format(february[0], 'yyyy-MM-dd')).toBe('2027-02-01')
    expect(format(february.at(-1)!, 'yyyy-MM-dd')).toBe('2027-03-14')
  })
})

describe('日历定位', () => {
  it('比赛开始节点优先于更早的未来节点', () => {
    const nodes = [node({ id: 'deadline', date: '2026-11-28' }), node({ id: 'start', type: 'competition-start', date: '2026-12-03' })]
    expect(chooseCalendarFocus(nodes, Date.parse('2026-11-27T04:00:00Z'))?.id).toBe('start')
  })

  it('同日精确节点比较到分钟，当前分钟已经过去', () => {
    const nodes = [node({ id: 'past', time: '11:59' }), node({ id: 'now', time: '12:00' }), node({ id: 'future', time: '12:01' })]
    expect(chooseCalendarFocus(nodes, Date.parse('2026-11-27T04:00:00Z'))?.id).toBe('future')
  })

  it('全天节点按北京时间日期比较，今天不算过去', () => {
    const nodes = [node({ id: 'yesterday', date: '2026-11-26' }), node({ id: 'today', date: '2026-11-27' })]
    expect(chooseCalendarFocus(nodes, Date.parse('2026-11-27T15:59:59Z'))?.id).toBe('today')
  })

  it('全部过去时取最后一个节点', () => {
    const nodes = [node({ id: 'later', date: '2026-11-26', time: '18:00' }), node({ id: 'earlier', date: '2026-11-25' })]
    expect(chooseCalendarFocus(nodes, Date.parse('2026-11-27T04:00:00Z'))?.id).toBe('later')
  })
})

describe('ICS 导出', () => {
  it('纯日期使用全天事件和互斥 DTEND', () => {
    const ics = buildCalendarIcs([fixture()], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    expect(ics).toContain('DTSTART;VALUE=DATE:20260820')
    expect(ics).toContain('DTEND;VALUE=DATE:20260821')
    expect(ics).not.toContain('T24:00')
  })

  it('时刻转换为 UTC，结束时间明确为 30 分钟后', () => {
    const ics = buildCalendarIcs([fixture()], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    expect(ics).toContain('DTSTART:20260831T060000Z')
    expect(ics).toContain('DTEND:20260831T063000Z')
    expect(ics).toContain('DTSTART:20260901T010000Z')
  })

  it('个人快照清空作品截止后不再导出旧提交节点', () => {
    const schedules = { fixture: { dates: { registrationStart: '', registrationEnd: '', submissionEnd: '', competitionStart: '' }, source: 'https://example.edu.cn/personal', confirmedAt: '2026-08-01T00:00:00Z', history: [] } }
    const ics = buildCalendarIcs([fixture()], ['fixture'], schedules, new Date('2026-01-01T00:00:00Z'))
    expect(ics).not.toContain('作品提交截止')
    expect(ics).not.toContain('DTSTART:20260831T060000Z')
  })

  it('只导出所选范围，UID 在相同数据下保持稳定', () => {
    const second = { ...fixture(), id: 'second', shortTitle: '第二场' }
    const firstRun = buildCalendarIcs([fixture(), second], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    const secondRun = buildCalendarIcs([fixture(), second], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    expect(firstRun).not.toContain('第二场')
    expect(firstRun.match(/BEGIN:VEVENT/g)).toHaveLength(4)
    expect(firstRun.match(/^UID:.*$/gm)).toEqual(secondRun.match(/^UID:.*$/gm))
  })

  it('使用 CRLF，并按 UTF-8 字节折叠长行', () => {
    const ics = buildCalendarIcs([fixture()], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    expect(ics.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  })

  it('长中文标题安全折行，并保留来源链接和显示时长说明', () => {
    const item = { ...fixture(), shortTitle: '超长赛事名称'.repeat(30), title: '完整赛事名称'.repeat(40), officialRegistration: { edition: '2026 届', source: { label: '官方', url: 'https://example.edu.cn/notice' }, windows: [{ id: 'main', label: '主赛项', start: '2026-08-01T10:00', end: '2026-08-20T14:00' }] } }
    const ics = buildCalendarIcs([item], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    expect(ics).toContain('URL:https://example.edu.cn/notice')
    expect(ics).toContain('X-UNI-DISPLAY-DURATION:PT30M')
    expect(ics.replaceAll('\r\n', '')).toContain('30 分钟结束时间仅为日历显示占位')
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75)
  })

  it('官方窗口改期后 UID 保持稳定', () => {
    const item = fixture()
    item.officialRegistration = { edition: '2026–2027 · 第十八届', source: { label: '官方', url: 'https://example.edu.cn/notice' }, windows: [{ id: 'main', label: '主赛项', start: '2026-10-08T10:00', end: '2026-11-30T14:00' }] }
    const rescheduled = structuredClone(item)
    rescheduled.officialRegistration!.windows![0].start = '2026-10-09T10:00'
    rescheduled.officialRegistration!.windows![0].end = '2026-12-02T14:00'
    const before = buildCalendarIcs([item], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    const after = buildCalendarIcs([rescheduled], ['fixture'], {}, new Date('2026-01-01T00:00:00Z'))
    expect(before.match(/^UID:.*$/gm)).toEqual(after.match(/^UID:.*$/gm))
    expect(after).toContain('DTSTART:20261202T060000Z')
    expect(after).not.toContain('DTSTART:20261130T060000Z')
  })

  it('个人快照改期后使用同一稳定身份', () => {
    const beforeSchedule: CompetitionSchedules = { fixture: { dates: { registrationStart: '', registrationEnd: '', submissionEnd: '2026-10-01', competitionStart: '' }, source: 'https://example.edu.cn/personal', confirmedAt: '2026-09-01T00:00:00Z', history: [] } }
    const afterSchedule: CompetitionSchedules = { fixture: { dates: { registrationStart: '', registrationEnd: '', submissionEnd: '2026-10-08T18:30', competitionStart: '' }, submissionTime: '18:30', source: 'https://example.edu.cn/personal', confirmedAt: '2026-10-02T00:00:00Z', history: [] } }
    const before = buildCalendarIcs([fixture()], ['fixture'], beforeSchedule, new Date('2026-01-01T00:00:00Z'))
    const after = buildCalendarIcs([fixture()], ['fixture'], afterSchedule, new Date('2026-01-01T00:00:00Z'))
    expect(before.match(/^UID:.*$/gm)).toEqual(after.match(/^UID:.*$/gm))
  })

  it('导出所选范围的所有月份，不受当前月限制', () => {
    const lanqiao = staticCompetitions.find((item) => item.id === 'lanqiao')!
    const ics = buildCalendarIcs([lanqiao], ['lanqiao'], {}, new Date('2026-11-01T00:00:00Z'))
    expect(ics).toContain('DTSTART:20261130T060000Z')
    expect(ics).toContain('DTSTART:20261218T060000Z')
    expect(ics).toContain('DTSTART:20270426T060000Z')
  })
})
