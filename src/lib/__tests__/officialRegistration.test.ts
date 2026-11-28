import { describe, expect, it } from 'vitest'
import { getDisplayWindow, getRegistrationState, nextOfficialDeadline, officialRegistrations, withOfficialRegistration } from '../officialRegistration'
import { beijingEpoch } from '../dates'

describe('官方报名窗口', () => {
  it('蓝桥杯保留三个独立赛项窗口及公告来源', () => {
    const registration = officialRegistrations.lanqiao!
    const windows = registration.windows ?? []
    expect(registration.edition).toBe('2026–2027 · 第十八届')
    expect(windows).toHaveLength(3)
    expect(windows.map((window) => window.id)).toEqual(['main', 'design', 'visual'])
    expect(windows.map((window) => window.end)).toEqual(['2026-12-18T14:00', '2027-04-26T14:00', '2026-11-30T14:00'])
    expect(windows.every((window) => window.start === '2026-10-08T10:00' || window.start === '2026-09-08T14:00')).toBe(true)
    expect(registration.source.url).toContain('20261028135716223')
  })

  it('报名状态按真实时间而不是日期字符串切换', () => {
    const window = { id: 'test', label: '测试赛项', start: '2026-11-25T10:00', end: '2026-11-25' }
    expect(getRegistrationState(window, beijingEpoch('2026-11-25', '09:59'))).toBe('未开始')
    expect(getRegistrationState(window, beijingEpoch('2026-11-25', '10:00'))).toBe('报名中')
    expect(getRegistrationState(window, beijingEpoch('2026-11-26', '00:00'))).toBe('已截止')
  })

  it('摘要优先正在报名的窗口，再优先最近的未来窗口', () => {
    const registration = officialRegistrations.lanqiao!
    expect(getDisplayWindow(registration, beijingEpoch('2026-11-20', '12:00'))?.id).toBe('visual')
    expect(getDisplayWindow(registration, beijingEpoch('2027-01-01', '12:00'))?.id).toBe('design')
  })

  it('摘要按活跃最近截止、未来最近截止、最后截止选择', () => {
    const registration = {
      edition: '2026',
      source: { label: '公告', url: 'https://example.edu.cn/notice' },
      windows: [
        { id: 'active-late', label: '活跃较晚', start: '2026-11-01', end: '2026-12-20' },
        { id: 'future-near', label: '未来较早', start: '2026-12-26', end: '2026-12-31' },
        { id: 'active-near', label: '活跃较早', start: '2026-11-01', end: '2026-12-18' },
        { id: 'future-late', label: '未来较晚', start: '2027-01-01', end: '2027-02-01' },
      ],
    }
    expect(getDisplayWindow(registration, beijingEpoch('2026-11-27', '12:00'))?.id).toBe('active-near')
    expect(getDisplayWindow(registration, beijingEpoch('2026-12-25', '12:00'))?.id).toBe('future-near')
    expect(getDisplayWindow(registration, beijingEpoch('2027-03-01', '12:00'))?.id).toBe('future-late')
  })

  it('只有截止的窗口保持已公布状态且不构成报名中', () => {
    const window = { id: 'deadline-only', label: '仅公布截止', end: '2026-11-30T14:00' }
    const now = beijingEpoch('2026-11-27', '12:00')
    expect(getRegistrationState(window, now)).toBe('截止日期已公布')
    const registration = { edition: '2026', source: { label: '公告', url: 'https://example.edu.cn/notice' }, windows: [window] }
    expect(getDisplayWindow(registration, now)?.id).toBe('deadline-only')
  })

  it('静态公告窗口不依赖近期核验，也不被内容哈希或服务端日期覆盖', () => {
    const stale = withOfficialRegistration({
      id: 'lanqiao',
      lastChecked: null,
      monitorStatus: 'changed' as const,
      contentHash: 'changed-hash',
      officialRegistration: { edition: '服务端临时值', source: { label: '服务端', url: 'https://example.edu.cn/changed' }, windows: [{ id: 'changed', label: '哈希变化', end: '2099-01-01' }] },
    })
    const recent = withOfficialRegistration({ id: 'lanqiao', lastChecked: '2026-11-27T04:00:00.000Z', monitorStatus: 'online' as const })
    expect(stale.officialRegistration).toEqual(officialRegistrations.lanqiao)
    expect(recent.officialRegistration).toEqual(officialRegistrations.lanqiao)
    expect(stale.lastChecked).toBeNull()
    expect(stale.monitorStatus).toBe('changed')
    expect(recent.lastChecked).toBe('2026-11-27T04:00:00.000Z')
    expect(stale.officialRegistration?.windows?.map((window) => window.end)).not.toContain('2099-01-01')
  })

  it('最近的官方截止按毫秒排序且排除已过期窗口', () => {
    const next = nextOfficialDeadline([{ id: 'lanqiao', officialRegistration: officialRegistrations.lanqiao }, { id: 'innovation', officialRegistration: officialRegistrations.innovation }], beijingEpoch('2026-11-01', '00:00'))
    expect(next?.competitionId).toBe('lanqiao')
    expect(next?.window.id).toBe('visual')
    expect(next?.window.end).toBe('2026-11-30T14:00')
  })
})
