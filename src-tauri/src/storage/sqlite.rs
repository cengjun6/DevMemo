use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use rusqlite::{params, Connection, OpenFlags, OptionalExtension, Row, TransactionBehavior};

use crate::core::models::{
    clamp_left_pane_ratio, new_id, now_ms, setting_keys, AppSettings, AppSettingsPatch,
    CreateNoteParagraphInput, CreateProjectInput, CreateTodoInput, DeleteTodoResult,
    DeletedAttachmentEntry, DeletedNoteEntry, DeletedProjectEntry, DeletedTodoEntry, FontSizeScale,
    NoteParagraph, Project, ProjectMode, ProjectOpenTabMode, ProjectSortBy, ProjectWithStats,
    RecycleBinSnapshot, SortOrder, SplitNoteParagraphInput, SplitNoteParagraphResult, SyncStatus,
    ThemeMode, TodoAttachment, TodoItem, ToggleTodoCompleteInput, ToggleTodoCompleteResult,
    UpdateNoteParagraphInput, UpdateProjectInput, UpdateTodoContentInput, UserProfile,
    WorkspaceTab, APP_VERSION, CURRENT_DB_SCHEMA_VERSION, MAX_PROJECT_DESCRIPTION_LENGTH,
};
use crate::core::todo_tree::{collect_subtree_ids, compute_child_depth, should_auto_complete_parent};
use crate::core::version::compare_app_version;
use crate::error::AppError;

pub struct CreateAttachmentRecordInput {
    pub id: Option<String>,
    pub project_id: String,
    pub todo_id: String,
    pub file_name: String,
    pub relative_path: String,
    pub mime_type: String,
    pub file_size: i64,
}

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    /// Opens (or creates) a native SQLite WAL database.
    /// Existing files are strictly inspected read-only FIRST so higher-version DBs are never modified.
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self, AppError> {
        let path = db_path.as_ref();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }

        if path.is_file() {
            let meta_len = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
            if meta_len > 0 {
                let ro_conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(|e| AppError::storage(format!("无法只读打开数据库进行版本检查: {e}")))?;
                let check = assert_compatible_schema_on_conn(&ro_conn);
                drop(ro_conn);
                check?;
            }
        }

        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE,
        )?;
        Self::configure_and_migrate(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let mut store = Self { conn };
        store.initialize_schema()?;
        Ok(store)
    }

    /// Opens an existing SQLite file strictly read-only for backup sandbox inspection.
    pub fn open_read_only_probe(db_path: impl AsRef<Path>) -> Result<Connection, AppError> {
        let conn = Connection::open_with_flags(db_path.as_ref(), OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|e| AppError::backup(format!("无法以只读模式验证备份数据库: {e}")))?;
        let _ = conn.busy_timeout(std::time::Duration::from_millis(5000));
        Ok(conn)
    }

    fn configure_and_migrate(conn: Connection) -> Result<Self, AppError> {
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")?;
        assert_compatible_schema_on_conn(&conn)?;

        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;

        let mut store = Self { conn };
        store.initialize_schema()?;
        Ok(store)
    }

    /// Exports a compact, transaction-consistent single-file SQLite snapshot via `VACUUM INTO`.
    pub fn export_snapshot_to_file(&self, dest: &Path) -> Result<(), AppError> {
        if dest.exists() {
            return Err(AppError::storage(format!(
                "快照目标文件已存在: {}",
                dest.display()
            )));
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)?;
        }
        let dest_str = dest
            .to_str()
            .ok_or_else(|| AppError::storage("快照路径包含非 UTF-8 字符。"))?;
        self.conn.execute("VACUUM INTO ?1;", params![dest_str])?;
        Ok(())
    }

    /// Flushes WAL back to the main DB file and closes the connection cleanly.
    pub fn checkpoint_and_close(self) -> Result<(), AppError> {
        let _ = self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        drop(self.conn);
        Ok(())
    }

    fn initialize_schema(&mut self) -> Result<(), AppError> {
        self.conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        assert_compatible_schema_on_conn(&self.conn)?;

        self.conn.execute_batch(
            "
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
            ",
        )?;

        // Idempotent legacy column migrations (v0.0.1-a / b / c)
        if !has_column(&self.conn, "projects", "mode")? {
            self.conn
                .execute_batch("ALTER TABLE projects ADD COLUMN mode TEXT NOT NULL DEFAULT 'todo';")?;
        }
        if !has_column(&self.conn, "projects", "is_pinned")? {
            self.conn
                .execute_batch("ALTER TABLE projects ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;")?;
        }
        if !has_column(&self.conn, "projects", "pinned_at")? {
            self.conn
                .execute_batch("ALTER TABLE projects ADD COLUMN pinned_at INTEGER NULL;")?;
        }
        if !has_column(&self.conn, "projects", "manual_order")? {
            self.conn
                .execute_batch("ALTER TABLE projects ADD COLUMN manual_order INTEGER NOT NULL DEFAULT 0;")?;
            let existing_ids: Vec<String> = {
                let mut stmt = self
                    .conn
                    .prepare("SELECT id FROM projects ORDER BY created_at DESC, id ASC;")?;
                let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
                rows.collect::<Result<Vec<_>, _>>()?
            };
            for (idx, id) in existing_ids.iter().enumerate() {
                self.conn.execute(
                    "UPDATE projects SET manual_order = ?1 WHERE id = ?2;",
                    params![idx as i32, id],
                )?;
            }
        }
        if !has_column(&self.conn, "projects", "last_tab")? {
            self.conn
                .execute_batch("ALTER TABLE projects ADD COLUMN last_tab TEXT NOT NULL DEFAULT 'todo';")?;
        }
        if !has_column(&self.conn, "note_paragraphs", "is_archived")? {
            self.conn
                .execute_batch("ALTER TABLE note_paragraphs ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;")?;
        }
        if !has_column(&self.conn, "note_paragraphs", "archived_at")? {
            self.conn
                .execute_batch("ALTER TABLE note_paragraphs ADD COLUMN archived_at INTEGER NULL;")?;
        }

        // Remove legacy immutable mode trigger so unified projects support both todos and notes
        self.conn
            .execute_batch("DROP TRIGGER IF EXISTS trg_projects_immutable_mode;")?;

        // Enforce todo depth hierarchy consistency at the database level
        self.conn.execute_batch(
            "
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
            ",
        )?;

        self.seed_defaults()?;

        let meta_now = now_ms();
        self.conn
            .execute_batch(&format!("PRAGMA user_version = {CURRENT_DB_SCHEMA_VERSION};"))?;
        self.conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3);",
            params![
                "meta.schema_version",
                CURRENT_DB_SCHEMA_VERSION.to_string(),
                meta_now
            ],
        )?;
        self.conn.execute(
            "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3);",
            params!["meta.app_version", APP_VERSION, meta_now],
        )?;

        Ok(())
    }

    fn seed_defaults(&self) -> Result<(), AppError> {
        let now = now_ms();
        let d = AppSettings::default();
        let defaults: [(&str, String); 10] = [
            (setting_keys::LEFT_PANE_RATIO, d.layout_left_pane_ratio.to_string()),
            (setting_keys::TODO_INCOMPLETE_SORT, "asc".to_string()),
            (setting_keys::TODO_COMPLETED_SORT, "desc".to_string()),
            (
                setting_keys::TODO_AUTO_COMPLETE_PARENT,
                if d.todo_auto_complete_parent { "true" } else { "false" }.to_string(),
            ),
            (setting_keys::PROJECT_SORT_BY, "created_at".to_string()),
            (setting_keys::PROJECT_SORT_ORDER, "desc".to_string()),
            (setting_keys::UI_THEME, "light".to_string()),
            (setting_keys::UI_FONT_SIZE, "medium".to_string()),
            (setting_keys::PROJECT_OPEN_TAB_MODE, "always_todo".to_string()),
            (
                setting_keys::NOTE_HOVER_HIGHLIGHT,
                if d.note_hover_highlight { "true" } else { "false" }.to_string(),
            ),
        ];

        for (key, value) in &defaults {
            self.conn.execute(
                "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3);",
                params![key, value, now],
            )?;
        }

        let existing_profile: Option<String> = self
            .conn
            .query_row("SELECT local_user_id FROM user_profile LIMIT 1;", [], |r| r.get(0))
            .optional()?;
        if existing_profile.is_none() {
            self.conn.execute(
                "INSERT INTO user_profile (local_user_id, display_name, avatar_path, remote_account_id, last_synced_at, updated_at)
                 VALUES (?1, ?2, NULL, NULL, NULL, ?3);",
                params![new_id(), "本地开发者", now],
            )?;
        }

        Ok(())
    }

    fn validate_description(description: &str) -> Result<(), AppError> {
        if description.chars().count() > MAX_PROJECT_DESCRIPTION_LENGTH {
            return Err(AppError::validation(format!(
                "项目简介不能超过 {MAX_PROJECT_DESCRIPTION_LENGTH} 字。"
            )));
        }
        Ok(())
    }

    // ==================== Projects ====================

    pub fn list_projects(&self) -> Result<Vec<ProjectWithStats>, AppError> {
        let mut stmt = self.conn.prepare(
            "SELECT
              p.id, p.title, p.description, p.mode, p.last_tab, p.is_pinned, p.pinned_at,
              p.manual_order, p.created_at, p.updated_at, p.deleted_at, p.sync_version, p.sync_status,
              (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL) AS todo_total_count,
              (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.is_completed = 0) AS todo_incomplete_count,
              (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at IS NULL) AS note_paragraph_count
             FROM projects p
             WHERE p.deleted_at IS NULL
             ORDER BY p.created_at DESC;",
        )?;
        let rows = stmt.query_map([], map_project_with_stats)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn get_project(&self, id: &str) -> Result<Option<Project>, AppError> {
        let project = self
            .conn
            .query_row(
                "SELECT id, title, description, mode, last_tab, is_pinned, pinned_at,
                        manual_order, created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM projects WHERE id = ?1 AND deleted_at IS NULL;",
                params![id],
                map_project,
            )
            .optional()?;
        Ok(project)
    }

    pub fn create_project(&mut self, input: &CreateProjectInput) -> Result<ProjectWithStats, AppError> {
        let title = input.title.trim();
        if title.is_empty() {
            return Err(AppError::validation("项目标题不能为空。"));
        }
        let mode = input.mode.unwrap_or(ProjectMode::Todo);
        let description = input.description.as_deref().unwrap_or("").trim();
        Self::validate_description(description)?;

        let id = new_id();
        let now = now_ms();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let next_manual_order: i32 = tx.query_row(
            "SELECT COALESCE(MIN(manual_order), 1) - 1 FROM projects WHERE deleted_at IS NULL;",
            [],
            |r| r.get(0),
        )?;
        tx.execute(
            "INSERT INTO projects (id, title, description, mode, last_tab, is_pinned, pinned_at, manual_order, created_at, updated_at, deleted_at, sync_version, sync_status)
             VALUES (?1, ?2, ?3, ?4, 'todo', 0, NULL, ?5, ?6, ?6, NULL, 0, 'local');",
            params![id, title, description, mode.as_db(), next_manual_order, now],
        )?;
        let created = get_project_stats_row(&tx, &id)?
            .ok_or_else(|| AppError::storage("新建项目后读取失败。"))?;
        tx.commit()?;
        Ok(created)
    }

    pub fn update_project(&mut self, input: &UpdateProjectInput) -> Result<ProjectWithStats, AppError> {
        let existing = self
            .get_project(&input.id)?
            .ok_or_else(|| AppError::not_found("项目不存在或已被删除。"))?;

        let next_title = match &input.title {
            Some(t) => t.trim().to_string(),
            None => existing.title.clone(),
        };
        if next_title.is_empty() {
            return Err(AppError::validation("项目标题不能为空。"));
        }
        let next_description = match &input.description {
            Some(d) => d.trim().to_string(),
            None => existing.description.clone(),
        };
        Self::validate_description(&next_description)?;

        let now = now_ms();
        let pin_changed = input.is_pinned.is_some() && input.is_pinned != Some(existing.is_pinned);
        let next_is_pinned = if pin_changed {
            input.is_pinned.unwrap_or(existing.is_pinned)
        } else {
            existing.is_pinned
        };
        let content_changed =
            next_title != existing.title || next_description != existing.description;
        let next_updated_at = if content_changed {
            now
        } else {
            existing.updated_at
        };

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let next_pinned_at = if pin_changed {
            if next_is_pinned {
                let max_existing: i64 = tx.query_row(
                    "SELECT COALESCE(MAX(pinned_at), 0) FROM projects WHERE deleted_at IS NULL AND is_pinned = 1;",
                    [],
                    |r| r.get(0),
                )?;
                Some(now.max(max_existing.saturating_add(1)))
            } else {
                None
            }
        } else {
            existing.pinned_at
        };
        tx.execute(
            "UPDATE projects
             SET title = ?1, description = ?2, is_pinned = ?3, pinned_at = ?4, updated_at = ?5,
                 sync_version = sync_version + 1, sync_status = 'dirty'
             WHERE id = ?6 AND deleted_at IS NULL;",
            params![
                next_title,
                next_description,
                next_is_pinned as i32,
                next_pinned_at,
                next_updated_at,
                input.id
            ],
        )?;
        let updated = get_project_stats_row(&tx, &input.id)?
            .ok_or_else(|| AppError::not_found("项目不存在或已被删除。"))?;
        tx.commit()?;
        Ok(updated)
    }

    pub fn reorder_projects(&mut self, ordered_ids: &[String]) -> Result<Vec<ProjectWithStats>, AppError> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing_ids: Vec<String> = {
            let mut stmt = tx.prepare(
                "SELECT id FROM projects WHERE deleted_at IS NULL AND is_pinned = 0 ORDER BY manual_order ASC, created_at DESC, id ASC;",
            )?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let valid_set: HashSet<&str> = existing_ids.iter().map(String::as_str).collect();
        let mut seen: HashSet<String> = HashSet::new();
        let mut final_order: Vec<String> = Vec::with_capacity(existing_ids.len());

        for id in ordered_ids {
            if valid_set.contains(id.as_str()) && seen.insert(id.clone()) {
                final_order.push(id.clone());
            }
        }
        for id in existing_ids {
            if seen.insert(id.clone()) {
                final_order.push(id);
            }
        }

        for (index, id) in final_order.iter().enumerate() {
            tx.execute(
                "UPDATE projects SET manual_order = ?1, sync_version = sync_version + 1, sync_status = 'dirty'
                 WHERE id = ?2 AND deleted_at IS NULL AND is_pinned = 0;",
                params![index as i32, id],
            )?;
        }
        tx.commit()?;
        self.list_projects()
    }

    pub fn delete_project(&mut self, id: &str) -> Result<(), AppError> {
        if self.get_project(id)?.is_none() {
            return Ok(());
        }
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let now = next_project_delete_ts_tx(&tx, id)?;
        tx.execute(
            "UPDATE projects SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE todo_items SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE project_id = ?2 AND deleted_at IS NULL;",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE todo_attachments SET deleted_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE project_id = ?2 AND deleted_at IS NULL;",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE note_paragraphs SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE project_id = ?2 AND deleted_at IS NULL;",
            params![now, id],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn update_project_last_tab(&mut self, id: &str, tab: WorkspaceTab) -> Result<(), AppError> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Intentionally do NOT modify updated_at so sorting by updatedAt is unaffected
        tx.execute(
            "UPDATE projects SET last_tab = ?1 WHERE id = ?2 AND deleted_at IS NULL;",
            params![tab.as_db(), id],
        )?;
        tx.commit()?;
        Ok(())
    }

    // ==================== Todo Items ====================

    pub fn list_todos_by_project(&self, project_id: &str) -> Result<Vec<TodoItem>, AppError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, parent_id, depth, content, is_completed, completed_at,
                    created_at, updated_at, deleted_at, sync_version, sync_status
             FROM todo_items
             WHERE project_id = ?1 AND deleted_at IS NULL
             ORDER BY created_at ASC, id ASC;",
        )?;
        let rows = stmt.query_map(params![project_id], map_todo)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn get_todo_project_id(&self, id: &str) -> Result<Option<String>, AppError> {
        let pid = self
            .conn
            .query_row(
                "SELECT project_id FROM todo_items WHERE id = ?1;",
                params![id],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        Ok(pid)
    }

    pub fn create_todo(&mut self, input: &CreateTodoInput) -> Result<TodoItem, AppError> {
        if self.get_project(&input.project_id)?.is_none() {
            return Err(AppError::not_found("所属项目不存在。"));
        }
        let content = input.content.trim();
        if content.is_empty() {
            return Err(AppError::validation("待办内容不能为空。"));
        }

        let parent_depth = if let Some(parent_id) = input.parent_id.as_deref() {
            let depth: Option<i32> = self
                .conn
                .query_row(
                    "SELECT depth FROM todo_items WHERE id = ?1 AND project_id = ?2 AND deleted_at IS NULL;",
                    params![parent_id, input.project_id],
                    |r| r.get(0),
                )
                .optional()?;
            let d = depth.ok_or_else(|| AppError::not_found("父级待办不存在或不属于当前项目。"))?;
            Some(d)
        } else {
            None
        };

        let depth = compute_child_depth(parent_depth)?;
        let id = new_id();
        let now = now_ms();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT INTO todo_items (id, project_id, parent_id, depth, content, is_completed, completed_at, created_at, updated_at, deleted_at, sync_version, sync_status)
             VALUES (?1, ?2, ?3, ?4, ?5, 0, NULL, ?6, ?6, NULL, 0, 'local');",
            params![id, input.project_id, input.parent_id, depth, content, now],
        )?;
        touch_project_tx(&tx, &input.project_id, now)?;
        let created = query_todo_by_id(&tx, &id)?
            .ok_or_else(|| AppError::storage("新建待办后读取失败。"))?;
        tx.commit()?;
        Ok(created)
    }

    pub fn update_todo_content(&mut self, input: &UpdateTodoContentInput) -> Result<TodoItem, AppError> {
        let content = input.content.trim();
        if content.is_empty() {
            return Err(AppError::validation("待办内容不能为空。"));
        }
        let existing = self
            .conn
            .query_row(
                "SELECT id, project_id, parent_id, depth, content, is_completed, completed_at,
                        created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM todo_items WHERE id = ?1 AND deleted_at IS NULL;",
                params![input.id],
                map_todo,
            )
            .optional()?
            .ok_or_else(|| AppError::not_found("待办事项不存在。"))?;

        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE todo_items SET content = ?1, updated_at = ?2, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?3;",
            params![content, now, input.id],
        )?;
        touch_project_tx(&tx, &existing.project_id, now)?;
        let updated = query_todo_by_id(&tx, &input.id)?
            .ok_or_else(|| AppError::not_found("待办事项不存在。"))?;
        tx.commit()?;
        Ok(updated)
    }

    pub fn toggle_todo_complete(
        &mut self,
        input: &ToggleTodoCompleteInput,
    ) -> Result<ToggleTodoCompleteResult, AppError> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, project_id, parent_id, depth, content, is_completed, completed_at,
                        created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM todo_items WHERE id = ?1 AND deleted_at IS NULL;",
                params![input.id],
                map_todo,
            )
            .optional()?
            .ok_or_else(|| AppError::not_found("待办事项不存在。"))?;

        let now = now_ms();
        let completed_at = if input.is_completed { Some(now) } else { None };
        let auto_complete_parent = input.auto_complete_parent.unwrap_or(false);
        let mut auto_completed_parent_ids = Vec::new();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE todo_items
             SET is_completed = ?1, completed_at = ?2, updated_at = ?3,
                 sync_version = sync_version + 1, sync_status = 'dirty'
             WHERE id = ?4;",
            params![input.is_completed as i32, completed_at, now, input.id],
        )?;

        if input.is_completed && auto_complete_parent {
            if let Some(start_parent) = existing.parent_id.clone() {
                let mut all_items = list_todos_tx(&tx, &existing.project_id)?;
                let mut current_parent_id = Some(start_parent);
                while let Some(pid) = current_parent_id {
                    let parent_opt = all_items
                        .iter()
                        .position(|t| t.id == pid);
                    let Some(parent_idx) = parent_opt else {
                        break;
                    };
                    if all_items[parent_idx].is_completed {
                        break;
                    }
                    if !should_auto_complete_parent(&all_items, &pid) {
                        break;
                    }
                    tx.execute(
                        "UPDATE todo_items
                         SET is_completed = 1, completed_at = ?1, updated_at = ?1,
                             sync_version = sync_version + 1, sync_status = 'dirty'
                         WHERE id = ?2;",
                        params![now, pid],
                    )?;
                    all_items[parent_idx].is_completed = true;
                    all_items[parent_idx].completed_at = Some(now);
                    let next_parent = all_items[parent_idx].parent_id.clone();
                    auto_completed_parent_ids.push(pid);
                    current_parent_id = next_parent;
                }
            }
        }

        touch_project_tx(&tx, &existing.project_id, now)?;
        let updated_todo = query_todo_by_id(&tx, &input.id)?
            .ok_or_else(|| AppError::not_found("待办事项不存在。"))?;
        tx.commit()?;

        Ok(ToggleTodoCompleteResult {
            updated_todo,
            auto_completed_parent_ids,
        })
    }

    pub fn delete_todo(&mut self, id: &str) -> Result<DeleteTodoResult, AppError> {
        let project_id: Option<String> = self
            .conn
            .query_row(
                "SELECT project_id FROM todo_items WHERE id = ?1 AND deleted_at IS NULL;",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(project_id) = project_id else {
            return Ok(DeleteTodoResult {
                deleted_todo_ids: Vec::new(),
                deleted_attachment_ids: Vec::new(),
            });
        };

        let project_todos = self.list_todos_by_project(&project_id)?;
        let ids_to_delete = collect_subtree_ids(&project_todos, id);
        let mut deleted_attachment_ids = Vec::new();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let now = next_project_delete_ts_tx(&tx, &project_id)?;
        for todo_id in &ids_to_delete {
            let att_ids: Vec<String> = {
                let mut stmt = tx.prepare(
                    "SELECT id FROM todo_attachments WHERE todo_id = ?1 AND deleted_at IS NULL;",
                )?;
                let rows = stmt.query_map(params![todo_id], |r| r.get::<_, String>(0))?;
                rows.collect::<Result<Vec<_>, _>>()?
            };
            deleted_attachment_ids.extend(att_ids);

            tx.execute(
                "UPDATE todo_attachments SET deleted_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty'
                 WHERE todo_id = ?2 AND deleted_at IS NULL;",
                params![now, todo_id],
            )?;
            tx.execute(
                "UPDATE todo_items SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty'
                 WHERE id = ?2;",
                params![now, todo_id],
            )?;
        }
        touch_project_tx(&tx, &project_id, now)?;
        tx.commit()?;

        Ok(DeleteTodoResult {
            deleted_todo_ids: ids_to_delete,
            deleted_attachment_ids,
        })
    }

    // ==================== Attachments ====================

    pub fn list_attachments_by_project(
        &self,
        project_id: &str,
    ) -> Result<Vec<TodoAttachment>, AppError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, todo_id, file_name, relative_path, mime_type,
                    file_size, created_at, deleted_at, sync_version, sync_status
             FROM todo_attachments
             WHERE project_id = ?1 AND deleted_at IS NULL
             ORDER BY created_at ASC, id ASC;",
        )?;
        let rows = stmt.query_map(params![project_id], map_attachment)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn get_attachment(&self, id: &str) -> Result<Option<TodoAttachment>, AppError> {
        let att = self
            .conn
            .query_row(
                "SELECT id, project_id, todo_id, file_name, relative_path, mime_type,
                        file_size, created_at, deleted_at, sync_version, sync_status
                 FROM todo_attachments WHERE id = ?1 AND deleted_at IS NULL;",
                params![id],
                map_attachment,
            )
            .optional()?;
        Ok(att)
    }

    pub fn create_attachment(
        &mut self,
        input: CreateAttachmentRecordInput,
    ) -> Result<TodoAttachment, AppError> {
        let exists: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM todo_items WHERE id = ?1 AND project_id = ?2 AND deleted_at IS NULL;",
                params![input.todo_id, input.project_id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(AppError::not_found("目标待办事项不存在。"));
        }

        let id = input.id.unwrap_or_else(new_id);
        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT INTO todo_attachments (id, project_id, todo_id, file_name, relative_path, mime_type, file_size, created_at, deleted_at, sync_version, sync_status)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL, 0, 'local');",
            params![
                id,
                input.project_id,
                input.todo_id,
                input.file_name,
                input.relative_path,
                input.mime_type,
                input.file_size,
                now
            ],
        )?;
        touch_project_tx(&tx, &input.project_id, now)?;
        let created = tx.query_row(
            "SELECT id, project_id, todo_id, file_name, relative_path, mime_type,
                    file_size, created_at, deleted_at, sync_version, sync_status
             FROM todo_attachments WHERE id = ?1;",
            params![id],
            map_attachment,
        )?;
        tx.commit()?;
        Ok(created)
    }

    pub fn delete_attachment(&mut self, id: &str) -> Result<Option<TodoAttachment>, AppError> {
        let Some(existing) = self.get_attachment(id)? else {
            return Ok(None);
        };
        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE todo_attachments SET deleted_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
            params![now, id],
        )?;
        touch_project_tx(&tx, &existing.project_id, now)?;
        tx.commit()?;
        Ok(Some(existing))
    }

    // ==================== Note Paragraphs ====================

    pub fn list_note_paragraphs_by_project(
        &self,
        project_id: &str,
    ) -> Result<Vec<NoteParagraph>, AppError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, project_id, order_index, content, is_archived, archived_at,
                    created_at, updated_at, deleted_at, sync_version, sync_status
             FROM note_paragraphs
             WHERE project_id = ?1 AND deleted_at IS NULL
             ORDER BY order_index ASC, created_at ASC, id ASC;",
        )?;
        let rows = stmt.query_map(params![project_id], map_paragraph)?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    pub fn get_note_project_id(&self, id: &str) -> Result<Option<String>, AppError> {
        let pid = self
            .conn
            .query_row(
                "SELECT project_id FROM note_paragraphs WHERE id = ?1;",
                params![id],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        Ok(pid)
    }

    pub fn create_note_paragraph(
        &mut self,
        input: &CreateNoteParagraphInput,
    ) -> Result<NoteParagraph, AppError> {
        if self.get_project(&input.project_id)?.is_none() {
            return Err(AppError::not_found("所属项目不存在。"));
        }
        let id = new_id();
        let now = now_ms();
        let content = input.content.as_deref().unwrap_or("");

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing = list_paragraphs_tx(&tx, &input.project_id)?;
        let mut insert_index = existing.len() as i32;

        if let Some(after_id) = input.after_paragraph_id.as_deref() {
            if let Some(after_idx) = existing.iter().position(|p| p.id == after_id) {
                insert_index = (after_idx + 1) as i32;
                for i in (after_idx + 1)..existing.len() {
                    tx.execute(
                        "UPDATE note_paragraphs SET order_index = ?1 WHERE id = ?2;",
                        params![(i + 1) as i32, existing[i].id],
                    )?;
                }
            }
        }

        tx.execute(
            "INSERT INTO note_paragraphs (id, project_id, order_index, content, is_archived, archived_at, created_at, updated_at, deleted_at, sync_version, sync_status)
             VALUES (?1, ?2, ?3, ?4, 0, NULL, ?5, ?5, NULL, 0, 'local');",
            params![id, input.project_id, insert_index, content, now],
        )?;
        reindex_paragraphs_tx(&tx, &input.project_id)?;
        touch_project_tx(&tx, &input.project_id, now)?;
        let created = query_paragraph_by_id(&tx, &id)?
            .ok_or_else(|| AppError::storage("新建笔记段落后读取失败。"))?;
        tx.commit()?;
        Ok(created)
    }

    pub fn split_note_paragraph(
        &mut self,
        input: &SplitNoteParagraphInput,
    ) -> Result<SplitNoteParagraphResult, AppError> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, project_id, order_index, content, is_archived, archived_at,
                        created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM note_paragraphs WHERE id = ?1 AND deleted_at IS NULL;",
                params![input.paragraph_id],
                map_paragraph,
            )
            .optional()?
            .ok_or_else(|| AppError::not_found("段落不存在。"))?;

        let now = now_ms();
        let new_id_val = new_id();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Preserve original created_at on the first paragraph
        tx.execute(
            "UPDATE note_paragraphs SET content = ?1, updated_at = ?2, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?3;",
            params![input.before_content, now, existing.id],
        )?;

        let all = list_paragraphs_tx(&tx, &existing.project_id)?;
        let next_index = all
            .iter()
            .position(|p| p.id == existing.id)
            .map(|i| i + 1)
            .unwrap_or((existing.order_index + 1).max(0) as usize);

        for i in next_index..all.len() {
            tx.execute(
                "UPDATE note_paragraphs SET order_index = ?1 WHERE id = ?2;",
                params![(i + 1) as i32, all[i].id],
            )?;
        }

        tx.execute(
            "INSERT INTO note_paragraphs (id, project_id, order_index, content, is_archived, archived_at, created_at, updated_at, deleted_at, sync_version, sync_status)
             VALUES (?1, ?2, ?3, ?4, 0, NULL, ?5, ?5, NULL, 0, 'local');",
            params![new_id_val, existing.project_id, next_index as i32, input.after_content, now],
        )?;

        reindex_paragraphs_tx(&tx, &existing.project_id)?;
        touch_project_tx(&tx, &existing.project_id, now)?;

        let updated_paragraph = query_paragraph_by_id(&tx, &existing.id)?
            .ok_or_else(|| AppError::not_found("段落不存在。"))?;
        let new_paragraph = query_paragraph_by_id(&tx, &new_id_val)?
            .ok_or_else(|| AppError::storage("拆分段落后读取新段落失败。"))?;
        tx.commit()?;

        Ok(SplitNoteParagraphResult {
            updated_paragraph,
            new_paragraph,
        })
    }

    pub fn update_note_paragraph(
        &mut self,
        input: &UpdateNoteParagraphInput,
    ) -> Result<NoteParagraph, AppError> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, project_id, order_index, content, is_archived, archived_at,
                        created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM note_paragraphs WHERE id = ?1 AND deleted_at IS NULL;",
                params![input.id],
                map_paragraph,
            )
            .optional()?
            .ok_or_else(|| AppError::not_found("段落不存在。"))?;

        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // Preserve created_at strictly
        tx.execute(
            "UPDATE note_paragraphs SET content = ?1, updated_at = ?2, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?3;",
            params![input.content, now, input.id],
        )?;
        touch_project_tx(&tx, &existing.project_id, now)?;
        let updated = query_paragraph_by_id(&tx, &input.id)?
            .ok_or_else(|| AppError::not_found("段落不存在。"))?;
        tx.commit()?;
        Ok(updated)
    }

    pub fn set_note_paragraph_archived(
        &mut self,
        id: &str,
        is_archived: bool,
    ) -> Result<NoteParagraph, AppError> {
        let existing = self
            .conn
            .query_row(
                "SELECT id, project_id, order_index, content, is_archived, archived_at,
                        created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM note_paragraphs WHERE id = ?1 AND deleted_at IS NULL;",
                params![id],
                map_paragraph,
            )
            .optional()?
            .ok_or_else(|| AppError::not_found("段落不存在或已被删除。"))?;

        let now = now_ms();
        let archived_at = if is_archived { Some(now) } else { None };
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE note_paragraphs SET is_archived = ?1, archived_at = ?2, updated_at = ?3,
                 sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?4;",
            params![is_archived as i32, archived_at, now, id],
        )?;
        touch_project_tx(&tx, &existing.project_id, now)?;
        let updated = query_paragraph_by_id(&tx, id)?
            .ok_or_else(|| AppError::not_found("段落不存在或已被删除。"))?;
        tx.commit()?;
        Ok(updated)
    }

    pub fn delete_note_paragraph(&mut self, id: &str) -> Result<(), AppError> {
        let row: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT project_id, content FROM note_paragraphs WHERE id = ?1 AND deleted_at IS NULL;",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((project_id, content)) = row else {
            return Ok(());
        };
        let now = now_ms();
        let is_blank = content.trim().is_empty();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if is_blank {
            tx.execute("DELETE FROM note_paragraphs WHERE id = ?1;", params![id])?;
        } else {
            tx.execute(
                "UPDATE note_paragraphs SET deleted_at = ?1, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
                params![now, id],
            )?;
        }
        reindex_paragraphs_tx(&tx, &project_id)?;
        touch_project_tx(&tx, &project_id, now)?;
        tx.commit()?;
        Ok(())
    }

    // ==================== Recycle Bin ====================

    pub fn list_recycle_bin(&self) -> Result<RecycleBinSnapshot, AppError> {
        let projects = {
            let mut stmt = self.conn.prepare(
                "SELECT
                  p.id, p.title, p.description, p.mode, p.last_tab, p.is_pinned, p.pinned_at,
                  p.manual_order, p.created_at, p.updated_at, p.deleted_at, p.sync_version, p.sync_status,
                  (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at = p.deleted_at) AS todo_count,
                  (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at = p.deleted_at) AS note_count
                 FROM projects p
                 WHERE p.deleted_at IS NOT NULL
                 ORDER BY p.deleted_at DESC, p.id ASC;",
            )?;
            let rows = stmt.query_map([], |row| {
                let project = map_project(row)?;
                let deleted_at = project.deleted_at.unwrap_or(0);
                Ok(DeletedProjectEntry {
                    project,
                    todo_count: row.get(13)?,
                    note_paragraph_count: row.get(14)?,
                    deleted_at,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let todos = {
            let mut stmt = self.conn.prepare(
                "SELECT
                  t.id, t.project_id, t.parent_id, t.depth, t.content, t.is_completed, t.completed_at,
                  t.created_at, t.updated_at, t.deleted_at, t.sync_version, t.sync_status,
                  p.title AS project_title,
                  (SELECT COUNT(*) FROM todo_attachments a WHERE a.todo_id = t.id AND a.deleted_at = t.deleted_at) AS attachment_count
                 FROM todo_items t
                 INNER JOIN projects p ON p.id = t.project_id
                 WHERE t.deleted_at IS NOT NULL AND p.deleted_at IS NULL
                 ORDER BY t.deleted_at DESC, t.created_at DESC, t.id ASC;",
            )?;
            let rows = stmt.query_map([], |row| {
                let todo = map_todo(row)?;
                let deleted_at = todo.deleted_at.unwrap_or(0);
                Ok(DeletedTodoEntry {
                    todo,
                    project_title: row.get::<_, String>(12)?,
                    attachment_count: row.get(13)?,
                    deleted_at,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let notes = {
            let mut stmt = self.conn.prepare(
                "SELECT
                  n.id, n.project_id, n.order_index, n.content, n.is_archived, n.archived_at,
                  n.created_at, n.updated_at, n.deleted_at, n.sync_version, n.sync_status,
                  p.title AS project_title
                 FROM note_paragraphs n
                 INNER JOIN projects p ON p.id = n.project_id
                 WHERE n.deleted_at IS NOT NULL AND p.deleted_at IS NULL
                 ORDER BY n.deleted_at DESC, n.created_at DESC, n.id ASC;",
            )?;
            let rows = stmt.query_map([], |row| {
                let paragraph = map_paragraph(row)?;
                let deleted_at = paragraph.deleted_at.unwrap_or(0);
                Ok(DeletedNoteEntry {
                    paragraph,
                    project_title: row.get::<_, String>(11)?,
                    deleted_at,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        let attachments = {
            let mut stmt = self.conn.prepare(
                "SELECT
                  a.id, a.project_id, a.todo_id, a.file_name, a.relative_path, a.mime_type,
                  a.file_size, a.created_at, a.deleted_at, a.sync_version, a.sync_status,
                  p.title AS project_title,
                  COALESCE(t.content, '') AS todo_content,
                  CASE WHEN t.deleted_at IS NOT NULL THEN 1 ELSE 0 END AS todo_deleted
                 FROM todo_attachments a
                 INNER JOIN projects p ON p.id = a.project_id
                 LEFT JOIN todo_items t ON t.id = a.todo_id
                 WHERE a.deleted_at IS NOT NULL
                   AND p.deleted_at IS NULL
                   AND (t.deleted_at IS NULL OR a.deleted_at <> t.deleted_at)
                 ORDER BY a.deleted_at DESC, a.created_at DESC, a.id ASC;",
            )?;
            let rows = stmt.query_map([], |row| {
                let attachment = map_attachment(row)?;
                let deleted_at = attachment.deleted_at.unwrap_or(0);
                let todo_deleted_i: i32 = row.get(13)?;
                Ok(DeletedAttachmentEntry {
                    attachment,
                    project_title: row.get::<_, String>(11)?,
                    todo_content: row.get::<_, String>(12)?,
                    todo_deleted: todo_deleted_i != 0,
                    deleted_at,
                })
            })?;
            rows.collect::<Result<Vec<_>, _>>()?
        };

        Ok(RecycleBinSnapshot {
            projects,
            todos,
            notes,
            attachments,
        })
    }

    pub fn restore_project(&mut self, id: &str) -> Result<ProjectWithStats, AppError> {
        let deleted_ts: Option<i64> = self
            .conn
            .query_row(
                "SELECT deleted_at FROM projects WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(deleted_ts) = deleted_ts else {
            return Err(AppError::not_found("回收站中未找到该项目。"));
        };
        let now = now_ms();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE projects SET deleted_at = NULL, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
            params![now, id],
        )?;
        // Only restore child records deleted in the exact same batch timestamp
        tx.execute(
            "UPDATE todo_items SET deleted_at = NULL, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty'
             WHERE project_id = ?2 AND deleted_at = ?3;",
            params![now, id, deleted_ts],
        )?;
        tx.execute(
            "UPDATE todo_attachments SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty'
             WHERE project_id = ?1 AND deleted_at = ?2;",
            params![id, deleted_ts],
        )?;
        tx.execute(
            "UPDATE note_paragraphs SET deleted_at = NULL, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty'
             WHERE project_id = ?2 AND deleted_at = ?3;",
            params![now, id, deleted_ts],
        )?;
        reindex_paragraphs_tx(&tx, id)?;

        let restored = get_project_stats_row(&tx, id)?
            .ok_or_else(|| AppError::storage("恢复项目后加载失败。"))?;
        tx.commit()?;
        Ok(restored)
    }

    pub fn restore_todo(&mut self, id: &str) -> Result<TodoItem, AppError> {
        let target = self
            .conn
            .query_row(
                "SELECT id, project_id, parent_id, depth, content, is_completed, completed_at,
                        created_at, updated_at, deleted_at, sync_version, sync_status
                 FROM todo_items WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                map_todo,
            )
            .optional()?
            .ok_or_else(|| AppError::not_found("回收站中未找到该待办事项。"))?;

        let project_alive: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM projects WHERE id = ?1 AND deleted_at IS NULL;",
                params![target.project_id],
                |r| r.get(0),
            )
            .optional()?;
        if project_alive.is_none() {
            return Err(AppError::validation("所属项目已被删除，请先恢复项目。"));
        }

        let deleted_ts = target.deleted_at.unwrap_or(0);
        let now = now_ms();

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;

        // Walk ancestor chain to restore soft-deleted ancestors or promote orphaned node to L1
        let mut soft_deleted_ancestors: Vec<(String, i64)> = Vec::new();
        let mut promote_root_id: Option<String> = None;
        let mut promote_original_depth: i32 = 1;

        let mut cursor = target.clone();
        let mut visited_anc: HashSet<String> = HashSet::new();
        visited_anc.insert(cursor.id.clone());

        while let Some(parent_id) = cursor.parent_id.clone() {
            if !visited_anc.insert(parent_id.clone()) {
                promote_root_id = Some(cursor.id.clone());
                promote_original_depth = cursor.depth;
                break;
            }

            let parent_opt = query_todo_by_id(&tx, &parent_id)?;
            match parent_opt {
                None => {
                    // Parent physically purged; promote current node to L1 root
                    promote_root_id = Some(cursor.id.clone());
                    promote_original_depth = cursor.depth;
                    break;
                }
                Some(parent) if parent.deleted_at.is_some() => {
                    soft_deleted_ancestors.push((parent.id.clone(), parent.deleted_at.unwrap_or(0)));
                    cursor = parent;
                }
                Some(_) => {
                    // Reached a living ancestor
                    break;
                }
            }
        }

        for (anc_id, anc_deleted_at) in soft_deleted_ancestors.into_iter().rev() {
            tx.execute(
                "UPDATE todo_items SET deleted_at = NULL, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
                params![now, anc_id],
            )?;
            tx.execute(
                "UPDATE todo_attachments SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty'
                 WHERE todo_id = ?1 AND deleted_at = ?2;",
                params![anc_id, anc_deleted_at],
            )?;
        }

        // Restore target and descendants deleted in the exact same batch timestamp
        let mut batch_ids: Vec<String> = Vec::new();
        let mut stack: Vec<String> = vec![id.to_string()];
        let mut visited_batch: HashSet<String> = HashSet::new();
        while let Some(current) = stack.pop() {
            if !visited_batch.insert(current.clone()) {
                continue;
            }
            let children: Vec<String> = {
                let mut stmt = tx.prepare(
                    "SELECT id FROM todo_items WHERE parent_id = ?1 AND deleted_at = ?2;",
                )?;
                let rows = stmt.query_map(params![current, deleted_ts], |r| r.get::<_, String>(0))?;
                rows.collect::<Result<Vec<_>, _>>()?
            };
            stack.extend(children);
            batch_ids.push(current);
        }

        for todo_id in &batch_ids {
            tx.execute(
                "UPDATE todo_items SET deleted_at = NULL, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
                params![now, todo_id],
            )?;
            tx.execute(
                "UPDATE todo_attachments SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty'
                 WHERE todo_id = ?1 AND deleted_at = ?2;",
                params![todo_id, deleted_ts],
            )?;
        }

        if let Some(root_id) = promote_root_id {
            tx.execute(
                "UPDATE todo_items SET parent_id = NULL, depth = 1 WHERE id = ?1;",
                params![root_id],
            )?;
            shift_todo_subtree_depth_tx(&tx, &root_id, 1 - promote_original_depth)?;
        }

        touch_project_tx(&tx, &target.project_id, now)?;
        let restored = query_todo_by_id(&tx, id)?
            .ok_or_else(|| AppError::storage("恢复待办后加载失败。"))?;
        tx.commit()?;
        Ok(restored)
    }

    pub fn restore_note_paragraph(&mut self, id: &str) -> Result<NoteParagraph, AppError> {
        let project_id: Option<String> = self
            .conn
            .query_row(
                "SELECT project_id FROM note_paragraphs WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(project_id) = project_id else {
            return Err(AppError::not_found("回收站中未找到该笔记段落。"));
        };

        let project_alive: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM projects WHERE id = ?1 AND deleted_at IS NULL;",
                params![project_id],
                |r| r.get(0),
            )
            .optional()?;
        if project_alive.is_none() {
            return Err(AppError::validation("所属项目已被删除，请先恢复项目。"));
        }

        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE note_paragraphs SET deleted_at = NULL, updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
            params![now, id],
        )?;
        reindex_paragraphs_tx(&tx, &project_id)?;
        touch_project_tx(&tx, &project_id, now)?;
        let restored = query_paragraph_by_id(&tx, id)?
            .ok_or_else(|| AppError::storage("恢复笔记段落后加载失败。"))?;
        tx.commit()?;
        Ok(restored)
    }

    pub fn purge_project(&mut self, id: &str) -> Result<Vec<String>, AppError> {
        let exists: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM projects WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Ok(Vec::new());
        }

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut paths_set: HashSet<String> = HashSet::new();
        {
            let mut stmt =
                tx.prepare("SELECT relative_path FROM todo_attachments WHERE project_id = ?1;")?;
            let rows = stmt.query_map(params![id], |r| r.get::<_, String>(0))?;
            for r in rows {
                paths_set.insert(r?);
            }
        }
        tx.execute(
            "DELETE FROM projects WHERE id = ?1 AND deleted_at IS NOT NULL;",
            params![id],
        )?;
        tx.commit()?;
        Ok(paths_set.into_iter().collect())
    }

    pub fn purge_todo(&mut self, id: &str) -> Result<Vec<String>, AppError> {
        let exists: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM todo_items WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Ok(Vec::new());
        }

        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let all_ids = collect_all_descendant_todo_ids_tx(&tx, id)?;
        let mut paths_set: HashSet<String> = HashSet::new();
        for todo_id in &all_ids {
            let mut stmt =
                tx.prepare("SELECT relative_path FROM todo_attachments WHERE todo_id = ?1;")?;
            let rows = stmt.query_map(params![todo_id], |r| r.get::<_, String>(0))?;
            for r in rows {
                paths_set.insert(r?);
            }
        }
        tx.execute(
            "DELETE FROM todo_items WHERE id = ?1 AND deleted_at IS NOT NULL;",
            params![id],
        )?;
        tx.commit()?;
        Ok(paths_set.into_iter().collect())
    }

    pub fn purge_note_paragraph(&mut self, id: &str) -> Result<(), AppError> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "DELETE FROM note_paragraphs WHERE id = ?1 AND deleted_at IS NOT NULL;",
            params![id],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn restore_attachment(&mut self, id: &str) -> Result<TodoAttachment, AppError> {
        let info: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT project_id, todo_id FROM todo_attachments WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((project_id, todo_id)) = info else {
            return Err(AppError::not_found("回收站中未找到该图片附件。"));
        };

        let project_alive: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM projects WHERE id = ?1 AND deleted_at IS NULL;",
                params![project_id],
                |r| r.get(0),
            )
            .optional()?;
        if project_alive.is_none() {
            return Err(AppError::validation("所属项目已被删除，请先恢复项目。"));
        }

        let todo_alive: Option<String> = self
            .conn
            .query_row(
                "SELECT id FROM todo_items WHERE id = ?1 AND deleted_at IS NULL;",
                params![todo_id],
                |r| r.get(0),
            )
            .optional()?;
        if todo_alive.is_none() {
            return Err(AppError::validation("所属待办已被删除，请先恢复对应待办。"));
        }

        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE todo_attachments SET deleted_at = NULL, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?1;",
            params![id],
        )?;
        touch_project_tx(&tx, &project_id, now)?;
        let restored = tx.query_row(
            "SELECT id, project_id, todo_id, file_name, relative_path, mime_type,
                    file_size, created_at, deleted_at, sync_version, sync_status
             FROM todo_attachments WHERE id = ?1;",
            params![id],
            map_attachment,
        )?;
        tx.commit()?;
        Ok(restored)
    }

    pub fn purge_attachment(&mut self, id: &str) -> Result<Option<String>, AppError> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let rel_path: Option<String> = tx
            .query_row(
                "SELECT relative_path FROM todo_attachments WHERE id = ?1 AND deleted_at IS NOT NULL;",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(rel_path) = rel_path else {
            return Ok(None);
        };

        tx.execute(
            "DELETE FROM todo_attachments WHERE id = ?1 AND deleted_at IS NOT NULL;",
            params![id],
        )?;

        let still_referenced: i64 = tx.query_row(
            "SELECT COUNT(*) FROM todo_attachments WHERE relative_path = ?1;",
            params![rel_path],
            |r| r.get(0),
        )?;
        tx.commit()?;
        if still_referenced == 0 {
            Ok(Some(rel_path))
        } else {
            Ok(None)
        }
    }

    pub fn empty_recycle_bin(&mut self) -> Result<Vec<String>, AppError> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut paths_set: HashSet<String> = HashSet::new();

        for sql in [
            "SELECT relative_path FROM todo_attachments WHERE deleted_at IS NOT NULL;",
            "SELECT a.relative_path FROM todo_attachments a INNER JOIN projects p ON p.id = a.project_id WHERE p.deleted_at IS NOT NULL;",
            "SELECT a.relative_path FROM todo_attachments a INNER JOIN todo_items t ON t.id = a.todo_id WHERE t.deleted_at IS NOT NULL;",
        ] {
            let mut stmt = tx.prepare(sql)?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            for r in rows {
                paths_set.insert(r?);
            }
        }

        tx.execute("DELETE FROM projects WHERE deleted_at IS NOT NULL;", [])?;
        tx.execute("DELETE FROM todo_items WHERE deleted_at IS NOT NULL;", [])?;
        tx.execute("DELETE FROM note_paragraphs WHERE deleted_at IS NOT NULL;", [])?;
        tx.execute("DELETE FROM todo_attachments WHERE deleted_at IS NOT NULL;", [])?;
        tx.commit()?;
        Ok(paths_set.into_iter().collect())
    }

    // ==================== Settings ====================

    pub fn get_settings(&self) -> Result<AppSettings, AppError> {
        let mut map: HashMap<String, String> = HashMap::new();
        let mut stmt = self.conn.prepare("SELECT key, value FROM app_settings;")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        for r in rows {
            let (k, v) = r?;
            map.insert(k, v);
        }

        let defaults = AppSettings::default();
        let ratio = map
            .get(setting_keys::LEFT_PANE_RATIO)
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(defaults.layout_left_pane_ratio);
        let inc_sort = map.get(setting_keys::TODO_INCOMPLETE_SORT).map(String::as_str);
        let comp_sort = map.get(setting_keys::TODO_COMPLETED_SORT).map(String::as_str);
        let auto_complete = map.get(setting_keys::TODO_AUTO_COMPLETE_PARENT).map(String::as_str);
        let proj_sort_by = map.get(setting_keys::PROJECT_SORT_BY).map(String::as_str);
        let proj_sort_order = map.get(setting_keys::PROJECT_SORT_ORDER).map(String::as_str);
        let theme = map.get(setting_keys::UI_THEME).map(String::as_str);
        let font_size = map.get(setting_keys::UI_FONT_SIZE).map(String::as_str);
        let open_tab_mode = map.get(setting_keys::PROJECT_OPEN_TAB_MODE).map(String::as_str);
        let note_hover = map.get(setting_keys::NOTE_HOVER_HIGHLIGHT).map(String::as_str);
        let auto_check_updates = map.get(setting_keys::UPDATE_AUTO_CHECK).map(String::as_str);

        Ok(AppSettings {
            layout_left_pane_ratio: clamp_left_pane_ratio(ratio),
            todo_incomplete_sort: if inc_sort == Some("desc") {
                SortOrder::Desc
            } else {
                SortOrder::Asc
            },
            todo_completed_sort: if comp_sort == Some("asc") {
                SortOrder::Asc
            } else {
                SortOrder::Desc
            },
            todo_auto_complete_parent: matches!(auto_complete, Some("true") | Some("1")),
            project_sort_by: match proj_sort_by {
                Some("manual") => ProjectSortBy::Manual,
                Some("updated_at") => ProjectSortBy::UpdatedAt,
                Some("title") => ProjectSortBy::Title,
                _ => ProjectSortBy::CreatedAt,
            },
            project_sort_order: if proj_sort_order == Some("asc") {
                SortOrder::Asc
            } else {
                SortOrder::Desc
            },
            ui_theme: match theme {
                Some("dark") => ThemeMode::Dark,
                Some("system") => ThemeMode::System,
                _ => ThemeMode::Light,
            },
            ui_font_size: match font_size {
                Some("small") => FontSizeScale::Small,
                Some("large") => FontSizeScale::Large,
                _ => FontSizeScale::Medium,
            },
            project_open_tab_mode: if open_tab_mode == Some("last_visited") {
                ProjectOpenTabMode::LastVisited
            } else {
                ProjectOpenTabMode::AlwaysTodo
            },
            note_hover_highlight: !matches!(note_hover, Some("false") | Some("0")),
            auto_check_updates: !matches!(auto_check_updates, Some("false") | Some("0")),
        })
    }

    pub fn update_settings(&mut self, patch: &AppSettingsPatch) -> Result<AppSettings, AppError> {
        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let upsert = |key: &str, value: &str| -> Result<(), rusqlite::Error> {
            tx.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;",
                params![key, value, now],
            )?;
            Ok(())
        };

        if let Some(ratio) = patch.layout_left_pane_ratio {
            upsert(
                setting_keys::LEFT_PANE_RATIO,
                &clamp_left_pane_ratio(ratio).to_string(),
            )?;
        }
        if let Some(v) = patch.todo_incomplete_sort {
            upsert(
                setting_keys::TODO_INCOMPLETE_SORT,
                if v == SortOrder::Desc { "desc" } else { "asc" },
            )?;
        }
        if let Some(v) = patch.todo_completed_sort {
            upsert(
                setting_keys::TODO_COMPLETED_SORT,
                if v == SortOrder::Asc { "asc" } else { "desc" },
            )?;
        }
        if let Some(v) = patch.todo_auto_complete_parent {
            upsert(
                setting_keys::TODO_AUTO_COMPLETE_PARENT,
                if v { "true" } else { "false" },
            )?;
        }
        if let Some(v) = patch.project_sort_by {
            let s = match v {
                ProjectSortBy::Manual => "manual",
                ProjectSortBy::CreatedAt => "created_at",
                ProjectSortBy::UpdatedAt => "updated_at",
                ProjectSortBy::Title => "title",
            };
            upsert(setting_keys::PROJECT_SORT_BY, s)?;
        }
        if let Some(v) = patch.project_sort_order {
            upsert(
                setting_keys::PROJECT_SORT_ORDER,
                if v == SortOrder::Asc { "asc" } else { "desc" },
            )?;
        }
        if let Some(v) = patch.ui_theme {
            let s = match v {
                ThemeMode::Light => "light",
                ThemeMode::Dark => "dark",
                ThemeMode::System => "system",
            };
            upsert(setting_keys::UI_THEME, s)?;
        }
        if let Some(v) = patch.ui_font_size {
            let s = match v {
                FontSizeScale::Small => "small",
                FontSizeScale::Medium => "medium",
                FontSizeScale::Large => "large",
            };
            upsert(setting_keys::UI_FONT_SIZE, s)?;
        }
        if let Some(v) = patch.project_open_tab_mode {
            upsert(
                setting_keys::PROJECT_OPEN_TAB_MODE,
                if v == ProjectOpenTabMode::LastVisited {
                    "last_visited"
                } else {
                    "always_todo"
                },
            )?;
        }
        if let Some(v) = patch.note_hover_highlight {
            upsert(
                setting_keys::NOTE_HOVER_HIGHLIGHT,
                if v { "true" } else { "false" },
            )?;
        }
        if let Some(v) = patch.auto_check_updates {
            upsert(
                setting_keys::UPDATE_AUTO_CHECK,
                if v { "true" } else { "false" },
            )?;
        }

        tx.commit()?;
        self.get_settings()
    }

    // ==================== User Profile ====================

    pub fn get_user_profile(&self) -> Result<UserProfile, AppError> {
        let profile = self
            .conn
            .query_row(
                "SELECT local_user_id, display_name, avatar_path, remote_account_id, last_synced_at
                 FROM user_profile LIMIT 1;",
                [],
                |row| {
                    let remote_account_id: Option<String> = row.get(3)?;
                    Ok(UserProfile {
                        local_user_id: row.get(0)?,
                        display_name: row.get(1)?,
                        avatar_path: row.get(2)?,
                        is_authenticated: remote_account_id.is_some(),
                        remote_account_id,
                        last_synced_at: row.get(4)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| AppError::storage("用户资料未初始化。"))?;
        Ok(profile)
    }

    pub fn update_user_profile(&mut self, display_name: &str) -> Result<UserProfile, AppError> {
        let trimmed = display_name.trim();
        if trimmed.is_empty() {
            return Err(AppError::validation("昵称不能为空。"));
        }
        let clamped: String = trimmed.chars().take(40).collect();
        let profile = self.get_user_profile()?;
        let now = now_ms();
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute(
            "UPDATE user_profile SET display_name = ?1, updated_at = ?2 WHERE local_user_id = ?3;",
            params![clamped, now, profile.local_user_id],
        )?;
        tx.commit()?;
        self.get_user_profile()
    }

    #[cfg(test)]
    pub fn execute_raw(&self, sql: &str) -> Result<(), rusqlite::Error> {
        self.conn.execute_batch(sql)
    }
}

// ==================== Free Helpers (also used by backup sandbox) ====================

pub fn has_table(conn: &Connection, table_name: &str) -> Result<bool, AppError> {
    let found: Option<String> = conn
        .query_row(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?1;",
            params![table_name],
            |r| r.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}

fn has_column(conn: &Connection, table: &str, column: &str) -> Result<bool, AppError> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table});"))?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
    for col in rows {
        if col? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn read_schema_metadata(conn: &Connection) -> (i32, Option<String>) {
    let pragma_ver: i32 = conn
        .query_row("PRAGMA user_version;", [], |r| r.get::<_, i64>(0))
        .ok()
        .and_then(|v| if v > 0 { Some(v as i32) } else { None })
        .unwrap_or(0);

    let mut settings_schema_ver = 0i32;
    let mut app_version: Option<String> = None;

    if has_table(conn, "app_settings").unwrap_or(false) {
        if let Ok(Some(val)) = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'meta.schema_version';",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            if let Ok(parsed) = val.trim().parse::<i32>() {
                if parsed > 0 {
                    settings_schema_ver = parsed;
                }
            }
        }
        if let Ok(Some(val)) = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'meta.app_version';",
                [],
                |r| r.get::<_, String>(0),
            )
            .optional()
        {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                app_version = Some(trimmed.to_string());
            }
        }
    }

    (pragma_ver.max(settings_schema_ver), app_version)
}

pub fn assert_compatible_schema_on_conn(conn: &Connection) -> Result<(), AppError> {
    let (stored_schema, stored_app_version) = read_schema_metadata(conn);
    let version_cmp = stored_app_version
        .as_deref()
        .and_then(|v| compare_app_version(v, APP_VERSION));
    let is_newer_schema = stored_schema > CURRENT_DB_SCHEMA_VERSION;
    let is_newer_app = version_cmp == Some(Ordering::Greater);

    if is_newer_schema || is_newer_app {
        let label = stored_app_version.unwrap_or_else(|| format!("schema v{stored_schema}"));
        return Err(AppError::incompatible_version(format!(
            "检测到本地数据由更高版本（{label}）写入。旧版不兼容新版数据，请使用对应或更高版本的 DevMemo 打开。"
        )));
    }
    Ok(())
}

pub fn verify_required_tables_on_conn(conn: &Connection) -> Result<(), AppError> {
    for table in ["projects", "todo_items", "note_paragraphs", "app_settings"] {
        if !has_table(conn, table)? {
            return Err(AppError::backup(format!("备份数据库缺少必需数据表: {table}")));
        }
        let _: Option<i32> = conn
            .query_row(&format!("SELECT 1 FROM {table} LIMIT 1;"), [], |r| r.get(0))
            .optional()
            .map_err(|e| AppError::backup(format!("备份数据库表 {table} 不可读: {e}")))?;
    }
    Ok(())
}

pub fn verify_integrity_check_on_conn(conn: &Connection) -> Result<(), AppError> {
    let result: String = conn
        .query_row("PRAGMA integrity_check;", [], |r| r.get(0))
        .map_err(|e| AppError::backup(format!("备份数据库完整性检查失败: {e}")))?;
    if !result.eq_ignore_ascii_case("ok") {
        return Err(AppError::backup(format!(
            "备份数据库完整性校验未通过: {result}"
        )));
    }
    Ok(())
}

fn map_project(row: &Row<'_>) -> rusqlite::Result<Project> {
    let mode_s: String = row.get(3)?;
    let last_tab_s: String = row.get(4)?;
    let is_pinned_i: i32 = row.get(5)?;
    let sync_status_s: String = row.get(12)?;
    Ok(Project {
        id: row.get(0)?,
        title: row.get(1)?,
        description: row.get(2)?,
        mode: ProjectMode::from_db(&mode_s),
        last_tab: WorkspaceTab::from_db(&last_tab_s),
        is_pinned: is_pinned_i == 1,
        pinned_at: row.get(6)?,
        manual_order: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        deleted_at: row.get(10)?,
        sync_version: row.get(11)?,
        sync_status: SyncStatus::from_db(&sync_status_s),
    })
}

fn map_project_with_stats(row: &Row<'_>) -> rusqlite::Result<ProjectWithStats> {
    Ok(ProjectWithStats {
        project: map_project(row)?,
        todo_total_count: row.get(13)?,
        todo_incomplete_count: row.get(14)?,
        note_paragraph_count: row.get(15)?,
    })
}

fn map_todo(row: &Row<'_>) -> rusqlite::Result<TodoItem> {
    let is_completed_i: i32 = row.get(5)?;
    let sync_status_s: String = row.get(11)?;
    Ok(TodoItem {
        id: row.get(0)?,
        project_id: row.get(1)?,
        parent_id: row.get(2)?,
        depth: row.get(3)?,
        content: row.get(4)?,
        is_completed: is_completed_i == 1,
        completed_at: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        deleted_at: row.get(9)?,
        sync_version: row.get(10)?,
        sync_status: SyncStatus::from_db(&sync_status_s),
    })
}

fn map_attachment(row: &Row<'_>) -> rusqlite::Result<TodoAttachment> {
    let sync_status_s: String = row.get(10)?;
    Ok(TodoAttachment {
        id: row.get(0)?,
        project_id: row.get(1)?,
        todo_id: row.get(2)?,
        file_name: row.get(3)?,
        relative_path: row.get(4)?,
        mime_type: row.get(5)?,
        file_size: row.get(6)?,
        created_at: row.get(7)?,
        deleted_at: row.get(8)?,
        sync_version: row.get(9)?,
        sync_status: SyncStatus::from_db(&sync_status_s),
    })
}

fn map_paragraph(row: &Row<'_>) -> rusqlite::Result<NoteParagraph> {
    let is_archived_i: i32 = row.get(4)?;
    let sync_status_s: String = row.get(10)?;
    Ok(NoteParagraph {
        id: row.get(0)?,
        project_id: row.get(1)?,
        order_index: row.get(2)?,
        content: row.get(3)?,
        is_archived: is_archived_i == 1,
        archived_at: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        deleted_at: row.get(8)?,
        sync_version: row.get(9)?,
        sync_status: SyncStatus::from_db(&sync_status_s),
    })
}

fn get_project_stats_row(
    conn: &Connection,
    id: &str,
) -> Result<Option<ProjectWithStats>, AppError> {
    let row = conn
        .query_row(
            "SELECT
              p.id, p.title, p.description, p.mode, p.last_tab, p.is_pinned, p.pinned_at,
              p.manual_order, p.created_at, p.updated_at, p.deleted_at, p.sync_version, p.sync_status,
              (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL) AS todo_total_count,
              (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.is_completed = 0) AS todo_incomplete_count,
              (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at IS NULL) AS note_paragraph_count
             FROM projects p
             WHERE p.id = ?1 AND p.deleted_at IS NULL;",
            params![id],
            map_project_with_stats,
        )
        .optional()?;
    Ok(row)
}

fn touch_project_tx(conn: &Connection, project_id: &str, now: i64) -> Result<(), AppError> {
    conn.execute(
        "UPDATE projects SET updated_at = ?1, sync_version = sync_version + 1, sync_status = 'dirty' WHERE id = ?2;",
        params![now, project_id],
    )?;
    Ok(())
}

fn next_project_delete_ts_tx(conn: &Connection, project_id: &str) -> Result<i64, AppError> {
    let base = now_ms();
    let max_existing: i64 = conn.query_row(
        "SELECT COALESCE(MAX(ts), 0) FROM (
            SELECT MAX(deleted_at) AS ts FROM todo_items WHERE project_id = ?1
            UNION ALL
            SELECT MAX(deleted_at) AS ts FROM todo_attachments WHERE project_id = ?1
            UNION ALL
            SELECT MAX(deleted_at) AS ts FROM note_paragraphs WHERE project_id = ?1
        );",
        params![project_id],
        |r| r.get(0),
    )?;
    Ok(base.max(max_existing.saturating_add(1)))
}

fn query_todo_by_id(conn: &Connection, id: &str) -> Result<Option<TodoItem>, AppError> {
    let row = conn
        .query_row(
            "SELECT id, project_id, parent_id, depth, content, is_completed, completed_at,
                    created_at, updated_at, deleted_at, sync_version, sync_status
             FROM todo_items WHERE id = ?1;",
            params![id],
            map_todo,
        )
        .optional()?;
    Ok(row)
}

fn list_todos_tx(conn: &Connection, project_id: &str) -> Result<Vec<TodoItem>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, parent_id, depth, content, is_completed, completed_at,
                created_at, updated_at, deleted_at, sync_version, sync_status
         FROM todo_items
         WHERE project_id = ?1 AND deleted_at IS NULL
         ORDER BY created_at ASC, id ASC;",
    )?;
    let rows = stmt.query_map(params![project_id], map_todo)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn query_paragraph_by_id(conn: &Connection, id: &str) -> Result<Option<NoteParagraph>, AppError> {
    let row = conn
        .query_row(
            "SELECT id, project_id, order_index, content, is_archived, archived_at,
                    created_at, updated_at, deleted_at, sync_version, sync_status
             FROM note_paragraphs WHERE id = ?1;",
            params![id],
            map_paragraph,
        )
        .optional()?;
    Ok(row)
}

fn list_paragraphs_tx(conn: &Connection, project_id: &str) -> Result<Vec<NoteParagraph>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, order_index, content, is_archived, archived_at,
                created_at, updated_at, deleted_at, sync_version, sync_status
         FROM note_paragraphs
         WHERE project_id = ?1 AND deleted_at IS NULL
         ORDER BY order_index ASC, created_at ASC, id ASC;",
    )?;
    let rows = stmt.query_map(params![project_id], map_paragraph)?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

fn reindex_paragraphs_tx(conn: &Connection, project_id: &str) -> Result<(), AppError> {
    let ids: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT id FROM note_paragraphs
             WHERE project_id = ?1 AND deleted_at IS NULL
             ORDER BY order_index ASC, created_at ASC, id ASC;",
        )?;
        let rows = stmt.query_map(params![project_id], |r| r.get::<_, String>(0))?;
        rows.collect::<Result<Vec<_>, _>>()?
    };
    for (idx, id) in ids.iter().enumerate() {
        conn.execute(
            "UPDATE note_paragraphs SET order_index = ?1 WHERE id = ?2;",
            params![idx as i32, id],
        )?;
    }
    Ok(())
}

fn collect_all_descendant_todo_ids_tx(
    conn: &Connection,
    root_id: &str,
) -> Result<Vec<String>, AppError> {
    let mut result = Vec::new();
    let mut visited = HashSet::new();
    let mut stack = vec![root_id.to_string()];

    while let Some(current) = stack.pop() {
        if !visited.insert(current.clone()) {
            continue;
        }
        let children: Vec<String> = {
            let mut stmt = conn.prepare("SELECT id FROM todo_items WHERE parent_id = ?1;")?;
            let rows = stmt.query_map(params![current], |r| r.get::<_, String>(0))?;
            rows.collect::<Result<Vec<_>, _>>()?
        };
        stack.extend(children);
        result.push(current);
    }
    Ok(result)
}

fn shift_todo_subtree_depth_tx(
    conn: &Connection,
    root_id: &str,
    delta: i32,
) -> Result<(), AppError> {
    if delta == 0 {
        return Ok(());
    }
    let all_ids = collect_all_descendant_todo_ids_tx(conn, root_id)?;
    for todo_id in all_ids {
        if todo_id == root_id {
            continue;
        }
        let depth: Option<i32> = conn
            .query_row(
                "SELECT depth FROM todo_items WHERE id = ?1;",
                params![todo_id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(d) = depth {
            let next_depth = (d + delta).clamp(1, 3);
            conn.execute(
                "UPDATE todo_items SET depth = ?1 WHERE id = ?2;",
                params![next_depth, todo_id],
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wal_mode_and_vacuum_into_snapshot() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("devmemo.db");
        let store = SqliteStore::open(&db_path).unwrap();

        let mode: String = store
            .conn
            .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mode.to_lowercase(), "wal");

        let mut store = store;
        store
            .create_project(&CreateProjectInput {
                title: "WAL 项目".to_string(),
                description: Some("简介".to_string()),
                mode: None,
            })
            .unwrap();

        let snap_path = tmp.path().join("snapshot.db");
        store.export_snapshot_to_file(&snap_path).unwrap();
        assert!(snap_path.is_file());

        let ro = SqliteStore::open_read_only_probe(&snap_path).unwrap();
        verify_integrity_check_on_conn(&ro).unwrap();
        verify_required_tables_on_conn(&ro).unwrap();
        let count: i32 = ro
            .query_row("SELECT COUNT(*) FROM projects;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        drop(ro);

        store.checkpoint_and_close().unwrap();
    }

    #[test]
    fn upgrades_legacy_v0_0_1_a_schema_without_new_columns() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("legacy.db");

        // Create a pre-v0.0.1-b schema without mode/is_pinned/pinned_at/manual_order/last_tab/is_archived
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "
                CREATE TABLE projects (
                  id TEXT PRIMARY KEY,
                  title TEXT NOT NULL,
                  description TEXT NOT NULL DEFAULT '',
                  created_at INTEGER NOT NULL,
                  updated_at INTEGER NOT NULL,
                  deleted_at INTEGER NULL,
                  sync_version INTEGER NOT NULL DEFAULT 0,
                  sync_status TEXT NOT NULL DEFAULT 'local'
                );
                INSERT INTO projects (id, title, description, created_at, updated_at)
                  VALUES ('p-old-1', '老项目1', 'd1', 100, 100),
                         ('p-old-2', '老项目2', 'd2', 200, 200);
                CREATE TABLE note_paragraphs (
                  id TEXT PRIMARY KEY,
                  project_id TEXT NOT NULL,
                  order_index INTEGER NOT NULL,
                  content TEXT NOT NULL DEFAULT '',
                  created_at INTEGER NOT NULL,
                  updated_at INTEGER NOT NULL,
                  deleted_at INTEGER NULL,
                  sync_version INTEGER NOT NULL DEFAULT 0,
                  sync_status TEXT NOT NULL DEFAULT 'local'
                );
                INSERT INTO note_paragraphs (id, project_id, order_index, content, created_at, updated_at)
                  VALUES ('n-1', 'p-old-1', 0, '旧笔记', 100, 100);
                PRAGMA user_version = 1;
                ",
            )
            .unwrap();
        }

        let store = SqliteStore::open(&db_path).unwrap();
        let projects = store.list_projects().unwrap();
        assert_eq!(projects.len(), 2);
        let p2 = projects.iter().find(|p| p.project.id == "p-old-2").unwrap();
        let p1 = projects.iter().find(|p| p.project.id == "p-old-1").unwrap();
        assert_eq!(p2.project.manual_order, 0);
        assert_eq!(p1.project.manual_order, 1);
        assert_eq!(p1.project.last_tab, WorkspaceTab::Todo);
        assert_eq!(p1.note_paragraph_count, 1);

        let (schema_ver, app_ver) = read_schema_metadata(&store.conn);
        assert_eq!(schema_ver, CURRENT_DB_SCHEMA_VERSION);
        assert_eq!(app_ver.as_deref(), Some(APP_VERSION));
        store.checkpoint_and_close().unwrap();
    }

    #[test]
    fn upgrades_v1_0_0_a_database_seamlessly() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("v100.db");
        {
            let mut s = SqliteStore::open(&db_path).unwrap();
            s.create_project(&CreateProjectInput {
                title: "来自1.0.0-a".to_string(),
                description: None,
                mode: None,
            })
            .unwrap();
            s.execute_raw(
                "UPDATE app_settings SET value = 'version_1.0.0-a' WHERE key = 'meta.app_version';",
            )
            .unwrap();
            s.checkpoint_and_close().unwrap();
        }

        let store = SqliteStore::open(&db_path).unwrap();
        let projects = store.list_projects().unwrap();
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].project.title, "来自1.0.0-a");
        let (_, app_ver) = read_schema_metadata(&store.conn);
        assert_eq!(app_ver.as_deref(), Some(APP_VERSION));
        store.checkpoint_and_close().unwrap();
    }

    #[test]
    fn rejects_newer_version_db_without_mutating_file() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("future.db");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "
                CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
                INSERT INTO app_settings VALUES ('meta.schema_version', '9', 1000);
                INSERT INTO app_settings VALUES ('meta.app_version', 'version_9.0.0', 1000);
                PRAGMA user_version = 9;
                ",
            )
            .unwrap();
        }
        let before_bytes = fs::read(&db_path).unwrap();
        let wal_path = tmp.path().join("future.db-wal");

        let err = SqliteStore::open(&db_path).err().expect("must reject future DB");
        assert!(matches!(err, AppError::IncompatibleVersion(_)));
        assert_eq!(fs::read(&db_path).unwrap(), before_bytes);
        assert!(!wal_path.exists());
    }

    #[test]
    fn full_crud_recycle_bin_batch_restore_and_orphan_promotion() {
        let mut store = SqliteStore::open_in_memory().unwrap();

        let proj = store
            .create_project(&CreateProjectInput {
                title: "核心项目".to_string(),
                description: Some("初始简介".to_string()),
                mode: None,
            })
            .unwrap();

        let r1 = store
            .create_todo(&CreateTodoInput {
                project_id: proj.project.id.clone(),
                parent_id: None,
                content: "L1".to_string(),
            })
            .unwrap();
        let c1 = store
            .create_todo(&CreateTodoInput {
                project_id: proj.project.id.clone(),
                parent_id: Some(r1.id.clone()),
                content: "L2".to_string(),
            })
            .unwrap();
        let g1 = store
            .create_todo(&CreateTodoInput {
                project_id: proj.project.id.clone(),
                parent_id: Some(c1.id.clone()),
                content: "L3".to_string(),
            })
            .unwrap();
        assert_eq!(g1.depth, 3);
        // L4 forbidden
        assert!(store
            .create_todo(&CreateTodoInput {
                project_id: proj.project.id.clone(),
                parent_id: Some(g1.id.clone()),
                content: "L4".to_string(),
            })
            .is_err());

        // Attachment on L3
        let att = store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: proj.project.id.clone(),
                todo_id: g1.id.clone(),
                file_name: "a.png".to_string(),
                relative_path: "attachments/p/a.png".to_string(),
                mime_type: "image/png".to_string(),
                file_size: 42,
            })
            .unwrap();

        // Auto-complete parent chain
        let toggle = store
            .toggle_todo_complete(&ToggleTodoCompleteInput {
                id: g1.id.clone(),
                is_completed: true,
                auto_complete_parent: Some(true),
            })
            .unwrap();
        assert!(toggle.updated_todo.is_completed);
        assert_eq!(toggle.auto_completed_parent_ids, vec![c1.id.clone(), r1.id.clone()]);

        // Delete L1 subtree (soft-delete batch)
        let del = store.delete_todo(&r1.id).unwrap();
        assert_eq!(del.deleted_todo_ids.len(), 3);
        assert_eq!(del.deleted_attachment_ids, vec![att.id.clone()]);

        // Manually simulate broken parent chain (parent deleted earlier and purged)
        store
            .execute_raw("PRAGMA foreign_keys = OFF;")
            .unwrap();
        store
            .execute_raw(&format!("DELETE FROM todo_items WHERE id = '{}';", r1.id))
            .unwrap();
        store
            .execute_raw("PRAGMA foreign_keys = ON;")
            .unwrap();

        // Restoring c1 promotes it to L1 and shifts g1 from L3 -> L2!
        let restored_c1 = store.restore_todo(&c1.id).unwrap();
        assert_eq!(restored_c1.depth, 1);
        assert_eq!(restored_c1.parent_id, None);
        let active_todos = store.list_todos_by_project(&proj.project.id).unwrap();
        let restored_g1 = active_todos.iter().find(|t| t.id == g1.id).unwrap();
        assert_eq!(restored_g1.depth, 2);
        let active_atts = store.list_attachments_by_project(&proj.project.id).unwrap();
        assert_eq!(active_atts.len(), 1);

        // Blank note is physically deleted; non-blank goes to recycle bin
        let n_blank = store
            .create_note_paragraph(&CreateNoteParagraphInput {
                project_id: proj.project.id.clone(),
                content: Some("   ".to_string()),
                after_paragraph_id: None,
            })
            .unwrap();
        let n1 = store
            .create_note_paragraph(&CreateNoteParagraphInput {
                project_id: proj.project.id.clone(),
                content: Some("Hello".to_string()),
                after_paragraph_id: None,
            })
            .unwrap();
        let split = store
            .split_note_paragraph(&SplitNoteParagraphInput {
                paragraph_id: n1.id.clone(),
                before_content: "Hel".to_string(),
                after_content: "lo".to_string(),
            })
            .unwrap();
        assert_eq!(split.updated_paragraph.content, "Hel");
        assert_eq!(split.new_paragraph.content, "lo");
        store.delete_note_paragraph(&n_blank.id).unwrap();
        store.delete_note_paragraph(&split.new_paragraph.id).unwrap();
        let bin = store.list_recycle_bin().unwrap();
        assert_eq!(bin.notes.len(), 1);
        assert_eq!(bin.notes[0].paragraph.id, split.new_paragraph.id);

        // Soft delete project & batch restore
        store.delete_project(&proj.project.id).unwrap();
        assert!(store.list_projects().unwrap().is_empty());
        let restored_proj = store.restore_project(&proj.project.id).unwrap();
        assert_eq!(restored_proj.project.id, proj.project.id);
        // Previously individually deleted note paragraph must NOT be resurrected
        let active_notes = store.list_note_paragraphs_by_project(&proj.project.id).unwrap();
        assert_eq!(active_notes.len(), 1);
        assert_eq!(active_notes[0].id, n1.id);

        // Empty recycle bin returns orphaned attachment paths
        store.delete_project(&proj.project.id).unwrap();
        let purged_paths = store.empty_recycle_bin().unwrap();
        assert_eq!(purged_paths, vec!["attachments/p/a.png".to_string()]);
    }

    #[test]
    fn settings_and_profile_round_trip() {
        let mut store = SqliteStore::open_in_memory().unwrap();
        let defaults = store.get_settings().unwrap();
        assert_eq!(defaults.ui_theme, ThemeMode::Light);

        let updated = store
            .update_settings(&AppSettingsPatch {
                layout_left_pane_ratio: Some(0.9), // clamped to 0.333
                ui_theme: Some(ThemeMode::Dark),
                todo_auto_complete_parent: Some(true),
                project_sort_by: Some(ProjectSortBy::Title),
                project_sort_order: Some(SortOrder::Asc),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.layout_left_pane_ratio, 0.333);
        assert_eq!(updated.ui_theme, ThemeMode::Dark);
        assert!(updated.todo_auto_complete_parent);
        assert_eq!(updated.project_sort_by, ProjectSortBy::Title);
        assert_eq!(updated.project_sort_order, SortOrder::Asc);

        let profile = store.update_user_profile("  测试开发者  ").unwrap();
        assert_eq!(profile.display_name, "测试开发者");
        assert!(defaults.auto_check_updates);

        let disabled_update = store
            .update_settings(&AppSettingsPatch {
                auto_check_updates: Some(false),
                ..Default::default()
            })
            .unwrap();
        assert!(!disabled_update.auto_check_updates);
    }

    #[test]
    fn pin_monotonic_and_reorder_preserves_pinned_order() {
        let mut store = SqliteStore::open_in_memory().unwrap();
        let p1 = store
            .create_project(&CreateProjectInput {
                title: "P1".into(),
                description: None,
                mode: None,
            })
            .unwrap();
        let p2 = store
            .create_project(&CreateProjectInput {
                title: "P2".into(),
                description: None,
                mode: None,
            })
            .unwrap();
        let p3 = store
            .create_project(&CreateProjectInput {
                title: "P3".into(),
                description: None,
                mode: None,
            })
            .unwrap();

        let pinned_first = store
            .update_project(&UpdateProjectInput {
                id: p1.project.id.clone(),
                title: None,
                description: None,
                is_pinned: Some(true),
            })
            .unwrap();
        let pinned_second = store
            .update_project(&UpdateProjectInput {
                id: p2.project.id.clone(),
                title: None,
                description: None,
                is_pinned: Some(true),
            })
            .unwrap();
        assert!(
            pinned_second.project.pinned_at.unwrap() > pinned_first.project.pinned_at.unwrap(),
            "pinned_at must be strictly monotonic"
        );

        let orig_order_p1 = pinned_first.project.manual_order;
        let orig_order_p2 = pinned_second.project.manual_order;

        // Attempt to reorder with pinned IDs reversed
        let _ = store
            .reorder_projects(&[
                p2.project.id.clone(),
                p1.project.id.clone(),
                p3.project.id.clone(),
            ])
            .unwrap();
        let p1_after = store.get_project(&p1.project.id).unwrap().unwrap();
        let p2_after = store.get_project(&p2.project.id).unwrap().unwrap();
        assert_eq!(p1_after.manual_order, orig_order_p1);
        assert_eq!(p2_after.manual_order, orig_order_p2);
        assert_eq!(p1_after.pinned_at, pinned_first.project.pinned_at);
        assert_eq!(p2_after.pinned_at, pinned_second.project.pinned_at);

        // Unpin clears pinned_at
        let unpinned = store
            .update_project(&UpdateProjectInput {
                id: p1.project.id.clone(),
                title: None,
                description: None,
                is_pinned: Some(false),
            })
            .unwrap();
        assert!(unpinned.project.pinned_at.is_none());
    }

    #[test]
    fn recycle_bin_attachment_restore_and_purge() {
        let mut store = SqliteStore::open_in_memory().unwrap();
        let proj = store
            .create_project(&CreateProjectInput {
                title: "附件回收站测试".into(),
                description: None,
                mode: None,
            })
            .unwrap();
        let todo = store
            .create_todo(&CreateTodoInput {
                project_id: proj.project.id.clone(),
                parent_id: None,
                content: "待办A".into(),
            })
            .unwrap();
        let att1 = store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: proj.project.id.clone(),
                todo_id: todo.id.clone(),
                file_name: "a.png".into(),
                relative_path: "attachments/p/a.png".into(),
                mime_type: "image/png".into(),
                file_size: 123,
            })
            .unwrap();
        let att2 = store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: proj.project.id.clone(),
                todo_id: todo.id.clone(),
                file_name: "shared.png".into(),
                relative_path: "attachments/p/shared.png".into(),
                mime_type: "image/png".into(),
                file_size: 456,
            })
            .unwrap();
        let _att2_ref = store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: proj.project.id.clone(),
                todo_id: todo.id.clone(),
                file_name: "shared_copy.png".into(),
                relative_path: "attachments/p/shared.png".into(),
                mime_type: "image/png".into(),
                file_size: 456,
            })
            .unwrap();

        // Individually soft-delete att1 and att2
        store.delete_attachment(&att1.id).unwrap();
        store.delete_attachment(&att2.id).unwrap();

        let bin = store.list_recycle_bin().unwrap();
        assert_eq!(bin.attachments.len(), 2);

        // Restore att1
        let restored = store.restore_attachment(&att1.id).unwrap();
        assert!(restored.deleted_at.is_none());
        let active = store.list_attachments_by_project(&proj.project.id).unwrap();
        assert!(active.iter().any(|a| a.id == att1.id));

        // Purge att2 must NOT return shared path because _att2_ref still references it
        let purged_shared = store.purge_attachment(&att2.id).unwrap();
        assert!(purged_shared.is_none());

        // Delete att1 again and purge -> returns physical path
        store.delete_attachment(&att1.id).unwrap();
        let purged_a = store.purge_attachment(&att1.id).unwrap();
        assert_eq!(purged_a, Some("attachments/p/a.png".to_string()));

        // Batch-deleting todo with active attachment must NOT show attachment separately in recycle bin
        let todo2 = store
            .create_todo(&CreateTodoInput {
                project_id: proj.project.id.clone(),
                parent_id: None,
                content: "待办B".into(),
            })
            .unwrap();
        let _att_b = store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: proj.project.id.clone(),
                todo_id: todo2.id.clone(),
                file_name: "b.png".into(),
                relative_path: "attachments/p/b.png".into(),
                mime_type: "image/png".into(),
                file_size: 78,
            })
            .unwrap();
        store.delete_todo(&todo2.id).unwrap();
        let bin_after = store.list_recycle_bin().unwrap();
        assert!(bin_after.attachments.is_empty());
        assert_eq!(bin_after.todos.len(), 1);
        assert_eq!(bin_after.todos[0].attachment_count, 1);

        // Delete todo (whose att_c was deleted earlier with different ts) -> restoring individually deleted att fails if todo deleted
        let att_c = store
            .create_attachment(CreateAttachmentRecordInput {
                id: None,
                project_id: proj.project.id.clone(),
                todo_id: todo.id.clone(),
                file_name: "c.png".into(),
                relative_path: "attachments/p/c.png".into(),
                mime_type: "image/png".into(),
                file_size: 99,
            })
            .unwrap();
        store.delete_attachment(&att_c.id).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        store.delete_todo(&todo.id).unwrap();
        let bin_c = store.list_recycle_bin().unwrap();
        assert!(bin_c.attachments.iter().any(|e| e.attachment.id == att_c.id && e.todo_deleted));
        let err = store.restore_attachment(&att_c.id).unwrap_err();
        assert!(err.to_string().contains("所属待办已被删除"));
    }
}
