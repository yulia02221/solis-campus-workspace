import { createHash } from 'node:crypto'
import { readFile, rename, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA_PATH = path.join(ROOT, 'data', 'competitions.json')
const STATE_PATH = path.join(ROOT, 'data', 'monitor-state.json')
const CHECK_TIMEOUT = 15_000
const CONCURRENCY = 3
const REFRESH_INTERVAL = 6 * 60 * 60 * 1000

let catalog
let state
let writeQueue = Promise.resolve()
const activeIds = new Set()
let job = { running: false, total: 0, completed: 0, currentIds: [], startedAt: null, finishedAt: null, error: null }

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return fallback }
}

async function ensureLoaded() {
  if (!catalog) catalog = await readJson(DATA_PATH, { competitions: [], total: 0, withOfficialUrl: 0 })
  if (!state) state = await readJson(STATE_PATH, { version: 1, updatedAt: null, records: {} })
}

function persist() {
  writeQueue = writeQueue.then(async () => {
    await mkdir(path.dirname(STATE_PATH), { recursive: true })
    const temporary = `${STATE_PATH}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify(state, null, 2), 'utf8')
    await rename(temporary, STATE_PATH)
  }).catch((error) => console.error('[monitor] 保存状态失败', error))
  return writeQueue
}

function normalizeHtml(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<!--([\s\S]*?)-->/g, '').replace(/\s+/g, ' ').trim()
}

function publicRecord(record) {
  if (!record) return null
  const { contentHash, previousHash, ...safe } = record
  return safe
}

function publicJob() {
  return { ...job, currentIds: [...activeIds] }
}

function mergeCompetition(item) {
  const record = state.records[item.id]
  return {
    ...item,
    monitorStatus: activeIds.has(item.id) ? 'checking' : record?.status || item.monitorStatus,
    lastChecked: record?.lastChecked || null,
    changedAt: record?.changedAt || null,
    httpStatus: record?.httpStatus ?? null,
    finalUrl: record?.finalUrl || null,
    monitorError: record?.error || null,
    checkCount: record?.checkCount || 0,
    monitorHistory: record?.history || [],
  }
}

async function checkCompetition(item) {
  await ensureLoaded()
  if (!item.officialUrl) return { status: 'no-url', error: '目录未提供官网链接' }
  activeIds.add(item.id)
  const started = Date.now()
  const checkedAt = new Date().toISOString()
  const previous = state.records[item.id]
  try {
    const response = await fetch(item.officialUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(CHECK_TIMEOUT),
      headers: {
        'user-agent': 'UNI-Competition-Monitor/1.0 (local educational project)',
        accept: 'text/html,application/xhtml+xml',
      },
    })
    const html = (await response.text()).slice(0, 2_000_000)
    const contentHash = createHash('sha256').update(normalizeHtml(html)).digest('hex')
    const changed = Boolean(previous?.contentHash && previous.contentHash !== contentHash)
    const status = !response.ok ? 'unreachable' : changed ? 'changed' : 'online'
    const record = {
      status,
      lastChecked: checkedAt,
      httpStatus: response.status,
      finalUrl: response.url,
      durationMs: Date.now() - started,
      checkCount: (previous?.checkCount || 0) + 1,
      contentHash,
      previousHash: previous?.contentHash || null,
      changedAt: changed ? checkedAt : previous?.changedAt || null,
      error: response.ok ? null : `官网返回 HTTP ${response.status}`,
      history: [{ checkedAt, status, httpStatus: response.status, changed, durationMs: Date.now() - started, message: changed ? '检测到官网页面内容变化，请人工核对公告' : response.ok ? '官网访问成功' : `官网返回 HTTP ${response.status}` }, ...(previous?.history || [])].slice(0, 12),
    }
    state.records[item.id] = record
    state.updatedAt = checkedAt
    await persist()
    return record
  } catch (error) {
    const message = error?.name === 'TimeoutError' ? `请求超过 ${CHECK_TIMEOUT / 1000} 秒` : error?.cause?.code || error?.message || '网络请求失败'
    const record = {
      status: 'unreachable', lastChecked: checkedAt, httpStatus: null, durationMs: Date.now() - started,
      checkCount: (previous?.checkCount || 0) + 1, contentHash: previous?.contentHash || null, previousHash: null,
      changedAt: previous?.changedAt || null, error: String(message),
      history: [{ checkedAt, status: 'unreachable', changed: false, durationMs: Date.now() - started, message: String(message) }, ...(previous?.history || [])].slice(0, 12),
    }
    state.records[item.id] = record
    state.updatedAt = checkedAt
    await persist()
    return record
  } finally {
    activeIds.delete(item.id)
  }
}

export async function runRefresh(ids) {
  await ensureLoaded()
  if (job.running) return false
  const allowed = new Set(catalog.competitions.filter((item) => item.officialUrl).map((item) => item.id))
  const selected = ids ? ids.filter((id) => allowed.has(id)) : [...allowed]
  job = { running: true, total: selected.length, completed: 0, currentIds: [], startedAt: new Date().toISOString(), finishedAt: null, error: null }
  let cursor = 0
  async function worker() {
    while (cursor < selected.length) {
      const id = selected[cursor++]
      const item = catalog.competitions.find((candidate) => candidate.id === id)
      if (item) await checkCompetition(item)
      job.completed += 1
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, selected.length) }, worker))
  } catch (error) {
    job.error = String(error)
  }
  job.running = false
  job.finishedAt = new Date().toISOString()
  await persist()
  return true
}

async function readBody(req) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 16_384) throw new Error('请求内容过大')
  }
  return text ? JSON.parse(text) : {}
}

function send(res, status, data) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(data))
}

export function createMonitorMiddleware() {
  return async (req, res, next) => {
    if (!req.url?.startsWith('/api/')) return next()
    await ensureLoaded()
    const url = new URL(req.url, 'http://localhost')
    try {
      if (req.method === 'GET' && url.pathname === '/api/competitions') {
        return send(res, 200, { ...catalog, competitions: catalog.competitions.map(mergeCompetition), job: publicJob() })
      }
      if (req.method === 'GET' && url.pathname === '/api/monitor/state') {
        const records = Object.values(state.records)
        return send(res, 200, {
          updatedAt: state.updatedAt,
          job: publicJob(),
          summary: {
            total: catalog.total,
            withUrl: catalog.withOfficialUrl,
            checked: records.length,
            online: records.filter((record) => record.status === 'online').length,
            changed: records.filter((record) => record.status === 'changed').length,
            unreachable: records.filter((record) => record.status === 'unreachable').length,
          },
        })
      }
      if (req.method === 'POST' && url.pathname === '/api/monitor/refresh') {
        const body = await readBody(req)
        const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string') : undefined
        if (job.running) return send(res, 409, { error: '已有监控任务正在运行', job: publicJob() })
        if (!catalog.competitions.some((item) => item.officialUrl && (!ids || ids.includes(item.id)))) return send(res, 400, { error: '没有可检查的赛事官网' })
        runRefresh(ids).catch((error) => { job.error = String(error); job.running = false })
        return send(res, 202, { started: true, job: publicJob() })
      }
      if (req.method === 'POST' && url.pathname === '/api/monitor/check') {
        const body = await readBody(req)
        if (typeof body.id !== 'string') return send(res, 400, { error: '缺少赛事 ID' })
        const item = catalog.competitions.find((candidate) => candidate.id === body.id)
        if (!item) return send(res, 404, { error: '未找到该赛事' })
        if (!item.officialUrl) return send(res, 400, { error: '目录未提供官网链接' })
        const record = await checkCompetition(item)
        return send(res, 200, { competition: mergeCompetition(item), record: publicRecord(record) })
      }
      return send(res, 404, { error: '未知接口' })
    } catch (error) {
      return send(res, 400, { error: error instanceof Error ? error.message : '请求失败' })
    }
  }
}

export async function startScheduledMonitoring() {
  await ensureLoaded()
  const initial = setTimeout(() => { if (!job.running) runRefresh().catch(console.error) }, 1500)
  const interval = setInterval(() => { if (!job.running) runRefresh().catch(console.error) }, REFRESH_INTERVAL)
  initial.unref()
  interval.unref()
  return () => { clearTimeout(initial); clearInterval(interval) }
}
