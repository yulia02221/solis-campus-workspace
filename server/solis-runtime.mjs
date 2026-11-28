import { createHash } from 'node:crypto'
import { createDocx, createXlsx, parseCsv, safeFilename, summarizeCsv } from './solis-documents.mjs'
import { nowSeconds } from './solis-store.mjs'
import { SOLIS_TOOL_DEFINITIONS, executeSolisTool, missingDeliveries } from './solis-tools.mjs'
import { correctDeadlineReply, validateDeadlineContent } from './solis-official.mjs'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function normalizeEndpoint(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('模型地址只支持 HTTP(S)。')
  if (url.username || url.password || url.search || url.hash) throw new Error('模型地址不能包含账号、密码、查询参数或片段。')
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('远程模型地址必须使用 HTTPS。')
  return url.toString().replace(/\/$/, '')
}

export class SolisRuntime {
  constructor(store, { catalog = [], modelKeys = new Map() } = {}) {
    this.store = store
    this.catalog = catalog
    this.modelKeys = modelKeys
    this.active = new Set()
    this.controllers = new Map()
    this.closed = false
  }

  close() {
    this.closed = true
    for (const controller of this.controllers.values()) controller.abort()
    this.active.clear()
    this.controllers.clear()
  }

  start(runId) {
    if (this.closed || this.active.has(runId)) return
    this.active.add(runId)
    this.controllers.set(runId, new AbortController())
    setImmediate(() => { void this.execute(runId).finally(() => { this.active.delete(runId); this.controllers.delete(runId) }) })
  }

  stop(runId) {
    const run = this.store.get('SELECT status FROM run WHERE id=?', runId)
    if (!run || !['running', 'stopping'].includes(run.status)) return run?.status
    this.fail(runId, '已停止执行', 'cancelled')
    this.controllers.get(runId)?.abort()
    return 'cancelled'
  }

  isRunning(runId) {
    const run = this.store.get('SELECT status FROM run WHERE id=?', runId)
    return run?.status === 'running'
  }

  step(runId, item, kind, label, state = 'active') {
    const timestamp = nowSeconds()
    this.store.run(`INSERT INTO run_step(run,item,kind,label,state,started,ended) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(run,item) DO UPDATE SET state=excluded.state, label=excluded.label, kind=excluded.kind, ended=CASE WHEN excluded.state='active' THEN NULL ELSE ? END`,
    runId, item, kind, label, state, timestamp, state === 'active' ? null : timestamp, timestamp)
  }

  fail(runId, message, status = 'failed') {
    this.store.transaction(() => {
      const run = this.store.get('SELECT status FROM run WHERE id=?', runId)
      if (!run || !['running', 'stopping'].includes(run.status)) return
      this.store.run("UPDATE run SET status=?,reply=COALESCE(NULLIF(reply,''),?),error=?,updated=?,finished=? WHERE id=?", status, message, message, nowSeconds(), nowSeconds(), runId)
    })
  }

  complete(runId, reply) {
    this.store.transaction(() => {
      const run = this.store.get('SELECT * FROM run WHERE id=?', runId)
      if (!run || run.status !== 'running') return
      this.store.run("UPDATE run SET status='completed',reply=?,error='',updated=?,finished=? WHERE id=?", reply, nowSeconds(), nowSeconds(), runId)
      this.store.run('INSERT OR IGNORE INTO message(id,owner,chat,role,content,run_id,created) VALUES (?,?,?,?,?,?,?)', `msg-${runId}-assistant`, run.owner, run.chat, 'assistant', reply, runId, nowSeconds())
      this.store.run('UPDATE chat SET updated=? WHERE id=?', nowSeconds(), run.chat)
    })
  }

  writeArtifact(runId, filename, content, body, mime) {
    validateDeadlineContent(this.store, runId, content)
    return this.store.transaction(() => {
      const run = this.store.get('SELECT * FROM run WHERE id=?', runId)
      if (!run || run.status !== 'running') throw new Error('任务已停止，拒绝写入产物。')
      const count = this.store.get('SELECT COUNT(*) AS count FROM artifact_version WHERE run=?', runId)?.count || 0
      if (count >= 12) throw new Error('本轮最多生成 12 个文件。')
      const name = safeFilename(filename)
      let artifact = this.store.get('SELECT * FROM artifact WHERE owner=? AND chat=? AND name=?', run.owner, run.chat, name)
      if (!artifact) {
        const result = this.store.run('INSERT INTO artifact(owner,chat,project_id,name,created) VALUES (?,?,?,?,?)', run.owner, run.chat, run.context?.projectId || '', name, nowSeconds())
        artifact = this.store.get('SELECT * FROM artifact WHERE id=?', Number(result.lastInsertRowid))
      }
      const bytes = Buffer.from(body ?? Buffer.from(content, 'utf8'))
      const digest = createHash('sha256').update(bytes).digest('hex')
      const duplicate = this.store.get('SELECT * FROM artifact_version WHERE artifact=? AND run=? AND body=?', artifact.id, runId, bytes)
      if (duplicate) return duplicate
      const version = this.store.run('INSERT INTO artifact_version(artifact,owner,chat,run,name,content,body,mime,previous,baseline,created) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        artifact.id, run.owner, run.chat, runId, name, content, bytes, mime, artifact.current_version, artifact.current_version ? 0 : 1, nowSeconds())
      const versionId = Number(version.lastInsertRowid)
      this.store.run('UPDATE artifact SET current_version=? WHERE id=?', versionId, artifact.id)
      return this.store.get('SELECT * FROM artifact_version WHERE id=?', versionId)
    })
  }

  addTask(runId, domain, title, options = {}) {
    return this.store.transaction(() => {
      const run = this.store.get('SELECT * FROM run WHERE id=?', runId)
      if (!run || run.status !== 'running') throw new Error('任务已停止，拒绝写入待办。')
      if (!['study', 'contest', 'career'].includes(domain)) throw new Error('待办领域只支持 study、contest 或 career。')
      const projectKey = options.projectKey ?? run.context?.projectId ?? ''
      const eventId = options.eventId ?? run.context?.eventId ?? ''
      const existing = this.store.get('SELECT * FROM task WHERE owner=? AND project_key=? AND event_id=? AND title=?', run.owner, projectKey, eventId, title)
      if (existing) return existing
      const result = this.store.run('INSERT INTO task(owner,chat,run,domain,title,project_key,event_id,due_at,remind_at,created) VALUES (?,?,?,?,?,?,?,?,?,?)',
        run.owner, run.chat, runId, domain, title, projectKey, eventId, options.dueAt || '', options.remindAt || '', nowSeconds())
      return this.store.get('SELECT * FROM task WHERE id=?', Number(result.lastInsertRowid))
    })
  }

  extractTasks(prompt) {
    const domains = { 学习: 'study', 竞赛: 'contest', 就业: 'career', 求职: 'career' }
    const tasks = []
    const pattern = /(?:把|将)([^，。；！？,;!?\n]{1,80}?)(?:加入|写入)(学习|竞赛|就业|求职)待办/g
    for (const match of prompt.matchAll(pattern)) tasks.push({ domain: domains[match[2]], title: match[1].replace(/^并/, '').replace(/^[“”"'「」『』\s]+|[“”"'「」『』\s]+$/g, '').trim() })
    return tasks
  }

  async compatibleReply(run, history) {
    const owner = this.store.get('SELECT model FROM owner WHERE owner=?', run.owner)
    const config = JSON.parse(owner?.model || '{}')
    if (config.provider !== 'compatible') return null
    if (!config.endpoint || !config.model) throw new Error('兼容模型尚未配置完整。请到“我的 → 模型设置”填写地址和模型 ID。')
    const endpoint = normalizeEndpoint(config.endpoint)
    const key = this.modelKeys.get(`${run.owner}:${endpoint}`)
    if (!key && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(endpoint).hostname)) throw new Error('远程模型密钥未配置，请重新填写。')
    const context = run.context || {}
    const profile = context.profile || {}
    const contextNotes = [
      `今天是北京时间 ${context.today || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())}。`,
      context.project ? `当前项目：${context.project}` : '',
      profile.name ? `用户称呼：${profile.name}` : '',
      profile.major ? `专业：${profile.major}` : '',
      profile.grade ? `年级：${profile.grade}` : '',
      profile.goal ? `当前目标：${profile.goal}` : '',
      Array.isArray(context.memories) && context.memories.length ? `用户明确要求记住的信息：\n${context.memories.join('\n')}` : '',
      Array.isArray(context.recentCompetitions) && context.recentCompetitions.length ? `最近浏览过的赛事（按时间从早到晚）：\n${context.recentCompetitions.map((item, index) => `${index + 1}. ${item.name}（ID ${item.id}）`).join('\n')}` : '',
      run.attachment ? `附件 ${run.attachment.name} 的内容摘录：\n${String(run.attachment.text || '').slice(0, 6000)}` : '',
    ].filter(Boolean).join('\n')
    const messages = [
      { role: 'system', content: `你是序光 SOLIS，用简洁中文帮助学生完成真实任务。先理解输入，再调用合适的工具；不得编造文件、报名、日期或来源。文件、待办、记忆和参赛计划必须通过工具取得真实回执。时效性问题只能依据已读取的原文；没有依据时明确说明。加入赛事计划不等于正式报名。${contextNotes ? `\n\n${contextNotes}` : ''}` },
      ...history.map((item) => ({ role: item.role, content: item.content.slice(0, 4000) })),
      { role: 'user', content: run.prompt },
    ]
    const completionUrl = endpoint.endsWith('/chat/completions') ? endpoint : `${endpoint}/chat/completions`
    const budgets = { 快速模式: 8, 标准模式: 16, 深入模式: 25 }
    const maxTurns = budgets[run.mode] || 16
    let toolCalls = 0
    let repairs = 0
    for (let turn = 0; turn < maxTurns; turn++) {
      if (this.closed) throw new Error('服务已关闭。')
      if (!this.isRunning(run.id)) throw new Error('已停止执行。')
      const response = await fetch(completionUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ model: config.model, messages, tools: SOLIS_TOOL_DEFINITIONS, tool_choice: 'auto', temperature: 0.3 }),
        signal: AbortSignal.any([this.controllers.get(run.id)?.signal || new AbortController().signal, AbortSignal.timeout(60_000)]),
        redirect: 'error',
      })
      if (!response.ok) {
        const message = response.status === 429 ? '模型服务限流，请稍后重试。' : response.status === 401 || response.status === 403 ? '模型鉴权失败，请检查 API 密钥。' : response.status === 404 ? '模型接口地址不存在，请检查基础地址。' : response.status === 400 ? '模型服务拒绝了工具调用请求，请确认接口兼容 Chat Completions。' : `模型服务返回 ${response.status}。`
        throw new Error(message)
      }
      const data = await response.json()
      const message = data.choices?.[0]?.message
      if (!message) throw new Error('模型没有返回有效消息。')
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
      if (calls.length) {
        if (toolCalls + calls.length > 40) throw new Error('本轮工具调用超过 40 次，已停止。')
        messages.push({ role: 'assistant', content: typeof message.content === 'string' ? message.content : null, tool_calls: calls })
        for (const call of calls) {
          toolCalls += 1
          const name = call.function?.name || ''
          const item = `tool-${toolCalls}-${name.replace(/[^a-z_]/gi, '') || 'unknown'}`
          this.step(run.id, item, 'tool', `调用 ${name || '未知工具'}`, 'active')
          let result
          try {
            const args = call.function?.arguments ? JSON.parse(call.function.arguments) : {}
            result = await executeSolisTool(this, run, name, args)
            this.step(run.id, item, 'tool', `完成 ${name}`, 'done')
          } catch (error) {
            result = { ok: false, error: error instanceof Error ? error.message : '工具执行失败。' }
            this.step(run.id, item, 'tool', `${name} 未完成`, 'error')
          }
          messages.push({ role: 'tool', tool_call_id: call.id, name, content: JSON.stringify(result).slice(0, 30000) })
        }
        continue
      }
      const reply = typeof message.content === 'string' ? message.content.trim() : ''
      if (!reply) throw new Error('模型没有返回可显示的内容。')
      const missing = missingDeliveries(this, run)
      if (missing.length) {
        if (repairs >= 1) throw new Error(`交付未完成：缺少${missing.join('、')}。请重新发送并让模型完成工具调用。`)
        repairs += 1
        this.step(run.id, `delivery-${repairs}`, 'validation', `补齐交付：${missing.join('、')}`, 'error')
        messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `交付检查未通过：缺少${missing.join('、')}。请实际调用相应工具，不要只声称已完成。` })
        continue
      }
      const corrected = correctDeadlineReply(this.store, run.id, reply)
      if (corrected.changes.length) this.step(run.id, 'official-date-correction', 'validation', `按官方事实纠正 ${corrected.changes.length} 处分组日期`, 'done')
      return corrected.reply
    }
    throw new Error('模型达到本轮请求预算，仍未完成可交付结果。')
  }

  recentCompetitionReply(run) {
    if (!/刚才|之前|最近|看过|浏览/.test(run.prompt)) return null
    const recent = run.context?.recentCompetitions || []
    if (!recent.length) return null
    const ordinals = { 一: 0, 二: 1, 三: 2, 四: 3, 五: 4, 第二: 1, 第三: 2 }
    const matched = run.prompt.match(/第([一二三四五])场/)
    const index = matched ? ordinals[matched[1]] : /最近一场|最后一场/.test(run.prompt) ? recent.length - 1 : recent.length - 1
    const viewed = recent[index]
    if (!viewed) return null
    const event = this.catalog.find((item) => item.id === viewed.id)
    return `你最近浏览的第 ${index + 1} 场赛事是 [${viewed.name}](${event?.officialUrl || ''})。这只是浏览记录；报名或提交日期请打开官方来源核对当届公告。`
  }

  projectMaterialReply(run) {
    if (!/读取|阅读|查看|告诉我|总结|概括/.test(run.prompt)) return null
    const projectId = run.context?.projectId || ''
    if (!projectId) return null
    const materials = this.store.all('SELECT * FROM project_material WHERE owner=? AND project=? ORDER BY id DESC', run.owner, projectId)
    const requested = run.prompt.match(/[\w\u4e00-\u9fff-]+\.(?:md|txt|csv|json)/i)?.[0]
    const material = materials.find((item) => run.prompt.includes(item.name)) || (!requested && materials.length === 1 ? materials[0] : null)
    if (!material) return null
    this.step(run.id, 'material', 'tool', `读取项目资料 ${material.name}`, 'done')
    return `已读取项目资料 [${material.name}](solis-file:${material.version})（版本 #${material.version}）。\n\n${material.content}`
  }

  competitionReply(prompt) {
    if (!/竞赛|比赛|黑客松|赛事/.test(prompt)) return null
    const terms = prompt.match(/[\u4e00-\u9fffA-Za-z0-9]{2,}/g)?.filter((term) => !/查询|搜索|查找|推荐|最近|最新|比赛|竞赛|赛事|有哪些|什么/.test(term)) || []
    const matches = this.catalog.filter((item) => terms.some((term) => `${item.title} ${item.shortTitle} ${item.category} ${item.tags?.join(' ') || ''}`.toLowerCase().includes(term.toLowerCase()))).slice(0, 5)
    const entries = matches.length ? matches : this.catalog.slice(0, 5)
    if (!entries.length) return null
    return [`根据当前公开目录，找到以下赛事：`, '', ...entries.map((item) => `- [${item.shortTitle}](${item.officialUrl}) · ${item.category}${item.registrationEnd ? ` · 报名截止 ${item.registrationEnd}` : ' · 报名时间待核实'}`), '', '日期以官方公告为准；打开链接后可继续核对当届信息。'].join('\n')
  }

  async execute(runId) {
    try {
      if (this.closed) return
      const run = this.store.get('SELECT * FROM run WHERE id=?', runId)
      if (!run || run.status !== 'running') return
      run.context = JSON.parse(run.context || '{}')
      this.step(runId, 'understand', 'plan', '理解本次请求')
      await wait(120)
      if (this.closed) return
      if (!this.isRunning(runId)) return this.fail(runId, '已停止执行', 'cancelled')
      this.step(runId, 'understand', 'plan', '理解本次请求', 'done')

      const attachment = run.attachment ? JSON.parse(run.attachment) : null
      let reply = ''
      if (attachment?.name?.toLowerCase().endsWith('.csv') || attachment?.name?.toLowerCase().endsWith('.txt')) {
        this.step(runId, 'csv', 'tool', `读取 ${attachment.name}`)
        const source = this.store.get('SELECT * FROM source WHERE owner=? AND chat=? AND kind=? AND locator=?', run.owner, run.chat, 'upload', attachment.name)
        if (source) this.store.run('INSERT OR IGNORE INTO source_read(run,source,created) VALUES (?,?,?)', runId, source.id, nowSeconds())
        const summary = summarizeCsv(attachment.text, run.context.valueColumn || '', run.context.groupColumn || '')
        this.step(runId, 'csv', 'tool', `读取 ${attachment.name}`, 'done')
        if (/excel|xlsx|表格|汇总|统计/i.test(run.prompt) || /待办/.test(run.prompt)) {
          this.step(runId, 'xlsx', 'tool', '生成 Excel 学习统计')
          const requested = run.prompt.match(/[\w\u4e00-\u9fff-]+\.xlsx/i)?.[0]
          const filename = safeFilename(requested || '学习统计.xlsx')
          const rows = parseCsv(attachment.text)
          const body = await createXlsx(rows, summary, summary.valueColumn)
          const content = [summary.groupColumn, '数量', '合计', '最小', '最大', '平均', ...Object.entries(summary.groups).map(([name, entry]) => [name, entry.count, entry.sum, entry.min, entry.max, entry.mean].join(','))].join('\n')
          const file = this.writeArtifact(runId, filename, content, body, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          this.step(runId, 'xlsx', 'tool', '生成 Excel 学习统计', 'done')
          reply += `已按“${summary.groupColumn}”汇总“${summary.valueColumn}”，并生成 [${filename}](solis-file:${file.id})。\n\n`
        }
        reply += ['| 分组 | 数量 | 合计 | 最小 | 最大 | 平均 |', '| --- | ---: | ---: | ---: | ---: | ---: |', ...Object.entries(summary.groups).map(([name, entry]) => `| ${name} | ${entry.count} | ${entry.sum} | ${entry.min} | ${entry.max} | ${entry.mean} |`)].join('\n')
      }

      if (!reply) reply = this.projectMaterialReply(run) || ''
      const extractedDocument = attachment && /\.(docx|pdf)$/i.test(attachment.name) ? attachment : null
      const documentGeneration = /生成|创建|撰写|整理成|转换|导出/.test(run.prompt)
      const requiresOfficialFacts = /(?:官方|分组).*(?:日期|截止)|(?:日期|截止).*(?:官方|分组)/.test(run.prompt)

      if (/markdown|\.md|文本文件/i.test(run.prompt) && !requiresOfficialFacts && (!attachment || (extractedDocument && documentGeneration)) && !reply) {
        this.step(runId, 'markdown', 'tool', '生成 Markdown 文件')
        const requested = run.prompt.match(/[\w\u4e00-\u9fff-]+\.md/i)?.[0]
        const filename = safeFilename(requested || '序光文稿.md')
        const quoted = run.prompt.match(/[“"]([^”"]+)[”"]\s*$/)?.[1]
        const afterColon = run.prompt.includes(':') || run.prompt.includes('：') ? run.prompt.split(/[:：]/).slice(1).join('：').trim() : ''
        const content = quoted || afterColon || extractedDocument?.text || run.prompt.replace(/请|把|将|生成|一份|markdown|\.md/gi, '')
        const file = this.writeArtifact(runId, filename, content, Buffer.from(content, 'utf8'), 'text/markdown;charset=utf-8')
        this.step(runId, 'markdown', 'tool', '生成 Markdown 文件', 'done')
        reply += `${reply ? '\n\n' : ''}已生成 [${filename}](solis-file:${file.id})。`
      }

      if (/word|docx|文档/i.test(run.prompt) && !requiresOfficialFacts && (!attachment || (extractedDocument && documentGeneration)) && !reply) {
        this.step(runId, 'docx', 'tool', '生成 Word 文档')
        const requested = run.prompt.match(/[\w\u4e00-\u9fff-]+\.docx/i)?.[0]
        const filename = safeFilename(requested || '序光文档.docx')
        const quoted = run.prompt.match(/[“"]([^”"]+)[”"]\s*$/)?.[1]
        const afterColon = run.prompt.includes(':') || run.prompt.includes('：') ? run.prompt.split(/[:：]/).slice(1).join('：').trim() : ''
        const paragraphs = (quoted || afterColon || extractedDocument?.text || run.prompt.replace(/请|把|将|整理成|生成|一份|可下载的|word|docx/gi, '')).split(/\n+/).filter(Boolean)
        const body = await createDocx(filename.replace(/\.docx$/i, ''), paragraphs)
        const file = this.writeArtifact(runId, filename, paragraphs.join('\n'), body, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
        this.step(runId, 'docx', 'tool', '生成 Word 文档', 'done')
        reply += `${reply ? '\n\n' : ''}已生成 [${filename}](solis-file:${file.id})，可下载并用 Word 打开。`
      }

      const tasks = this.extractTasks(run.prompt)
      if (tasks.length) {
        this.step(runId, 'tasks', 'tool', '写入执行待办')
        for (const task of tasks) this.addTask(runId, task.domain, task.title)
        this.step(runId, 'tasks', 'tool', '写入执行待办', 'done')
        reply += `${reply ? '\n\n' : ''}已加入 ${tasks.length} 条真实待办，可在对应空间查看并完成。`
      }

      const remember = run.prompt.match(/(?:请)?记住[:：]?\s*(.{1,240})/)?.[1]?.trim()
      if (remember) {
        const owner = this.store.get('SELECT memory_enabled FROM owner WHERE owner=?', run.owner)
        if (owner?.memory_enabled) {
          this.store.run('INSERT OR IGNORE INTO memory(owner,text,created) VALUES (?,?,?)', run.owner, remember, nowSeconds())
          reply += `${reply ? '\n\n' : ''}已记住：“${remember}”。`
        }
      }

      if (!reply && extractedDocument) {
        this.step(runId, 'document', 'tool', `读取 ${extractedDocument.name}`, 'done')
        reply = `已读取附件 ${extractedDocument.name}。\n\n${extractedDocument.text.slice(0, 12000)}`
      }

      if (!reply && !requiresOfficialFacts) reply = this.recentCompetitionReply(run) || this.competitionReply(run.prompt) || ''
      if (!reply) {
        this.step(runId, 'model', 'model', '连接已配置模型')
        const history = this.store.all(`SELECT m.role,m.content FROM message m LEFT JOIN run r ON r.id=m.run_id
          WHERE m.owner=? AND m.chat=? AND m.role IN ('user','assistant') AND (m.run_id IS NULL OR r.status='completed')
          ORDER BY m.created DESC,m.rowid DESC LIMIT 12`, run.owner, run.chat).reverse()
        reply = await this.compatibleReply(run, history) || ''
        this.step(runId, 'model', 'model', '连接已配置模型', 'done')
      }
      if (!reply) throw new Error('当前请求需要可生成答复的模型。请到“我的 → 模型设置”配置兼容接口；CSV、Excel、Word、待办与赛事查询已可离线执行。')
      this.complete(runId, reply)
    } catch (error) {
      if (this.closed) return
      const message = error instanceof Error ? error.message : '任务执行失败。'
      this.fail(runId, message, this.store.get('SELECT status FROM run WHERE id=?', runId)?.status === 'stopping' ? 'cancelled' : 'failed')
    }
  }
}
