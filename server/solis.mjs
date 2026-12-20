import { randomBytes, createHash, scryptSync, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createUnifiedDiff, safeFilename } from './solis-documents.mjs'
import { fillJobDescription, importCareerJobs, readPreparation, readResumeUpload, resumeInfo, savePreparation } from './solis-career.mjs'
import { SolisStore, nowIso, nowSeconds } from './solis-store.mjs'
import { SolisRuntime, normalizeEndpoint } from './solis-runtime.mjs'
import { SolisFieldwork } from './solis-fieldwork.mjs'
import { SolisDiscoveryService } from './solis-discovery-service.mjs'
import { extractAttachment } from './solis-attachments.mjs'
import { competitionEventView, SolisOfficialService } from './solis-official.mjs'
import careerGuides from '../data/career-guides.json' with { type: 'json' }

const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/
const CAREER_STAGES = ['待投递', '已投递', '面试中', '已录用', '已结束']
const INTERVIEW_ROUNDS = ['笔试', '初面', '复面', '终面', 'HR 面试']
const TEXT_EXTENSIONS = new Set(['.txt', '.md', '.csv', '.json', '.ics'])
const ATTACHMENT_EXTENSIONS = new Set([...TEXT_EXTENSIONS, '.docx', '.pdf'])

function loadCatalog() {
  try {
    const data = JSON.parse(readFileSync(new URL('../data/competitions.json', import.meta.url), 'utf8'))
    return Array.isArray(data.competitions) ? data.competitions : Array.isArray(data) ? data : []
  } catch { return [] }
}

function sendJson(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(JSON.stringify(value))
}

function sendError(res, status, message) { sendJson(res, status, { error: message }) }

async function readJson(req, limit = 6 * 1024 * 1024) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > limit) throw new Error('请求正文过大。')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new Error('请求正文不是有效 JSON。') }
}

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map((part) => part.trim().split('=')).filter(([key]) => key).map(([key, value]) => [key, decodeURIComponent(value)]))
}

function ownerFor(req, res) {
  const existing = cookies(req).solis_local
  if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing
  const owner = randomBytes(32).toString('hex')
  res.setHeader('Set-Cookie', `solis_local=${owner}; Path=/; HttpOnly; SameSite=Strict`)
  return owner
}

function addCookie(res, value) {
  const current = res.getHeader('Set-Cookie')
  res.setHeader('Set-Cookie', [...(Array.isArray(current) ? current : current ? [current] : []), value])
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return true
  try { return new URL(origin).host === req.headers.host }
  catch { return false }
}

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`
}

function verifyPassword(password, stored) {
  const [salt, digest] = String(stored).split(':')
  if (!salt || !digest) return false
  const actual = scryptSync(password, salt, 64)
  const expected = Buffer.from(digest, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function fieldworkSession(store, owner, req) {
  const token = cookies(req).fieldwork_session
  if (!token) return null
  const session = store.get('SELECT * FROM fieldwork_session WHERE owner=? AND token_hash=?', owner, createHash('sha256').update(token).digest('hex'))
  if (!session || session.expires < nowSeconds()) return null
  return store.get('SELECT owner,name FROM fieldwork_account WHERE owner=?', session.account)
}

function publicModel(row, keys, owner) {
  const config = JSON.parse(row?.model || '{"provider":"local"}')
  const local = !config.endpoint || ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(config.endpoint).hostname)
  return { provider: config.provider || 'local', endpoint: config.endpoint || '', model: config.model || '', hasKey: keys.has(`${owner}:${config.endpoint || ''}`), local }
}

function taskView(row) {
  return { ...row, done: Boolean(row.done), dismissed: Boolean(row.dismissed) }
}

function careerRecords(store, owner) {
  return {
    applications: store.all('SELECT id, company, position, stage, follow_up, url FROM career_application WHERE owner=? ORDER BY updated DESC, rowid DESC', owner),
    interviews: store.all('SELECT id, application_id, round, starts_at, location, notes FROM career_interview WHERE owner=? ORDER BY starts_at, id', owner),
  }
}

function versionView(row, includeBody = false) {
  return { id: row.id, artifact: row.artifact, name: row.name, content: row.content, mime: row.mime, previous: row.previous, baseline: Boolean(row.baseline), created: row.created, ...(includeBody ? { body: Buffer.from(row.body).toString('base64') } : {}) }
}

function icsDate(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function escapeIcs(value) { return String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;') }

function taskCalendar(task) {
  const start = task.due_at || task.remind_at
  if (!start) return ''
  const uid = createHash('sha256').update(`solis:${task.owner}:${task.id}`).digest('hex')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SOLIS//Task//ZH', 'BEGIN:VEVENT', `UID:${uid}@solis.local`, `DTSTAMP:${icsDate(nowIso())}`, `DTSTART:${icsDate(start)}`, `SUMMARY:${escapeIcs(task.title)}`]
  if (task.remind_at) {
    const minutes = Math.max(0, Math.round((new Date(start).getTime() - new Date(task.remind_at).getTime()) / 60000))
    lines.push('BEGIN:VALARM', `TRIGGER:-PT${minutes}M`, 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcs(task.title)}`, 'END:VALARM')
  }
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return `${lines.join('\r\n')}\r\n`
}

export function createSolisMiddleware(options = {}) {
  const store = options.store || new SolisStore(options.dataDir || process.env.SOLIS_DATA || fileURLToPath(new URL('../.solis/', import.meta.url)))
  const catalog = options.catalog || loadCatalog()
  const modelKeys = options.modelKeys || new Map()
  const runtime = new SolisRuntime(store, { catalog, modelKeys })
  const fieldwork = new SolisFieldwork(store)
  const discovery = new SolisDiscoveryService(store)
  const official = new SolisOfficialService(store, { catalog, fetchImpl: options.officialFetch || fetch })
  official.seed()

  const middleware = async function solisMiddleware(req, res, next) {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    const path = url.pathname
    if (!path.startsWith('/api/') || path === '/api/agent/status' || path.startsWith('/api/agent/model/') || path === '/api/competitions' || path === '/api/monitor' || path.startsWith('/api/monitor/')) return next()
    try {
      if (req.method === 'POST' && (!sameOrigin(req) || req.headers['x-solis-request'] !== '1')) return sendError(res, 403, '请求来源或本地请求标记无效。')
      const owner = ownerFor(req, res)
      store.ensureOwner(owner)
      if ((path === '/api/fieldwork/discoveries' || path === '/api/competition/discoveries') && req.method === 'GET') {
        if (!fieldworkSession(store, owner, req)) return sendError(res, 401, '请先登录竞野账号。')
        return sendJson(res, 200, discovery.state())
      }
      if (path === '/api/fieldwork/discoveries/channels' && req.method === 'POST') {
        if (!fieldworkSession(store, owner, req)) return sendError(res, 401, '请先登录竞野账号。')
        const body = await readJson(req)
        return sendJson(res, 201, { channel: discovery.addChannel(body) })
      }
      if (path === '/api/fieldwork/discoveries/scan' && req.method === 'POST') {
        if (!fieldworkSession(store, owner, req)) return sendError(res, 401, '请先登录竞野账号。')
        const body = await readJson(req)
        const results = body.id ? [await discovery.scan(String(body.id))] : await discovery.scanAll()
        return sendJson(res, 200, { results, ...discovery.state() })
      }
      if (path.startsWith('/api/fieldwork/') && !['/api/fieldwork/account', '/api/fieldwork/register', '/api/fieldwork/login', '/api/fieldwork/logout'].includes(path)) {
        const handled = await fieldwork.handle(req, res, path, url, { store, owner, account: fieldworkSession(store, owner, req), readJson, sendJson, sendError })
        if (handled !== false) return
      }

      if (path === '/api/agent' && req.method === 'GET') {
        const row = store.get('SELECT * FROM owner WHERE owner=?', owner)
        return sendJson(res, 200, { config: publicModel(row, modelKeys, owner), engine: '序光本地执行器 / 兼容接口', installed: true, live_search: false, inspector: true })
      }

      if (path === '/api/workspace' && req.method === 'GET') {
        const profile = JSON.parse(store.get('SELECT profile FROM owner WHERE owner=?', owner)?.profile || '{}')
        const model = publicModel(store.get('SELECT * FROM owner WHERE owner=?', owner), modelKeys, owner)
        const chats = store.all('SELECT * FROM chat WHERE owner=? ORDER BY updated DESC', owner)
        const projects = store.all('SELECT * FROM project WHERE owner=? ORDER BY created DESC', owner)
        const memories = store.all('SELECT * FROM memory WHERE owner=? ORDER BY created DESC', owner)
        const tasks = store.all('SELECT * FROM task WHERE owner=? ORDER BY created DESC LIMIT 100', owner).map(taskView)
        return sendJson(res, 200, { profile, model, memoryEnabled: Boolean(store.get('SELECT memory_enabled FROM owner WHERE owner=?', owner)?.memory_enabled), chats, projects, memories, tasks })
      }

      if (path === '/api/career/applications' && req.method === 'GET') {
        return sendJson(res, 200, { stages: CAREER_STAGES, rounds: INTERVIEW_ROUNDS, ...careerRecords(store, owner) })
      }
      if (path === '/api/career/applications/import' && req.method === 'POST') {
        const body = await readJson(req)
        const summary = importCareerJobs(store, owner, body, CAREER_STAGES[0])
        return sendJson(res, 200, body.preview ? { summary } : { summary, ...careerRecords(store, owner) })
      }
      const jobPrepPath = /^\/api\/career\/applications\/([A-Za-z0-9_-]{1,80})\/preparation$/.exec(path)
      if (jobPrepPath && (req.method === 'GET' || req.method === 'POST')) {
        const body = req.method === 'POST' ? await readJson(req) : null
        const id = jobPrepPath[1]
        if (!store.get('SELECT 1 FROM career_application WHERE owner=? AND id=?', owner, id)) return sendError(res, 404, '找不到这个岗位。')
        if (req.method === 'POST') {
          const file = await readResumeUpload(body.attachment)
          if (file && !store.get('SELECT 1 FROM career_application WHERE owner=? AND id=?', owner, id)) return sendError(res, 404, '找不到这个岗位。')
          const preparation = savePreparation(store, owner, id, body, file)
          return sendJson(res, 200, { preparation, resumeFile: resumeInfo(store, owner, id) })
        }
        const materials = store.all("SELECT guide, content FROM career_guide_note WHERE owner=? AND field='material' ORDER BY guide", owner)
        return sendJson(res, 200, { preparation: readPreparation(store, owner, id), resumeFile: resumeInfo(store, owner, id), materials })
      }
      const jobResumePath = /^\/api\/career\/applications\/([A-Za-z0-9_-]{1,80})\/resume$/.exec(path)
      if (jobResumePath && req.method === 'GET') {
        const file = store.get('SELECT name, mime, body FROM career_resume_file WHERE owner=? AND application_id=?', owner, jobResumePath[1])
        if (!file) return sendError(res, 404, '找不到这份简历。')
        res.writeHead(200, { 'Content-Type': file.mime, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
        return res.end(Buffer.from(file.body))
      }
      if (path === '/api/career/applications' && req.method === 'POST') {
        const body = await readJson(req)
        const { id, stage, follow_up = '', description = '' } = body
        const company = typeof body.company === 'string' ? body.company.trim() : ''
        const position = typeof body.position === 'string' ? body.position.trim() : ''
        const link = typeof body.url === 'string' ? body.url.trim() : ''
        if (typeof id !== 'string' || !ID_PATTERN.test(id) || !CAREER_STAGES.includes(stage)) return sendError(res, 400, '岗位记录或投递阶段无效。')
        if (!company || !position || company.length > 100 || position.length > 100) return sendError(res, 400, '请填写公司和岗位名称，各限 100 字。')
        if (typeof description !== 'string' || description.length > 24000) return sendError(res, 400, '岗位说明限 24000 字。')
        const validDate = typeof follow_up === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(follow_up) && new Date(follow_up).toJSON()?.slice(0, 10) === follow_up
        if (follow_up !== '' && !validDate) return sendError(res, 400, '请填写有效的跟进日期。')
        if (link && (link.length > 2048 || !/^https?:\/\//i.test(link) || !URL.canParse(link))) {
          return sendError(res, 400, '岗位链接须以 http:// 或 https:// 开头。')
        }
        store.transaction(() => {
          store.run(`INSERT INTO career_application (owner, id, company, position, stage, follow_up, url, updated)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner, id) DO UPDATE SET company=excluded.company, position=excluded.position,
              stage=excluded.stage, follow_up=excluded.follow_up, url=excluded.url, updated=excluded.updated`,
            owner, id, company, position, stage, follow_up, link, Date.now())
          fillJobDescription(store, owner, id, description.trim())
        })
        return sendJson(res, 200, careerRecords(store, owner))
      }
      if (path === '/api/career/applications/remove' && req.method === 'POST') {
        const { id } = await readJson(req)
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) return sendError(res, 400, '岗位记录无效。')
        store.run('DELETE FROM career_application WHERE owner=? AND id=?', owner, id)
        return sendJson(res, 200, careerRecords(store, owner))
      }
      if (path === '/api/career/interviews' && req.method === 'POST') {
        const { id, application_id, round, starts_at, location = '', notes = '' } = await readJson(req)
        if (typeof id !== 'string' || !ID_PATTERN.test(id) || typeof application_id !== 'string' || !ID_PATTERN.test(application_id) || !INTERVIEW_ROUNDS.includes(round)) {
          return sendError(res, 400, '请选择岗位与面试轮次。')
        }
        if (typeof starts_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(starts_at) || new Date(starts_at).toJSON() !== starts_at) {
          return sendError(res, 400, '请填写有效的面试时间。')
        }
        if (typeof location !== 'string' || location.length > 500 || typeof notes !== 'string' || notes.length > 4000) {
          return sendError(res, 400, '地点或会议链接限 500 字，面试笔记限 4000 字。')
        }
        if (!store.get('SELECT 1 FROM career_application WHERE owner=? AND id=?', owner, application_id)) return sendError(res, 404, '找不到这个岗位。')
        store.run(`INSERT INTO career_interview (owner, id, application_id, round, starts_at, location, notes) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(owner, id) DO UPDATE SET application_id=excluded.application_id, round=excluded.round,
            starts_at=excluded.starts_at, location=excluded.location, notes=excluded.notes`, owner, id, application_id, round, starts_at, location.trim(), notes.trim())
        return sendJson(res, 200, careerRecords(store, owner))
      }
      if (path === '/api/career/interviews/remove' && req.method === 'POST') {
        const { id } = await readJson(req)
        if (typeof id !== 'string' || !ID_PATTERN.test(id)) return sendError(res, 400, '面试记录无效。')
        store.run('DELETE FROM career_interview WHERE owner=? AND id=?', owner, id)
        return sendJson(res, 200, careerRecords(store, owner))
      }
      const guidePath = /^\/api\/career\/guides\/([a-z-]+)\/notes$/.exec(path)
      if (guidePath && (req.method === 'GET' || req.method === 'POST')) {
        const guide = careerGuides.find((item) => item.id === guidePath[1])
        if (!guide) return sendError(res, 404, '找不到这个岗位方向。')
        if (req.method === 'POST') {
          const fields = await readJson(req)
          const allowed = new Set(['material', ...guide.questions.map((item) => item.id)])
          if (!fields || Array.isArray(fields) || typeof fields !== 'object' ||
            Object.entries(fields).some(([key, value]) => !allowed.has(key) || typeof value !== 'string' || value.length > 4000)) {
            return sendError(res, 400, '笔记字段无效，每项限 4000 字。')
          }
          store.transaction(() => {
            for (const [key, value] of Object.entries(fields)) {
              if (value.trim()) store.run(`INSERT INTO career_guide_note (owner, guide, field, content) VALUES (?,?,?,?)
                ON CONFLICT(owner, guide, field) DO UPDATE SET content=excluded.content`, owner, guide.id, key, value)
              else store.run('DELETE FROM career_guide_note WHERE owner=? AND guide=? AND field=?', owner, guide.id, key)
            }
          })
        }
        const rows = store.all('SELECT field, content FROM career_guide_note WHERE owner=? AND guide=?', owner, guide.id)
        return sendJson(res, 200, { notes: Object.fromEntries(rows.map((row) => [row.field, row.content])) })
      }

      if (path === '/api/profile' && req.method === 'GET') return sendJson(res, 200, { profile: JSON.parse(store.get('SELECT profile FROM owner WHERE owner=?', owner)?.profile || '{}') })
      if (path === '/api/profile' && req.method === 'POST') {
        const body = await readJson(req)
        const input = body.profile && typeof body.profile === 'object' ? body.profile : body
        const profile = {}
        if (typeof input.name === 'string') profile.name = input.name.trim().slice(0, 24)
        if (typeof input.major === 'string') profile.major = input.major.trim().slice(0, 60)
        if (typeof input.grade === 'string') profile.grade = input.grade.trim().slice(0, 24)
        if (typeof input.goal === 'string') profile.goal = input.goal.trim().slice(0, 200)
        store.run('UPDATE owner SET profile=? WHERE owner=?', JSON.stringify(profile), owner)
        return sendJson(res, 200, { profile })
      }

      if (path === '/api/model' && req.method === 'POST') {
        const body = await readJson(req)
        const provider = body.provider === 'compatible' ? 'compatible' : 'local'
        const config = { provider }
        if (provider === 'compatible') {
          if (typeof body.endpoint !== 'string' || typeof body.model !== 'string' || !body.model.trim()) return sendError(res, 400, '请填写接口地址和模型 ID。')
          config.endpoint = normalizeEndpoint(body.endpoint)
          config.model = body.model.trim().slice(0, 160)
          if (typeof body.key === 'string' && body.key) modelKeys.set(`${owner}:${config.endpoint}`, body.key)
          else if (modelKeys.has(`${owner}:${config.endpoint}`) === false && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(config.endpoint).hostname)) return sendError(res, 400, '远程接口需要 API 密钥。')
        }
        store.run('UPDATE owner SET model=? WHERE owner=?', JSON.stringify(config), owner)
        return sendJson(res, 200, { config: publicModel(store.get('SELECT * FROM owner WHERE owner=?', owner), modelKeys, owner) })
      }

      if (path === '/api/projects' && req.method === 'GET') return sendJson(res, 200, { projects: store.all('SELECT * FROM project WHERE owner=? ORDER BY created DESC', owner) })
      if (path === '/api/projects' && req.method === 'POST') {
        const body = await readJson(req)
        const id = String(body.id || randomBytes(10).toString('hex'))
        const name = String(body.name || '').trim()
        if (!ID_PATTERN.test(id) || !name || name.length > 60) return sendError(res, 400, '请填写有效的项目名称。')
        store.ensureProject(owner, id, name)
        return sendJson(res, 201, { project: store.get('SELECT * FROM project WHERE id=? AND owner=?', id, owner) })
      }

      if (path === '/api/attachment' && req.method === 'POST') {
        const body = await readJson(req)
        return sendJson(res, 200, { attachment: await extractAttachment(body) })
      }
      if (path === '/api/chats' && req.method === 'GET') return sendJson(res, 200, { chats: store.all('SELECT * FROM chat WHERE owner=? ORDER BY updated DESC', owner) })
      if (path === '/api/chats' && req.method === 'POST') {
        const body = await readJson(req)
        const id = body.id || randomBytes(12).toString('hex')
        if (!ID_PATTERN.test(id)) return sendError(res, 400, '聊天 ID 无效。')
        const projectId = typeof body.projectId === 'string' ? body.projectId : ''
        if (projectId) store.ensureProject(owner, projectId, body.projectName || projectId)
        store.run('INSERT OR IGNORE INTO chat(id,owner,project_id,title,created,updated) VALUES (?,?,?,?,?,?)', id, owner, projectId, String(body.title || '新聊天').slice(0, 80), nowSeconds(), nowSeconds())
        return sendJson(res, 201, { chat: store.get('SELECT * FROM chat WHERE id=? AND owner=?', id, owner) })
      }
      const chatMatch = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)$/)
      if (chatMatch && req.method === 'PATCH') {
        const chat = store.get('SELECT * FROM chat WHERE id=? AND owner=?', chatMatch[1], owner)
        if (!chat) return sendError(res, 404, '聊天不存在。')
        const body = await readJson(req)
        store.run('UPDATE chat SET title=COALESCE(?,title),pinned=COALESCE(?,pinned),project_id=COALESCE(?,project_id),updated=? WHERE id=?',
          typeof body.title === 'string' ? body.title.slice(0, 80) : null,
          typeof body.pinned === 'boolean' ? Number(body.pinned) : null,
          typeof body.projectId === 'string' ? body.projectId : null, nowSeconds(), chat.id)
        return sendJson(res, 200, { chat: store.get('SELECT * FROM chat WHERE id=?', chat.id) })
      }

      if (path === '/api/attachment' && req.method === 'POST') {
        const body = await readJson(req)
        const name = safeFilename(body.name, 'attachment.txt')
        let text = typeof body.text === 'string' ? body.text : ''
        if (body.base64) {
          const bytes = Buffer.from(body.base64, 'base64')
          if (bytes.length > 4 * 1024 * 1024) return sendError(res, 413, '附件不能超过 4 MiB。')
          text = bytes.toString('utf8')
        }
        if (Buffer.byteLength(text) > 512 * 1024) return sendError(res, 413, '文本附件不能超过 512 KiB。')
        if (!TEXT_EXTENSIONS.has(name.slice(name.lastIndexOf('.')).toLowerCase())) return sendError(res, 415, '当前支持 txt、md、csv、json、ics 文本附件。')
        return sendJson(res, 200, { name, text, size: Buffer.byteLength(text) })
      }

      if (path === '/api/runs' && req.method === 'POST') {
        const body = await readJson(req)
        const id = String(body.id || '')
        const chat = String(body.chat || '')
        const attachmentInput = body.attachment && typeof body.attachment === 'object' ? body.attachment : null
        const attachmentName = attachmentInput ? safeFilename(attachmentInput.name, 'attachment.txt') : ''
        const prompt = String(body.prompt || '').trim() || (attachmentInput && typeof attachmentInput.text === 'string' && attachmentInput.text ? `请处理附件 ${attachmentName}` : '')
        if (!ID_PATTERN.test(id) || !ID_PATTERN.test(chat)) return sendError(res, 400, '运行 ID 或聊天 ID 无效。')
        if (!prompt || prompt.length > 16000) return sendError(res, 400, '消息长度须为 1–16000 字。')
        const contextInput = body.context && typeof body.context === 'object' ? body.context : {}
        const ownerRow = store.get('SELECT profile,memory_enabled FROM owner WHERE owner=?', owner)
        const memoryEnabled = Boolean(ownerRow?.memory_enabled)
        const context = {
          ...contextInput,
          profile: JSON.parse(ownerRow?.profile || '{}'),
          memoryEnabled,
          memories: memoryEnabled ? store.all('SELECT text FROM memory WHERE owner=? ORDER BY created DESC LIMIT 20', owner).map((row) => row.text) : [],
          recentCompetitions: store.all('SELECT event AS id,name,visited FROM competition_view WHERE owner=? ORDER BY visited ASC,rowid ASC LIMIT 20', owner).map((row) => ({ id: row.id, name: row.name, at: row.visited * 1000 })),
          today: beijingToday(),
          dashboardNote: '学习与就业概览为示例，真实待办由工具读取。',
        }
        if (JSON.stringify(context).length > 130000) return sendError(res, 413, '上下文过大。')
        const created = store.transaction(() => {
          const existing = store.get('SELECT * FROM run WHERE id=?', id)
          if (existing) {
            if (existing.owner !== owner) throw Object.assign(new Error('运行不存在。'), { status: 404 })
            return existing
          }
          const activeChat = store.get("SELECT id FROM run WHERE owner=? AND chat=? AND status IN ('running','stopping')", owner, chat)
          if (activeChat) throw Object.assign(new Error('这个聊天已有任务正在执行。'), { status: 409 })
          const activeCount = store.get("SELECT COUNT(*) AS count FROM run WHERE owner=? AND status IN ('running','stopping')", owner)?.count || 0
          if (activeCount >= 3) throw Object.assign(new Error('同时最多执行三个任务，请稍后重试。'), { status: 429 })
          store.ensureOwner(owner)
          if (context.projectId) store.ensureProject(owner, String(context.projectId), String(context.project || context.projectId))
          store.run('INSERT OR IGNORE INTO chat(id,owner,project_id,title,created,updated) VALUES (?,?,?,?,?,?)', chat, owner, String(context.projectId || ''), prompt.slice(0, 28), nowSeconds(), nowSeconds())
          let attachment = null
          if (attachmentInput) {
            const name = safeFilename(attachmentInput.name, 'attachment.txt')
            const text = typeof attachmentInput.text === 'string' ? attachmentInput.text : ''
            if (!ATTACHMENT_EXTENSIONS.has(name.slice(name.lastIndexOf('.')).toLowerCase())) throw Object.assign(new Error('运行附件仅支持 txt、md、csv、json、ics、docx 或 pdf 文件。'), { status: 415 })
            if (!text || Buffer.byteLength(text) > 512 * 1024) throw Object.assign(new Error('附件为空或超过 512 KiB。'), { status: 400 })
            attachment = { name, text }
            store.run('INSERT INTO source(owner,chat,kind,name,excerpt,locator,created) VALUES (?,?,?,?,?,?,?) ON CONFLICT(owner,chat,kind,locator) DO UPDATE SET excerpt=excluded.excerpt', owner, chat, 'upload', name, text.slice(0, 2000), name, nowSeconds())
          }
          store.run('INSERT INTO run(id,owner,chat,prompt,mode,context,attachment,status,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?)', id, owner, chat, prompt, String(body.mode || '标准模式').slice(0, 20), JSON.stringify(context), attachment ? JSON.stringify(attachment) : null, 'running', nowSeconds(), nowSeconds())
          store.run('INSERT INTO message(id,owner,chat,role,content,run_id,created) VALUES (?,?,?,?,?,?,?)', `msg-${id}-user`, owner, chat, 'user', prompt, id, nowSeconds())
          store.run('UPDATE chat SET updated=? WHERE id=?', nowSeconds(), chat)
          return store.get('SELECT * FROM run WHERE id=?', id)
        })
        runtime.start(id)
        return sendJson(res, 202, { id: created.id, status: created.status })
      }

      const runMatch = path.match(/^\/api\/runs\/([A-Za-z0-9_-]+)(\/stop)?$/)
      if (runMatch) {
        const run = store.get('SELECT * FROM run WHERE id=? AND owner=?', runMatch[1], owner)
        if (!run) return sendError(res, 404, '运行不存在。')
        if (runMatch[2] && req.method === 'POST') {
          const status = runtime.stop(run.id) || run.status
          return sendJson(res, 200, { id: run.id, status })
        }
        if (req.method === 'GET') {
          const steps = store.all('SELECT * FROM run_step WHERE run=? ORDER BY started,id', run.id)
          const files = store.all('SELECT * FROM artifact_version WHERE run=? ORDER BY id', run.id).map((row) => ({ id: row.id, name: row.name, mime: row.mime, size: Buffer.from(row.body).length }))
          const tasks = store.all('SELECT * FROM task WHERE run=? ORDER BY id', run.id).map(taskView)
          return sendJson(res, 200, { id: run.id, prompt: run.prompt, status: run.status, reply: run.reply, error: run.error, steps, events: steps.map((step) => ({ id: step.id, item: step.item, kind: step.kind, label: step.label, state: step.state })), files, tasks, created: run.created, finished: run.finished })
        }
      }

      const panelMatch = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)\/panel$/)
      if (panelMatch && req.method === 'GET') {
        const chat = store.get('SELECT * FROM chat WHERE id=? AND owner=?', panelMatch[1], owner)
        if (!chat) return sendError(res, 404, '聊天不存在。')
        const messages = store.all('SELECT * FROM message WHERE chat=? AND owner=? ORDER BY created,rowid', chat.id, owner)
        const versions = store.all('SELECT v.* FROM artifact_version v JOIN artifact a ON a.id=v.artifact WHERE v.owner=? AND v.chat=? AND a.current_version=v.id ORDER BY v.id DESC', owner, chat.id)
        const sources = store.all('SELECT s.*,(SELECT COUNT(*) FROM source_read r WHERE r.source=s.id) AS consulted FROM source s WHERE s.owner=? AND s.chat=? ORDER BY s.id DESC', owner, chat.id)
        const tasks = store.all('SELECT * FROM task WHERE owner=? AND chat=? ORDER BY created DESC', owner, chat.id).map(taskView)
        return sendJson(res, 200, { chat, messages, versions: versions.map((row) => versionView(row)), sources, tasks })
      }
      const sourceMatch = path.match(/^\/api\/chats\/([A-Za-z0-9_-]+)\/sources$/)
      if (sourceMatch && req.method === 'POST') {
        const chat = store.get('SELECT id FROM chat WHERE id=? AND owner=?', sourceMatch[1], owner)
        if (!chat) return sendError(res, 404, '聊天不存在。')
        const body = await readJson(req)
        let url = ''
        try { const parsed = new URL(String(body.url || '')); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error(); url = parsed.toString() }
        catch { return sendError(res, 400, '请输入有效 HTTP(S) 链接。') }
        const note = String(body.note || '').slice(0, 20000)
        const existing = store.get('SELECT * FROM source WHERE owner=? AND chat=? AND kind=? AND locator=?', owner, chat.id, 'link', url)
        if (existing && existing.excerpt !== note) return sendError(res, 409, '相同网址已有不同摘录，请先核对原来源。')
        store.run('INSERT INTO source(owner,chat,kind,name,url,excerpt,locator,created) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(owner,chat,kind,locator) DO NOTHING', owner, chat.id, 'link', String(body.title || url).slice(0, 120), url, note, url, nowSeconds())
        return sendJson(res, 201, { source: store.get('SELECT * FROM source WHERE owner=? AND chat=? AND kind=? AND locator=?', owner, chat.id, 'link', url) })
      }
      const sourceDetail = path.match(/^\/api\/sources\/(\d+)$/)
      if (sourceDetail && req.method === 'GET') {
        const source = store.get('SELECT * FROM source WHERE id=? AND owner=?', Number(sourceDetail[1]), owner)
        if (!source) return sendError(res, 404, '来源不存在。')
        const reads = store.all('SELECT r.id,r.prompt,r.created FROM source_read s JOIN run r ON r.id=s.run WHERE s.source=? AND r.owner=? ORDER BY r.created DESC', source.id, owner)
        return sendJson(res, 200, { ...source, reads })
      }

      const fileMatch = path.match(/^\/api\/files\/(\d+)$/)
      if (fileMatch && req.method === 'GET') {
        const file = store.get('SELECT * FROM artifact_version WHERE id=? AND owner=?', Number(fileMatch[1]), owner)
        if (!file) return sendError(res, 404, '文件不存在。')
        if (url.searchParams.get('download') === '1') {
          res.writeHead(200, { 'Content-Type': file.mime, 'Content-Length': Buffer.from(file.body).length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'no-store' })
          return res.end(Buffer.from(file.body))
        }
        return sendJson(res, 200, versionView(file, true))
      }
      const versionMatch = path.match(/^\/api\/versions\/(\d+)$/)
      if (versionMatch && req.method === 'GET') {
        const version = store.get('SELECT * FROM artifact_version WHERE id=? AND owner=?', Number(versionMatch[1]), owner)
        if (!version) return sendError(res, 404, '版本不存在。')
        const previous = version.previous ? store.get('SELECT * FROM artifact_version WHERE id=? AND owner=?', version.previous, owner) : null
        return sendJson(res, 200, { ...versionView(version), previous: previous ? versionView(previous) : null, baseline: Boolean(version.baseline), diff: previous && !fileMimeIsBinary(version.mime) ? createUnifiedDiff(previous.content, version.content, version.name) : '' })
      }

      const materialMatch = path.match(/^\/api\/projects\/([A-Za-z0-9_-]+)\/materials$/)
      if (materialMatch) {
        const project = store.get('SELECT * FROM project WHERE id=? AND owner=?', materialMatch[1], owner)
        if (!project) return sendError(res, 404, '项目不存在。')
        if (req.method === 'GET') return sendJson(res, 200, { materials: store.all('SELECT * FROM project_material WHERE project=? AND owner=? ORDER BY created DESC', project.id, owner) })
        if (req.method === 'POST') {
          const body = await readJson(req)
          if (body.remove) {
            store.run('DELETE FROM project_material WHERE id=? AND owner=? AND project=?', Number(body.remove), owner, project.id)
            return sendJson(res, 200, { ok: true })
          }
          const version = store.get('SELECT * FROM artifact_version WHERE id=? AND owner=?', Number(body.id), owner)
          if (!version) return sendError(res, 404, '文件版本不存在。')
          store.run('INSERT INTO project_material(owner,project,version,name,content,created) VALUES (?,?,?,?,?,?) ON CONFLICT(owner,project,version) DO NOTHING', owner, project.id, version.id, version.name, version.content, nowSeconds())
          return sendJson(res, 201, { material: store.get('SELECT * FROM project_material WHERE owner=? AND project=? AND version=?', owner, project.id, version.id) })
        }
      }

      if (path === '/api/memories' && req.method === 'GET') return sendJson(res, 200, { memories: store.all('SELECT * FROM memory WHERE owner=? ORDER BY created DESC', owner) })
      const memoryMatch = path.match(/^\/api\/memories\/(\d+)\/forget$/)
      if (memoryMatch && req.method === 'POST') { store.run('DELETE FROM memory WHERE id=? AND owner=?', Number(memoryMatch[1]), owner); return sendJson(res, 200, { ok: true }) }
      if (path === '/api/memory-enabled' && req.method === 'POST') {
        const body = await readJson(req)
        store.run('UPDATE owner SET memory_enabled=? WHERE owner=?', body.enabled === false ? 0 : 1, owner)
        return sendJson(res, 200, { enabled: body.enabled !== false })
      }

      const tasksMatch = path.match(/^\/api\/tasks\/(study|contest|career)$/)
      if (tasksMatch && req.method === 'GET') return sendJson(res, 200, { tasks: store.all('SELECT * FROM task WHERE owner=? AND domain=? AND dismissed=0 ORDER BY created DESC', owner, tasksMatch[1]).map(taskView) })
      const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/)
      if (taskMatch && req.method === 'POST') {
        const task = store.get('SELECT * FROM task WHERE id=? AND owner=?', Number(taskMatch[1]), owner)
        if (!task) return sendError(res, 404, '待办不存在。')
        const body = await readJson(req)
        store.run('UPDATE task SET done=COALESCE(?,done),dismissed=COALESCE(?,dismissed) WHERE id=?', typeof body.done === 'boolean' ? Number(body.done) : null, typeof body.dismissed === 'boolean' ? Number(body.dismissed) : null, task.id)
        return sendJson(res, 200, { task: taskView(store.get('SELECT * FROM task WHERE id=?', task.id)) })
      }
      const calendarMatch = path.match(/^\/api\/tasks\/(\d+)\/calendar$/)
      if (calendarMatch && req.method === 'GET') {
        const task = store.get('SELECT * FROM task WHERE id=? AND owner=?', Number(calendarMatch[1]), owner)
        if (!task) return sendError(res, 404, '待办不存在。')
        const body = taskCalendar(task)
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(task.title)}.ics` })
        return res.end(body)
      }
      if (path === '/api/reminders' && req.method === 'GET') {
        const timestamp = nowIso()
        return sendJson(res, 200, { reminders: store.all("SELECT * FROM task WHERE owner=? AND done=0 AND dismissed=0 AND remind_at!='' AND remind_at<=? ORDER BY remind_at", owner, timestamp).map(taskView) })
      }
      const dismissMatch = path.match(/^\/api\/reminders\/(\d+)\/dismiss$/)
      if (dismissMatch && req.method === 'POST') { store.run('UPDATE task SET dismissed=1 WHERE id=? AND owner=?', Number(dismissMatch[1]), owner); return sendJson(res, 200, { ok: true }) }

      if (path === '/api/fieldwork/account' && req.method === 'GET') return sendJson(res, 200, { account: fieldworkSession(store, owner, req) })
      if (path === '/api/fieldwork/register' && req.method === 'POST') {
        const body = await readJson(req)
        const name = String(body.name || '').trim()
        const password = String(body.password || '')
        if (name.length < 2 || name.length > 24 || !/^[\p{L}\p{N}_·-]+$/u.test(name)) return sendError(res, 400, '昵称须为 2–24 位文字、数字或下划线。')
        if (password.length < 8 || password.length > 128) return sendError(res, 400, '密码须为 8–128 位。')
        if (store.get('SELECT owner FROM fieldwork_account WHERE name=?', name)) return sendError(res, 409, '这个竞野昵称已被注册。')
        if (store.get('SELECT owner FROM fieldwork_account WHERE owner=?', owner)) return sendError(res, 409, '当前浏览器已绑定竞野账号，请使用登录切换账号。')
        const token = randomBytes(32).toString('hex')
        store.transaction(() => {
          store.run('INSERT INTO fieldwork_account(owner,name,password_hash,created) VALUES (?,?,?,?)', owner, name, passwordHash(password), nowSeconds())
          store.run('INSERT OR REPLACE INTO fieldwork_session(owner,account,token_hash,created,expires) VALUES (?,?,?,?,?)', owner, owner, createHash('sha256').update(token).digest('hex'), nowSeconds(), nowSeconds() + 30 * 86400)
        })
        addCookie(res, `fieldwork_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}`)
        return sendJson(res, 201, { account: { owner, name } })
      }
      if (path === '/api/fieldwork/login' && req.method === 'POST') {
        const body = await readJson(req)
        const name = String(body.name || '').trim()
        const password = String(body.password || '')
        const account = store.get('SELECT * FROM fieldwork_account WHERE name=?', name)
        if (!account || !verifyPassword(password, account.password_hash)) return sendError(res, 401, '昵称或密码不正确。')
        const token = randomBytes(32).toString('hex')
        store.transaction(() => {
          store.run('DELETE FROM fieldwork_session WHERE owner=?', owner)
          store.run('INSERT OR REPLACE INTO fieldwork_session(owner,account,token_hash,created,expires) VALUES (?,?,?,?,?)', owner, account.owner, createHash('sha256').update(token).digest('hex'), nowSeconds(), nowSeconds() + 30 * 86400)
        })
        addCookie(res, `fieldwork_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${30 * 86400}`)
        return sendJson(res, 200, { account: { owner, name } })
      }
      if (path === '/api/fieldwork/logout' && req.method === 'POST') {
        store.run('DELETE FROM fieldwork_session WHERE owner=?', owner)
        addCookie(res, 'fieldwork_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0')
        return sendJson(res, 200, { ok: true })
      }

      if (path === '/api/competition/view' && req.method === 'POST') {
        const body = await readJson(req)
        const event = catalog.find((item) => item.id === String(body.event || ''))
        if (!event) return sendError(res, 404, '赛事不存在。')
        store.run(`INSERT INTO competition_view(owner,event,name,visited,views) VALUES (?,?,?,?,1)
          ON CONFLICT(owner,event) DO UPDATE SET name=excluded.name,visited=excluded.visited,views=competition_view.views+1`,
        owner, event.id, event.shortTitle || event.title, nowSeconds())
        return sendJson(res, 200, { ok: true })
      }
      if (path === '/api/competition/views' && req.method === 'GET') return sendJson(res, 200, {
        recent: store.all('SELECT event AS id,name,visited FROM competition_view WHERE owner=? ORDER BY visited ASC,rowid ASC LIMIT 20', owner).map((row) => ({ ...row, at: row.visited * 1000 })),
      })

      if (path === '/api/competition' && req.method === 'GET') {
        const account = fieldworkSession(store, owner, req)
        const dataOwner = account?.owner || owner
        const saved = store.all('SELECT event FROM bookmark WHERE owner=? ORDER BY created DESC', dataOwner).map((row) => row.event)
        const planned = store.all('SELECT * FROM plan WHERE owner=? ORDER BY created DESC', dataOwner)
        const events = catalog.map((item) => competitionEventView(store, item))
        return sendJson(res, 200, { events, today: beijingToday(), account: account || null, saved, planned, port: options.competitionPort || 8765, catalogTotal: events.length, deadlineCount: events.filter((event) => event.deadlines.some((entry) => entry.confirmed)).length })
      }
      const officialMatch = path.match(/^\/api\/competition\/([A-Za-z0-9_-]+)\/verify$/)
      if (officialMatch && req.method === 'POST') {
        const result = await official.verify(officialMatch[1])
        const item = catalog.find((entry) => entry.id === officialMatch[1])
        return sendJson(res, 200, { ...result, event: competitionEventView(store, item) })
      }
      if (path === '/api/competition/action' && req.method === 'POST') {
        const account = fieldworkSession(store, owner, req)
        if (!account) return sendError(res, 401, '请先登录竞野账号。')
        const dataOwner = account.owner
        const body = await readJson(req)
        const event = String(body.event || '')
        const competition = catalog.find((item) => item.id === event)
        if (!competition) return sendError(res, 404, '赛事不存在。')
        if (body.action === 'bookmark') {
          if (body.value === false) store.run('DELETE FROM bookmark WHERE owner=? AND event=?', dataOwner, event)
          else store.run('INSERT OR IGNORE INTO bookmark(owner,event,created) VALUES (?,?,?)', dataOwner, event, nowSeconds())
        } else if (body.action === 'join') {
          const plan = body.value && typeof body.value === 'object' ? body.value : body
          const date = String(plan.date || '')
          const time = String(plan.time || '09:00')
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return sendError(res, 400, '请选择有效的计划日期和时间。')
          const label = String(plan.label || '参赛计划').slice(0, 80)
          const chat = `chat-fieldwork-${owner}`
          store.transaction(() => {
            store.run('INSERT OR IGNORE INTO chat(id,owner,project_id,title,created,updated) VALUES (?,?,?,?,?,?)', chat, owner, '', '竞野日历', nowSeconds(), nowSeconds())
            store.run('INSERT INTO plan(owner,event,date,time,label,created) VALUES (?,?,?,?,?,?) ON CONFLICT(owner,event) DO UPDATE SET date=excluded.date,time=excluded.time,label=excluded.label', dataOwner, event, date, time, label, nowSeconds())
            const title = `${competition.shortTitle} · ${label}`
            const dueAt = `${date}T${time}:00+08:00`
            store.run("UPDATE task SET title=?,due_at=?,remind_at=?,done=0,dismissed=0 WHERE owner=? AND project_key=? AND event_id=? AND domain='contest'", title, dueAt, dueAt, owner, event, event)
            store.run(`INSERT OR IGNORE INTO task(owner,chat,domain,title,project_key,event_id,due_at,remind_at,created) VALUES (?,?,'contest',?,?,?,?,?,?)`,
            owner, chat, title, event, event, dueAt, dueAt, nowSeconds())
          })
        } else if (body.action === 'leave') {
          store.run('DELETE FROM plan WHERE owner=? AND event=?', dataOwner, event)
          store.run("DELETE FROM task WHERE owner=? AND project_key=? AND event_id=? AND domain='contest'", owner, event, event)
        } else return sendError(res, 400, '不支持的操作。')
        return sendJson(res, 200, { ok: true })
      }
      return sendError(res, 404, '接口不存在。')
    } catch (error) {
      const status = error?.status || 400
      const message = error instanceof Error ? error.message : '请求处理失败。'
      return sendError(res, status, message)
    }
  }
  middleware.close = () => { discovery.close(); fieldwork.close(); runtime.close(); store.close() }
  return middleware
}

function fileMimeIsBinary(mime) { return !mime.startsWith('text/') && !mime.includes('json') && !mime.includes('csv') && !mime.includes('markdown') && !mime.includes('calendar') }
function beijingToday() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) }
