import { createDocx, createXlsx, parseCsv, safeFilename, summarizeCsv } from './solis-documents.mjs'
import { nowSeconds } from './solis-store.mjs'
import { competitionEventView, freezeDeadlineFacts } from './solis-official.mjs'

const domains = new Set(['study', 'contest', 'career'])
const mimeTypes = {
  '.md': 'text/markdown;charset=utf-8',
  '.txt': 'text/plain;charset=utf-8',
  '.csv': 'text/csv;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.ics': 'text/calendar;charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

export const SOLIS_TOOL_DEFINITIONS = [
  { type: 'function', function: { name: 'read_context', description: '读取当前学生的资料、项目、已启用记忆、真实待办和北京时间。', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'remember_preference', description: '仅在用户明确要求记住，且文本原样出现在本轮请求时保存跨聊天偏好。', parameters: { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 240 } }, required: ['text'], additionalProperties: false } } },
  { type: 'function', function: { name: 'list_files', description: '列出当前会话来源、产物，以及当前项目明确共享的资料版本。', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
  { type: 'function', function: { name: 'read_file', description: '分页读取授权范围内的文本文件、来源或项目资料，并记录来源实际读取。', parameters: { type: 'object', properties: { file_id: { type: 'integer', minimum: 0 }, kind: { type: 'string', enum: ['source', 'version', 'material', 'attachment'] }, offset: { type: 'integer', minimum: 0 } }, required: ['file_id'], additionalProperties: false } } },
  { type: 'function', function: { name: 'summarize_csv', description: '按指定数值列和分组列汇总 CSV，返回数量、合计、最小、最大、平均及跳过行数。', parameters: { type: 'object', properties: { file_id: { type: 'integer', minimum: 0 }, kind: { type: 'string', enum: ['source', 'version', 'material', 'attachment'] }, value_column: { type: 'string' }, group_column: { type: 'string' } }, required: ['file_id', 'value_column', 'group_column'], additionalProperties: false } } },
  { type: 'function', function: { name: 'write_artifact', description: '写入真实持久产物。支持 md/txt/csv/json/ics/docx/xlsx，同名文件形成版本链。', parameters: { type: 'object', properties: { filename: { type: 'string', minLength: 1, maxLength: 120 }, content: { type: 'string', maxLength: 220000 } }, required: ['filename', 'content'], additionalProperties: false } } },
  { type: 'function', function: { name: 'list_tasks', description: '读取本人三个领域的真实待办。', parameters: { type: 'object', properties: { domain: { type: 'string', enum: ['study', 'contest', 'career'] } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'add_tasks', description: '写入真实待办；赛事待办会同步到已加入的竞野计划。时间必须带时区。', parameters: { type: 'object', properties: { domain: { type: 'string', enum: ['study', 'contest', 'career'] }, titles: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 160 } }, event_id: { type: 'string' }, due_at: { type: 'string' }, remind_at: { type: 'string' } }, required: ['domain', 'titles'], additionalProperties: false } } },
  { type: 'function', function: { name: 'search_competitions', description: '查询完整赛事目录、本人收藏或计划，保留官方链接、组别和日期核验状态。', parameters: { type: 'object', properties: { query: { type: 'string' }, scope: { type: 'string', enum: ['catalog', 'saved', 'planned'] }, limit: { type: 'integer', minimum: 1, maximum: 20 }, status: { type: 'string', enum: ['upcoming', 'open', 'unknown', 'ended'] }, group: { type: 'string' }, after: { type: 'string' }, before: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'join_competition', description: '在用户明确要求加入时，通过真实竞野会话创建计划、日历待办和回执；不等于正式报名。', parameters: { type: 'object', properties: { event_id: { type: 'string' }, date: { type: 'string' }, time: { type: 'string' }, label: { type: 'string', maxLength: 80 } }, required: ['event_id'], additionalProperties: false } } },
  { type: 'function', function: { name: 'search_social_events', description: '查询已采集的公开赛事线索和渠道状态；社交原帖不作为官方日期证据。', parameters: { type: 'object', properties: { query: { type: 'string' }, platform: { type: 'string' }, category: { type: 'string' } }, additionalProperties: false } } },
  { type: 'function', function: { name: 'find_hackathons', description: '从当前可核验目录查找黑客松；外部实时检索未接通时明确说明覆盖范围。', parameters: { type: 'object', properties: { keyword: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 5 } }, additionalProperties: false } } },
]

function beijingToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

function accountOwner(runtime, owner) {
  const session = runtime.store.get(`SELECT s.account FROM fieldwork_session s JOIN fieldwork_account a ON a.owner=s.account
    WHERE s.owner=? AND s.expires>=?`, owner, nowSeconds())
  return session?.account || null
}

function publicEvent(runtime, item) {
  return competitionEventView(runtime.store, item)
}

function resolveFile(runtime, run, fileId, kind) {
  const owner = run.owner
  const projectId = run.context?.projectId || ''
  if (kind === 'attachment' || (!kind && fileId === 0)) {
    const attachment = run.attachment ? JSON.parse(run.attachment) : null
    if (!attachment) throw new Error('当前运行没有附件。')
    return { kind: 'attachment', id: 0, name: attachment.name, content: attachment.text, mime: 'text/plain' }
  }
  if (!kind || kind === 'source') {
    const source = runtime.store.get('SELECT * FROM source WHERE id=? AND owner=? AND chat=?', fileId, owner, run.chat)
    if (source) {
      runtime.store.run('INSERT OR IGNORE INTO source_read(run,source,created) VALUES (?,?,?)', run.id, source.id, nowSeconds())
      return { kind: 'source', id: source.id, name: source.name, content: source.excerpt, mime: 'text/plain' }
    }
  }
  if (!kind || kind === 'version') {
    const version = runtime.store.get(`SELECT v.* FROM artifact_version v WHERE v.id=? AND v.owner=?
      AND (v.chat=? OR EXISTS (SELECT 1 FROM project_material m WHERE m.version=v.id AND m.owner=? AND m.project=?))`,
    fileId, owner, run.chat, owner, projectId)
    if (version) return { kind: 'version', id: version.id, name: version.name, content: version.content, mime: version.mime }
  }
  if (!kind || kind === 'material') {
    const material = runtime.store.get('SELECT * FROM project_material WHERE id=? AND owner=? AND project=?', fileId, owner, projectId)
    if (material) return { kind: 'material', id: material.id, name: material.name, content: material.content, mime: 'text/plain' }
  }
  throw new Error('文件不存在，或不属于当前会话和已共享项目。')
}

function validateInstant(value, label) {
  if (!value) return ''
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(value) || Number.isNaN(new Date(value).getTime())) throw new Error(`${label}必须是带时区的 ISO 8601 时间。`)
  return new Date(value).toISOString()
}

async function writeArtifact(runtime, run, filename, content) {
  const name = safeFilename(filename, '序光产物.txt')
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (!mimeTypes[extension]) throw new Error('仅支持 md、txt、csv、json、ics、docx 或 xlsx 文件。')
  if (typeof content !== 'string' || content.length > 220000) throw new Error('文件正文最多 220000 字。')
  let body = Buffer.from(content, 'utf8')
  let mime = mimeTypes[extension]
  let text = content
  if (extension === '.json') {
    try { JSON.parse(content) } catch { throw new Error('.json 文件内容必须是合法 JSON。') }
  } else if (extension === '.docx') {
    body = await createDocx(name.replace(/\.docx$/i, ''), content.split(/\n+/).filter(Boolean))
    text = content
  } else if (extension === '.xlsx') {
    const rows = parseCsv(content)
    const summary = summarizeCsv(content, '', '')
    body = await createXlsx(rows, summary, summary.valueColumn)
    text = content
  }
  const version = runtime.writeArtifact(run.id, name, text, body, mime)
  return { ok: true, id: version.id, name: version.name, version: version.id, size: body.length, previous: version.previous }
}

function joinCompetition(runtime, run, args) {
  const account = accountOwner(runtime, run.owner)
  if (!account) throw new Error('请先到竞赛空间登录竞野账号，再加入计划。')
  const event = runtime.catalog.find((item) => item.id === args.event_id)
  if (!event) throw new Error('赛事不存在。')
  const date = String(args.date || beijingToday())
  const time = String(args.time || '09:00')
  const label = String(args.label || '参赛准备').slice(0, 80)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error('请提供有效的计划日期和时间。')
  const chat = `chat-fieldwork-${run.owner}`
  const title = `${event.shortTitle || event.title} · ${label}`
  const dueAt = `${date}T${time}:00+08:00`
  let task
  runtime.store.transaction(() => {
    runtime.store.run('INSERT OR IGNORE INTO chat(id,owner,project_id,title,created,updated) VALUES (?,?,?,?,?,?)', chat, run.owner, '', '竞野日历', nowSeconds(), nowSeconds())
    runtime.store.run('INSERT INTO plan(owner,event,date,time,label,created) VALUES (?,?,?,?,?,?) ON CONFLICT(owner,event) DO UPDATE SET date=excluded.date,time=excluded.time,label=excluded.label', account, event.id, date, time, label, nowSeconds())
    runtime.store.run("UPDATE task SET title=?,due_at=?,remind_at=?,done=0,dismissed=0 WHERE owner=? AND project_key=? AND event_id=? AND domain='contest'", title, dueAt, dueAt, run.owner, event.id, event.id)
    runtime.store.run(`INSERT INTO task(owner,chat,run,domain,title,project_key,event_id,due_at,remind_at,created) VALUES (?,?,?,'contest',?,?,?,?,?,?)
      ON CONFLICT(owner,project_key,event_id,title) DO UPDATE SET due_at=excluded.due_at,remind_at=excluded.remind_at,done=0,dismissed=0`,
    run.owner, chat, run.id, title, event.id, event.id, dueAt, dueAt, nowSeconds())
    task = runtime.store.get('SELECT * FROM task WHERE owner=? AND project_key=? AND event_id=? AND run=?', run.owner, event.id, event.id, run.id)
      || runtime.store.get("SELECT * FROM task WHERE owner=? AND project_key=? AND event_id=? AND domain='contest' ORDER BY id DESC LIMIT 1", run.owner, event.id, event.id)
    runtime.store.run('INSERT OR IGNORE INTO joined_event(run,event,name,created) VALUES (?,?,?,?)', run.id, event.id, event.shortTitle || event.title, nowSeconds())
  })
  const eventView = publicEvent(runtime, event)
  freezeDeadlineFacts(runtime, run, [eventView])
  return { ok: true, event: eventView, plan: { event: event.id, date, time, label }, task: { id: task.id, title: task.title, due_at: task.due_at }, notice: '已创建参赛计划与日历待办；正式报名仍须由你到主办方完成。' }
}

function searchCompetitions(runtime, run, args) {
  const query = String(args.query || '').trim().toLowerCase()
  const scope = args.scope || 'catalog'
  const account = accountOwner(runtime, run.owner)
  const saved = new Set(account ? runtime.store.all('SELECT event FROM bookmark WHERE owner=?', account).map((row) => row.event) : [])
  const planned = new Set(account ? runtime.store.all('SELECT event FROM plan WHERE owner=?', account).map((row) => row.event) : [])
  const today = beijingToday()
  const matches = runtime.catalog.map((item) => {
    const event = publicEvent(runtime, item)
    return { item, event, deadlines: event.deadlines.filter((entry) => entry.confirmed) }
  }).filter(({ item, event, deadlines }) => {
    if (scope === 'saved' && !saved.has(item.id)) return false
    if (scope === 'planned' && !planned.has(item.id)) return false
    if (query && !`${item.shortTitle || ''} ${item.title} ${item.category} ${item.tags?.join(' ') || ''}`.toLowerCase().includes(query)) return false
    const group = String(args.group || '').toLowerCase()
    if (group && !`${item.level || ''} ${item.group || ''} ${item.track || ''} ${deadlines.map((entry) => `${entry.label} ${entry.kind}`).join(' ')}`.toLowerCase().includes(group)) return false
    event.deadlines = deadlines.filter((entry) => (!group || `${entry.label} ${entry.kind}`.toLowerCase().includes(group))
      && (!args.after || entry.day >= args.after) && (!args.before || entry.day <= args.before))
    if ((args.after || args.before) && !event.deadlines.length) return false
    const registration = event.deadlines.filter((entry) => entry.kind.startsWith('registration'))
    const relevant = registration.length ? registration : event.deadlines
    if (args.status === 'upcoming' && !relevant.some((entry) => entry.day >= today)) return false
    if (args.status === 'ended' && (!relevant.length || relevant.some((entry) => entry.day >= today))) return false
    if (args.status === 'unknown' && relevant.length) return false
    if (args.status === 'open' && !relevant.some((entry) => entry.open && entry.open <= today && entry.day >= today)) return false
    return true
  }).sort((left, right) => {
    const day = ({ event }) => event.deadlines.filter((entry) => entry.kind.startsWith('registration')).map((entry) => entry.day).sort()[0] || '9999-12-31'
    return day(left).localeCompare(day(right)) || left.item.id.localeCompare(right.item.id)
  })
  const offset = Math.max(0, Number(args.offset) || 0)
  const limit = Math.min(20, Math.max(1, Number(args.limit) || 8))
  const page = matches.slice(offset, offset + limit)
  const events = page.map(({ event }) => event)
  freezeDeadlineFacts(runtime, run, events)
  return { matched: matches.length, catalog_total: runtime.catalog.length, coverage: '当前本地公开目录；日期仅采用 24 小时内健康的官方公告事实', next_offset: offset + limit < matches.length ? offset + limit : null, events }
}

export async function executeSolisTool(runtime, run, name, args = {}) {
  if (name === 'read_context') {
    const owner = runtime.store.get('SELECT profile,memory_enabled FROM owner WHERE owner=?', run.owner)
    const project = run.context?.projectId ? runtime.store.get('SELECT * FROM project WHERE id=? AND owner=?', run.context.projectId, run.owner) : null
    const tasks = runtime.store.all('SELECT * FROM task WHERE owner=? AND dismissed=0 ORDER BY created DESC LIMIT 20', run.owner)
    const recentCompetitions = runtime.store.all(
      'SELECT event AS id,name,visited FROM competition_view WHERE owner=? ORDER BY visited,rowid LIMIT 20',
      run.owner
    ).map((row) => ({ id: row.id, name: row.name, at: row.visited * 1000 }))
    return { today: beijingToday(), profile: JSON.parse(owner?.profile || '{}'), project: project ? { id: project.id, name: project.name } : null, memoryEnabled: Boolean(owner?.memory_enabled), memories: owner?.memory_enabled ? runtime.store.all('SELECT id,text FROM memory WHERE owner=? ORDER BY created DESC LIMIT 20', run.owner) : [], tasks, recentCompetitions }
  }
  if (name === 'remember_preference') {
    const text = String(args.text || '').trim()
    const owner = runtime.store.get('SELECT memory_enabled FROM owner WHERE owner=?', run.owner)
    if (!text || text.length > 240 || !run.prompt.includes(text)) throw new Error('只能保存本轮请求中明确出现的 1–240 字原话。')
    if (!owner?.memory_enabled) return { ok: true, saved: false, reason: '跨聊天记忆已关闭。' }
    runtime.store.run('INSERT OR IGNORE INTO memory(owner,text,created) VALUES (?,?,?)', run.owner, text, nowSeconds())
    return { ok: true, saved: true, text }
  }
  if (name === 'list_files') {
    const sources = runtime.store.all('SELECT id,name,excerpt FROM source WHERE owner=? AND chat=? ORDER BY id DESC', run.owner, run.chat)
    const versions = runtime.store.all(`SELECT v.id,v.name,v.content FROM artifact_version v JOIN artifact a ON a.id=v.artifact
      WHERE v.owner=? AND v.chat=? AND a.current_version=v.id ORDER BY v.id DESC`, run.owner, run.chat)
    const materials = run.context?.projectId ? runtime.store.all('SELECT id,name,content FROM project_material WHERE owner=? AND project=? ORDER BY id DESC', run.owner, run.context.projectId) : []
    const attachment = run.attachment ? JSON.parse(run.attachment) : null
    return { files: [
      ...(attachment ? [{ file_id: 0, kind: 'attachment', name: attachment.name, chars: attachment.text.length }] : []),
      ...sources.map((item) => ({ file_id: item.id, kind: 'source', name: item.name, chars: item.excerpt.length })),
      ...versions.map((item) => ({ file_id: item.id, kind: 'version', name: item.name, chars: item.content.length })),
      ...materials.map((item) => ({ file_id: item.id, kind: 'material', name: item.name, chars: item.content.length })),
    ] }
  }
  if (name === 'read_file') {
    const file = resolveFile(runtime, run, Number(args.file_id), args.kind)
    const offset = Math.max(0, Number(args.offset) || 0)
    const page = file.content.slice(offset, offset + 12000)
    return { file_id: file.id, kind: file.kind, name: file.name, offset, content: page, next_offset: offset + page.length < file.content.length ? offset + page.length : null }
  }
  if (name === 'summarize_csv') {
    const file = resolveFile(runtime, run, Number(args.file_id), args.kind)
    return summarizeCsv(file.content, String(args.value_column || ''), String(args.group_column || ''))
  }
  if (name === 'write_artifact') return writeArtifact(runtime, run, args.filename, args.content)
  if (name === 'list_tasks') {
    const domain = args.domain || ''
    if (domain && !domains.has(domain)) throw new Error('待办领域只支持 study、contest 或 career。')
    return { tasks: runtime.store.all('SELECT * FROM task WHERE owner=? AND dismissed=0 AND (?="" OR domain=?) ORDER BY created DESC LIMIT 50', run.owner, domain, domain) }
  }
  if (name === 'add_tasks') {
    if (!domains.has(args.domain)) throw new Error('待办领域只支持 study、contest 或 career。')
    const titles = Array.isArray(args.titles) ? [...new Set(args.titles.map((title) => String(title).trim()).filter(Boolean))].slice(0, 20) : []
    if (!titles.length || titles.some((title) => title.length > 160)) throw new Error('请提供 1–20 条有效待办标题。')
    const eventId = String(args.event_id || '')
    const account = accountOwner(runtime, run.owner)
    const plan = eventId ? runtime.store.get('SELECT * FROM plan WHERE owner=? AND event=?', account || '', eventId) : null
    if (eventId && !plan) throw new Error('请先通过 join_competition 加入这场赛事。')
    let dueAt = validateInstant(args.due_at, '截止时间')
    let remindAt = validateInstant(args.remind_at, '提醒时间')
    if (plan && !dueAt) dueAt = new Date(`${plan.date}T${plan.time}:00+08:00`).toISOString()
    if (remindAt && (!dueAt || new Date(remindAt) > new Date(dueAt))) throw new Error('提醒时间不能晚于截止时间。')
    if (remindAt && new Date(remindAt).getTime() < Date.now()) throw new Error('提醒时间已经过去，请选择将来时间。')
    const tasks = titles.map((title) => runtime.addTask(run.id, args.domain, title, { projectKey: run.context?.projectId || eventId, eventId, dueAt, remindAt }))
    return { ok: true, tasks: tasks.map((task) => ({ id: task.id, title: task.title, domain: task.domain, due_at: task.due_at, remind_at: task.remind_at })) }
  }
  if (name === 'search_competitions') return searchCompetitions(runtime, run, args)
  if (name === 'join_competition') return joinCompetition(runtime, run, args)
  if (name === 'search_social_events') return { items: [], channels: [{ platform: 'wechat', name: '公开订阅', status: '待采集' }, { platform: 'organizer', name: '高校公告', status: '待采集' }, { platform: 'x', name: 'X 官方接口', status: '待授权' }, { platform: 'douyin', name: '抖音公开索引', status: '待采集' }], note: '当前没有已核验的社交发现线索。' }
  if (name === 'find_hackathons') {
    const keyword = String(args.keyword || '').toLowerCase()
    const limit = Math.min(5, Math.max(1, Number(args.limit) || 3))
    const events = runtime.catalog.filter((item) => /黑客松|hackathon/i.test(`${item.title} ${item.shortTitle || ''} ${item.category} ${item.tags?.join(' ') || ''}`) && (!keyword || `${item.title} ${item.shortTitle || ''}`.toLowerCase().includes(keyword))).slice(0, limit).map((item) => publicEvent(runtime, item))
    freezeDeadlineFacts(runtime, run, events)
    return { events, external_live_search: false, note: events.length ? '结果来自当前本地公开目录；外部实时检索未接通。' : '当前目录没有匹配项，外部实时检索未接通。' }
  }
  throw new Error('未知工具。')
}

export function missingDeliveries(runtime, run) {
  const missing = []
  const prompt = run.prompt
  const needsFile = /\.(?:xlsx|docx|md|txt|csv|json|ics)\b/i.test(prompt) || /(?:生成|输出|创建).{0,20}(?:excel|word|文档|文件)/i.test(prompt)
  const needsTask = /(?:加入|写入|创建|添加).{0,30}(?:待办|任务)/.test(prompt)
  const needsJoin = /(?:加入|参与).{0,20}(?:参赛计划|比赛|赛事|竞赛)/.test(prompt)
  if (needsFile && !runtime.store.get('SELECT id FROM artifact_version WHERE run=? LIMIT 1', run.id)) missing.push('可下载文件')
  if (needsTask && !runtime.store.get('SELECT id FROM task WHERE run=? LIMIT 1', run.id)) missing.push('真实待办')
  if (needsJoin && !runtime.store.get('SELECT event FROM joined_event WHERE run=? LIMIT 1', run.id)) missing.push('竞野计划回执')
  return missing
}
