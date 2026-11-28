// @vitest-environment node

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SolisDiscoveryService } from '../solis-discovery-service.mjs'
import { SolisStore } from '../solis-store.mjs'

const roots: string[] = []
const services: SolisDiscoveryService[] = []
const stores: SolisStore[] = []

function makeService(fetchImpl?: typeof fetch) {
  const root = mkdtempSync(join(tmpdir(), 'solis-discovery-service-'))
  roots.push(root)
  const store = new SolisStore(root)
  stores.push(store)
  const service = new SolisDiscoveryService(store, { fetchImpl })
  services.push(service)
  return { root, store, service }
}

afterEach(() => {
  for (const service of services.splice(0)) service.close()
  for (const store of stores.splice(0)) store.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('persistent discovery service', () => {
  it('stores grouped evidence and restores channel counters after restart', async () => {
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>测试订阅</title>
      <item><title>全国大学生人工智能创新大赛报名通知</title><link>https://example.edu.cn/info/1001/12345.htm</link>
      <description>本次比赛面向全日制普通高校在校本科生、硕士研究生。报名时间：2026年11月17日—12月16日。</description>
      <pubDate>Thu, 19 Nov 2026 04:00:00 GMT</pubDate></item></channel></rss>`
    const fetchImpl = vi.fn(async () => new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } })) as typeof fetch
    const { root, store, service } = makeService(fetchImpl)
    const channel = service.addChannel({ name: '高校公告', platform: 'rss', url: 'https://example.edu.cn/rss.xml' })
    expect(service.addChannel({ name: '重复来源', platform: 'rss', url: 'https://example.edu.cn/rss.xml' }).id).toBe(channel.id)

    const result = await service.scan(channel.id)
    expect(result.error).toBe('')
    expect(result.matched).toBe(1)
    expect(result.groups[0]).toMatchObject({ category: '计算机与人工智能', registrationDeadline: '2026-12-16', active: true })
    expect(service.state().items).toHaveLength(1)
    expect(service.state().channels[0]).toMatchObject({ scanned: 1, matched: 1, status: 'ok', cursor: '' })

    service.close()
    const restarted = new SolisDiscoveryService(store)
    services.push(restarted)
    expect(restarted.state().items[0].sources[0].url).toBe('https://example.edu.cn/info/1001/12345.htm')
    expect(restarted.state().channels[0].matched).toBe(1)
    expect(root).toBeTruthy()
  })

  it('rejects local feed targets before any network request', () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const { service } = makeService(fetchImpl)
    expect(() => service.addChannel({ name: '本地', platform: 'rss', url: 'http://127.0.0.1/rss.xml' })).toThrow(/公开 HTTP/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
