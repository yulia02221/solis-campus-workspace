import { describe, expect, it } from 'vitest'
import { beijingDate, beijingEpoch, datePrecision, formatDate, formatDateTime, formatShortDate, isDateKey, isMinuteTime, registrationEndMillis, registrationStartMillis } from '../dates'

describe('北京时间与截止边界', () => {
  it('纯日期包含整个北京日，并在次日 00:00 失效', () => {
    const due = registrationEndMillis('2026-11-25')
    expect(due).toBe(Date.parse('2026-11-25T16:00:00.000Z'))
    expect(due).toBe(beijingEpoch('2026-11-26'))
    expect(due - 1).toBeGreaterThan(beijingEpoch('2026-11-25', '23:59'))
    expect(registrationEndMillis('2026-11-25', due - 1)).toBe(due)
    expect(registrationEndMillis('2026-11-25', due)).toBe(due)
  })

  it('HH:mm 截止在 13:59:59 仍有效，到 14:00:00 失效', () => {
    const due = registrationEndMillis('2026-11-25T14:00')
    expect(due).toBe(Date.parse('2026-11-25T06:00:00.000Z'))
    expect(due - 1).toBeGreaterThan(beijingEpoch('2026-11-25', '13:59'))
    expect(registrationStartMillis('2026-11-25T14:00')).toBe(due)
    expect(registrationEndMillis('2026-11-25T14:00', due)).toBe(due)
  })

  it('只接受原始日期或分钟精度，不猜测非法时刻', () => {
    expect(datePrecision('2026-11-25')).toBe('date')
    expect(datePrecision('2026-11-25T14:00')).toBe('minute')
    expect(datePrecision('2026-11-25T14:00:30')).toBeUndefined()
    expect(datePrecision('2026-11-25T24:00')).toBeUndefined()
    expect(isMinuteTime('23:59')).toBe(true)
    expect(isMinuteTime('24:00')).toBe(false)
    expect(registrationEndMillis('2026-11-25T24:00')).toBe(Number.POSITIVE_INFINITY)
    expect(registrationStartMillis('2026-11-25T24:00')).toBe(Number.POSITIVE_INFINITY)
  })

  it('UTC 前一天晚上仍属于下一北京日', () => {
    expect(beijingDate(Date.parse('2026-11-24T16:30:00.000Z'))).toBe('2026-11-25')
    expect(beijingDate(Date.parse('2026-11-25T15:59:00.000Z'))).toBe('2026-11-25')
    expect(beijingDate(Date.parse('2026-11-25T16:00:00.000Z'))).toBe('2026-11-26')
  })

  it('展示函数同时接受纯日期和带时刻截止', () => {
    expect(formatShortDate('2026-11-30T14:00')).toBe(formatShortDate('2026-11-30'))
    expect(formatDate('2026-11-30T14:00')).toBe(formatDate('2026-11-30'))
    expect(formatDateTime('2026-11-30T14:00')).toContain('14:00')
    expect(formatDateTime('2026-11-30T06:00:00.000Z')).toContain('14:00')
    expect(formatDateTime('2026-11-30T06:00:00.000Z')).toContain('2026年11月30日')
    expect(formatDate('2026-11-31T14:00')).toBe('待核实')
  })

  it('拒绝不存在的日期', () => {
    expect(isDateKey('2026-02-29')).toBe(false)
    expect(isDateKey('2024-02-29')).toBe(true)
    expect(isDateKey('2026-11-31')).toBe(false)
  })
})
