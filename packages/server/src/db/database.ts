/**
 * SQLite 数据库封装层（基于免原生编译的 sql.js）。
 * 负责初始化表结构、提供参数化查询接口，并以临时文件原子替换方式持久化到磁盘。
 */

import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

export type SqlParams = SqlValue[];

/** 数据库迁移建表语句 */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL,
  local_path TEXT NOT NULL UNIQUE,
  repo_url TEXT,
  default_branch TEXT,
  current_ref TEXT,
  is_git_repo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  title TEXT NOT NULL,
  engine TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'learn',
  interview_config_json TEXT,
  external_session_id TEXT,
  read_only INTEGER NOT NULL DEFAULT 1,
  last_context_tokens INTEGER,
  context_window INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content_markdown TEXT NOT NULL,
  tool_logs_json TEXT NOT NULL DEFAULT '[]',
  widgets_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pinned_widgets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  session_id TEXT,
  message_id TEXT,
  title TEXT NOT NULL,
  mode TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_pins_project ON pinned_widgets(project_id, created_at DESC);
`;

/** 轻量 SQLite 访问封装，支持内存库（用于测试）与本地文件库 */
export class AppDatabase {
  private readonly db: Database;
  private readonly filePath: string | null;

  private constructor(db: Database, filePath: string | null) {
    this.db = db;
    this.filePath = filePath;
  }

  /** 初始化 SQL.js 运行时、加载已有库文件并执行建表迁移 */
  static async open(filePath: string | ':memory:'): Promise<AppDatabase> {
    const SQL = await initSqlJs();
    let db: Database;

    if (filePath === ':memory:') {
      db = new SQL.Database();
    } else {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      if (fs.existsSync(filePath)) {
        const buffer = fs.readFileSync(filePath);
        db = new SQL.Database(buffer);
      } else {
        db = new SQL.Database();
      }
    }

    db.run('PRAGMA foreign_keys = ON;');
    db.run(SCHEMA_SQL);
    AppDatabase.migrateLegacyTables(db);

    const instance = new AppDatabase(db, filePath === ':memory:' ? null : filePath);
    instance.persist();
    return instance;
  }

  /** 对已存在的旧版本库表执行无损增量列迁移，确保历史会话平滑兼容 */
  private static migrateLegacyTables(db: Database): void {
    const stmt = db.prepare('PRAGMA table_info(sessions)');
    const columns = new Set<string>();
    try {
      while (stmt.step()) {
        const row = stmt.getAsObject() as { name?: unknown };
        if (typeof row.name === 'string') {
          columns.add(row.name);
        }
      }
    } finally {
      stmt.free();
    }

    if (!columns.has('mode')) {
      db.run(`ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'learn';`);
    }
    if (!columns.has('interview_config_json')) {
      db.run('ALTER TABLE sessions ADD COLUMN interview_config_json TEXT;');
    }
    if (!columns.has('last_context_tokens')) {
      db.run('ALTER TABLE sessions ADD COLUMN last_context_tokens INTEGER;');
    }
    if (!columns.has('context_window')) {
      db.run('ALTER TABLE sessions ADD COLUMN context_window INTEGER;');
    }
  }

  /** 查询多行记录并转换为键值对象数组 */
  queryAll<T extends Record<string, unknown>>(sql: string, params: SqlParams = []): T[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  /** 查询单行记录，不存在时返回 null */
  queryOne<T extends Record<string, unknown>>(sql: string, params: SqlParams = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  /** 执行写操作并立刻持久化到磁盘 */
  execute(sql: string, params: SqlParams = []): void {
    const stmt = this.db.prepare(sql);
    try {
      stmt.run(params);
    } finally {
      stmt.free();
    }
    this.persist();
  }

  /** 通过写临时文件后原子重命名落盘，避免异常中断损坏主库文件 */
  persist(): void {
    if (!this.filePath) {
      return;
    }
    const data = this.db.export();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.filePath);
  }

  /** 关闭数据库连接并确保最新数据已落盘 */
  close(): void {
    this.persist();
    this.db.close();
  }
}
