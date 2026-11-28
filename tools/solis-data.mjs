#!/usr/bin/env node

import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  createReadStream,
  createWriteStream,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const BACKUP_FORMAT = 'solis-sqlite-v1'
export const DATABASE_FILENAME = 'studio.sqlite3'
export const MANIFEST_FILENAME = 'solis-manifest.json'
export const REQUIRED_TABLES = Object.freeze([
  'owner',
  'chat',
  'message',
  'run',
  'run_step',
  'artifact',
  'artifact_version',
  'source',
  'source_read',
  'project',
  'project_material',
  'task',
  'memory',
  'joined_event',
  'bookmark',
  'plan',
  'competition_view',
  'fieldwork_account',
  'fieldwork_session',
  'team',
  'team_member',
  'seeker',
  'invitation',
  'team_task',
  'team_message',
  'team_file',
  'proof',
  'agent_thread',
  'agent_run',
  'agent_input_file',
  'discovery_channel',
  'discovery_item',
  'discovery_source',
  'official_source',
  'official_observation',
  'deadline_fact',
])

const SIDECAR_SUFFIXES = ['', '-wal', '-shm']
const MAX_MANIFEST_BYTES = 1024 * 1024
const SHA256_PATTERN = /^[a-f0-9]{64}$/

class UsageError extends Error {}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function resolveInput(value, label) {
  if (typeof value !== 'string' || value.length === 0) throw new TypeError(`${label} must be a non-empty path`)
  return resolve(value)
}

function lstatIfExists(path) {
  try {
    return lstatSync(path)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

function requireDirectory(path, label) {
  const stats = lstatIfExists(path)
  if (!stats) throw new Error(`${label} does not exist: ${path}`)
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error(`${label} must be a real directory: ${path}`)
}

function requireRegularFile(path, label) {
  const stats = lstatIfExists(path)
  if (!stats) throw new Error(`${label} does not exist: ${path}`)
  if (!stats.isFile() || stats.isSymbolicLink()) throw new Error(`${label} must be a regular file: ${path}`)
  return stats
}

function inspectEmptyTarget(path) {
  const stats = lstatIfExists(path)
  if (!stats) return false
  if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error(`Target must be a directory, not a file or symlink: ${path}`)
  if (readdirSync(path).length !== 0) throw new Error(`Target directory is not empty: ${path}`)
  return true
}

function quoteIdentifier(name) {
  return `"${name.replaceAll('"', '""')}"`
}

function isRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function safeFilename(name) {
  if (typeof name !== 'string' || name.length === 0 || name.length > 255) return false
  if (name === '.' || name === '..' || name === MANIFEST_FILENAME) return false
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return false
  if (name.endsWith('.') || name.endsWith(' ')) return false
  return true
}

function pathInsideDirectory(directory, filename) {
  if (!safeFilename(filename)) throw new Error('Unsafe or invalid snapshot filename in manifest')
  const base = resolve(directory)
  const path = resolve(base, filename)
  if (dirname(path) !== base) throw new Error('Snapshot path traversal is not allowed')
  return path
}

function sameRowCounts(expected, actual) {
  const expectedEntries = Object.entries(expected)
  const actualEntries = Object.entries(actual)
  if (expectedEntries.length !== actualEntries.length) return false
  return expectedEntries.every(([table, count]) => Object.hasOwn(actual, table) && actual[table] === count)
}

function inspectOpenDatabase(db, requireStandalone) {
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')

  const integrity = db.prepare('PRAGMA integrity_check').all()
  if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
    const details = integrity.slice(0, 5).map((row) => row.integrity_check).join('; ')
    throw new Error(`SQLite integrity_check failed${details ? `: ${details}` : ''}`)
  }

  const foreignKeys = db.prepare('PRAGMA foreign_key_check').all()
  if (foreignKeys.length !== 0) {
    const details = foreignKeys.slice(0, 5).map((row) => `${row.table} (rowid ${row.rowid}, parent ${row.parent})`).join('; ')
    throw new Error(`SQLite foreign_key_check failed: ${details}`)
  }

  const rows = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all()
  const tables = rows.map((row) => row.name)
  const tableSet = new Set(tables)
  const missing = REQUIRED_TABLES.filter((table) => !tableSet.has(table))
  if (missing.length !== 0) throw new Error(`Required Solis tables are missing: ${missing.join(', ')}`)

  if (requireStandalone) {
    const mode = db.prepare('PRAGMA journal_mode').get()?.journal_mode
    if (mode !== 'delete') throw new Error(`Snapshot is not standalone (journal mode is ${String(mode)})`)
  }

  const counts = new Map()
  for (const table of tables) {
    const count = Number(db.prepare(`SELECT count(*) AS count FROM ${quoteIdentifier(table)}`).get()?.count)
    if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Invalid row count for table ${table}`)
    counts.set(table, count)
  }
  return Object.fromEntries(counts)
}

function validateDatabase(path, requireStandalone = true) {
  let db
  try {
    db = new DatabaseSync(path, { readOnly: true })
    return inspectOpenDatabase(db, requireStandalone)
  } catch (error) {
    throw new Error(`Database validation failed: ${errorMessage(error)}`)
  } finally {
    if (db) db.close()
  }
}

async function sha256File(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function copyWithStream(source, destination) {
  // CopyFileW cannot read SQLite's live SHM mapping on Windows. libuv's
  // shared read handle can, while the database writer lock keeps WAL stable.
  await pipeline(createReadStream(source), createWriteStream(destination, { flags: 'wx' }))
}

async function captureDatabase(sourceDirectory, captureDirectory) {
  const sourcePath = join(sourceDirectory, DATABASE_FILENAME)
  requireRegularFile(sourcePath, 'Source database')
  mkdirSync(captureDirectory)

  const db = new DatabaseSync(sourcePath)
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; BEGIN IMMEDIATE;')
    try {
      for (const suffix of SIDECAR_SUFFIXES) {
        const sourceFile = `${sourcePath}${suffix}`
        const stats = lstatIfExists(sourceFile)
        if (!stats) {
          if (suffix === '') throw new Error(`Source database disappeared during backup: ${sourceFile}`)
          continue
        }
        if (!stats.isFile() || stats.isSymbolicLink()) throw new Error(`SQLite sidecar must be a regular file: ${sourceFile}`)
        const destination = join(captureDirectory, `${DATABASE_FILENAME}${suffix}`)
        if (suffix === '-shm') {
          try {
            await copyWithStream(sourceFile, destination)
          } catch (error) {
            // Windows can deny reads of SQLite's mapped SHM file. SHM is only
            // a rebuildable WAL index; SQLite recreates it from main + WAL.
            if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) throw error
            rmSync(destination, { force: true })
          }
        } else {
          await copyFile(sourceFile, destination, constants.COPYFILE_EXCL)
        }
      }
      db.exec('COMMIT')
    } catch (error) {
      try { db.exec('ROLLBACK') } catch { /* Preserve the original capture error. */ }
      throw error
    }
  } catch (error) {
    throw new Error(`Unable to capture SQLite database: ${errorMessage(error)}`)
  } finally {
    db.close()
  }
}

function vacuumStagedDatabase(captureDirectory, snapshotPath) {
  let db
  try {
    db = new DatabaseSync(join(captureDirectory, DATABASE_FILENAME))
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    const capturedCounts = inspectOpenDatabase(db, false)
    db.prepare('VACUUM INTO ?').run(snapshotPath)
    return capturedCounts
  } catch (error) {
    throw new Error(`Unable to create standalone snapshot: ${errorMessage(error)}`)
  } finally {
    if (db) db.close()
  }
}

function validateManifest(value) {
  if (!isRecord(value)) throw new Error('Manifest must be a JSON object')
  if (value.format !== BACKUP_FORMAT) throw new Error(`Unsupported manifest format: ${String(value.format)}`)
  if (value.sourceDatabase !== DATABASE_FILENAME) throw new Error('Manifest sourceDatabase must be studio.sqlite3')
  if (!safeFilename(value.snapshot)) throw new Error('Unsafe or invalid snapshot filename in manifest')
  if (!Number.isSafeInteger(value.byteLength) || value.byteLength <= 0) throw new Error('Manifest byteLength must be a positive safe integer')
  if (typeof value.sha256 !== 'string' || !SHA256_PATTERN.test(value.sha256)) throw new Error('Manifest sha256 must be a lowercase SHA-256 digest')
  if (typeof value.createdAt !== 'string' || Number.isNaN(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt) {
    throw new Error('Manifest createdAt must be an ISO timestamp')
  }
  if (!isRecord(value.tables)) throw new Error('Manifest tables must be an object of row counts')

  const tables = {}
  for (const [table, count] of Object.entries(value.tables)) {
    if (table.length === 0 || table.includes('\0') || table.startsWith('sqlite_')) throw new Error(`Invalid table name in manifest: ${table}`)
    if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Invalid row count in manifest for table ${table}`)
    Object.defineProperty(tables, table, { value: count, enumerable: true, writable: true, configurable: true })
  }
  for (const table of REQUIRED_TABLES) {
    if (!Object.hasOwn(tables, table)) throw new Error(`Manifest is missing required table: ${table}`)
  }

  return {
    format: BACKUP_FORMAT,
    createdAt: value.createdAt,
    sourceDatabase: DATABASE_FILENAME,
    snapshot: value.snapshot,
    byteLength: value.byteLength,
    sha256: value.sha256,
    tables,
  }
}

function readManifest(backupDirectory) {
  const manifestPath = join(backupDirectory, MANIFEST_FILENAME)
  const stats = requireRegularFile(manifestPath, 'Backup manifest')
  if (stats.size > MAX_MANIFEST_BYTES) throw new Error('Backup manifest is too large')
  let parsed
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`Invalid backup manifest JSON: ${errorMessage(error)}`)
  }
  return validateManifest(parsed)
}

/**
 * Create a verified, standalone Solis SQLite backup.
 * The source connection may remain open; concurrent writers are held off while
 * the main database and WAL/SHM files are copied into private staging.
 */
export async function backup(sourceDirectory, backupDirectory) {
  const source = resolveInput(sourceDirectory, 'source')
  const target = resolveInput(backupDirectory, 'to')
  requireDirectory(source, 'Source data directory')
  inspectEmptyTarget(target)

  const parent = dirname(target)
  mkdirSync(parent, { recursive: true })
  const staging = mkdtempSync(join(parent, '.solis-backup-'))
  let published = false

  try {
    const captureDirectory = join(staging, '.capture')
    const snapshotPath = join(staging, DATABASE_FILENAME)
    await captureDatabase(source, captureDirectory)
    const capturedCounts = vacuumStagedDatabase(captureDirectory, snapshotPath)
    rmSync(captureDirectory, { recursive: true, force: true })

    const rowCounts = validateDatabase(snapshotPath, true)
    if (!sameRowCounts(capturedCounts, rowCounts)) throw new Error('Snapshot row counts changed during VACUUM INTO')

    const snapshotStats = requireRegularFile(snapshotPath, 'Snapshot')
    const sha256 = await sha256File(snapshotPath)
    const manifest = {
      format: BACKUP_FORMAT,
      createdAt: new Date().toISOString(),
      sourceDatabase: DATABASE_FILENAME,
      snapshot: DATABASE_FILENAME,
      byteLength: snapshotStats.size,
      sha256,
      tables: rowCounts,
    }
    writeFileSync(join(staging, MANIFEST_FILENAME), `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })

    const expectedFiles = [MANIFEST_FILENAME, DATABASE_FILENAME].sort()
    if (JSON.stringify(readdirSync(staging).sort()) !== JSON.stringify(expectedFiles)) {
      throw new Error('Staging directory contains unexpected files')
    }

    if (inspectEmptyTarget(target)) rmdirSync(target)
    renameSync(staging, target)
    published = true
    return manifest
  } finally {
    if (!published) rmSync(staging, { recursive: true, force: true })
  }
}

/**
 * Verify a backup in private staging and atomically place studio.sqlite3 in a
 * new or empty data directory. No manifest or arbitrary files are copied.
 */
export async function restore(backupDirectory, targetDirectory) {
  const source = resolveInput(backupDirectory, 'source')
  const target = resolveInput(targetDirectory, 'to')
  requireDirectory(source, 'Backup directory')
  const manifest = readManifest(source)
  const snapshotPath = pathInsideDirectory(source, manifest.snapshot)
  requireRegularFile(snapshotPath, 'Snapshot')
  inspectEmptyTarget(target)

  const parent = dirname(target)
  mkdirSync(parent, { recursive: true })
  const staging = mkdtempSync(join(parent, '.solis-restore-'))
  const stagedSnapshot = join(staging, DATABASE_FILENAME)

  try {
    await copyFile(snapshotPath, stagedSnapshot, constants.COPYFILE_EXCL)
    const stagedStats = requireRegularFile(stagedSnapshot, 'Staged snapshot')
    if (stagedStats.size !== manifest.byteLength) throw new Error('Snapshot byte length does not match manifest')

    const sha256 = await sha256File(stagedSnapshot)
    if (sha256 !== manifest.sha256) throw new Error(`Snapshot SHA-256 mismatch: expected ${manifest.sha256}, received ${sha256}`)

    const rowCounts = validateDatabase(stagedSnapshot, true)
    if (!sameRowCounts(manifest.tables, rowCounts)) throw new Error('Snapshot table row counts do not match manifest')

    const descriptor = openSync(stagedSnapshot, 'r+')
    try { fsyncSync(descriptor) } finally { closeSync(descriptor) }

    let createdTarget = false
    try {
      if (!lstatIfExists(target)) {
        mkdirSync(target)
        createdTarget = true
      } else {
        inspectEmptyTarget(target)
      }
      if (readdirSync(target).length !== 0) throw new Error(`Target directory is not empty: ${target}`)
      // A hard link is an atomic, no-clobber publication on the same volume.
      linkSync(stagedSnapshot, join(target, DATABASE_FILENAME))
      unlinkSync(stagedSnapshot)
    } catch (error) {
      if (createdTarget) {
        try { rmdirSync(target) } catch { /* Keep a target populated by another process. */ }
      }
      throw error
    }

    return manifest
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

const USAGE = `Usage:
  node tools/solis-data.mjs backup --source <dataDir> --to <backupDir>
  node tools/solis-data.mjs restore --source <backupDir> --to <newDataDir>`

function parseArguments(argv) {
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) return { help: true }
  const [command, ...options] = argv
  if (!['backup', 'restore'].includes(command)) throw new UsageError('Expected command "backup" or "restore"')

  let source
  let to
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index]
    if (!['--source', '--to'].includes(option)) throw new UsageError(`Unknown option: ${option}`)
    const value = options[index + 1]
    if (!value || value.startsWith('--')) throw new UsageError(`Missing value for ${option}`)
    if (option === '--source') {
      if (source !== undefined) throw new UsageError('Duplicate --source option')
      source = value
    } else {
      if (to !== undefined) throw new UsageError('Duplicate --to option')
      to = value
    }
    index += 1
  }
  if (source === undefined || to === undefined) throw new UsageError('Both --source and --to are required')
  return { command, source, to }
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv)
  if (options.help) {
    console.log(USAGE)
    return
  }
  if (options.command === 'backup') {
    const manifest = await backup(options.source, options.to)
    console.log(`Backup created: ${manifest.snapshot} (${manifest.byteLength} bytes, ${Object.keys(manifest.tables).length} tables)`)
    return
  }
  const manifest = await restore(options.source, options.to)
  console.log(`Restored: ${manifest.sourceDatabase} (${Object.keys(manifest.tables).length} tables)`)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    if (error instanceof UsageError) {
      console.error(`solis-data: ${error.message}\n${USAGE}`)
      process.exitCode = 2
    } else {
      console.error(`solis-data: ${errorMessage(error)}`)
      process.exitCode = 1
    }
  })
}
