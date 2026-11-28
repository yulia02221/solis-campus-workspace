import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import ExcelJS from 'exceljs'
import { Document, Packer, Paragraph, TextRun } from 'docx'
import { afterEach, describe, expect, it } from 'vitest'
import { createSolisMiddleware } from '../solis.mjs'
import { extractAttachment } from '../solis-attachments.mjs'

const csv = '课程,分钟\n概率论,35\n线代,40\n概率论,25\n'
let server: Server | undefined
let modelServer: Server | undefined
let dataDir = ''
let closeApp: (() => void) | undefined

interface ModelRequest {
  messages: Array<{ role: string; content: string | null; tool_call_id?: string }>
  tools?: unknown[]
}

async function start(catalog: unknown[] = []) {
  dataDir = mkdtempSync(join(tmpdir(), 'solis-test-'))
  const middleware = createSolisMiddleware({ dataDir, catalog }) as ReturnType<typeof createSolisMiddleware> & { close: () => void }
  server = createServer((req, res) => {
    void middleware(req, res, () => { res.writeHead(404); res.end() })
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('无法启动测试服务')
  closeApp = () => middleware.close()
  return { base: `http://127.0.0.1:${address.port}`, close: () => { middleware.close(); closeApp = undefined; server!.close() } }
}

function request(base: string, path: string, options: RequestInit = {}) {
  const origin = new URL(base).origin
  return fetch(`${base}${path}`, {
    ...options,
    headers: { ...(options.method && options.method !== 'GET' ? { Origin: origin, 'X-Solis-Request': '1' } : {}), ...options.headers },
  })
}

function responseCookie(response: Response, name: string) {
  return (response.headers.get('set-cookie') || '').split(',').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.split(';')[0] || ''
}

async function startModelServer(handler: (body: ModelRequest, index: number) => unknown) {
  const requests: ModelRequest[] = []
  modelServer = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ModelRequest
    requests.push(body)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(await handler(body, requests.length)))
  })
  await new Promise<void>((resolve) => modelServer!.listen(0, '127.0.0.1', resolve))
  const address = modelServer.address()
  if (!address || typeof address === 'string') throw new Error('无法启动模型测试服务')
  return { base: `http://127.0.0.1:${address.port}`, requests }
}

async function waitForRun(base: string, id: string, cookie: string) {
  for (let i = 0; i < 60; i++) {
    const response = await request(base, `/api/runs/${id}`, { headers: { Cookie: cookie } })
    const run = await response.json()
    if (!['running', 'stopping'].includes(run.status)) return run
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('运行未在测试期限内结束')
}

afterEach(async () => {
  closeApp?.()
  closeApp = undefined
  if (modelServer) await new Promise<void>((resolve) => modelServer!.close(() => resolve()))
  modelServer = undefined
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()))
  server = undefined
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
})

describe('序光 CSV 到真实 Excel 与学习待办', () => {
  it('精确汇总、生成可读取 XLSX，并写入可核验待办', async () => {
    const app = await start()
    const created = await request(app.base, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        id: 'run-csv-1',
        chat: 'chat-csv-1',
        prompt: '请把附件中的三行课程时长按课程汇总，生成可下载的 Excel 表格，并把“订正线代错题”加入学习待办。',
        attachment: { name: '学习时长.csv', text: csv },
        context: { groupColumn: '课程', valueColumn: '分钟', projectId: '线性代数', project: '线性代数' },
      }),
    })
    expect(created.status).toBe(202)
    const cookie = created.headers.get('set-cookie')?.split(';')[0] || ''
    expect(cookie).toContain('solis_local=')
    const run = await waitForRun(app.base, 'run-csv-1', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.files).toHaveLength(1)
    expect(run.files[0].name).toBe('学习统计.xlsx')
    expect(run.tasks).toEqual([expect.objectContaining({ title: '订正线代错题', domain: 'study' })])

    const fileResponse = await request(app.base, `/api/files/${run.files[0].id}?download=1`, { headers: { Cookie: cookie } })
    expect(fileResponse.headers.get('content-type')).toContain('spreadsheetml')
    const bytes = Buffer.from(await fileResponse.arrayBuffer())
    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes)
    const sheet = workbook.getWorksheet('汇总')
    expect(sheet?.name).toBe('汇总')
    const rows = sheet?.getSheetValues() as unknown[][]
    expect(JSON.stringify(rows)).toContain('概率论')
    expect(JSON.stringify(rows)).toContain('60')
    expect(JSON.stringify(rows)).toContain('线代')
    expect(JSON.stringify(rows)).toContain('40')

    const taskResponse = await request(app.base, '/api/tasks/study', { headers: { Cookie: cookie } })
    expect((await taskResponse.json()).tasks[0].title).toBe('订正线代错题')
    const panel = await request(app.base, '/api/chats/chat-csv-1/panel', { headers: { Cookie: cookie } })
    expect((await panel.json()).messages).toHaveLength(2)

    const other = await request(app.base, '/api/chats/chat-csv-1/panel')
    expect(other.status).toBe(404)
    app.close()
  })

  it('只返回已到期提醒，并在关闭后停止提醒', async () => {
    const app = await start()
    const created = await request(app.base, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({ id: 'run-reminder', chat: 'chat-reminder', prompt: '把“检查实验报告”加入学习待办' }),
    })
    const cookie = created.headers.get('set-cookie')?.split(';')[0] || ''
    const run = await waitForRun(app.base, 'run-reminder', cookie)
    expect(run.status, run.error).toBe('completed')
    const task = run.tasks[0]
    const db = new DatabaseSync(join(dataDir, 'studio.sqlite3'))
    db.prepare('UPDATE task SET remind_at=?,due_at=? WHERE id=?').run('2020-01-01T08:00:00.000Z', '2020-01-01T08:30:00.000Z', task.id)
    db.close()

    const reminders = await request(app.base, '/api/reminders', { headers: { Cookie: cookie } })
    expect(reminders.status).toBe(200)
    const payload = await reminders.json()
    expect(payload.reminders).toEqual([expect.objectContaining({ id: task.id, title: '检查实验报告' })])

    const calendar = await request(app.base, `/api/tasks/${task.id}/calendar`, { headers: { Cookie: cookie } })
    expect(await calendar.text()).toContain('TRIGGER:-PT30M')

    const dismissed = await request(app.base, `/api/reminders/${task.id}/dismiss`, { method: 'POST', headers: { Cookie: cookie } })
    expect(dismissed.status).toBe(200)
    expect((await (await request(app.base, '/api/reminders', { headers: { Cookie: cookie } })).json()).reminders).toEqual([])

    const future = new DatabaseSync(join(dataDir, 'studio.sqlite3'))
    future.prepare('UPDATE task SET dismissed=0,remind_at=? WHERE id=?').run('2999-01-01T00:00:00.000Z', task.id)
    future.close()
    expect((await (await request(app.base, '/api/reminders', { headers: { Cookie: cookie } })).json()).reminders).toEqual([])
    app.close()
  })

  it('按真实浏览顺序回答最近看过的第二场赛事', async () => {
    const catalog = [
      { id: 'event-first', shortTitle: '第一场赛事', title: '第一场赛事', category: '科技', level: '校级', officialUrl: 'https://example.com/first' },
      { id: 'event-second', shortTitle: '第二场赛事', title: '第二场赛事', category: '商业', level: '省级', officialUrl: 'https://example.com/second' },
    ]
    const app = await start(catalog)
    const agent = await request(app.base, '/api/agent')
    const cookie = agent.headers.get('set-cookie')?.split(';')[0] || ''
    for (const event of ['event-first', 'event-second']) {
      expect((await request(app.base, '/api/competition/view', { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ event }) })).status).toBe(200)
    }
    const created = await request(app.base, '/api/runs', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-recent-event', chat: 'chat-recent-event', prompt: '我刚才看的第二场是什么？' }),
    })
    expect(created.status).toBe(202)
    const run = await waitForRun(app.base, 'run-recent-event', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.reply).toContain('第二场赛事')
    expect(run.reply).toContain('https://example.com/second')
    app.close()
  })

  it('兼容模型通过真实工具循环写入文件并回读交付', async () => {
    const model = await startModelServer((_body, index) => index === 1 ? {
      choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-write', type: 'function', function: { name: 'write_artifact', arguments: JSON.stringify({ filename: '模型产物.txt', content: '工具写入的真实内容' }) } }] } }],
    } : { choices: [{ message: { role: 'assistant', content: '已通过工具生成 模型产物.txt。' } }] })
    const app = await start()
    const agent = await request(app.base, '/api/agent')
    const cookie = agent.headers.get('set-cookie')?.split(';')[0] || ''
    const configured = await request(app.base, '/api/model', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ provider: 'compatible', endpoint: model.base, model: 'test-tool-model' }),
    })
    expect(configured.status).toBe(200)
    const created = await request(app.base, '/api/runs', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-model-tools', chat: 'chat-model-tools', prompt: '请使用工具创建 模型产物.txt，内容为 工具写入的真实内容' }),
    })
    expect(created.status).toBe(202)
    const run = await waitForRun(app.base, 'run-model-tools', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.files).toEqual([expect.objectContaining({ name: '模型产物.txt' })])
    expect(model.requests[0].tools).toHaveLength(12)
    expect(model.requests[1].messages.some((message) => message.role === 'tool' && message.content?.includes('模型产物.txt'))).toBe(true)
    const file = await request(app.base, `/api/files/${run.files[0].id}?download=1`, { headers: { Cookie: cookie } })
    expect(await file.text()).toBe('工具写入的真实内容')
    app.close()
  })

  it('官方分组日期在真实模型循环中拒绝对调写入并纠正最终答复', async () => {
    const notice = '2026年全国大学生分组日期验收大赛报名通知\n本科组：报名截止时间为2026年10月31日18:00。\n研究生组：报名截止时间为2026年11月15日18:00。'
    const catalog = [{
      id: 'official-grouped-model',
      shortTitle: '分组日期验收大赛',
      title: '2026年全国大学生分组日期验收大赛',
      category: '综合竞赛',
      level: '国家级',
      officialUrl: 'https://example.edu.cn/notices/2026-grouped.htm',
      officialRegistration: { edition: '2026年', url: 'https://example.edu.cn/notices/2026-grouped.htm', body: notice },
    }]
    const wrong = '本科组：报名截止 2026年11月15日18:00。\n研究生组：报名截止 2026年10月31日18:00。'
    const correct = '本科组：报名截止 2026年10月31日18:00。\n研究生组：报名截止 2026年11月15日18:00。'
    const model = await startModelServer((_body, index) => {
      if (index === 1) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-search', type: 'function', function: { name: 'search_competitions', arguments: JSON.stringify({ query: '分组日期验收大赛' }) } }] } }] }
      if (index === 2) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-wrong', type: 'function', function: { name: 'write_artifact', arguments: JSON.stringify({ filename: '官方日期.docx', content: wrong }) } }] } }] }
      if (index === 3) return { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-correct', type: 'function', function: { name: 'write_artifact', arguments: JSON.stringify({ filename: '官方日期.docx', content: correct }) } }] } }] }
      return { choices: [{ message: { role: 'assistant', content: '本科组：2026年11月15日；研究生组：2026年10月31日。' } }] }
    })
    const app = await start(catalog)
    const agent = await request(app.base, '/api/agent')
    const cookie = agent.headers.get('set-cookie')?.split(';')[0] || ''
    await request(app.base, '/api/model', { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ provider: 'compatible', endpoint: model.base, model: 'test-official-dates' }) })
    const created = await request(app.base, '/api/runs', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-official-dates', chat: 'chat-official-dates', prompt: '请查询官方分组报名日期并生成 官方日期.docx，本科和研究生日期必须分别准确。' }),
    })
    expect(created.status).toBe(202)
    const run = await waitForRun(app.base, 'run-official-dates', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.files).toEqual([expect.objectContaining({ name: '官方日期.docx' })])
    expect(model.requests).toHaveLength(4)
    expect(model.requests[2].messages.some((message) => message.role === 'tool' && message.content?.includes('官方日期冲突'))).toBe(true)
    expect(model.requests[3].messages.some((message) => message.role === 'tool' && message.content?.includes('官方日期.docx'))).toBe(true)
    expect(run.reply).toBe('本科组：2026年10月31日18:00；研究生组：2026年11月15日18:00。')
    const db = new DatabaseSync(join(dataDir, 'studio.sqlite3'))
    expect(db.prepare('SELECT count(*) AS count FROM deadline_fact WHERE run=?').get('run-official-dates')?.count).toBe(2)
    expect(db.prepare('SELECT count(*) AS count FROM source_read WHERE run=?').get('run-official-dates')?.count).toBe(1)
    db.close()
    const response = await request(app.base, `/api/files/${run.files[0].id}?download=1`, { headers: { Cookie: cookie } })
    const bytes = Buffer.from(await response.arrayBuffer())
    expect(bytes.subarray(0, 2).toString()).toBe('PK')
    const document = await extractAttachment({ name: '官方日期.docx', base64: bytes.toString('base64') })
    expect(document.text).toContain('本科组：报名截止 2026年10月31日18:00。')
    expect(document.text).toContain('研究生组：报名截止 2026年11月15日18:00。')
    app.close()
  })

  it('模型只声称完成但没有工具交付时明确失败', async () => {
    const model = await startModelServer(() => ({ choices: [{ message: { role: 'assistant', content: '已经生成文件。' } }] }))
    const app = await start()
    const agent = await request(app.base, '/api/agent')
    const cookie = agent.headers.get('set-cookie')?.split(';')[0] || ''
    await request(app.base, '/api/model', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ provider: 'compatible', endpoint: model.base, model: 'test-missing-delivery' }),
    })
    const created = await request(app.base, '/api/runs', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-missing-delivery', chat: 'chat-missing-delivery', prompt: '请生成 缺失交付.txt：必须有真实文件' }),
    })
    expect(created.status).toBe(202)
    const run = await waitForRun(app.base, 'run-missing-delivery', cookie)
    expect(run.status).toBe('failed')
    expect(run.error).toContain('缺少可下载文件')
    expect(run.files).toEqual([])
    expect(model.requests).toHaveLength(2)
    app.close()
  })

  it('仅上传附件时生成明确消息并完成读取', async () => {
    const app = await start()
    const created = await request(app.base, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({ id: 'run-attachment-only', chat: 'chat-attachment-only', attachment: { name: '课程.csv', text: csv } }),
    })
    expect(created.status).toBe(202)
    const cookie = created.headers.get('set-cookie')?.split(';')[0] || ''
    const run = await waitForRun(app.base, 'run-attachment-only', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.prompt).toBe('请处理附件 课程.csv')
    const panel = await request(app.base, '/api/chats/chat-attachment-only/panel', { headers: { Cookie: cookie } })
    expect((await panel.json()).messages[0].content).toBe('请处理附件 课程.csv')
    app.close()
  })

  it('DOCX 经提取接口进入运行，附件-only 请求只读取不重建', async () => {
    const app = await start()
    const buffer = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun('DOCX 附件真实正文')] })] }] }))
    const extracted = await request(app.base, '/api/attachment', {
      method: 'POST', body: JSON.stringify({ name: '验收.docx', base64: buffer.toString('base64') }),
    })
    expect(extracted.status).toBe(200)
    const cookie = extracted.headers.get('set-cookie')?.split(';')[0] || ''
    const attachment = (await extracted.json()).attachment
    expect(attachment.text).toContain('DOCX 附件真实正文')
    const created = await request(app.base, '/api/runs', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-docx-attachment', chat: 'chat-docx-attachment', attachment: { name: attachment.name, text: attachment.text } }),
    })
    expect(created.status).toBe(202)
    const run = await waitForRun(app.base, 'run-docx-attachment', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.reply).toContain('DOCX 附件真实正文')
    expect(run.files).toEqual([])
    app.close()
  })

  it('新聊天可读取项目资料中的指定历史版本，不误生成同名文件', async () => {
    const app = await start()
    const first = await request(app.base, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({ id: 'run-material-source', chat: 'chat-material-source', prompt: '生成 版本验收.md：第一版：项目背景与目标。' }),
    })
    const cookie = first.headers.get('set-cookie')?.split(';')[0] || ''
    const source = await waitForRun(app.base, 'run-material-source', cookie)
    expect(source.status, source.error).toBe('completed')
    const project = await request(app.base, '/api/projects', { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ name: '版本验收项目' }) })
    const projectId = (await project.json()).project.id
    const material = await request(app.base, `/api/projects/${projectId}/materials`, {
      method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ id: source.files[0].id }),
    })
    expect(material.status).toBe(201)
    const created = await request(app.base, '/api/runs', {
      method: 'POST', headers: { Cookie: cookie },
      body: JSON.stringify({
        id: 'run-material-read', chat: 'chat-material-read',
        prompt: '读取项目资料里的版本验收.md，告诉我首版写了什么。',
        context: { projectId, project: '版本验收项目' },
      }),
    })
    expect(created.status).toBe(202)
    const run = await waitForRun(app.base, 'run-material-read', cookie)
    expect(run.status, run.error).toBe('completed')
    expect(run.reply).toContain('第一版：项目背景与目标。')
    expect(run.reply).toContain(`版本 #${source.files[0].id}`)
    expect(run.files).toEqual([])
    expect(run.steps).toEqual(expect.arrayContaining([expect.objectContaining({ item: 'material', state: 'done' })]))
    app.close()
  })

  it('停止运行后保持取消状态，不继续写入产物或待办', async () => {
    const app = await start()
    const created = await request(app.base, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({
        id: 'run-stop', chat: 'chat-stop',
        prompt: '生成 停止测试.md：不应保存，并把“不应创建”加入学习待办',
        attachment: { name: '停止测试.csv', text: csv },
      }),
    })
    const cookie = created.headers.get('set-cookie')?.split(';')[0] || ''
    const stopped = await request(app.base, '/api/runs/run-stop/stop', { method: 'POST', headers: { Cookie: cookie } })
    expect(stopped.status).toBe(200)
    expect((await stopped.json()).status).toBe('cancelled')
    const run = await waitForRun(app.base, 'run-stop', cookie)
    expect(run.status).toBe('cancelled')
    expect(run.files).toEqual([])
    expect(run.tasks).toEqual([])
    const tasks = await request(app.base, '/api/tasks/study', { headers: { Cookie: cookie } })
    expect((await tasks.json()).tasks).toEqual([])
    app.close()
  })

  it('竞野账号跨浏览器共享收藏和计划，但不迁移序光数据', async () => {
    const app = await start([{ id: 'event-shared', shortTitle: '共享赛事', title: '共享赛事测试', category: '科技', level: '校级', officialUrl: 'https://example.com/event', officialRegistration: {} }])
    const registered = await request(app.base, '/api/fieldwork/register', {
      method: 'POST', body: JSON.stringify({ name: '竞野测试者', password: 'test-password-123' }),
    })
    expect(registered.status).toBe(201)
    const account = (await registered.json()).account
    const ownerA = responseCookie(registered, 'solis_local')
    const sessionA = responseCookie(registered, 'fieldwork_session')
    const cookiesA = `${ownerA}; ${sessionA}`
    expect((await request(app.base, '/api/competition/action', {
      method: 'POST', headers: { Cookie: cookiesA },
      body: JSON.stringify({ event: 'event-shared', action: 'bookmark', value: true }),
    })).status).toBe(200)
    const joinedA = await request(app.base, '/api/competition/action', {
      method: 'POST', headers: { Cookie: cookiesA },
      body: JSON.stringify({ event: 'event-shared', action: 'join', value: { date: '2026-12-01', time: '09:00', label: '初次准备' } }),
    })
    expect(joinedA.status, await joinedA.clone().text()).toBe(200)

    const chatB = await request(app.base, '/api/chats', {
      method: 'POST', body: JSON.stringify({ id: 'chat-before-fieldwork-login', title: '登录前已有聊天' }),
    })
    const ownerB = responseCookie(chatB, 'solis_local')
    const loggedIn = await request(app.base, '/api/fieldwork/login', {
      method: 'POST', headers: { Cookie: ownerB }, body: JSON.stringify({ name: '竞野测试者', password: 'test-password-123' }),
    })
    expect(loggedIn.status).toBe(200)
    const sessionB = responseCookie(loggedIn, 'fieldwork_session')
    const cookiesB = `${ownerB}; ${sessionB}`
    const competitionB = await request(app.base, '/api/competition', { headers: { Cookie: cookiesB } })
    const shared = await competitionB.json()
    expect(shared.account.owner).toBe(account.owner)
    expect(shared.saved).toContain('event-shared')
    expect(shared.planned).toEqual([expect.objectContaining({ event: 'event-shared', label: '初次准备' })])

    const workspaceB = await request(app.base, '/api/workspace', { headers: { Cookie: ownerB } })
    expect((await workspaceB.json()).chats).toEqual([expect.objectContaining({ id: 'chat-before-fieldwork-login' })])
    const competitionA = await request(app.base, '/api/competition', { headers: { Cookie: cookiesA } })
    expect((await competitionA.json()).saved).toContain('event-shared')

    expect((await request(app.base, '/api/competition/action', {
      method: 'POST', headers: { Cookie: cookiesB },
      body: JSON.stringify({ event: 'event-shared', action: 'join', value: { date: '2026-12-02', time: '10:00', label: '调整准备' } }),
    })).status).toBe(200)
    const tasksB = await request(app.base, '/api/tasks/contest', { headers: { Cookie: ownerB } })
    expect((await tasksB.json()).tasks).toEqual([expect.objectContaining({ title: '共享赛事 · 调整准备', event_id: 'event-shared' })])
    app.close()
  })

  it('团队末席事务、共享版本、Agent 采纳与个人证明隔离', async () => {
    const app = await start([{ id: 'event-team', shortTitle: '团队赛事', title: '团队赛事测试', category: '科技', level: '校级', officialUrl: 'https://example.com/team', officialRegistration: {} }])
    const register = async (name: string) => {
      const response = await request(app.base, '/api/fieldwork/register', { method: 'POST', body: JSON.stringify({ name, password: 'test-password-123' }) })
      expect(response.status, await response.clone().text()).toBe(201)
      const cookie = `${responseCookie(response, 'solis_local')}; ${responseCookie(response, 'fieldwork_session')}`
      expect((await request(app.base, '/api/competition/action', { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ event: 'event-team', action: 'join', value: { date: '2026-12-10', time: '09:00', label: '组队' } }) })).status).toBe(200)
      return cookie
    }
    const a = await register('团队甲')
    const b = await register('团队乙')
    const c = await register('团队丙')
    const created = await request(app.base, '/api/fieldwork/teams', { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ event: 'event-team', title: '测试队伍', capacity: 2 }) })
    expect(created.status, await created.clone().text()).toBe(201)
    const team = (await created.json()).team
    for (const cookie of [b, c]) expect((await request(app.base, '/api/fieldwork/seekers', { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ event: 'event-team', title: '寻找队友' }) })).status).toBe(201)
    const stateA = await (await request(app.base, '/api/fieldwork/state', { headers: { Cookie: a } })).json()
    const invitations: string[] = []
    for (const seeker of stateA.seekers) {
      const response = await request(app.base, '/api/fieldwork/invitations', { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ team: team.id, invitee: seeker.owner }) })
      expect(response.status).toBe(201)
      invitations.push((await response.json()).invitation.id)
    }
    const [acceptedB, acceptedC] = await Promise.all(invitations.map((id, index) => request(app.base, `/api/fieldwork/invitations/${id}/respond`, { method: 'POST', headers: { Cookie: index === 0 ? b : c }, body: JSON.stringify({ accept: true }) })))
    expect([acceptedB.status, acceptedC.status].sort()).toEqual([200, 409])
    const winner = acceptedB.status === 200 ? b : c
    const loser = acceptedB.status === 200 ? c : b
    expect((await request(app.base, `/api/fieldwork/teams/${team.id}`, { headers: { Cookie: loser } })).status).toBe(404)
    const room = await (await request(app.base, `/api/fieldwork/teams/${team.id}`, { headers: { Cookie: winner } })).json()
    expect(room.team.members).toHaveLength(2)

    const taskResponse = await request(app.base, `/api/fieldwork/teams/${team.id}/tasks`, { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ text: '共享看板任务' }) })
    expect(taskResponse.status).toBe(201)
    const sharedTask = (await taskResponse.json()).task
    expect((await request(app.base, `/api/fieldwork/teams/${team.id}/tasks/${sharedTask.id}`, { method: 'POST', headers: { Cookie: winner }, body: JSON.stringify({ stage: 'active' }) })).status).toBe(200)
    const file1 = await request(app.base, `/api/fieldwork/teams/${team.id}/files`, { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ name: '章程.txt', mime: 'text/plain;charset=utf-8', base64: Buffer.from('必须提交研究摘要，字数不少于3000字。').toString('base64') }) })
    expect(file1.status, await file1.clone().text()).toBe(201)
    const firstFile = (await file1.json()).file
    const file2 = await request(app.base, `/api/fieldwork/teams/${team.id}/files`, { method: 'POST', headers: { Cookie: winner }, body: JSON.stringify({ name: '章程.txt', mime: 'text/plain;charset=utf-8', base64: Buffer.from('交付要求：\n必须提交研究摘要，字数不少于3000字。\n需要附数据来源。').toString('base64'), final: true }) })
    const finalFile = (await file2.json()).file
    expect(finalFile.version).toBe(2)
    expect((await request(app.base, `/api/fieldwork/files/${firstFile.id}`, { headers: { Cookie: winner } })).status).toBe(200)
    const exported = await request(app.base, `/api/fieldwork/teams/${team.id}/export`, { headers: { Cookie: winner } })
    expect(exported.status, await exported.clone().text()).toBe(200)
    expect(exported.headers.get('content-type')).toContain('application/zip')
    expect(Buffer.from(await exported.arrayBuffer()).subarray(0, 2).toString()).toBe('PK')

    const thread = await request(app.base, `/api/fieldwork/teams/${team.id}/agents/threads`, { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ title: '交付检查' }) })
    const threadId = (await thread.json()).thread.id
    const agent = await request(app.base, `/api/fieldwork/teams/${team.id}/agents`, { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ thread: threadId, token: 'agent-token-1', prompt: '检查章程交付', intent: 'delivery', fileId: finalFile.id }) })
    expect(agent.status, await agent.clone().text()).toBe(202)
    const agentId = (await agent.json()).run.id
    let agentRun: { status: string; suggestions: Array<{ id: string; status: string; text: string }> } | undefined
    for (let index = 0; index < 40; index += 1) {
      const payload = await (await request(app.base, `/api/fieldwork/teams/${team.id}/agents`, { headers: { Cookie: winner } })).json()
      agentRun = payload.runs.find((run: { id: string }) => run.id === agentId)
      if (agentRun && !['queued', 'running'].includes(agentRun.status)) break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(agentRun?.status).toBe('ready')
    expect(agentRun?.suggestions.length).toBeGreaterThan(0)
    expect(agentRun?.suggestions.map((suggestion: { text: string }) => suggestion.text)).not.toContain('人工核对并补齐：交付要求：')
    const suggestionId = agentRun!.suggestions[0].id
    expect((await request(app.base, `/api/fieldwork/agents/${agentId}/apply`, { method: 'POST', headers: { Cookie: winner }, body: JSON.stringify({ suggestionId }) })).status).toBe(200)
    expect((await request(app.base, `/api/fieldwork/agents/${agentId}/apply`, { method: 'POST', headers: { Cookie: winner }, body: JSON.stringify({ suggestionId }) })).status).toBe(409)
    expect((await request(app.base, `/api/fieldwork/agents/${agentId}/archive`, { method: 'POST', headers: { Cookie: a }, body: '{}' })).status).toBe(201)

    const proof = await request(app.base, '/api/fieldwork/proofs', { method: 'POST', headers: { Cookie: a }, body: JSON.stringify({ event: 'event-team', team: team.id, title: '个人贡献', contribution: '负责数据分析', name: '证明.txt', mime: 'text/plain', base64: Buffer.from('甲的个人证明').toString('base64') }) })
    expect(proof.status).toBe(201)
    const proofId = (await proof.json()).proof.id
    expect((await request(app.base, `/api/fieldwork/proofs/${proofId}`, { headers: { Cookie: a } })).status).toBe(200)
    expect((await request(app.base, `/api/fieldwork/proofs/${proofId}`, { headers: { Cookie: winner } })).status).toBe(404)
    app.close()
  })

  it('同名产物形成版本链，重复运行采用幂等 ID', async () => {
    const app = await start()
    const first = await request(app.base, '/api/runs', {
      method: 'POST',
      body: JSON.stringify({ id: 'run-v1', chat: 'chat-v', prompt: '生成 复盘.md：第一版内容', context: { projectId: '项目', project: '项目' } }),
    })
    const cookie = first.headers.get('set-cookie')?.split(';')[0] || ''
    const run1 = await waitForRun(app.base, 'run-v1', cookie)
    expect(run1.status, run1.error).toBe('completed')
    const second = await request(app.base, '/api/runs', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-v2', chat: 'chat-v', prompt: '生成 复盘.md：第二版内容', context: { projectId: '项目', project: '项目' } }),
    })
    expect(second.status).toBe(202)
    const run2 = await waitForRun(app.base, 'run-v2', cookie)
    expect(run2.status).toBe('completed')
    const panel = await request(app.base, '/api/chats/chat-v/panel', { headers: { Cookie: cookie } })
    const body = await panel.json()
    expect(body.versions).toHaveLength(1)
    const version = await request(app.base, `/api/versions/${body.versions[0].id}`, { headers: { Cookie: cookie } })
    const detail = await version.json()
    expect(detail.previous.content).toContain('第一版')
    expect(detail.diff).toContain('第二版')
    const repeated = await request(app.base, '/api/runs', {
      method: 'POST',
      headers: { Cookie: cookie },
      body: JSON.stringify({ id: 'run-v1', chat: 'chat-v', prompt: '不同内容也应返回原运行' }),
    })
    expect(repeated.status).toBe(202)
    expect((await repeated.json()).status).toBe('completed')
    app.close()
  })
})
