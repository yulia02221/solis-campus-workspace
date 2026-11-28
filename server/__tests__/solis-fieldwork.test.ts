// @vitest-environment node

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SolisFieldwork } from '../solis-fieldwork.mjs'
import { SolisStore } from '../solis-store.mjs'

const roots: string[] = []
const stores: SolisStore[] = []
const services: SolisFieldwork[] = []

function seed() {
  const root = mkdtempSync(join(tmpdir(), 'solis-fieldwork-test-'))
  roots.push(root)
  const store = new SolisStore(root)
  stores.push(store)
  const now = Math.floor(Date.now() / 1000)
  store.run('INSERT INTO owner(owner,created) VALUES (?,?)', 'owner-a', now)
  store.run('INSERT INTO fieldwork_account(owner,name,created) VALUES (?,?,?)', 'owner-a', '成员甲', now)
  store.run("INSERT INTO team(id,event,title,capacity,leader,created) VALUES ('team-a','event-a','测试队伍',3,'owner-a',?)", now)
  store.run("INSERT INTO team_member(team,account,role,created) VALUES ('team-a','owner-a','leader',?)", now)
  store.run("INSERT INTO agent_thread(id,team,account,title,created) VALUES ('thread-a','team-a','owner-a','项目摘要',?)", now)
  return { store, now }
}

afterEach(() => {
  for (const service of services.splice(0)) service.close()
  for (const store of stores.splice(0)) store.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('FIELDWORK project Agent recovery', () => {
  it('requeues interrupted runs and executes persisted queued work on startup', async () => {
    const { store, now } = seed()
    store.run("INSERT INTO agent_run(id,team,thread,account,token,prompt,intent,status,created) VALUES ('agent-queued','team-a','thread-a','owner-a','queued-token','生成摘要','summary','queued',?)", now)
    store.run("INSERT INTO agent_run(id,team,thread,account,token,prompt,intent,status,created) VALUES ('agent-interrupted','team-a','thread-a','owner-a','interrupted-token','生成摘要','summary','running',?)", now + 1)
    const service = new SolisFieldwork(store)
    services.push(service)
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(store.get("SELECT status FROM agent_run WHERE id='agent-queued'")?.status).toBe('ready')
    expect(store.get("SELECT status FROM agent_run WHERE id='agent-interrupted'")?.status).toBe('ready')
    expect(store.get("SELECT result FROM agent_run WHERE id='agent-interrupted'")?.result).toContain('项目进度简报')
  })
})
