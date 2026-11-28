import { createHash } from 'node:crypto'
import {
  DISCOVERY_PLATFORMS,
  createDiscoveryChannelState,
  dedupeDiscoveryItems,
  fetchDiscoveryFeed,
  normalizeFeedUrl,
  scanDiscoveryChannel,
} from './solis-discovery.mjs'
import { nowSeconds } from './solis-store.mjs'

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }) }
function channelView(row) {
  const state = JSON.parse(row.state || '{}')
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    url: row.url,
    enabled: Boolean(row.enabled),
    cursor: state.cursor || '',
    status: state.status || 'pending',
    scanned: state.scanned || 0,
    matched: state.matched || 0,
    lastCheck: state.lastCheck || null,
    lastSuccess: state.lastSuccess || null,
    nextRetry: state.nextRetry || null,
    error: state.error ? String(state.error).slice(0, 500) : '',
    created: row.created,
    updated: row.updated,
  }
}

export class SolisDiscoveryService {
  constructor(store, options = {}) {
    this.store = store
    this.fetchImpl = options.fetchImpl
    this.scans = new Map()
    this.controllers = new Set()
    this.closed = false
  }

  close() {
    this.closed = true
    for (const controller of this.controllers) controller.abort()
    this.controllers.clear()
    this.scans.clear()
  }

  state() {
    const channels = this.store.all('SELECT * FROM discovery_channel ORDER BY created DESC').map(channelView)
    const items = this.store.all('SELECT payload FROM discovery_item ORDER BY updated DESC,item').map((row) => JSON.parse(row.payload))
    return {
      items,
      channels,
      scanned: channels.reduce((total, channel) => total + channel.scanned, 0),
      matched: channels.reduce((total, channel) => total + channel.matched, 0),
      active: items.filter((item) => item.active).length,
      expired: items.filter((item) => item.expired).length,
    }
  }

  addChannel(input) {
    const name = String(input.name || '').trim()
    const platform = String(input.platform || '')
    if (!name || name.length > 80) fail('请填写 1–80 字的来源名称。')
    if (!DISCOVERY_PLATFORMS.includes(platform)) fail('发现平台无效。')
    let url
    try { url = normalizeFeedUrl(input.url) } catch (error) { fail(error instanceof Error ? error.message : '订阅地址无效。') }
    const id = `discovery-${createHash('sha256').update(url.href).digest('hex').slice(0, 24)}`
    const existing = this.store.get('SELECT * FROM discovery_channel WHERE id=?', id)
    if (existing) return channelView(existing)
    const source = { id, name, platform, url: url.href }
    const now = nowSeconds()
    this.store.run('INSERT INTO discovery_channel(id,name,platform,url,enabled,state,created,updated) VALUES (?,?,?,?,1,?,?,?)', id, name, platform, url.href, JSON.stringify(createDiscoveryChannelState(source)), now, now)
    return channelView(this.store.get('SELECT * FROM discovery_channel WHERE id=?', id))
  }

  async scan(id) {
    if (this.scans.has(id)) return this.scans.get(id)
    const task = this.scanOne(id)
    this.scans.set(id, task)
    try { return await task } finally { this.scans.delete(id) }
  }

  async scanAll() {
    const due = this.store.all("SELECT id FROM discovery_channel WHERE enabled=1 ORDER BY created")
    const results = []
    for (const channel of due) results.push(await this.scan(channel.id))
    return results
  }

  async scanOne(id) {
    const row = this.store.get('SELECT * FROM discovery_channel WHERE id=?', id)
    if (!row) fail('发现来源不存在。', 404)
    if (!row.enabled) fail('这个发现来源已停用。', 409)
    const source = { id: row.id, name: row.name, platform: row.platform, url: row.url }
    const state = { ...createDiscoveryChannelState(source), ...JSON.parse(row.state || '{}'), sourceId: row.id, name: row.name, platform: row.platform, url: row.url }
    const controller = new AbortController()
    this.controllers.add(controller)
    let result
    try {
      result = await scanDiscoveryChannel(source, {
        state,
        fetchPage: ({ cursor, now, signal }) => fetchDiscoveryFeed(source, {
          fetchImpl: this.fetchImpl,
          now,
          signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
        }),
        maxRetries: 1,
        maxPages: 5,
      })
    } finally {
      this.controllers.delete(controller)
    }

    if (this.closed) return { channel: channelView(row), scanned: 0, matched: 0, groups: [], error: '发现采集已随服务停止。' }

    const now = nowSeconds()
    this.store.transaction(() => {
      if (!result.error) {
        for (const group of result.groups) {
          for (const item of group.sources) {
            this.store.run(`INSERT INTO discovery_source(url,item,payload,updated) VALUES (?,?,?,?)
              ON CONFLICT(url) DO UPDATE SET item=excluded.item,payload=excluded.payload,updated=excluded.updated`,
            item.url, group.key, JSON.stringify(item), now)
          }
        }
        const payloads = this.store.all('SELECT payload FROM discovery_source ORDER BY updated,url').map((item) => JSON.parse(item.payload))
        const groups = dedupeDiscoveryItems(payloads)
        this.store.run('DELETE FROM discovery_item')
        for (const group of groups) {
          this.store.run('INSERT INTO discovery_item(item,payload,active,expired,updated) VALUES (?,?,?,?,?)', group.key, JSON.stringify(group), group.active ? 1 : 0, group.expired ? 1 : 0, now)
        }
      }
      this.store.run('UPDATE discovery_channel SET state=?,updated=? WHERE id=?', JSON.stringify(result.state), now, row.id)
    })

    return {
      channel: channelView(this.store.get('SELECT * FROM discovery_channel WHERE id=?', row.id)),
      scanned: result.scanned,
      matched: result.matched,
      groups: result.groups,
      error: result.error ? (result.error instanceof Error ? result.error.message : String(result.error)) : '',
    }
  }
}
