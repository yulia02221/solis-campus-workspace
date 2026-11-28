// @vitest-environment node

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deadlinesForEvent, eventDeadline, parseOfficialAnnouncement, SolisOfficialService } from '../solis-official.mjs'
import { SolisRuntime } from '../solis-runtime.mjs'
import { SolisStore, nowSeconds } from '../solis-store.mjs'
import { executeSolisTool } from '../solis-tools.mjs'

const roots: string[] = []
const stores: SolisStore[] = []
const NOW = new Date('2026-11-27T06:00:00.000Z')
const notice = '2026年全国大学生分组日期验收大赛报名通知\n本科组：报名截止时间为2026年10月31日18:00。\n研究生组：报名截止时间为2026年11月15日18:00。'
const item = {
  id: 'synthetic-grouped',
  shortTitle: '分组日期验收大赛',
  title: '2026年全国大学生分组日期验收大赛',
  category: '综合竞赛',
  level: '国家级',
  officialUrl: 'https://example.edu.cn/notices/2026-grouped.htm',
  officialRegistration: { edition: '2026年', url: 'https://example.edu.cn/notices/2026-grouped.htm', body: notice },
}

function makeStore() {
  const root = mkdtempSync(join(tmpdir(), 'solis-official-'))
  roots.push(root)
  const store = new SolisStore(root)
  stores.push(store)
  return store
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('official grouped deadline facts', () => {
  it('parses same-page groups with exact days, instants and evidence', () => {
    const observations = parseOfficialAnnouncement({ ...item, event: item.id })
    expect(observations).toEqual([
      expect.objectContaining({ event: item.id, kind: 'registration-college', label: '本科组', day: '2026-10-31', instant: '2026-10-31T18:00:00+08:00', confirmed: true }),
      expect.objectContaining({ event: item.id, kind: 'registration-graduate', label: '研究生组', day: '2026-11-15', instant: '2026-11-15T18:00:00+08:00', confirmed: true }),
    ])
    expect(observations[0].evidence).toContain('本科组')
    expect(observations[1].url).toBe(item.officialUrl)
    expect(parseOfficialAnnouncement({ ...item, body: '2026年分组日期验收大赛\n本科组：报名截止2026年10月31日，研究生组：报名截止2026年11月15日。' })).toEqual([
      expect.objectContaining({ kind: 'registration-college', day: '2026-10-31' }),
      expect.objectContaining({ kind: 'registration-graduate', day: '2026-11-15' }),
    ])
  })

  it('keeps old editions, school-only deadlines and ambiguous competition dates unknown', () => {
    expect(parseOfficialAnnouncement({ ...item, title: '2025年全国大学生分组日期验收大赛报名通知', body: notice.replaceAll('2026年', '2025年'), currentEdition: '2026年' })).toEqual([])
    expect(parseOfficialAnnouncement({ ...item, body: '2026年分组日期验收大赛\n校内报名截止：2026年10月31日。' })).toEqual([])
    expect(parseOfficialAnnouncement({ ...item, body: '2026年分组日期验收大赛\n决赛时间：2026年11月15日。' })).toEqual([])
    expect(parseOfficialAnnouncement({ ...item, body: '2026年分组日期验收大赛\n报名截止2026年10月31日。\n报名截止2026年11月15日。' })).toEqual([])
  })

  it('splits a shared Blue Bridge notice by track', () => {
    const observations = parseOfficialAnnouncement({
      ...item,
      title: '2026年蓝桥杯大赛报名通知',
      track: '软件赛',
      body: '2026年蓝桥杯大赛报名通知\n软件赛：报名截止2026年10月31日。\n电子赛：报名截止2026年11月15日。',
    })
    expect(observations).toEqual([expect.objectContaining({ label: '软件赛', day: '2026-10-31', scope: 'track', parser: 'lanqiao' })])
    expect(parseOfficialAnnouncement({
      ...item,
      title: '2026年蓝桥杯大赛报名通知',
      track: '软件赛',
      body: '2026年蓝桥杯大赛报名通知\n软件赛\n报名截止2026年10月31日。\n电子赛\n报名截止2026年11月15日。',
    })).toEqual([expect.objectContaining({ label: '软件赛', day: '2026-10-31', scope: 'track' })])
  })

  it('persists current and previous facts, and marks unhealthy or stale sources unconfirmed', () => {
    const store = makeStore()
    const service = new SolisOfficialService(store, { catalog: [item], now: () => NOW })
    service.recordAnnouncement(item, item.officialRegistration)
    expect(deadlinesForEvent(store, item.id, NOW.getTime())).toEqual([
      expect.objectContaining({ kind: 'registration-college', day: '2026-10-31', confirmed: true }),
      expect.objectContaining({ kind: 'registration-graduate', day: '2026-11-15', confirmed: true }),
    ])
    service.recordAnnouncement(item, { ...item.officialRegistration, body: notice.replace('11月15日', '11月16日'), checkedAt: '2026-11-27T07:00:00.000Z' })
    const deadline = eventDeadline(store, item.id, NOW.getTime())
    expect(deadline.current.find((entry) => entry.kind === 'registration-graduate')).toMatchObject({ day: '2026-11-16', confirmed: true })
    expect(deadline.previous).toEqual([expect.objectContaining({ kind: 'registration-graduate', day: '2026-11-15' })])
    expect(deadlinesForEvent(store, item.id, NOW.getTime() + 26 * 60 * 60 * 1000).every((entry) => !entry.confirmed && entry.status === 'stale')).toBe(true)
    service.recordFailure(item, item.officialUrl, new Error('network unavailable'))
    expect(deadlinesForEvent(store, item.id, NOW.getTime()).every((entry) => !entry.confirmed)).toBe(true)
  })

  it('retires current facts when a healthy current-edition notice no longer publishes dates', () => {
    const store = makeStore()
    const service = new SolisOfficialService(store, { catalog: [item], now: () => NOW })
    service.recordAnnouncement(item, item.officialRegistration)
    service.recordAnnouncement(item, { ...item.officialRegistration, body: '2026年全国大学生分组日期验收大赛报名通知\n报名截止日期待主办方另行公布。' })
    expect(deadlinesForEvent(store, item.id, NOW.getTime())).toEqual([])
  })

  it('filters the full catalog before sorting and reaches the ninth graduate November record', async () => {
    const store = makeStore()
    const catalog = [
      ...Array.from({ length: 12 }, (_, index) => ({
        id: `college-${String(index).padStart(2, '0')}`,
        shortTitle: '本科验收赛',
        title: '2026年本科验收赛报名通知',
        category: '综合竞赛',
        officialUrl: `https://example.edu.cn/college-${index}.htm`,
        officialRegistration: { edition: '2026年', url: `https://example.edu.cn/college-${index}.htm`, body: `2026年本科验收赛报名通知\n本科组：报名截止2026年10月${String(10 + index).padStart(2, '0')}日。` },
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        id: `graduate-${String(index).padStart(2, '0')}`,
        shortTitle: '研究生验收赛',
        title: '2026年研究生验收赛报名通知',
        category: '综合竞赛',
        officialUrl: `https://example.edu.cn/graduate-${index}.htm`,
        officialRegistration: { edition: '2026年', url: `https://example.edu.cn/graduate-${index}.htm`, body: `2026年研究生验收赛报名通知\n研究生组：报名截止2026年11月${String(10 + index).padStart(2, '0')}日。` },
      })),
    ]
    const service = new SolisOfficialService(store, { catalog, now: () => NOW })
    for (const entry of catalog) service.recordAnnouncement(entry, { ...entry.officialRegistration, checkedAt: new Date().toISOString() })
    store.run('INSERT INTO owner(owner,profile,model,memory_enabled,created) VALUES (?,?,?,?,?)', 'owner-page', '{}', '{"provider":"local"}', 1, nowSeconds())
    store.run('INSERT INTO chat(id,owner,title,pinned,created,updated) VALUES (?,?,?,?,?,?)', 'chat-page', 'owner-page', '分页验收', 0, nowSeconds(), nowSeconds())
    store.run('INSERT INTO run(id,owner,chat,prompt,status,created,updated) VALUES (?,?,?,?,?,?,?)', 'run-page', 'owner-page', 'chat-page', '查询研究生十一月赛事', 'completed', nowSeconds(), nowSeconds())
    const runtime = new SolisRuntime(store, { catalog })
    const run = { id: 'run-page', owner: 'owner-page', chat: 'chat-page', context: {} }
    const first = await executeSolisTool(runtime, run, 'search_competitions', { query: '验收赛', group: '研究生', after: '2026-11-01', before: '2026-11-30', limit: 8 })
    expect(first.matched).toBe(10)
    expect(first.events).toHaveLength(8)
    expect(first.events[0].id).toBe('graduate-00')
    expect(first.events[7].id).toBe('graduate-07')
    expect(first.next_offset).toBe(8)
    expect(first.events.every((event) => event.deadlines.length === 1 && event.deadlines[0].kind === 'registration-graduate')).toBe(true)
    const second = await executeSolisTool(runtime, run, 'search_competitions', { query: '验收赛', group: '研究生', after: '2026-11-01', before: '2026-11-30', limit: 8, offset: first.next_offset })
    expect(second.events.map((event) => event.id)).toEqual(['graduate-08', 'graduate-09'])
    expect(second.next_offset).toBeNull()
  })

  it('marks a previously healthy source unreachable when verification fails', async () => {
    const store = makeStore()
    const fetchImpl = vi.fn(async (input: string | URL | Request) => new URL(input).pathname === '/robots.txt'
      ? new Response('', { status: 404 })
      : new Response('unavailable', { status: 503 })) as unknown as typeof fetch
    const service = new SolisOfficialService(store, {
      catalog: [item],
      now: () => NOW,
      fetchImpl,
      lookupImpl: async () => [{ address: '93.184.216.34' }],
    })
    service.recordAnnouncement(item, item.officialRegistration)
    await expect(service.verify(item.id)).rejects.toThrow('HTTP 503')
    expect(deadlinesForEvent(store, item.id, NOW.getTime()).every((entry) => !entry.confirmed && entry.sourceHealth === 'unreachable')).toBe(true)
  })

  it('rejects a local official target before network access', async () => {
    const store = makeStore()
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const service = new SolisOfficialService(store, { catalog: [{ ...item, officialUrl: 'http://127.0.0.1/notice', officialRegistration: { ...item.officialRegistration, url: 'http://127.0.0.1/notice' } }], fetchImpl })
    await expect(service.verify(item.id)).rejects.toThrow(/本机或内网/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
