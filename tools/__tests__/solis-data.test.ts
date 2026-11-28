// @vitest-environment node

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { SolisStore } from '../../server/solis-store.mjs'
import {
  BACKUP_FORMAT,
  DATABASE_FILENAME,
  MANIFEST_FILENAME,
  backup,
  restore,
} from '../solis-data.mjs'

const temporaryRoots: string[] = []
const stores: SolisStore[] = []
const cliPath = fileURLToPath(new URL('../solis-data.mjs', import.meta.url))

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'solis-data-test-'))
  temporaryRoots.push(root)
  return root
}

function seedStore(root: string) {
  const dataDir = join(root, 'source')
  const store = new SolisStore(dataDir)
  stores.push(store)
  const now = Math.floor(Date.now() / 1000)
  const fileContents = '恢复后的文件内容\nsecond line\n'

  store.run('INSERT INTO owner(owner, profile, model, created) VALUES (?, ?, ?, ?)', 'owner-backup', '{"name":"备份测试"}', '{"provider":"local"}', now)
  store.run('INSERT INTO chat(id, owner, title, created, updated) VALUES (?, ?, ?, ?, ?)', 'chat-backup', 'owner-backup', 'WAL 中的聊天', now, now)
  store.run('INSERT INTO message(id, owner, chat, role, content, created) VALUES (?, ?, ?, ?, ?, ?)', 'message-backup', 'owner-backup', 'chat-backup', 'user', '未检查点但应恢复的消息', now)
  const artifact = store.run('INSERT INTO artifact(owner, chat, name, created) VALUES (?, ?, ?, ?)', 'owner-backup', 'chat-backup', '恢复文件.txt', now)
  const artifactId = Number(artifact.lastInsertRowid)
  const version = store.run(
    'INSERT INTO artifact_version(artifact, owner, chat, name, content, body, mime, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    artifactId,
    'owner-backup',
    'chat-backup',
    '恢复文件.txt',
    fileContents,
    Buffer.from(fileContents),
    'text/plain;charset=utf-8',
    now,
  )
  store.run('UPDATE artifact SET current_version=? WHERE id=?', Number(version.lastInsertRowid), artifactId)

  store.run('INSERT INTO run(id,owner,chat,prompt,status,created,updated,finished) VALUES (?,?,?,?,?,?,?,?)', 'run-backup', 'owner-backup', 'chat-backup', '核实官方分组日期', 'completed', now, now, now)
  const source = store.run('INSERT INTO source(owner,chat,kind,name,url,excerpt,locator,created) VALUES (?,?,?,?,?,?,?,?)', 'owner-backup', 'chat-backup', 'official', '分组日期通知', 'https://example.edu.cn/notice', '本科组截止10月31日', 'https://example.edu.cn/notice', now)
  store.run('INSERT INTO source_read(run,source,created) VALUES (?,?,?)', 'run-backup', Number(source.lastInsertRowid), now)
  store.run('INSERT INTO official_source(url,title,status,body,last_checked,last_success,updated) VALUES (?,?,?,?,?,?,?)', 'https://example.edu.cn/notice', '分组日期通知', 'online', '本科组截止10月31日', new Date(now * 1000).toISOString(), new Date(now * 1000).toISOString(), now)
  const observation = store.run('INSERT INTO official_observation(event,kind,edition,label,scope,day,instant,url,evidence,confirmed,verified,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', 'event-backup', 'registration-college', '2026年', '本科组', 'national', '2026-10-31', '2026-10-31T18:00:00+08:00', 'https://example.edu.cn/notice', '本科组截止10月31日', 1, new Date(now * 1000).toISOString(), now, now)
  store.run('INSERT INTO deadline_fact(run,observation,event,kind,label,payload,source,created) VALUES (?,?,?,?,?,?,?,?)', 'run-backup', Number(observation.lastInsertRowid), 'event-backup', 'registration-college', '本科组', JSON.stringify({ day: '2026-10-31', confirmed: true }), Number(source.lastInsertRowid), now)

  writeFileSync(join(dataDir, 'model-keys.json'), JSON.stringify({ secret: 'sk-test-must-not-be-backed-up' }))
  writeFileSync(join(dataDir, 'private-notes.txt'), 'arbitrary file must not be copied')
  return { store, dataDir, fileContents }
}

function hash(path: string) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

afterEach(() => {
  for (const store of stores.splice(0)) {
    try { store.close() } catch { /* Already closed by a test. */ }
  }
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('Solis SQLite backup and recovery', () => {
  it('snapshots an open WAL database, restores rows and embedded files, and excludes other files', async () => {
    const root = makeRoot()
    const { store, dataDir, fileContents } = seedStore(root)
    const backupDir = join(root, 'backup')
    const walPath = join(dataDir, `${DATABASE_FILENAME}-wal`)

    expect(store.get('PRAGMA journal_mode')?.journal_mode).toBe('wal')
    expect(existsSync(walPath)).toBe(true)
    expect(statSync(walPath).size).toBeGreaterThan(0)

    const manifest = await backup(dataDir, backupDir)
    expect(manifest.format).toBe(BACKUP_FORMAT)
    expect(manifest.sourceDatabase).toBe(DATABASE_FILENAME)
    expect(manifest.snapshot).toBe(DATABASE_FILENAME)
    expect(new Date(manifest.createdAt).toISOString()).toBe(manifest.createdAt)
    expect(manifest.tables).toMatchObject({ owner: 1, chat: 1, message: 1, run: 1, source: 1, source_read: 1, artifact: 1, artifact_version: 1, official_source: 1, official_observation: 1, deadline_fact: 1 })
    expect(manifest.byteLength).toBe(statSync(join(backupDir, DATABASE_FILENAME)).size)
    expect(manifest.sha256).toBe(hash(join(backupDir, DATABASE_FILENAME)))
    expect(readdirSync(backupDir).sort()).toEqual([MANIFEST_FILENAME, DATABASE_FILENAME].sort())
    expect(readFileSync(join(backupDir, DATABASE_FILENAME)).includes(Buffer.from('sk-test-must-not-be-backed-up'))).toBe(false)

    // This commit happens after the snapshot and must not leak into recovery.
    store.run('INSERT INTO chat(id, owner, title, created, updated) VALUES (?, ?, ?, ?, ?)', 'chat-late', 'owner-backup', 'snapshot 之后', 1, 1)

    const restoredDir = join(root, 'nested', 'restored')
    const restoredManifest = await restore(backupDir, restoredDir)
    expect(restoredManifest).toEqual(manifest)
    expect(readdirSync(restoredDir)).toEqual([DATABASE_FILENAME])

    const db = new DatabaseSync(join(restoredDir, DATABASE_FILENAME), { readOnly: true })
    try {
      expect(db.prepare('SELECT title FROM chat WHERE id=?').get('chat-backup')?.title).toBe('WAL 中的聊天')
      expect(db.prepare('SELECT content FROM message WHERE id=?').get('message-backup')?.content).toBe('未检查点但应恢复的消息')
      expect(db.prepare('SELECT count(*) AS count FROM chat WHERE id=?').get('chat-late')?.count).toBe(0)
      const body = db.prepare('SELECT body FROM artifact_version WHERE name=?').get('恢复文件.txt')?.body
      expect(Buffer.from(body as Uint8Array).toString('utf8')).toBe(fileContents)
      const deadline = db.prepare('SELECT o.label,o.day,o.confirmed,f.payload FROM deadline_fact f JOIN official_observation o ON o.id=f.observation WHERE f.run=?').get('run-backup')
      expect(deadline).toMatchObject({ label: '本科组', day: '2026-10-31', confirmed: 1 })
      expect(JSON.parse(String(deadline?.payload))).toEqual({ day: '2026-10-31', confirmed: true })
      expect(db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok')
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  it('accepts an empty restore target and refuses to overwrite a populated target', async () => {
    const root = makeRoot()
    const { dataDir } = seedStore(root)
    const backupDir = join(root, 'backup')
    await backup(dataDir, backupDir)

    const target = mkdtempSync(join(root, 'empty-target-'))
    await restore(backupDir, target)
    const before = hash(join(target, DATABASE_FILENAME))
    await expect(restore(backupDir, target)).rejects.toThrow(/not empty/i)
    expect(hash(join(target, DATABASE_FILENAME))).toBe(before)
  })

  it('rejects a corrupted snapshot by hash and by database validation when the hash is updated', async () => {
    const root = makeRoot()
    const { dataDir } = seedStore(root)
    const backupDir = join(root, 'backup')
    await backup(dataDir, backupDir)

    const snapshotPath = join(backupDir, DATABASE_FILENAME)
    const corrupted = readFileSync(snapshotPath)
    corrupted[16] = 0
    corrupted[17] = 0
    writeFileSync(snapshotPath, corrupted)

    const hashRejectedTarget = join(root, 'hash-rejected')
    await expect(restore(backupDir, hashRejectedTarget)).rejects.toThrow(/SHA-256 mismatch/i)
    expect(existsSync(hashRejectedTarget)).toBe(false)

    const manifestPath = join(backupDir, MANIFEST_FILENAME)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.sha256 = createHash('sha256').update(corrupted).digest('hex')
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

    const validationRejectedTarget = join(root, 'validation-rejected')
    await expect(restore(backupDir, validationRejectedTarget)).rejects.toThrow(/Database validation failed|not a database|integrity_check/i)
    expect(existsSync(validationRejectedTarget)).toBe(false)
  })

  it('rejects manifest path traversal without reading or placing the escaped file', async () => {
    const root = makeRoot()
    const { dataDir } = seedStore(root)
    const backupDir = join(root, 'backup')
    await backup(dataDir, backupDir)

    const manifestPath = join(backupDir, MANIFEST_FILENAME)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    manifest.snapshot = '../escaped.sqlite3'
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    const escapedPath = join(root, 'escaped.sqlite3')
    writeFileSync(escapedPath, 'untouched')

    const target = join(root, 'restored')
    await expect(restore(backupDir, target)).rejects.toThrow(/filename|traversal/i)
    expect(existsSync(target)).toBe(false)
    expect(readFileSync(escapedPath, 'utf8')).toBe('untouched')
  })

  it('runs through the standalone CLI for backup and restore', () => {
    const root = makeRoot()
    const { dataDir } = seedStore(root)
    const backupDir = join(root, 'cli-backup')
    const restoredDir = join(root, 'cli-restored')

    const backupResult = spawnSync(process.execPath, [cliPath, 'backup', '--source', dataDir, '--to', backupDir], { encoding: 'utf8' })
    expect(backupResult.status, backupResult.stderr).toBe(0)
    expect(backupResult.stdout).toContain('Backup created:')

    const restoreResult = spawnSync(process.execPath, [cliPath, 'restore', '--source', backupDir, '--to', restoredDir], { encoding: 'utf8' })
    expect(restoreResult.status, restoreResult.stderr).toBe(0)
    expect(restoreResult.stdout).toContain('Restored:')
    expect(readdirSync(restoredDir)).toEqual([DATABASE_FILENAME])
  })
})
