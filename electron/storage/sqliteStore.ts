import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import {
  APP_SETTING_KEYS,
  APP_VERSION,
  CURRENT_DB_SCHEMA_VERSION,
  DEFAULT_APP_SETTINGS,
  MAX_PROJECT_DESCRIPTION_LENGTH,
  clampLeftPaneRatio,
  generateId,
  type AppSettings,
  type DeletedNoteEntry,
  type DeletedProjectEntry,
  type DeletedTodoEntry,
  type FontSizeScale,
  type NoteParagraph,
  type Project,
  type ProjectMode,
  type ProjectOpenTabMode,
  type ProjectSortBy,
  type ProjectWithStats,
  type RecycleBinSnapshot,
  type SortOrder,
  type SyncStatus,
  type ThemeMode,
  type TodoAttachment,
  type TodoItem,
  type UserProfile,
  type WorkspaceTab,
} from '../../src/domain/models/types';
import {
  collectSubtreeIds,
  computeChildDepth,
  shouldAutoCompleteParent,
} from '../../src/domain/services/todoTreeEngine';
import { compareAppVersion } from '../../src/domain/services/versionUtils';
import type {
  CreateNoteParagraphInput,
  CreateProjectInput,
  CreateTodoInput,
  DeleteTodoResult,
  SplitNoteParagraphInput,
  SplitNoteParagraphResult,
  ToggleTodoCompleteInput,
  ToggleTodoCompleteResult,
  UpdateNoteParagraphInput,
  UpdateProjectInput,
  UpdateTodoContentInput,
} from '../../src/domain/ports/adapters';

export interface CreateAttachmentRecordInput {
  id?: string;
  projectId: string;
  todoId: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  fileSize: number;
}

function resolveDefaultWasmPath(): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'sql-wasm.wasm'),
    path.resolve(__dirname, '..', 'sql-wasm.wasm'),
    path.resolve(__dirname, 'sql-wasm.wasm'),
    path.resolve(process.cwd(), 'electron-dist', 'sql-wasm.wasm'),
    path.resolve(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1];
}

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

async function getSqlJs(wasmPath?: string): Promise<SqlJsStatic> {
  if (wasmPath) {
    const wasmBinary = fs.readFileSync(wasmPath);
    return initSqlJs({ wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) });
  }
  if (!sqlJsPromise) {
    const resolved = resolveDefaultWasmPath();
    if (fs.existsSync(resolved)) {
      const wasmBinary = fs.readFileSync(resolved);
      sqlJsPromise = initSqlJs({
        wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength),
      });
    } else {
      sqlJsPromise = initSqlJs();
    }
  }
  return sqlJsPromise;
}

type RowRecord = Record<string, unknown>;

export class SqliteStore {
  private db: Database;
  public readonly dbPath: string | null;
  private persistSuspended = false;

  private constructor(db: Database, dbPath: string | null) {
    this.db = db;
    this.dbPath = dbPath;
  }

  static async open(dbPath: string | null, options?: { wasmPath?: string }): Promise<SqliteStore> {
    const SQL = await getSqlJs(options?.wasmPath);
    let initialBytes: Uint8Array | undefined;

    if (dbPath && fs.existsSync(dbPath)) {
      const buf = fs.readFileSync(dbPath);
      if (buf.byteLength > 0) {
        initialBytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
    }

    const db = initialBytes ? new SQL.Database(initialBytes) : new SQL.Database();
    const store = new SqliteStore(db, dbPath);
    try {
      store.initializeSchema();
      store.persist();
    } catch (err) {
      try {
        db.close();
      } catch {
        // ignore close error on rejected database
      }
      throw err;
    }
    return store;
  }

  /** Open an in-memory store from raw SQLite bytes (used for backup validation). */
  static async openFromBuffer(
    bytes: Uint8Array,
    options?: { wasmPath?: string; initializeSchema?: boolean },
  ): Promise<SqliteStore> {
    const SQL = await getSqlJs(options?.wasmPath);
    const db = new SQL.Database(bytes);
    const store = new SqliteStore(db, null);
    if (options?.initializeSchema) {
      store.initializeSchema();
    }
    return store;
  }

  /** Export the current SQLite database snapshot as raw bytes. */
  exportDatabaseBytes(): Uint8Array {
    return this.db.export();
  }

  /** Check whether a table exists in the current database. */
  hasTable(tableName: string): boolean {
    const row = this.queryOne(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?;`,
      [tableName],
    );
    return row !== null;
  }

  /** Validate that core DevMemo schema tables exist and are readable. */
  verifyRequiredTables(): void {
    const required = ['projects', 'todo_items', 'note_paragraphs', 'app_settings'];
    for (const table of required) {
      if (!this.hasTable(table)) {
        throw new Error(`备份数据库缺少必需数据表: ${table}`);
      }
      this.queryOne(`SELECT 1 FROM ${table} LIMIT 1;`);
    }
  }

  close(): void {
    this.persist();
    this.db.close();
  }

  /** Atomic file replacement write so crashes cannot corrupt devmemo.db */
  persist(): void {
    if (!this.dbPath || this.persistSuspended) {
      return;
    }
    const dir = path.dirname(this.dbPath);
    fs.mkdirSync(dir, { recursive: true });
    const data = this.db.export();
    const tmpPath = `${this.dbPath}.tmp.${process.pid}.${Date.now()}`;
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.renameSync(tmpPath, this.dbPath);
    } catch {
      // On Windows, retry unlink + rename if target briefly resisted atomic overwrite
      if (fs.existsSync(this.dbPath)) {
        fs.copyFileSync(tmpPath, this.dbPath);
        fs.unlinkSync(tmpPath);
      } else {
        throw new Error(`Failed to persist database to ${this.dbPath}`);
      }
    }
  }

  private withTransaction<T>(fn: () => T): T {
    this.persistSuspended = true;
    this.db.run('BEGIN TRANSACTION;');
    try {
      const result = fn();
      this.db.run('COMMIT;');
      this.persistSuspended = false;
      this.persist();
      return result;
    } catch (err) {
      try {
        this.db.run('ROLLBACK;');
      } catch {
        // Ignore rollback failure when transaction already ended
      }
      this.persistSuspended = false;
      throw err;
    }
  }

  private queryAll(sql: string, params: unknown[] = []): RowRecord[] {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params as never[]);
      const rows: RowRecord[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as RowRecord);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  private queryOne(sql: string, params: unknown[] = []): RowRecord | null {
    const rows = this.queryAll(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  private run(sql: string, params: unknown[] = []): void {
    this.db.run(sql, params as never[]);
  }

  private hasColumn(table: string, column: string): boolean {
    const rows = this.queryAll(`PRAGMA table_info(${table});`);
    return rows.some((row) => String(row.name) === column);
  }

  /** Read persisted schema version and app version metadata without modifying the database. */
  readSchemaMetadata(): { schemaVersion: number; appVersion: string | null } {
    let pragmaVersion = 0;
    try {
      const pragmaRow = this.queryOne('PRAGMA user_version;');
      const rawPragma = pragmaRow ? Number(pragmaRow.user_version) : 0;
      if (Number.isFinite(rawPragma) && rawPragma > 0) {
        pragmaVersion = Math.floor(rawPragma);
      }
    } catch {
      pragmaVersion = 0;
    }

    let settingsSchemaVersion = 0;
    let storedAppVersion: string | null = null;
    if (this.hasTable('app_settings')) {
      try {
        const schemaRow = this.queryOne(
          'SELECT value FROM app_settings WHERE key = ?;',
          ['meta.schema_version'],
        );
        const parsedSchema = schemaRow ? Number(schemaRow.value) : 0;
        if (Number.isFinite(parsedSchema) && parsedSchema > 0) {
          settingsSchemaVersion = Math.floor(parsedSchema);
        }
        const appVerRow = this.queryOne(
          'SELECT value FROM app_settings WHERE key = ?;',
          ['meta.app_version'],
        );
        if (appVerRow && appVerRow.value !== null && appVerRow.value !== undefined) {
          const text = String(appVerRow.value).trim();
          if (text.length > 0) {
            storedAppVersion = text;
          }
        }
      } catch {
        // Ignore if legacy table shape differs
      }
    }

    return {
      schemaVersion: Math.max(pragmaVersion, settingsSchemaVersion),
      appVersion: storedAppVersion,
    };
  }

  /** Reject databases produced by a newer schema/app version (older versions never open newer data). */
  assertCompatibleSchema(): void {
    const { schemaVersion: storedSchemaVersion, appVersion: storedAppVersion } =
      this.readSchemaMetadata();
    const versionCmp = storedAppVersion ? compareAppVersion(storedAppVersion, APP_VERSION) : null;
    const isNewerSchema = storedSchemaVersion > CURRENT_DB_SCHEMA_VERSION;
    const isNewerAppAtSameOrHigherSchema =
      versionCmp !== null && versionCmp > 0 && storedSchemaVersion >= CURRENT_DB_SCHEMA_VERSION;

    if (isNewerSchema || isNewerAppAtSameOrHigherSchema) {
      const label = storedAppVersion ?? `schema v${storedSchemaVersion}`;
      throw new Error(
        `检测到本地数据由更高版本（${label}）写入。旧版不兼容新版数据，请使用对应或更高版本的 DevMemo 打开。`,
      );
    }
  }

  private initializeSchema(): void {
    this.db.run('PRAGMA foreign_keys = ON;');

    // Guard before creating or migrating any tables so newer databases are never mutated by older apps.
    this.assertCompatibleSchema();

    this.db.run(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'todo' CHECK (mode IN ('todo', 'note')),
        last_tab TEXT NOT NULL DEFAULT 'todo' CHECK (last_tab IN ('todo', 'note')),
        is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
        pinned_at INTEGER NULL,
        manual_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local'
      );

      CREATE TABLE IF NOT EXISTS todo_items (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        parent_id TEXT NULL,
        depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 3),
        content TEXT NOT NULL,
        is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
        completed_at INTEGER NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local',
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (parent_id) REFERENCES todo_items(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_todo_items_project ON todo_items(project_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_todo_items_parent ON todo_items(parent_id, deleted_at);

      CREATE TABLE IF NOT EXISTS todo_attachments (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        todo_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local',
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (todo_id) REFERENCES todo_items(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_todo_attachments_project ON todo_attachments(project_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_todo_attachments_todo ON todo_attachments(todo_id, deleted_at);

      CREATE TABLE IF NOT EXISTS note_paragraphs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        order_index INTEGER NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
        archived_at INTEGER NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER NULL,
        sync_version INTEGER NOT NULL DEFAULT 0,
        sync_status TEXT NOT NULL DEFAULT 'local',
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_note_paragraphs_project ON note_paragraphs(project_id, deleted_at, order_index);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_profile (
        local_user_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        avatar_path TEXT NULL,
        remote_account_id TEXT NULL,
        last_synced_at INTEGER NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sync_outbox (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sync_outbox_created ON sync_outbox(created_at);
    `);

    // Forward migration for older schemas missing `mode` on projects
    if (!this.hasColumn('projects', 'mode')) {
      this.db.run(`ALTER TABLE projects ADD COLUMN mode TEXT NOT NULL DEFAULT 'todo';`);
    }

    // Forward idempotent migrations for v0.0.1-b columns
    if (!this.hasColumn('projects', 'is_pinned')) {
      this.db.run(`ALTER TABLE projects ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!this.hasColumn('projects', 'pinned_at')) {
      this.db.run(`ALTER TABLE projects ADD COLUMN pinned_at INTEGER NULL;`);
    }
    if (!this.hasColumn('projects', 'manual_order')) {
      this.db.run(`ALTER TABLE projects ADD COLUMN manual_order INTEGER NOT NULL DEFAULT 0;`);
      const existingRows = this.queryAll(
        'SELECT id FROM projects ORDER BY created_at DESC, id ASC;',
      );
      existingRows.forEach((row, index) => {
        this.run('UPDATE projects SET manual_order = ? WHERE id = ?;', [index, String(row.id)]);
      });
    }

    // Forward idempotent migrations for v0.0.1-c columns
    if (!this.hasColumn('projects', 'last_tab')) {
      this.db.run(`ALTER TABLE projects ADD COLUMN last_tab TEXT NOT NULL DEFAULT 'todo';`);
    }
    if (!this.hasColumn('note_paragraphs', 'is_archived')) {
      this.db.run(`ALTER TABLE note_paragraphs ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;`);
    }
    if (!this.hasColumn('note_paragraphs', 'archived_at')) {
      this.db.run(`ALTER TABLE note_paragraphs ADD COLUMN archived_at INTEGER NULL;`);
    }

    // Remove legacy immutable mode trigger so unified projects can hold both todos and notes
    this.db.run('DROP TRIGGER IF EXISTS trg_projects_immutable_mode;');

    // Enforce todo depth hierarchy consistency at the database level
    this.db.run(`
      CREATE TRIGGER IF NOT EXISTS trg_todo_depth_insert
      BEFORE INSERT ON todo_items
      BEGIN
        SELECT CASE
          WHEN NEW.parent_id IS NULL AND NEW.depth != 1 THEN
            RAISE(ABORT, 'Root todo item must have depth = 1')
          WHEN NEW.parent_id IS NOT NULL AND (
            SELECT depth FROM todo_items WHERE id = NEW.parent_id
          ) IS NULL THEN
            RAISE(ABORT, 'Parent todo item does not exist')
          WHEN NEW.parent_id IS NOT NULL AND NEW.depth != (
            SELECT depth + 1 FROM todo_items WHERE id = NEW.parent_id
          ) THEN
            RAISE(ABORT, 'Todo depth must equal parent.depth + 1')
          WHEN NEW.depth > 3 THEN
            RAISE(ABORT, 'Todo depth cannot exceed MAX_TODO_DEPTH (3)')
        END;
      END;
    `);

    this.seedDefaults();

    // Persist current schema & app version metadata for forward/downgrade compatibility checks.
    const metaNow = Date.now();
    this.db.run(`PRAGMA user_version = ${CURRENT_DB_SCHEMA_VERSION};`);
    this.run(
      'INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);',
      ['meta.schema_version', String(CURRENT_DB_SCHEMA_VERSION), metaNow],
    );
    this.run(
      'INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);',
      ['meta.app_version', APP_VERSION, metaNow],
    );
  }

  private seedDefaults(): void {
    const now = Date.now();
    const defaults: Array<[string, string]> = [
      [APP_SETTING_KEYS.LEFT_PANE_RATIO, String(DEFAULT_APP_SETTINGS.layoutLeftPaneRatio)],
      [APP_SETTING_KEYS.TODO_INCOMPLETE_SORT, DEFAULT_APP_SETTINGS.todoIncompleteSort],
      [APP_SETTING_KEYS.TODO_COMPLETED_SORT, DEFAULT_APP_SETTINGS.todoCompletedSort],
      [APP_SETTING_KEYS.TODO_AUTO_COMPLETE_PARENT, DEFAULT_APP_SETTINGS.todoAutoCompleteParent ? 'true' : 'false'],
      [APP_SETTING_KEYS.PROJECT_SORT_BY, DEFAULT_APP_SETTINGS.projectSortBy],
      [APP_SETTING_KEYS.PROJECT_SORT_ORDER, DEFAULT_APP_SETTINGS.projectSortOrder],
      [APP_SETTING_KEYS.UI_THEME, DEFAULT_APP_SETTINGS.uiTheme],
      [APP_SETTING_KEYS.UI_FONT_SIZE, DEFAULT_APP_SETTINGS.uiFontSize],
      [APP_SETTING_KEYS.PROJECT_OPEN_TAB_MODE, DEFAULT_APP_SETTINGS.projectOpenTabMode],
      [
        APP_SETTING_KEYS.NOTE_HOVER_HIGHLIGHT,
        DEFAULT_APP_SETTINGS.noteHoverHighlight ? 'true' : 'false',
      ],
    ];
    for (const [key, value] of defaults) {
      this.run(
        'INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?);',
        [key, value, now],
      );
    }

    const existingProfile = this.queryOne('SELECT local_user_id FROM user_profile LIMIT 1;');
    if (!existingProfile) {
      this.run(
        `INSERT INTO user_profile (local_user_id, display_name, avatar_path, remote_account_id, last_synced_at, updated_at)
         VALUES (?, ?, NULL, NULL, NULL, ?);`,
        [generateId(), '本地开发者', now],
      );
    }
  }

  private mapProject(row: RowRecord): Project {
    return {
      id: String(row.id),
      title: String(row.title),
      description: String(row.description ?? ''),
      mode: String(row.mode) === 'note' ? 'note' : 'todo',
      lastTab: String(row.last_tab) === 'note' ? 'note' : 'todo',
      isPinned: Number(row.is_pinned ?? 0) === 1,
      pinnedAt:
        row.pinned_at === null || row.pinned_at === undefined ? null : Number(row.pinned_at),
      manualOrder: Number(row.manual_order ?? 0),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      deletedAt: row.deleted_at === null || row.deleted_at === undefined ? null : Number(row.deleted_at),
      syncVersion: Number(row.sync_version ?? 0),
      syncStatus: (String(row.sync_status ?? 'local') as SyncStatus),
    };
  }

  private validateDescription(description: string): void {
    if (description.length > MAX_PROJECT_DESCRIPTION_LENGTH) {
      throw new Error(`项目简介不能超过 ${MAX_PROJECT_DESCRIPTION_LENGTH} 字。`);
    }
  }

  private mapProjectWithStats(row: RowRecord): ProjectWithStats {
    return {
      ...this.mapProject(row),
      todoTotalCount: Number(row.todo_total_count ?? 0),
      todoIncompleteCount: Number(row.todo_incomplete_count ?? 0),
      noteParagraphCount: Number(row.note_paragraph_count ?? 0),
    };
  }

  private mapTodo(row: RowRecord): TodoItem {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      parentId: row.parent_id === null || row.parent_id === undefined ? null : String(row.parent_id),
      depth: Number(row.depth) as 1 | 2 | 3,
      content: String(row.content),
      isCompleted: Number(row.is_completed) === 1,
      completedAt: row.completed_at === null || row.completed_at === undefined ? null : Number(row.completed_at),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      deletedAt: row.deleted_at === null || row.deleted_at === undefined ? null : Number(row.deleted_at),
      syncVersion: Number(row.sync_version ?? 0),
      syncStatus: (String(row.sync_status ?? 'local') as SyncStatus),
    };
  }

  private mapAttachment(row: RowRecord): TodoAttachment {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      todoId: String(row.todo_id),
      fileName: String(row.file_name),
      relativePath: String(row.relative_path),
      mimeType: String(row.mime_type),
      fileSize: Number(row.file_size),
      createdAt: Number(row.created_at),
      deletedAt: row.deleted_at === null || row.deleted_at === undefined ? null : Number(row.deleted_at),
      syncVersion: Number(row.sync_version ?? 0),
      syncStatus: (String(row.sync_status ?? 'local') as SyncStatus),
    };
  }

  private mapParagraph(row: RowRecord): NoteParagraph {
    return {
      id: String(row.id),
      projectId: String(row.project_id),
      orderIndex: Number(row.order_index),
      content: String(row.content ?? ''),
      isArchived: Number(row.is_archived ?? 0) === 1,
      archivedAt:
        row.archived_at === null || row.archived_at === undefined ? null : Number(row.archived_at),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      deletedAt: row.deleted_at === null || row.deleted_at === undefined ? null : Number(row.deleted_at),
      syncVersion: Number(row.sync_version ?? 0),
      syncStatus: (String(row.sync_status ?? 'local') as SyncStatus),
    };
  }

  private touchProject(projectId: string, now: number): void {
    this.run(
      'UPDATE projects SET updated_at = ?, sync_version = sync_version + 1, sync_status = ? WHERE id = ?;',
      [now, 'dirty', projectId],
    );
  }

  private getProjectStatsRow(id: string): RowRecord | null {
    return this.queryOne(
      `SELECT
        p.*,
        (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL) AS todo_total_count,
        (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.is_completed = 0) AS todo_incomplete_count,
        (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at IS NULL) AS note_paragraph_count
       FROM projects p
       WHERE p.id = ? AND p.deleted_at IS NULL;`,
      [id],
    );
  }

  // ==================== Projects ====================

  listProjects(): ProjectWithStats[] {
    const rows = this.queryAll(
      `SELECT
        p.*,
        (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL) AS todo_total_count,
        (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.is_completed = 0) AS todo_incomplete_count,
        (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at IS NULL) AS note_paragraph_count
       FROM projects p
       WHERE p.deleted_at IS NULL
       ORDER BY p.created_at DESC;`,
    );
    return rows.map((row) => this.mapProjectWithStats(row));
  }

  getProject(id: string): Project | null {
    const row = this.queryOne('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL;', [id]);
    return row ? this.mapProject(row) : null;
  }

  createProject(input: CreateProjectInput): ProjectWithStats {
    const title = input.title.trim();
    if (!title) {
      throw new Error('项目标题不能为空。');
    }
    const mode: ProjectMode = input.mode ?? 'todo';
    if (mode !== 'todo' && mode !== 'note') {
      throw new Error(`无效的项目模式: ${String(input.mode)}`);
    }

    const now = Date.now();
    const id = generateId();
    const description = (input.description ?? '').trim();
    this.validateDescription(description);

    return this.withTransaction(() => {
      const minOrderRow = this.queryOne(
        'SELECT COALESCE(MIN(manual_order), 1) - 1 AS next_order FROM projects WHERE deleted_at IS NULL;',
      );
      const nextManualOrder = Number(minOrderRow?.next_order ?? 0);

      this.run(
        `INSERT INTO projects (id, title, description, mode, is_pinned, pinned_at, manual_order, created_at, updated_at, deleted_at, sync_version, sync_status)
         VALUES (?, ?, ?, ?, 0, NULL, ?, ?, ?, NULL, 0, 'local');`,
        [id, title, description, mode, nextManualOrder, now, now],
      );

      const statsRow = this.getProjectStatsRow(id);
      if (!statsRow) {
        throw new Error('Failed to load newly created project.');
      }
      return this.mapProjectWithStats(statsRow);
    });
  }

  updateProject(input: UpdateProjectInput): ProjectWithStats {
    const existing = this.getProject(input.id);
    if (!existing) {
      throw new Error('项目不存在或已被删除。');
    }

    const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
    if (!nextTitle) {
      throw new Error('项目标题不能为空。');
    }
    const nextDescription =
      input.description !== undefined ? input.description.trim() : existing.description;
    this.validateDescription(nextDescription);

    const now = Date.now();
    const pinChanged = input.isPinned !== undefined && input.isPinned !== existing.isPinned;
    const nextIsPinned = pinChanged ? input.isPinned! : existing.isPinned;
    const nextPinnedAt = pinChanged ? (nextIsPinned ? now : null) : existing.pinnedAt;
    const contentChanged = nextTitle !== existing.title || nextDescription !== existing.description;
    const nextUpdatedAt = contentChanged ? now : existing.updatedAt;

    return this.withTransaction(() => {
      this.run(
        `UPDATE projects
         SET title = ?, description = ?, is_pinned = ?, pinned_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ? AND deleted_at IS NULL;`,
        [nextTitle, nextDescription, nextIsPinned ? 1 : 0, nextPinnedAt, nextUpdatedAt, input.id],
      );
      const statsRow = this.getProjectStatsRow(input.id);
      if (!statsRow) {
        throw new Error('项目不存在或已被删除。');
      }
      return this.mapProjectWithStats(statsRow);
    });
  }

  reorderProjects(orderedIds: string[]): ProjectWithStats[] {
    return this.withTransaction(() => {
      const existingRows = this.queryAll(
        `SELECT id FROM projects
         WHERE deleted_at IS NULL
         ORDER BY manual_order ASC, created_at DESC, id ASC;`,
      );
      const existingIds = existingRows.map((row) => String(row.id));
      const validSet = new Set(existingIds);
      const seen = new Set<string>();
      const finalOrder: string[] = [];

      for (const id of orderedIds) {
        if (validSet.has(id) && !seen.has(id)) {
          seen.add(id);
          finalOrder.push(id);
        }
      }
      for (const id of existingIds) {
        if (!seen.has(id)) {
          seen.add(id);
          finalOrder.push(id);
        }
      }

      finalOrder.forEach((id, index) => {
        this.run(
          `UPDATE projects
           SET manual_order = ?, sync_version = sync_version + 1, sync_status = 'dirty'
           WHERE id = ? AND deleted_at IS NULL;`,
          [index, id],
        );
      });

      return this.listProjects();
    });
  }

  deleteProject(id: string): void {
    const existing = this.getProject(id);
    if (!existing) return;
    const now = Date.now();
    this.withTransaction(() => {
      this.run(
        `UPDATE projects SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?;`,
        [now, now, id],
      );
      this.run(
        `UPDATE todo_items SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE project_id = ? AND deleted_at IS NULL;`,
        [now, now, id],
      );
      this.run(
        `UPDATE todo_attachments SET deleted_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE project_id = ? AND deleted_at IS NULL;`,
        [now, id],
      );
      this.run(
        `UPDATE note_paragraphs SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE project_id = ? AND deleted_at IS NULL;`,
        [now, now, id],
      );
    });
  }

  updateProjectLastTab(id: string, tab: WorkspaceTab): void {
    if (tab !== 'todo' && tab !== 'note') {
      throw new Error(`无效的工作区视图标签: ${String(tab)}`);
    }
    this.withTransaction(() => {
      // Intentionally do NOT modify updated_at so sorting by updatedAt is unaffected
      this.run(
        `UPDATE projects SET last_tab = ? WHERE id = ? AND deleted_at IS NULL;`,
        [tab, id],
      );
    });
  }

  /** Helper exclusively for verifying raw SQLite trigger enforcement in tests */
  executeRaw(sql: string, params: unknown[] = []): void {
    this.run(sql, params);
  }

  /** Helper exclusively for inspecting soft-deleted records in tests */
  getRawRow(table: string, id: string): RowRecord | null {
    return this.queryOne(`SELECT * FROM ${table} WHERE id = ?;`, [id]);
  }

  // ==================== Todo Items ====================

  listTodosByProject(projectId: string): TodoItem[] {
    const rows = this.queryAll(
      `SELECT * FROM todo_items
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC, id ASC;`,
      [projectId],
    );
    return rows.map((row) => this.mapTodo(row));
  }

  createTodo(input: CreateTodoInput): TodoItem {
    const project = this.getProject(input.projectId);
    if (!project) {
      throw new Error('所属项目不存在。');
    }
    const content = input.content.trim();
    if (!content) {
      throw new Error('待办内容不能为空。');
    }

    let parentDepth: number | null = null;
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      const parentRow = this.queryOne(
        'SELECT * FROM todo_items WHERE id = ? AND project_id = ? AND deleted_at IS NULL;',
        [parentId, input.projectId],
      );
      if (!parentRow) {
        throw new Error('父级待办不存在或不属于当前项目。');
      }
      parentDepth = Number(parentRow.depth);
    }

    const depth = computeChildDepth(parentDepth);
    const id = generateId();
    const now = Date.now();

    return this.withTransaction(() => {
      this.run(
        `INSERT INTO todo_items (id, project_id, parent_id, depth, content, is_completed, completed_at, created_at, updated_at, deleted_at, sync_version, sync_status)
         VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, NULL, 0, 'local');`,
        [id, input.projectId, parentId, depth, content, now, now],
      );
      this.touchProject(input.projectId, now);
      const row = this.queryOne('SELECT * FROM todo_items WHERE id = ?;', [id]);
      if (!row) throw new Error('Failed to create todo item.');
      return this.mapTodo(row);
    });
  }

  updateTodoContent(input: UpdateTodoContentInput): TodoItem {
    const content = input.content.trim();
    if (!content) {
      throw new Error('待办内容不能为空。');
    }
    const row = this.queryOne('SELECT * FROM todo_items WHERE id = ? AND deleted_at IS NULL;', [
      input.id,
    ]);
    if (!row) {
      throw new Error('待办事项不存在。');
    }
    const projectId = String(row.project_id);
    const now = Date.now();

    return this.withTransaction(() => {
      this.run(
        `UPDATE todo_items SET content = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?;`,
        [content, now, input.id],
      );
      this.touchProject(projectId, now);
      const updated = this.queryOne('SELECT * FROM todo_items WHERE id = ?;', [input.id]);
      return this.mapTodo(updated!);
    });
  }

  toggleTodoComplete(input: ToggleTodoCompleteInput): ToggleTodoCompleteResult {
    const row = this.queryOne('SELECT * FROM todo_items WHERE id = ? AND deleted_at IS NULL;', [
      input.id,
    ]);
    if (!row) {
      throw new Error('待办事项不存在。');
    }
    const existing = this.mapTodo(row);
    const now = Date.now();
    const completedFlag = input.isCompleted ? 1 : 0;
    const completedAt = input.isCompleted ? now : null;
    const autoCompletedParentIds: string[] = [];

    return this.withTransaction(() => {
      this.run(
        `UPDATE todo_items
         SET is_completed = ?, completed_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ?;`,
        [completedFlag, completedAt, now, input.id],
      );

      if (input.isCompleted && input.autoCompleteParent && existing.parentId) {
        const allItems = this.listTodosByProject(existing.projectId);
        let currentParentId: string | null = existing.parentId;
        while (currentParentId) {
          const parentItem = allItems.find((t) => t.id === currentParentId);
          if (!parentItem || parentItem.isCompleted) break;
          if (!shouldAutoCompleteParent(allItems, currentParentId)) break;
          this.run(
            `UPDATE todo_items
             SET is_completed = 1, completed_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
             WHERE id = ?;`,
            [now, now, currentParentId],
          );
          parentItem.isCompleted = true;
          parentItem.completedAt = now;
          autoCompletedParentIds.push(currentParentId);
          currentParentId = parentItem.parentId;
        }
      }

      this.touchProject(existing.projectId, now);
      const updated = this.queryOne('SELECT * FROM todo_items WHERE id = ?;', [input.id]);
      return {
        updatedTodo: this.mapTodo(updated!),
        autoCompletedParentIds,
      };
    });
  }

  deleteTodo(id: string): DeleteTodoResult {
    const row = this.queryOne('SELECT * FROM todo_items WHERE id = ? AND deleted_at IS NULL;', [id]);
    if (!row) {
      return { deletedTodoIds: [], deletedAttachmentIds: [] };
    }
    const projectId = String(row.project_id);
    const projectTodos = this.listTodosByProject(projectId);
    const idsToDelete = collectSubtreeIds(projectTodos, id);
    const deletedAttachmentIds: string[] = [];
    const now = Date.now();

    return this.withTransaction(() => {
      for (const todoId of idsToDelete) {
        const atts = this.queryAll(
          'SELECT id FROM todo_attachments WHERE todo_id = ? AND deleted_at IS NULL;',
          [todoId],
        );
        for (const att of atts) {
          deletedAttachmentIds.push(String(att.id));
        }
        this.run(
          `UPDATE todo_attachments SET deleted_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE todo_id = ? AND deleted_at IS NULL;`,
          [now, todoId],
        );
        this.run(
          `UPDATE todo_items SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?;`,
          [now, now, todoId],
        );
      }
      this.touchProject(projectId, now);
      return {
        deletedTodoIds: idsToDelete,
        deletedAttachmentIds,
      };
    });
  }

  // ==================== Attachments ====================

  listAttachmentsByProject(projectId: string): TodoAttachment[] {
    const rows = this.queryAll(
      `SELECT * FROM todo_attachments
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY created_at ASC, id ASC;`,
      [projectId],
    );
    return rows.map((row) => this.mapAttachment(row));
  }

  getAttachment(id: string): TodoAttachment | null {
    const row = this.queryOne('SELECT * FROM todo_attachments WHERE id = ? AND deleted_at IS NULL;', [id]);
    return row ? this.mapAttachment(row) : null;
  }

  createAttachment(input: CreateAttachmentRecordInput): TodoAttachment {
    const todoRow = this.queryOne(
      'SELECT id, project_id FROM todo_items WHERE id = ? AND project_id = ? AND deleted_at IS NULL;',
      [input.todoId, input.projectId],
    );
    if (!todoRow) {
      throw new Error('目标待办事项不存在。');
    }
    const id = input.id ?? generateId();
    const now = Date.now();
    return this.withTransaction(() => {
      this.run(
        `INSERT INTO todo_attachments (id, project_id, todo_id, file_name, relative_path, mime_type, file_size, created_at, deleted_at, sync_version, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, 'local');`,
        [
          id,
          input.projectId,
          input.todoId,
          input.fileName,
          input.relativePath,
          input.mimeType,
          input.fileSize,
          now,
        ],
      );
      this.touchProject(input.projectId, now);
      const row = this.queryOne('SELECT * FROM todo_attachments WHERE id = ?;', [id]);
      return this.mapAttachment(row!);
    });
  }

  deleteAttachment(id: string): TodoAttachment | null {
    const existing = this.getAttachment(id);
    if (!existing) return null;
    const now = Date.now();
    this.withTransaction(() => {
      this.run(
        `UPDATE todo_attachments SET deleted_at = ?, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?;`,
        [now, id],
      );
      this.touchProject(existing.projectId, now);
    });
    return existing;
  }

  // ==================== Note Paragraphs ====================

  listNoteParagraphsByProject(projectId: string): NoteParagraph[] {
    const rows = this.queryAll(
      `SELECT * FROM note_paragraphs
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY order_index ASC, created_at ASC, id ASC;`,
      [projectId],
    );
    return rows.map((row) => this.mapParagraph(row));
  }

  private reindexParagraphs(projectId: string): void {
    const rows = this.queryAll(
      `SELECT id FROM note_paragraphs
       WHERE project_id = ? AND deleted_at IS NULL
       ORDER BY order_index ASC, created_at ASC, id ASC;`,
      [projectId],
    );
    rows.forEach((row, index) => {
      this.run('UPDATE note_paragraphs SET order_index = ? WHERE id = ?;', [index, String(row.id)]);
    });
  }

  createNoteParagraph(input: CreateNoteParagraphInput): NoteParagraph {
    const project = this.getProject(input.projectId);
    if (!project) {
      throw new Error('所属项目不存在。');
    }

    const id = generateId();
    const now = Date.now();
    const content = input.content ?? '';

    return this.withTransaction(() => {
      const existing = this.listNoteParagraphsByProject(input.projectId);
      let insertIndex = existing.length;

      if (input.afterParagraphId) {
        const afterIdx = existing.findIndex((p) => p.id === input.afterParagraphId);
        if (afterIdx >= 0) {
          insertIndex = afterIdx + 1;
          for (let i = afterIdx + 1; i < existing.length; i += 1) {
            this.run('UPDATE note_paragraphs SET order_index = ? WHERE id = ?;', [
              i + 1,
              existing[i].id,
            ]);
          }
        }
      }

      this.run(
        `INSERT INTO note_paragraphs (id, project_id, order_index, content, created_at, updated_at, deleted_at, sync_version, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 0, 'local');`,
        [id, input.projectId, insertIndex, content, now, now],
      );
      this.reindexParagraphs(input.projectId);
      this.touchProject(input.projectId, now);
      const row = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ?;', [id]);
      return this.mapParagraph(row!);
    });
  }

  splitNoteParagraph(input: SplitNoteParagraphInput): SplitNoteParagraphResult {
    const row = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ? AND deleted_at IS NULL;', [
      input.paragraphId,
    ]);
    if (!row) {
      throw new Error('段落不存在。');
    }
    const existing = this.mapParagraph(row);
    const now = Date.now();
    const newId = generateId();

    return this.withTransaction(() => {
      // Preserve original created_at on the first paragraph!
      this.run(
        `UPDATE note_paragraphs
         SET content = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ?;`,
        [input.beforeContent, now, existing.id],
      );

      const all = this.listNoteParagraphsByProject(existing.projectId);
      const currentIdx = all.findIndex((p) => p.id === existing.id);
      const nextIndex = currentIdx >= 0 ? currentIdx + 1 : existing.orderIndex + 1;

      for (let i = nextIndex; i < all.length; i += 1) {
        this.run('UPDATE note_paragraphs SET order_index = ? WHERE id = ?;', [i + 1, all[i].id]);
      }

      // Fresh timestamp on the newly split paragraph
      this.run(
        `INSERT INTO note_paragraphs (id, project_id, order_index, content, created_at, updated_at, deleted_at, sync_version, sync_status)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 0, 'local');`,
        [newId, existing.projectId, nextIndex, input.afterContent, now, now],
      );

      this.reindexParagraphs(existing.projectId);
      this.touchProject(existing.projectId, now);

      const updatedRow = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ?;', [existing.id]);
      const createdRow = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ?;', [newId]);
      return {
        updatedParagraph: this.mapParagraph(updatedRow!),
        newParagraph: this.mapParagraph(createdRow!),
      };
    });
  }

  updateNoteParagraph(input: UpdateNoteParagraphInput): NoteParagraph {
    const row = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ? AND deleted_at IS NULL;', [
      input.id,
    ]);
    if (!row) {
      throw new Error('段落不存在。');
    }
    const existing = this.mapParagraph(row);
    const now = Date.now();

    return this.withTransaction(() => {
      // Preserve created_at strictly; only update content & updated_at
      this.run(
        `UPDATE note_paragraphs
         SET content = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ?;`,
        [input.content, now, input.id],
      );
      this.touchProject(existing.projectId, now);
      const updated = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ?;', [input.id]);
      return this.mapParagraph(updated!);
    });
  }

  deleteNoteParagraph(id: string): void {
    const row = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ? AND deleted_at IS NULL;', [id]);
    if (!row) return;
    const projectId = String(row.project_id);
    const isBlank = String(row.content ?? '').trim() === '';
    const now = Date.now();

    this.withTransaction(() => {
      if (isBlank) {
        // Blank placeholder paragraphs are physically removed to avoid polluting the recycle bin
        this.run('DELETE FROM note_paragraphs WHERE id = ?;', [id]);
      } else {
        this.run(
          `UPDATE note_paragraphs
           SET deleted_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
           WHERE id = ?;`,
          [now, now, id],
        );
      }
      this.reindexParagraphs(projectId);
      this.touchProject(projectId, now);
    });
  }

  setNoteParagraphArchived(id: string, isArchived: boolean): NoteParagraph {
    const row = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ? AND deleted_at IS NULL;', [
      id,
    ]);
    if (!row) {
      throw new Error('段落不存在或已被删除。');
    }
    const projectId = String(row.project_id);
    const now = Date.now();

    return this.withTransaction(() => {
      // Preserve created_at strictly
      this.run(
        `UPDATE note_paragraphs
         SET is_archived = ?, archived_at = ?, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ?;`,
        [isArchived ? 1 : 0, isArchived ? now : null, now, id],
      );
      this.touchProject(projectId, now);
      const updated = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ?;', [id]);
      return this.mapParagraph(updated!);
    });
  }

  // ==================== Recycle Bin ====================

  listRecycleBin(): RecycleBinSnapshot {
    const projectRows = this.queryAll(
      `SELECT
        p.*,
        (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at = p.deleted_at) AS todo_count,
        (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at = p.deleted_at) AS note_count
       FROM projects p
       WHERE p.deleted_at IS NOT NULL
       ORDER BY p.deleted_at DESC, p.id ASC;`,
    );
    const projects: DeletedProjectEntry[] = projectRows.map((row) => ({
      project: this.mapProject(row),
      todoCount: Number(row.todo_count ?? 0),
      noteParagraphCount: Number(row.note_count ?? 0),
      deletedAt: Number(row.deleted_at),
    }));

    const todoRows = this.queryAll(
      `SELECT
        t.*,
        p.title AS project_title,
        (SELECT COUNT(*) FROM todo_attachments a WHERE a.todo_id = t.id AND a.deleted_at = t.deleted_at) AS attachment_count
       FROM todo_items t
       INNER JOIN projects p ON p.id = t.project_id
       WHERE t.deleted_at IS NOT NULL AND p.deleted_at IS NULL
       ORDER BY t.deleted_at DESC, t.created_at DESC, t.id ASC;`,
    );
    const todos: DeletedTodoEntry[] = todoRows.map((row) => ({
      todo: this.mapTodo(row),
      projectTitle: String(row.project_title ?? ''),
      attachmentCount: Number(row.attachment_count ?? 0),
      deletedAt: Number(row.deleted_at),
    }));

    const noteRows = this.queryAll(
      `SELECT
        n.*,
        p.title AS project_title
       FROM note_paragraphs n
       INNER JOIN projects p ON p.id = n.project_id
       WHERE n.deleted_at IS NOT NULL AND p.deleted_at IS NULL
       ORDER BY n.deleted_at DESC, n.created_at DESC, n.id ASC;`,
    );
    const notes: DeletedNoteEntry[] = noteRows.map((row) => ({
      paragraph: this.mapParagraph(row),
      projectTitle: String(row.project_title ?? ''),
      deletedAt: Number(row.deleted_at),
    }));

    return { projects, todos, notes };
  }

  restoreProject(id: string): ProjectWithStats {
    const row = this.queryOne('SELECT * FROM projects WHERE id = ? AND deleted_at IS NOT NULL;', [
      id,
    ]);
    if (!row) {
      throw new Error('回收站中未找到该项目。');
    }
    const deletedTs = Number(row.deleted_at);
    const now = Date.now();

    return this.withTransaction(() => {
      this.run(
        `UPDATE projects
         SET deleted_at = NULL, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ?;`,
        [now, id],
      );
      // Only restore child records deleted in the exact same batch timestamp
      this.run(
        `UPDATE todo_items
         SET deleted_at = NULL, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE project_id = ? AND deleted_at = ?;`,
        [now, id, deletedTs],
      );
      this.run(
        `UPDATE todo_attachments
         SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE project_id = ? AND deleted_at = ?;`,
        [id, deletedTs],
      );
      this.run(
        `UPDATE note_paragraphs
         SET deleted_at = NULL, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE project_id = ? AND deleted_at = ?;`,
        [now, id, deletedTs],
      );
      this.reindexParagraphs(id);

      const statsRow = this.getProjectStatsRow(id);
      if (!statsRow) {
        throw new Error('恢复项目后加载失败。');
      }
      return this.mapProjectWithStats(statsRow);
    });
  }

  private collectAllDescendantTodoIds(rootId: string): string[] {
    const result: string[] = [];
    const visited = new Set<string>();
    const stack: string[] = [rootId];

    while (stack.length > 0) {
      const current = stack.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      result.push(current);
      const children = this.queryAll('SELECT id FROM todo_items WHERE parent_id = ?;', [current]);
      for (const child of children) {
        stack.push(String(child.id));
      }
    }
    return result;
  }

  private shiftTodoSubtreeDepth(rootId: string, delta: number): void {
    if (delta === 0) return;
    const allIds = this.collectAllDescendantTodoIds(rootId);
    for (const todoId of allIds) {
      if (todoId === rootId) continue;
      const itemRow = this.queryOne('SELECT depth FROM todo_items WHERE id = ?;', [todoId]);
      if (!itemRow) continue;
      const nextDepth = Math.min(3, Math.max(1, Number(itemRow.depth) + delta));
      this.run('UPDATE todo_items SET depth = ? WHERE id = ?;', [nextDepth, todoId]);
    }
  }

  restoreTodo(id: string): TodoItem {
    const targetRow = this.queryOne(
      'SELECT * FROM todo_items WHERE id = ? AND deleted_at IS NOT NULL;',
      [id],
    );
    if (!targetRow) {
      throw new Error('回收站中未找到该待办事项。');
    }
    const projectId = String(targetRow.project_id);
    const projectRow = this.queryOne(
      'SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL;',
      [projectId],
    );
    if (!projectRow) {
      throw new Error('所属项目已被删除，请先恢复项目。');
    }

    const deletedTs = Number(targetRow.deleted_at);
    const now = Date.now();

    return this.withTransaction(() => {
      // Walk up ancestor chain to ensure tree integrity
      const softDeletedAncestors: Array<{ id: string; deletedAt: number }> = [];
      let promoteRootId: string | null = null;
      let promoteOriginalDepth = 1;

      let cursorRow: RowRecord = targetRow;
      const visitedAnc = new Set<string>([String(targetRow.id)]);

      while (cursorRow.parent_id !== null && cursorRow.parent_id !== undefined) {
        const parentId = String(cursorRow.parent_id);
        if (visitedAnc.has(parentId)) {
          promoteRootId = String(cursorRow.id);
          promoteOriginalDepth = Number(cursorRow.depth);
          break;
        }
        visitedAnc.add(parentId);

        const parentRow = this.queryOne('SELECT * FROM todo_items WHERE id = ?;', [parentId]);
        if (!parentRow) {
          // Parent was physically purged; promote current node to L1 root
          promoteRootId = String(cursorRow.id);
          promoteOriginalDepth = Number(cursorRow.depth);
          break;
        }
        if (parentRow.deleted_at !== null && parentRow.deleted_at !== undefined) {
          softDeletedAncestors.push({
            id: String(parentRow.id),
            deletedAt: Number(parentRow.deleted_at),
          });
          cursorRow = parentRow;
        } else {
          // Reached a living ancestor
          break;
        }
      }

      // Restore soft-deleted ancestors first (top-down order)
      for (const anc of softDeletedAncestors.reverse()) {
        this.run(
          `UPDATE todo_items
           SET deleted_at = NULL, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
           WHERE id = ?;`,
          [now, anc.id],
        );
        this.run(
          `UPDATE todo_attachments
           SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty'
           WHERE todo_id = ? AND deleted_at = ?;`,
          [anc.id, anc.deletedAt],
        );
      }

      // Restore target and descendants deleted in the same batch timestamp
      const batchIds: string[] = [];
      const stack: string[] = [id];
      const visitedBatch = new Set<string>();
      while (stack.length > 0) {
        const current = stack.pop()!;
        if (visitedBatch.has(current)) continue;
        visitedBatch.add(current);
        batchIds.push(current);
        const children = this.queryAll(
          'SELECT id FROM todo_items WHERE parent_id = ? AND deleted_at = ?;',
          [current, deletedTs],
        );
        for (const child of children) {
          stack.push(String(child.id));
        }
      }

      for (const todoId of batchIds) {
        this.run(
          `UPDATE todo_items
           SET deleted_at = NULL, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
           WHERE id = ?;`,
          [now, todoId],
        );
        this.run(
          `UPDATE todo_attachments
           SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty'
           WHERE todo_id = ? AND deleted_at = ?;`,
          [todoId, deletedTs],
        );
      }

      // Apply promotion to L1 if an ancestor was physically purged
      if (promoteRootId !== null) {
        this.run('UPDATE todo_items SET parent_id = NULL, depth = 1 WHERE id = ?;', [
          promoteRootId,
        ]);
        this.shiftTodoSubtreeDepth(promoteRootId, 1 - promoteOriginalDepth);
      }

      this.touchProject(projectId, now);
      const restored = this.queryOne('SELECT * FROM todo_items WHERE id = ?;', [id]);
      return this.mapTodo(restored!);
    });
  }

  restoreNoteParagraph(id: string): NoteParagraph {
    const row = this.queryOne(
      'SELECT * FROM note_paragraphs WHERE id = ? AND deleted_at IS NOT NULL;',
      [id],
    );
    if (!row) {
      throw new Error('回收站中未找到该笔记段落。');
    }
    const projectId = String(row.project_id);
    const projectRow = this.queryOne(
      'SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL;',
      [projectId],
    );
    if (!projectRow) {
      throw new Error('所属项目已被删除，请先恢复项目。');
    }
    const now = Date.now();

    return this.withTransaction(() => {
      this.run(
        `UPDATE note_paragraphs
         SET deleted_at = NULL, updated_at = ?, sync_version = sync_version + 1, sync_status = 'dirty'
         WHERE id = ?;`,
        [now, id],
      );
      this.reindexParagraphs(projectId);
      this.touchProject(projectId, now);
      const restored = this.queryOne('SELECT * FROM note_paragraphs WHERE id = ?;', [id]);
      return this.mapParagraph(restored!);
    });
  }

  purgeProject(id: string): string[] {
    const exists = this.queryOne('SELECT id FROM projects WHERE id = ? AND deleted_at IS NOT NULL;', [
      id,
    ]);
    if (!exists) return [];

    return this.withTransaction(() => {
      const attRows = this.queryAll(
        'SELECT relative_path FROM todo_attachments WHERE project_id = ?;',
        [id],
      );
      const paths = Array.from(new Set(attRows.map((r) => String(r.relative_path))));
      this.run('DELETE FROM projects WHERE id = ? AND deleted_at IS NOT NULL;', [id]);
      return paths;
    });
  }

  purgeTodo(id: string): string[] {
    const exists = this.queryOne(
      'SELECT id FROM todo_items WHERE id = ? AND deleted_at IS NOT NULL;',
      [id],
    );
    if (!exists) return [];

    return this.withTransaction(() => {
      const allIds = this.collectAllDescendantTodoIds(id);
      const pathsSet = new Set<string>();
      for (const todoId of allIds) {
        const attRows = this.queryAll(
          'SELECT relative_path FROM todo_attachments WHERE todo_id = ?;',
          [todoId],
        );
        for (const r of attRows) {
          pathsSet.add(String(r.relative_path));
        }
      }
      this.run('DELETE FROM todo_items WHERE id = ? AND deleted_at IS NOT NULL;', [id]);
      return Array.from(pathsSet);
    });
  }

  purgeNoteParagraph(id: string): void {
    this.withTransaction(() => {
      this.run('DELETE FROM note_paragraphs WHERE id = ? AND deleted_at IS NOT NULL;', [id]);
    });
  }

  emptyRecycleBin(): string[] {
    return this.withTransaction(() => {
      const pathsSet = new Set<string>();
      const deletedAttRows = this.queryAll(
        'SELECT relative_path FROM todo_attachments WHERE deleted_at IS NOT NULL;',
      );
      for (const r of deletedAttRows) {
        pathsSet.add(String(r.relative_path));
      }
      const projectAttRows = this.queryAll(
        `SELECT a.relative_path
         FROM todo_attachments a
         INNER JOIN projects p ON p.id = a.project_id
         WHERE p.deleted_at IS NOT NULL;`,
      );
      for (const r of projectAttRows) {
        pathsSet.add(String(r.relative_path));
      }
      const todoAttRows = this.queryAll(
        `SELECT a.relative_path
         FROM todo_attachments a
         INNER JOIN todo_items t ON t.id = a.todo_id
         WHERE t.deleted_at IS NOT NULL;`,
      );
      for (const r of todoAttRows) {
        pathsSet.add(String(r.relative_path));
      }

      this.run('DELETE FROM projects WHERE deleted_at IS NOT NULL;');
      this.run('DELETE FROM todo_items WHERE deleted_at IS NOT NULL;');
      this.run('DELETE FROM note_paragraphs WHERE deleted_at IS NOT NULL;');
      this.run('DELETE FROM todo_attachments WHERE deleted_at IS NOT NULL;');
      return Array.from(pathsSet);
    });
  }

  // ==================== Settings ====================

  getSettings(): AppSettings {
    const rows = this.queryAll('SELECT key, value FROM app_settings;');
    const map = new Map<string, string>();
    for (const row of rows) {
      map.set(String(row.key), String(row.value));
    }

    const ratioRaw = Number(map.get(APP_SETTING_KEYS.LEFT_PANE_RATIO));
    const incSort = map.get(APP_SETTING_KEYS.TODO_INCOMPLETE_SORT);
    const compSort = map.get(APP_SETTING_KEYS.TODO_COMPLETED_SORT);
    const autoComplete = map.get(APP_SETTING_KEYS.TODO_AUTO_COMPLETE_PARENT);
    const projSortBy = map.get(APP_SETTING_KEYS.PROJECT_SORT_BY);
    const projSortOrder = map.get(APP_SETTING_KEYS.PROJECT_SORT_ORDER);
    const theme = map.get(APP_SETTING_KEYS.UI_THEME);
    const fontSize = map.get(APP_SETTING_KEYS.UI_FONT_SIZE);
    const openTabMode = map.get(APP_SETTING_KEYS.PROJECT_OPEN_TAB_MODE);
    const noteHover = map.get(APP_SETTING_KEYS.NOTE_HOVER_HIGHLIGHT);

    return {
      layoutLeftPaneRatio: clampLeftPaneRatio(
        Number.isFinite(ratioRaw) ? ratioRaw : DEFAULT_APP_SETTINGS.layoutLeftPaneRatio,
      ),
      todoIncompleteSort: incSort === 'desc' ? 'desc' : 'asc',
      todoCompletedSort: compSort === 'asc' ? 'asc' : 'desc',
      todoAutoCompleteParent: autoComplete === 'true' || autoComplete === '1',
      projectSortBy:
        projSortBy === 'manual' || projSortBy === 'updated_at' || projSortBy === 'title'
          ? projSortBy
          : 'created_at',
      projectSortOrder: projSortOrder === 'asc' ? 'asc' : 'desc',
      uiTheme: theme === 'dark' || theme === 'system' ? theme : 'light',
      uiFontSize: fontSize === 'small' || fontSize === 'large' ? fontSize : 'medium',
      projectOpenTabMode: openTabMode === 'last_visited' ? 'last_visited' : 'always_todo',
      noteHoverHighlight: noteHover !== 'false' && noteHover !== '0',
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const now = Date.now();
    this.withTransaction(() => {
      const upsert = (key: string, value: string) => {
        this.run(
          `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`,
          [key, value, now],
        );
      };

      if (patch.layoutLeftPaneRatio !== undefined) {
        upsert(APP_SETTING_KEYS.LEFT_PANE_RATIO, String(clampLeftPaneRatio(patch.layoutLeftPaneRatio)));
      }
      if (patch.todoIncompleteSort !== undefined) {
        const v: SortOrder = patch.todoIncompleteSort === 'desc' ? 'desc' : 'asc';
        upsert(APP_SETTING_KEYS.TODO_INCOMPLETE_SORT, v);
      }
      if (patch.todoCompletedSort !== undefined) {
        const v: SortOrder = patch.todoCompletedSort === 'asc' ? 'asc' : 'desc';
        upsert(APP_SETTING_KEYS.TODO_COMPLETED_SORT, v);
      }
      if (patch.todoAutoCompleteParent !== undefined) {
        upsert(APP_SETTING_KEYS.TODO_AUTO_COMPLETE_PARENT, patch.todoAutoCompleteParent ? 'true' : 'false');
      }
      if (patch.projectSortBy !== undefined) {
        const v: ProjectSortBy =
          patch.projectSortBy === 'manual' ||
          patch.projectSortBy === 'updated_at' ||
          patch.projectSortBy === 'title'
            ? patch.projectSortBy
            : 'created_at';
        upsert(APP_SETTING_KEYS.PROJECT_SORT_BY, v);
      }
      if (patch.projectSortOrder !== undefined) {
        const v: SortOrder = patch.projectSortOrder === 'asc' ? 'asc' : 'desc';
        upsert(APP_SETTING_KEYS.PROJECT_SORT_ORDER, v);
      }
      if (patch.uiTheme !== undefined) {
        const v: ThemeMode =
          patch.uiTheme === 'dark' || patch.uiTheme === 'system' ? patch.uiTheme : 'light';
        upsert(APP_SETTING_KEYS.UI_THEME, v);
      }
      if (patch.uiFontSize !== undefined) {
        const v: FontSizeScale =
          patch.uiFontSize === 'small' || patch.uiFontSize === 'large'
            ? patch.uiFontSize
            : 'medium';
        upsert(APP_SETTING_KEYS.UI_FONT_SIZE, v);
      }
      if (patch.projectOpenTabMode !== undefined) {
        const v: ProjectOpenTabMode =
          patch.projectOpenTabMode === 'last_visited' ? 'last_visited' : 'always_todo';
        upsert(APP_SETTING_KEYS.PROJECT_OPEN_TAB_MODE, v);
      }
      if (patch.noteHoverHighlight !== undefined) {
        upsert(APP_SETTING_KEYS.NOTE_HOVER_HIGHLIGHT, patch.noteHoverHighlight ? 'true' : 'false');
      }
    });

    return this.getSettings();
  }

  // ==================== User Profile ====================

  getUserProfile(): UserProfile {
    const row = this.queryOne('SELECT * FROM user_profile LIMIT 1;');
    if (!row) {
      throw new Error('User profile not initialized.');
    }
    const remoteId =
      row.remote_account_id === null || row.remote_account_id === undefined
        ? null
        : String(row.remote_account_id);
    return {
      localUserId: String(row.local_user_id),
      displayName: String(row.display_name),
      avatarPath:
        row.avatar_path === null || row.avatar_path === undefined ? null : String(row.avatar_path),
      isAuthenticated: Boolean(remoteId),
      remoteAccountId: remoteId,
      lastSyncedAt:
        row.last_synced_at === null || row.last_synced_at === undefined
          ? null
          : Number(row.last_synced_at),
    };
  }

  updateUserProfile(displayName: string): UserProfile {
    const trimmed = displayName.trim();
    if (!trimmed) {
      throw new Error('昵称不能为空。');
    }
    const profile = this.getUserProfile();
    const now = Date.now();
    this.withTransaction(() => {
      this.run('UPDATE user_profile SET display_name = ?, updated_at = ? WHERE local_user_id = ?;', [
        trimmed.slice(0, 40),
        now,
        profile.localUserId,
      ]);
    });
    return this.getUserProfile();
  }
}

export type { ProjectMode };
