import { createHash } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import { nowSeconds } from './solis-store.mjs'
import { safeFilename } from './solis-documents.mjs'

const stages = new Set(['todo', 'active', 'done'])
const intents = new Set(['ask', 'summary', 'delivery'])

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }) }
function accountOf(account) {
  if (!account) fail('请先登录竞野账号。', 401)
  return account.owner
}
function member(store, account, team) {
  return store.get('SELECT role FROM team_member WHERE team=? AND account=?', team, account)
}
function teamFor(store, account, team) {
  const row = store.get('SELECT * FROM team WHERE id=?', team)
  if (!row || !member(store, account, team)) fail('团队不存在，或你没有访问权限。', 404)
  return row
}
function accountName(store, account) {
  return store.get('SELECT name FROM fieldwork_account WHERE owner=?', account)?.name || '成员'
}
function teamView(store, team) {
  return {
    ...team,
    members: store.all('SELECT m.account,m.role,m.created,a.name FROM team_member m JOIN fieldwork_account a ON a.owner=m.account WHERE m.team=? ORDER BY m.created,m.account', team.id).map((row) => ({ account: row.account, name: row.name, role: row.role })),
    tasks: store.all('SELECT * FROM team_task WHERE team=? ORDER BY id', team.id),
    messages: store.all('SELECT m.*,a.name AS author FROM team_message m JOIN fieldwork_account a ON a.owner=m.account WHERE m.team=? ORDER BY m.id DESC LIMIT 100', team.id).reverse(),
    files: store.all('SELECT id,name,mime,sha256,author,origin,version,final,created,length(body) AS size FROM team_file WHERE team=? ORDER BY id DESC', team.id),
  }
}
function requirePlan(store, account, event) {
  if (!store.get('SELECT event FROM plan WHERE owner=? AND event=?', account, event)) fail('请先加入这场赛事的参赛计划。')
}
function noEventTeam(store, account, event) {
  return store.get(`SELECT t.id FROM team_member m JOIN team t ON t.id=m.team WHERE m.account=? AND t.event=?`, account, event)
}

const crcTable = Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  return crc >>> 0
})
function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
function zip(files) {
  const locals = []
  const central = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const body = Buffer.from(file.body || '')
    const compressed = deflateRawSync(body)
    const crc = crc32(body)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(8, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(body.length, 22); local.writeUInt16LE(name.length, 26)
    locals.push(local, name, compressed)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8)
    entry.writeUInt16LE(8, 10); entry.writeUInt16LE(0, 12); entry.writeUInt16LE(0x21, 14)
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(compressed.length, 20); entry.writeUInt32LE(body.length, 24)
    entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42)
    central.push(entry, name)
    offset += local.length + name.length + compressed.length
  }
  const centralBuffer = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, centralBuffer, end])
}

function suggestionResult(files, input, requirements) {
  const evidence = files.filter((file) => file.id !== input?.id)
  const checks = requirements.map((requirement) => {
    const words = requirement.replace(/[，。；：、（）()\s]/g, '').slice(0, 24)
    const hit = evidence.find((file) => file.name.toLowerCase().includes(words.toLowerCase()) || (file.text && file.text.includes(words)))
    return { text: requirement, file: hit?.name || null }
  })
  const matched = checks.filter((item) => item.file)
  const missing = checks.filter((item) => !item.file)
  return {
    result: [
      input ? `已读取输入版本 #${input.id}（${input.name}）。` : '未指定输入文件。',
      '', '### 章程条款核对', ...checks.map((item) => `- ${item.file ? '已匹配' : '待人工核对'}：${item.text}${item.file ? ` → ${item.file}` : ''}`),
      '', '### 当前仓库', ...files.slice(0, 20).map((file) => `- ${file.name} #${file.id}${file.final ? '（最终版）' : ''}`),
      '', `文件名与关键词匹配只能作为初筛，不能替代对条款、内容质量和适用组别的人工复核。`,
    ].join('\n'),
    suggestions: missing.slice(0, 8).map((item, index) => ({ id: `suggest-${index + 1}`, text: `人工核对并补齐：${item.text}`, status: 'pending' })),
    matched,
    missing,
  }
}

export class SolisFieldwork {
  constructor(store) {
    this.store = store
    this.timers = new Set()
    this.pending = new Set()
    this.closed = false
    store.run("UPDATE agent_run SET status='queued' WHERE status='running'")
    for (const run of store.all("SELECT id FROM agent_run WHERE status='queued' ORDER BY created,rowid")) this.enqueue(run.id)
  }
  close() {
    this.closed = true
    for (const timer of this.timers) clearImmediate(timer)
    this.timers.clear()
    this.pending.clear()
  }
  enqueue(runId) {
    if (this.closed || this.pending.has(runId)) return
    this.pending.add(runId)
    if (this.timers.size) return
    const timer = setImmediate(() => {
      this.timers.delete(timer)
      while (!this.closed && this.pending.size) {
        const next = this.pending.values().next().value
        this.pending.delete(next)
        this.executeAgent(next)
      }
    })
    this.timers.add(timer)
  }

  executeAgent(runId) {
    const store = this.store
    try {
      const run = store.get('SELECT * FROM agent_run WHERE id=?', runId)
      if (!run || run.status !== 'queued') return
      store.run("UPDATE agent_run SET status='running' WHERE id=?", runId)
      const tasks = store.all('SELECT * FROM team_task WHERE team=? ORDER BY id', run.team)
      const files = store.all('SELECT * FROM team_file WHERE team=? ORDER BY id', run.team).map((file) => ({ ...file, text: file.mime.startsWith('text/') || file.mime.includes('json') || file.mime.includes('markdown') ? Buffer.from(file.body).toString('utf8') : '' }))
      const input = run.input_file ? files.find((file) => file.id === run.input_file) : null
      let result = ''
      let suggestions = []
      if (run.intent === 'delivery') {
        if (!input) fail('交付检查必须选择当前房间的一份文件版本。')
        store.run('INSERT OR IGNORE INTO agent_input_file(run,file,created) VALUES (?,?,?)', runId, input.id, nowSeconds())
        const requirements = input.text.split(/\n+/).map((line) => line.trim()).filter((line) => line.length > 3 && !/[：:]$/.test(line) && /(必须|需要|要求|提交|截止|字数|页数|格式|不得|仅限)/.test(line)).slice(0, 30)
        const checked = suggestionResult(files, input, requirements)
        result = checked.result; suggestions = checked.suggestions
      } else {
        const done = tasks.filter((task) => task.stage === 'done').length
        result = [`## 项目进度简报`, '', `- 看板任务：${tasks.length} 项，已完成 ${done} 项`, `- 仓库文件：${files.length} 个版本，最终版 ${files.filter((file) => file.final).length} 个`, '', '### 待办', ...(tasks.length ? tasks.map((task) => `- [${task.stage === 'done' ? 'x' : ' '}] ${task.text}`) : ['- 暂无任务']), '', '### 最终产物', ...(files.filter((file) => file.final).map((file) => `- ${file.name} #${file.id}`) || [])].join('\n')
        if (run.intent === 'ask') result += '\n\n当前未配置项目自由问答模型；以上为真实房间数据生成的确定性摘要。'
      }
      store.run("UPDATE agent_run SET status='ready',result=?,suggestions=?,finished=? WHERE id=?", result, JSON.stringify(suggestions), nowSeconds(), runId)
    } catch (error) {
      store.run("UPDATE agent_run SET status='failed',error=?,finished=? WHERE id=?", error instanceof Error ? error.message : '项目 Agent 执行失败。', nowSeconds(), runId)
    }
  }

  async handle(req, res, path, url, context) {
    const { store, owner, account, readJson, sendJson, sendError } = context
    if (!path.startsWith('/api/fieldwork/')) return false
    const accountId = accountOf(account)

    if (path === '/api/fieldwork/state' && req.method === 'GET') {
      const teams = store.all('SELECT t.* FROM team t JOIN team_member m ON m.team=t.id WHERE m.account=? ORDER BY t.created DESC', accountId).map((team) => teamView(store, team))
      const seekers = store.all(`SELECT s.*,a.name FROM seeker s JOIN fieldwork_account a ON a.owner=s.owner WHERE s.status='open' ORDER BY s.created DESC LIMIT 50`)
      const invitations = store.all(`SELECT i.*,t.title AS team_title,t.event,a.name AS inviter_name FROM invitation i JOIN team t ON t.id=i.team JOIN fieldwork_account a ON a.owner=i.inviter WHERE i.invitee=? ORDER BY i.created DESC`, accountId)
      return sendJson(res, 200, { teams, seekers, invitations, planned: store.all('SELECT * FROM plan WHERE owner=? ORDER BY created DESC', accountId), revision: nowSeconds() })
    }

    if (path === '/api/fieldwork/teams' && req.method === 'POST') {
      const body = await readJson(req)
      const event = String(body.event || '')
      requirePlan(store, accountId, event)
      const title = String(body.title || '').trim()
      const capacity = Number(body.capacity)
      if (!title || title.length > 80 || !Number.isInteger(capacity) || capacity < 2 || capacity > 20) fail('请填写队名和 2–20 人容量。')
      const id = `team-${crypto.randomUUID()}`
      store.transaction(() => {
        if (noEventTeam(store, accountId, event)) fail('你已在这场赛事加入一个队伍。', 409)
        store.run('INSERT INTO team(id,event,title,description,capacity,leader,created) VALUES (?,?,?,?,?,?,?)', id, event, title, String(body.description || '').slice(0, 1000), capacity, accountId, nowSeconds())
        store.run('INSERT INTO team_member(team,account,role,created) VALUES (?,?,?,?)', id, accountId, 'leader', nowSeconds())
        store.run("UPDATE seeker SET status='teamed' WHERE owner=? AND event=?", accountId, event)
      })
      return sendJson(res, 201, { team: teamView(store, store.get('SELECT * FROM team WHERE id=?', id)) })
    }

    if (path === '/api/fieldwork/seekers' && req.method === 'POST') {
      const body = await readJson(req)
      const event = String(body.event || '')
      requirePlan(store, accountId, event)
      if (noEventTeam(store, accountId, event)) fail('你已加入队伍，不需要继续找队。', 409)
      const title = String(body.title || '').trim()
      if (!title || title.length > 80) fail('请填写找队方向。')
      store.run(`INSERT INTO seeker(owner,event,title,roles,availability,note,status,created) VALUES (?,?,?,?,?,?,'open',?)
        ON CONFLICT(owner,event) DO UPDATE SET title=excluded.title,roles=excluded.roles,availability=excluded.availability,note=excluded.note,status='open'`,
      accountId, event, title, String(body.roles || '').slice(0, 160), String(body.availability || '').slice(0, 160), String(body.note || '').slice(0, 500), nowSeconds())
      return sendJson(res, 201, { ok: true })
    }

    if (path === '/api/fieldwork/invitations' && req.method === 'POST') {
      const body = await readJson(req)
      const team = teamFor(store, accountId, String(body.team || ''))
      if (team.leader !== accountId) fail('只有队长可以邀请。', 403)
      const invitee = String(body.invitee || '')
      const seeker = store.get("SELECT * FROM seeker WHERE owner=? AND event=? AND status='open'", invitee, team.event)
      if (!seeker) fail('只能邀请同一赛事中公开找队的学生。', 409)
      const id = `invite-${crypto.randomUUID()}`
      store.run("INSERT INTO invitation(id,team,invitee,inviter,status,created) VALUES (?,?,?,?,'pending',?) ON CONFLICT(id) DO NOTHING", id, team.id, invitee, accountId, nowSeconds())
      return sendJson(res, 201, { invitation: store.get('SELECT * FROM invitation WHERE id=?', id) })
    }

    const invitationMatch = path.match(/^\/api\/fieldwork\/invitations\/([A-Za-z0-9_-]+)\/respond$/)
    if (invitationMatch && req.method === 'POST') {
      const body = await readJson(req)
      const accepted = body.accept === true
      store.transaction(() => {
        const invitation = store.get("SELECT * FROM invitation WHERE id=? AND invitee=? AND status='pending'", invitationMatch[1], accountId)
        if (!invitation) fail('邀请不存在或已处理。', 409)
        const team = store.get('SELECT * FROM team WHERE id=?', invitation.team)
        if (accepted) {
          if (noEventTeam(store, accountId, team.event)) fail('你已加入这场赛事的另一支队伍。', 409)
          const count = store.get('SELECT COUNT(*) AS count FROM team_member WHERE team=?', team.id).count
          if (count >= team.capacity) fail('队伍已满。', 409)
          store.run('INSERT INTO team_member(team,account,role,created) VALUES (?,?,?,?)', team.id, accountId, 'member', nowSeconds())
          store.run("UPDATE seeker SET status='teamed' WHERE owner=? AND event=?", accountId, team.event)
          store.run("UPDATE invitation SET status='declined' WHERE invitee=? AND status='pending' AND team IN (SELECT id FROM team WHERE event=?)", accountId, team.event)
        }
        store.run('UPDATE invitation SET status=?,responded=? WHERE id=?', accepted ? 'accepted' : 'declined', nowSeconds(), invitation.id)
      })
      return sendJson(res, 200, { ok: true })
    }

    const teamTaskMatch = path.match(/^\/api\/fieldwork\/teams\/([A-Za-z0-9_-]+)\/tasks\/(\d+)$/)
    if (teamTaskMatch && req.method === 'POST') {
      const body = await readJson(req)
      if (!stages.has(body.stage)) fail('任务阶段无效。')
      const team = teamFor(store, accountId, teamTaskMatch[1])
      const task = store.get('SELECT * FROM team_task WHERE id=? AND team=?', Number(teamTaskMatch[2]), team.id)
      if (!task) fail('任务不存在。', 404)
      store.run('UPDATE team_task SET stage=?,updated=? WHERE id=?', body.stage, nowSeconds(), task.id)
      return sendJson(res, 200, { task: store.get('SELECT * FROM team_task WHERE id=?', task.id) })
    }

    const agentThreadMatch = path.match(/^\/api\/fieldwork\/teams\/([A-Za-z0-9_-]+)\/agents\/threads$/)
    if (agentThreadMatch && req.method === 'POST') {
      const team = teamFor(store, accountId, agentThreadMatch[1])
      await this.agents(req, res, url, { store, accountId, team, readJson, sendJson })
      return true
    }

    const teamMatch = path.match(/^\/api\/fieldwork\/teams\/([A-Za-z0-9_-]+)(?:\/(tasks|messages|files|export|agents))?$/)
    if (teamMatch) {
      const team = teamFor(store, accountId, teamMatch[1])
      const action = teamMatch[2]
      if (!action && req.method === 'GET') return sendJson(res, 200, { team: teamView(store, team) })
      if (action === 'tasks' && req.method === 'POST') {
        const body = await readJson(req)
        const text = String(body.text || '').trim()
        const stage = stages.has(body.stage) ? body.stage : 'todo'
        if (!text || text.length > 240) fail('任务须为 1–240 字。')
        const result = store.run('INSERT INTO team_task(team,text,stage,creator,created,updated) VALUES (?,?,?,?,?,?)', team.id, text, stage, accountId, nowSeconds(), nowSeconds())
        return sendJson(res, 201, { task: store.get('SELECT * FROM team_task WHERE id=?', Number(result.lastInsertRowid)) })
      }
      if (action === 'messages' && req.method === 'POST') {
        const body = await readJson(req)
        const text = String(body.body || '').trim()
        if (!text || text.length > 4000) fail('消息须为 1–4000 字。')
        const result = store.run('INSERT INTO team_message(team,account,body,created) VALUES (?,?,?,?)', team.id, accountId, text, nowSeconds())
        return sendJson(res, 201, { message: { ...store.get('SELECT * FROM team_message WHERE id=?', Number(result.lastInsertRowid)), author: accountName(store, accountId) } })
      }
      if (action === 'files' && req.method === 'POST') {
        const body = await readJson(req, 14 * 1024 * 1024)
        const name = safeFilename(body.name, '团队文件')
        const bytes = Buffer.from(String(body.base64 || ''), 'base64')
        if (!bytes.length || bytes.length > 10 * 1024 * 1024) fail('文件不能为空或超过 10 MiB。')
        const version = (store.get('SELECT MAX(version) AS version FROM team_file WHERE team=? AND name=?', team.id, name)?.version || 0) + 1
        store.transaction(() => {
          if (body.final === true) store.run('UPDATE team_file SET final=0 WHERE team=? AND name=?', team.id, name)
          store.run('INSERT INTO team_file(team,name,mime,body,sha256,author,origin,version,final,created) VALUES (?,?,?,?,?,?,?,?,?,?)', team.id, name, String(body.mime || 'application/octet-stream').slice(0, 160), bytes, createHash('sha256').update(bytes).digest('hex'), accountId, 'upload', version, body.final === true ? 1 : 0, nowSeconds())
        })
        return sendJson(res, 201, { file: store.get('SELECT id,name,mime,sha256,author,origin,version,final,created,length(body) AS size FROM team_file WHERE team=? AND name=? AND version=?', team.id, name, version) })
      }
      if (action === 'export' && req.method === 'GET') {
        const files = store.all('SELECT * FROM team_file WHERE team=? AND final=1 ORDER BY name', team.id)
        const body = zip(files.map((file) => ({ name: file.name, body: file.body })))
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': body.length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${team.title}-最终成果.zip`)}` })
        return res.end(body)
      }
      if (action === 'agents') { await this.agents(req, res, url, { store, accountId, team, readJson, sendJson }); return true }
    }

    const agentMatch = path.match(/^\/api\/fieldwork\/agents\/([A-Za-z0-9_-]+)\/(apply|archive)$/)
    if (agentMatch && req.method === 'POST') {
      const body = await readJson(req)
      const run = store.get('SELECT * FROM agent_run WHERE id=?', agentMatch[1])
      if (!run) fail('Agent 运行不存在。', 404)
      teamFor(store, accountId, run.team)
      if (!['ready', 'applied'].includes(run.status)) fail('这个运行尚未准备好。', 409)
      if (agentMatch[2] === 'apply') {
        const suggestions = JSON.parse(run.suggestions || '[]')
        const suggestion = suggestions.find((item) => item.id === body.suggestionId)
        if (!suggestion) fail('建议不存在。', 404)
        if (suggestion.status === 'applied') fail('这条建议已经采纳。', 409)
        store.transaction(() => {
          store.run('INSERT INTO team_task(team,text,stage,creator,created,updated) VALUES (?,?,?,?,?,?)', run.team, suggestion.text, 'todo', accountId, nowSeconds(), nowSeconds())
          suggestion.status = 'applied'
          store.run("UPDATE agent_run SET status='applied',suggestions=?,applied_by=? WHERE id=?", JSON.stringify(suggestions), accountId, run.id)
        })
        return sendJson(res, 200, { ok: true })
      }
      if (run.archive_file) return sendJson(res, 200, { fileId: run.archive_file })
      const name = safeFilename(`项目Agent-${run.id}.md`)
      const content = `# ${run.prompt}\n\n${run.result}\n`
      const bodyBytes = Buffer.from(content, 'utf8')
      const version = (store.get('SELECT MAX(version) AS value FROM team_file WHERE team=? AND name=?', run.team, name)?.value || 0) + 1
      store.transaction(() => {
        store.run('UPDATE team_file SET final=0 WHERE team=? AND name=?', run.team, name)
        const result = store.run('INSERT INTO team_file(team,name,mime,body,sha256,author,origin,version,final,created) VALUES (?,?,?,?,?,?,?,?,?,?)', run.team, name, 'text/markdown;charset=utf-8', bodyBytes, createHash('sha256').update(bodyBytes).digest('hex'), accountId, 'agent', version, 1, nowSeconds())
        store.run('UPDATE agent_run SET archive_file=? WHERE id=?', Number(result.lastInsertRowid), run.id)
      })
      return sendJson(res, 201, { fileId: run.archive_file })
    }

    const fileMatch = path.match(/^\/api\/fieldwork\/files\/(\d+)(\/final)?$/)
    if (fileMatch) {
      const file = store.get('SELECT * FROM team_file WHERE id=?', Number(fileMatch[1]))
      if (!file) fail('文件不存在。', 404)
      teamFor(store, accountId, file.team)
      if (fileMatch[2] && req.method === 'POST') {
        store.transaction(() => {
          store.run('UPDATE team_file SET final=0 WHERE team=? AND name=?', file.team, file.name)
          store.run('UPDATE team_file SET final=1 WHERE id=?', file.id)
        })
        return sendJson(res, 200, { ok: true })
      }
      if (req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': file.mime, 'Content-Length': Buffer.from(file.body).length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'Cache-Control': 'no-store' })
        return res.end(Buffer.from(file.body))
      }
    }

    if (path === '/api/fieldwork/proofs' && req.method === 'POST') {
      const body = await readJson(req, 6 * 1024 * 1024)
      const bytes = Buffer.from(String(body.base64 || ''), 'base64')
      if (!bytes.length || bytes.length > 4 * 1024 * 1024) fail('证明不能为空或超过 4 MiB。')
      const team = body.team ? store.get('SELECT * FROM team WHERE id=?', body.team) : null
      if (body.team && (!team || !member(store, accountId, team.id))) fail('团队不存在。', 404)
      const title = String(body.title || '').trim()
      if (!title || title.length > 120) fail('请填写作品或证明名称。')
      const result = store.run('INSERT INTO proof(account,event,team,title,contribution,name,mime,body,created) VALUES (?,?,?,?,?,?,?,?,?)', accountId, String(body.event || ''), team?.id || null, title, String(body.contribution || '').slice(0, 2000), safeFilename(body.name, '证明'), String(body.mime || 'application/octet-stream').slice(0, 160), bytes, nowSeconds())
      return sendJson(res, 201, { proof: { id: Number(result.lastInsertRowid), title, event: body.event || '', contribution: body.contribution || '', name: safeFilename(body.name, '证明') } })
    }
    const proofMatch = path.match(/^\/api\/fieldwork\/proofs\/(\d+)$/)
    if (proofMatch && req.method === 'GET') {
      const proof = store.get('SELECT * FROM proof WHERE id=? AND account=?', Number(proofMatch[1]), accountId)
      if (!proof) fail('证明不存在，或仅上传者可以下载。', 404)
      res.writeHead(200, { 'Content-Type': proof.mime, 'Content-Length': Buffer.from(proof.body).length, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(proof.name)}`, 'Cache-Control': 'no-store' })
      return res.end(Buffer.from(proof.body))
    }
    if (path === '/api/fieldwork/archive' && req.method === 'GET') {
      const teams = store.all('SELECT t.* FROM team t JOIN team_member m ON m.team=t.id WHERE m.account=? ORDER BY t.created DESC', accountId)
      const ids = teams.map((team) => team.id)
      const files = ids.length ? store.all(`SELECT f.*,t.event,t.title AS team_title FROM team_file f JOIN team t ON t.id=f.team WHERE f.team IN (${ids.map(() => '?').join(',')}) AND f.final=1 ORDER BY f.created DESC`, ...ids) : []
      const proofs = store.all('SELECT id,event,team,title,contribution,name,mime,created FROM proof WHERE account=? ORDER BY created DESC', accountId)
      return sendJson(res, 200, { teams, files: files.map(({ body, ...file }) => ({ ...file, size: Buffer.from(body).length })), proofs })
    }
    return false
  }

  async agents(req, res, url, { store, accountId, team, readJson, sendJson }) {
    if (req.method === 'GET') {
      const threads = store.all('SELECT * FROM agent_thread WHERE team=? ORDER BY created', team.id)
      const runs = store.all('SELECT * FROM agent_run WHERE team=? ORDER BY created DESC LIMIT 100', team.id).map((run) => ({ ...run, suggestions: JSON.parse(run.suggestions || '[]') }))
      return sendJson(res, 200, { threads, runs })
    }
    if (req.method !== 'POST') return false
    const body = await readJson(req)
    if (url.pathname.endsWith('/threads')) {
      const title = String(body.title || '新对话').trim().slice(0, 80) || '新对话'
      const id = `thread-${crypto.randomUUID()}`
      store.run('INSERT INTO agent_thread(id,team,account,title,created) VALUES (?,?,?,?,?)', id, team.id, accountId, title, nowSeconds())
      return sendJson(res, 201, { thread: store.get('SELECT * FROM agent_thread WHERE id=?', id) })
    }
    const prompt = String(body.prompt || '').trim()
    const intent = intents.has(body.intent) ? body.intent : 'ask'
    const token = String(body.token || '')
    if (!prompt || prompt.length > 8000 || !token || token.length > 120) fail('请提供有效问题和请求 token。')
    const existing = store.get('SELECT * FROM agent_run WHERE team=? AND account=? AND token=?', team.id, accountId, token)
    if (existing) return sendJson(res, 200, { run: { ...existing, suggestions: JSON.parse(existing.suggestions || '[]') } })
    const active = store.get("SELECT id FROM agent_run WHERE thread=? AND status IN ('queued','running')", String(body.thread || ''))
    if (active) fail('这个线程已有任务正在执行。', 409)
    const queued = store.get("SELECT COUNT(*) AS count FROM agent_run WHERE status IN ('queued','running')").count
    if (queued >= 32) fail('项目 Agent 队列已满，请稍后重试。', 429)
    let threadId = String(body.thread || '')
    let thread = store.get('SELECT * FROM agent_thread WHERE id=? AND team=?', threadId, team.id)
    if (!thread) {
      threadId = `thread-${crypto.randomUUID()}`
      store.run('INSERT INTO agent_thread(id,team,account,title,created) VALUES (?,?,?,?,?)', threadId, team.id, accountId, prompt.slice(0, 40), nowSeconds())
      thread = store.get('SELECT * FROM agent_thread WHERE id=?', threadId)
    }
    const input = body.fileId ? store.get('SELECT * FROM team_file WHERE id=? AND team=?', Number(body.fileId), team.id) : null
    if (body.fileId && !input) fail('输入文件不存在，或不属于当前房间。', 404)
    const id = `agent-${crypto.randomUUID()}`
    store.run(`INSERT INTO agent_run(id,team,thread,account,token,prompt,intent,input_file,status,created) VALUES (?,?,?,?,?,?,?,?,'queued',?)`, id, team.id, threadId, accountId, token, prompt, intent, input?.id || null, nowSeconds())
    this.enqueue(id)
    return sendJson(res, 202, { run: store.get('SELECT * FROM agent_run WHERE id=?', id), thread })
  }
}
