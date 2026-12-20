import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const nowSeconds = () => Math.floor(Date.now() / 1000)
export const nowIso = () => new Date().toISOString()

export class SolisStore {
  constructor(dataDir) {
    mkdirSync(dataDir, { recursive: true })
    this.dataDir = dataDir
    this.db = new DatabaseSync(join(dataDir, 'studio.sqlite3'))
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
    this.migrate()
  }

  migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS owner (
        owner TEXT PRIMARY KEY,
        profile TEXT NOT NULL DEFAULT '{}',
        model TEXT NOT NULL DEFAULT '{"provider":"local"}',
        memory_enabled INTEGER NOT NULL DEFAULT 1,
        created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        project_id TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '新聊天',
        pinned INTEGER NOT NULL DEFAULT 0,
        demo INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS chat_owner_updated ON chat(owner, updated DESC);
      CREATE TABLE IF NOT EXISTS message (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        chat TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        run_id TEXT,
        demo INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS message_chat_created ON message(chat, created);
      CREATE TABLE IF NOT EXISTS run (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        chat TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
        prompt TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT '标准模式',
        context TEXT NOT NULL DEFAULT '{}',
        attachment TEXT,
        status TEXT NOT NULL,
        reply TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL,
        finished INTEGER
      );
      CREATE INDEX IF NOT EXISTS run_owner_chat ON run(owner, chat, created);
      CREATE TABLE IF NOT EXISTS run_step (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
        item TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        state TEXT NOT NULL,
        started INTEGER NOT NULL,
        ended INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS run_step_item ON run_step(run, item);
      CREATE TABLE IF NOT EXISTS artifact (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        chat TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        current_version INTEGER,
        created INTEGER NOT NULL,
        UNIQUE(owner, chat, name)
      );
      CREATE TABLE IF NOT EXISTS artifact_version (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        artifact INTEGER NOT NULL REFERENCES artifact(id) ON DELETE CASCADE,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        chat TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
        run TEXT REFERENCES run(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        body BLOB NOT NULL DEFAULT X'',
        mime TEXT NOT NULL DEFAULT 'text/plain;charset=utf-8',
        previous INTEGER REFERENCES artifact_version(id),
        baseline INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS artifact_version_file ON artifact_version(artifact, id);
      CREATE TABLE IF NOT EXISTS source (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        chat TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        url TEXT,
        excerpt TEXT NOT NULL DEFAULT '',
        locator TEXT NOT NULL,
        created INTEGER NOT NULL,
        UNIQUE(owner, chat, kind, locator)
      );
      CREATE TABLE IF NOT EXISTS source_read (
        run TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
        source INTEGER NOT NULL REFERENCES source(id) ON DELETE CASCADE,
        created INTEGER NOT NULL,
        PRIMARY KEY(run, source)
      );
      CREATE TABLE IF NOT EXISTS project (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        name TEXT NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS project_material (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        project TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
        version INTEGER NOT NULL REFERENCES artifact_version(id),
        name TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL,
        UNIQUE(owner, project, version)
      );
      CREATE TABLE IF NOT EXISTS task (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        chat TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
        run TEXT REFERENCES run(id) ON DELETE SET NULL,
        domain TEXT NOT NULL,
        title TEXT NOT NULL,
        project_key TEXT NOT NULL DEFAULT '',
        event_id TEXT NOT NULL DEFAULT '',
        due_at TEXT NOT NULL DEFAULT '',
        remind_at TEXT NOT NULL DEFAULT '',
        done INTEGER NOT NULL DEFAULT 0,
        dismissed INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL,
        UNIQUE(owner, project_key, event_id, title)
      );
      CREATE INDEX IF NOT EXISTS task_owner_domain ON task(owner, domain, created DESC);
      CREATE TABLE IF NOT EXISTS career_application (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        id TEXT NOT NULL,
        company TEXT NOT NULL,
        position TEXT NOT NULL,
        stage TEXT NOT NULL,
        follow_up TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL DEFAULT '',
        updated INTEGER NOT NULL,
        PRIMARY KEY(owner, id)
      );
      CREATE TABLE IF NOT EXISTS career_interview (
        owner TEXT NOT NULL,
        id TEXT NOT NULL,
        application_id TEXT NOT NULL,
        round TEXT NOT NULL,
        starts_at TEXT NOT NULL,
        location TEXT NOT NULL,
        notes TEXT NOT NULL,
        PRIMARY KEY(owner, id),
        FOREIGN KEY(owner, application_id) REFERENCES career_application(owner, id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS career_guide_note (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        guide TEXT NOT NULL,
        field TEXT NOT NULL,
        content TEXT NOT NULL,
        PRIMARY KEY(owner, guide, field)
      );
      CREATE TABLE IF NOT EXISTS career_preparation (
        owner TEXT NOT NULL,
        application_id TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        reviews TEXT NOT NULL DEFAULT '[]',
        resume_version TEXT NOT NULL DEFAULT '',
        resume_text TEXT NOT NULL DEFAULT '',
        questions TEXT NOT NULL DEFAULT '',
        PRIMARY KEY(owner, application_id),
        FOREIGN KEY(owner, application_id) REFERENCES career_application(owner, id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS career_resume_file (
        owner TEXT NOT NULL,
        application_id TEXT NOT NULL,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        text TEXT NOT NULL,
        body BLOB NOT NULL,
        PRIMARY KEY(owner, application_id),
        FOREIGN KEY(owner, application_id) REFERENCES career_application(owner, id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS memory (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        text TEXT NOT NULL,
        created INTEGER NOT NULL,
        UNIQUE(owner, text)
      );
      CREATE TABLE IF NOT EXISTS joined_event (
        run TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
        event TEXT NOT NULL,
        name TEXT NOT NULL,
        created INTEGER NOT NULL,
        PRIMARY KEY(run, event)
      );
      CREATE TABLE IF NOT EXISTS bookmark (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        event TEXT NOT NULL,
        created INTEGER NOT NULL,
        PRIMARY KEY(owner, event)
      );
      CREATE TABLE IF NOT EXISTS plan (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        event TEXT NOT NULL,
        date TEXT NOT NULL DEFAULT '',
        time TEXT NOT NULL DEFAULT '',
        label TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL,
        PRIMARY KEY(owner, event)
      );
      CREATE TABLE IF NOT EXISTS competition_view (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        event TEXT NOT NULL,
        name TEXT NOT NULL,
        visited INTEGER NOT NULL,
        views INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(owner,event)
      );
      CREATE TABLE IF NOT EXISTS fieldwork_account (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL,
        PRIMARY KEY(owner)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS fieldwork_account_name ON fieldwork_account(name);
      CREATE TABLE IF NOT EXISTS fieldwork_session (
        owner TEXT NOT NULL REFERENCES owner(owner) ON DELETE CASCADE,
        account TEXT REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        token_hash TEXT NOT NULL,
        created INTEGER NOT NULL,
        expires INTEGER NOT NULL,
        PRIMARY KEY(owner)
      );
      CREATE TABLE IF NOT EXISTS team (
        id TEXT PRIMARY KEY,
        event TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        capacity INTEGER NOT NULL,
        leader TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS team_event ON team(event, created DESC);
      CREATE TABLE IF NOT EXISTS team_member (
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        account TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'member',
        created INTEGER NOT NULL,
        PRIMARY KEY(team, account)
      );
      CREATE TABLE IF NOT EXISTS seeker (
        owner TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        event TEXT NOT NULL,
        title TEXT NOT NULL,
        roles TEXT NOT NULL DEFAULT '',
        availability TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        created INTEGER NOT NULL,
        PRIMARY KEY(owner, event)
      );
      CREATE TABLE IF NOT EXISTS invitation (
        id TEXT PRIMARY KEY,
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        invitee TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        inviter TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'pending',
        created INTEGER NOT NULL,
        responded INTEGER
      );
      CREATE INDEX IF NOT EXISTS invitation_invitee ON invitation(invitee, status, created DESC);
      CREATE TABLE IF NOT EXISTS team_task (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT 'todo',
        creator TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS team_task_team ON team_task(team, id);
      CREATE TABLE IF NOT EXISTS team_message (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        account TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS team_message_team ON team_message(team, id);
      CREATE TABLE IF NOT EXISTS team_file (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        body BLOB NOT NULL,
        sha256 TEXT NOT NULL,
        author TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        origin TEXT NOT NULL DEFAULT 'upload',
        version INTEGER NOT NULL,
        final INTEGER NOT NULL DEFAULT 0,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS team_file_team ON team_file(team, id);
      CREATE UNIQUE INDEX IF NOT EXISTS team_file_final ON team_file(team, name) WHERE final=1;
      CREATE TABLE IF NOT EXISTS proof (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        event TEXT NOT NULL,
        team TEXT REFERENCES team(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        contribution TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        body BLOB NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS proof_account ON proof(account, created DESC);
      CREATE TABLE IF NOT EXISTS agent_thread (
        id TEXT PRIMARY KEY,
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        account TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS agent_thread_team ON agent_thread(team, created);
      CREATE TABLE IF NOT EXISTS agent_run (
        id TEXT PRIMARY KEY,
        team TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
        thread TEXT NOT NULL REFERENCES agent_thread(id) ON DELETE CASCADE,
        account TEXT NOT NULL REFERENCES fieldwork_account(owner) ON DELETE CASCADE,
        token TEXT NOT NULL,
        prompt TEXT NOT NULL,
        intent TEXT NOT NULL DEFAULT 'ask',
        input_file INTEGER REFERENCES team_file(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        result TEXT NOT NULL DEFAULT '',
        suggestions TEXT NOT NULL DEFAULT '[]',
        error TEXT NOT NULL DEFAULT '',
        created INTEGER NOT NULL,
        finished INTEGER,
        applied_by TEXT REFERENCES fieldwork_account(owner) ON DELETE SET NULL,
        archive_file INTEGER REFERENCES team_file(id) ON DELETE SET NULL,
        UNIQUE(team, account, token)
      );
      CREATE INDEX IF NOT EXISTS agent_run_thread ON agent_run(thread, created);
      CREATE TABLE IF NOT EXISTS agent_input_file (
        run TEXT NOT NULL REFERENCES agent_run(id) ON DELETE CASCADE,
        file INTEGER NOT NULL REFERENCES team_file(id) ON DELETE CASCADE,
        created INTEGER NOT NULL,
        PRIMARY KEY(run, file)
      );
      CREATE TABLE IF NOT EXISTS discovery_channel (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        platform TEXT NOT NULL,
        url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        state TEXT NOT NULL DEFAULT '{}',
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS discovery_source (
        url TEXT PRIMARY KEY,
        item TEXT NOT NULL,
        payload TEXT NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS discovery_source_item ON discovery_source(item, updated DESC);
      CREATE TABLE IF NOT EXISTS discovery_item (
        item TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        active INTEGER NOT NULL,
        expired INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS discovery_item_state ON discovery_item(active, expired, updated DESC);
      CREATE TABLE IF NOT EXISTS official_source (
        url TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'unknown',
        http_status INTEGER,
        final_url TEXT,
        etag TEXT,
        last_modified TEXT,
        content_hash TEXT,
        body TEXT NOT NULL DEFAULT '',
        last_checked TEXT,
        last_success TEXT,
        error TEXT,
        updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS official_observation (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event TEXT NOT NULL,
        kind TEXT NOT NULL,
        edition TEXT NOT NULL DEFAULT '',
        label TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'national',
        day TEXT NOT NULL,
        instant TEXT,
        open_day TEXT,
        open_instant TEXT,
        url TEXT NOT NULL REFERENCES official_source(url),
        evidence TEXT NOT NULL,
        confirmed INTEGER NOT NULL DEFAULT 0,
        verified TEXT,
        previous_id INTEGER REFERENCES official_observation(id) ON DELETE SET NULL,
        current INTEGER NOT NULL DEFAULT 1,
        created INTEGER NOT NULL,
        updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS official_observation_event ON official_observation(event, current, kind);
      CREATE UNIQUE INDEX IF NOT EXISTS official_observation_current ON official_observation(event,kind,label,scope) WHERE current=1;
      CREATE TABLE IF NOT EXISTS deadline_fact (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run TEXT NOT NULL REFERENCES run(id) ON DELETE CASCADE,
        observation INTEGER NOT NULL REFERENCES official_observation(id) ON DELETE CASCADE,
        event TEXT NOT NULL,
        kind TEXT NOT NULL,
        label TEXT NOT NULL,
        payload TEXT NOT NULL,
        source INTEGER NOT NULL REFERENCES source(id) ON DELETE CASCADE,
        created INTEGER NOT NULL,
        UNIQUE(run,observation)
      );
      CREATE INDEX IF NOT EXISTS deadline_fact_run ON deadline_fact(run, id);
    `)
    const columns = this.db.prepare('PRAGMA table_info(fieldwork_account)').all()
    if (!columns.some((column) => column.name === 'password_hash')) this.db.exec("ALTER TABLE fieldwork_account ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''")
    const sessionColumns = this.db.prepare('PRAGMA table_info(fieldwork_session)').all()
    if (!sessionColumns.some((column) => column.name === 'account')) {
      this.db.exec('ALTER TABLE fieldwork_session ADD COLUMN account TEXT REFERENCES fieldwork_account(owner) ON DELETE CASCADE')
      this.db.exec('UPDATE fieldwork_session SET account=owner WHERE account IS NULL AND EXISTS (SELECT 1 FROM fieldwork_account WHERE owner=fieldwork_session.owner)')
    }
    this.db.prepare("UPDATE run SET status='failed', error='应用重启中断了此任务', updated=? WHERE status IN ('running','stopping')").run(nowSeconds())
  }

  all(sql, ...params) { return this.db.prepare(sql).all(...params) }
  get(sql, ...params) { return this.db.prepare(sql).get(...params) }
  run(sql, ...params) { return this.db.prepare(sql).run(...params) }
  transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = callback(); this.db.exec('COMMIT'); return result }
    catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  ensureOwner(owner) { this.run('INSERT OR IGNORE INTO owner(owner,created) VALUES (?,?)', owner, nowSeconds()) }
  ensureProject(owner, id, name = id) {
    this.ensureOwner(owner)
    this.run('INSERT OR IGNORE INTO project(id,owner,name,created) VALUES (?,?,?,?)', id, owner, name, nowSeconds())
  }
  close() { this.db.close() }
}
