use chrono::Utc;
use serde::{Deserialize, Serialize};

pub const APP_VERSION: &str = "version_1.1.0-b";
pub const APP_WINDOW_TITLE: &str = "DevMemo · 开发备忘录 version_1.1.0-b";
pub const CURRENT_DB_SCHEMA_VERSION: i32 = 2;

pub const MAX_TODO_DEPTH: i32 = 3;
pub const MAX_PROJECT_DESCRIPTION_LENGTH: usize = 300;
pub const MIN_LEFT_PANE_RATIO: f64 = 0.25;
pub const MAX_LEFT_PANE_RATIO: f64 = 0.333;
pub const DEFAULT_LEFT_PANE_RATIO: f64 = 0.28;

pub mod setting_keys {
    pub const LEFT_PANE_RATIO: &str = "layout.left_pane_ratio";
    pub const TODO_INCOMPLETE_SORT: &str = "todo.incomplete_sort";
    pub const TODO_COMPLETED_SORT: &str = "todo.completed_sort";
    pub const TODO_AUTO_COMPLETE_PARENT: &str = "todo.auto_complete_parent";
    pub const PROJECT_SORT_BY: &str = "project.sort_by";
    pub const PROJECT_SORT_ORDER: &str = "project.sort_order";
    pub const UI_THEME: &str = "ui.theme";
    pub const UI_FONT_SIZE: &str = "ui.font_size";
    pub const PROJECT_OPEN_TAB_MODE: &str = "project.open_tab_mode";
    pub const NOTE_HOVER_HIGHLIGHT: &str = "note.hover_highlight";
    pub const UPDATE_AUTO_CHECK: &str = "update.auto_check";
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ProjectMode {
    Todo,
    Note,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceTab {
    Todo,
    Note,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SortOrder {
    Asc,
    Desc,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ProjectSortBy {
    Manual,
    CreatedAt,
    UpdatedAt,
    Title,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Light,
    Dark,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SyncStatus {
    Local,
    Dirty,
    Synced,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum FontSizeScale {
    Small,
    Medium,
    Large,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ProjectOpenTabMode {
    AlwaysTodo,
    LastVisited,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum UpdateCheckStatus {
    Reserved,
    UpToDate,
    Available,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum UpdateDownloadStatus {
    Downloading,
    Completed,
    Canceled,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DataChangedScope {
    Projects,
    ProjectData,
    Settings,
    Profile,
    RecycleBin,
    All,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub title: String,
    pub description: String,
    pub mode: ProjectMode,
    pub last_tab: WorkspaceTab,
    pub is_pinned: bool,
    pub pinned_at: Option<i64>,
    pub manual_order: i32,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub sync_version: i32,
    pub sync_status: SyncStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProjectWithStats {
    #[serde(flatten)]
    pub project: Project,
    pub todo_total_count: i32,
    pub todo_incomplete_count: i32,
    pub note_paragraph_count: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub project_id: String,
    pub parent_id: Option<String>,
    pub depth: i32,
    pub content: String,
    pub is_completed: bool,
    pub completed_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub sync_version: i32,
    pub sync_status: SyncStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TodoAttachment {
    pub id: String,
    pub project_id: String,
    pub todo_id: String,
    pub file_name: String,
    pub relative_path: String,
    pub mime_type: String,
    pub file_size: i64,
    pub created_at: i64,
    pub deleted_at: Option<i64>,
    pub sync_version: i32,
    pub sync_status: SyncStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TodoTreeNode {
    #[serde(flatten)]
    pub todo: TodoItem,
    pub children: Vec<TodoTreeNode>,
    pub attachments: Vec<TodoAttachment>,
    pub all_children_completed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GroupedTodoTree {
    pub incomplete: Vec<TodoTreeNode>,
    pub completed: Vec<TodoTreeNode>,
    pub show_completed_divider: bool,
    pub completed_root_count: i32,
    pub total_count: i32,
    pub incomplete_count: i32,
    pub completed_count: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TodoSearchResult {
    pub incomplete: Vec<TodoTreeNode>,
    pub completed: Vec<TodoTreeNode>,
    pub matched_todo_ids: Vec<String>,
    pub total_matched_count: i32,
    pub completed_root_count: i32,
    pub show_completed_divider: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NoteParagraph {
    pub id: String,
    pub project_id: String,
    pub order_index: i32,
    pub content: String,
    pub is_archived: bool,
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub sync_version: i32,
    pub sync_status: SyncStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub layout_left_pane_ratio: f64,
    pub todo_incomplete_sort: SortOrder,
    pub todo_completed_sort: SortOrder,
    pub todo_auto_complete_parent: bool,
    pub project_sort_by: ProjectSortBy,
    pub project_sort_order: SortOrder,
    pub ui_theme: ThemeMode,
    pub ui_font_size: FontSizeScale,
    pub project_open_tab_mode: ProjectOpenTabMode,
    pub note_hover_highlight: bool,
    pub auto_check_updates: bool,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            layout_left_pane_ratio: DEFAULT_LEFT_PANE_RATIO,
            todo_incomplete_sort: SortOrder::Asc,
            todo_completed_sort: SortOrder::Desc,
            todo_auto_complete_parent: false,
            project_sort_by: ProjectSortBy::CreatedAt,
            project_sort_order: SortOrder::Desc,
            ui_theme: ThemeMode::Light,
            ui_font_size: FontSizeScale::Medium,
            project_open_tab_mode: ProjectOpenTabMode::AlwaysTodo,
            note_hover_highlight: true,
            auto_check_updates: true,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsPatch {
    pub layout_left_pane_ratio: Option<f64>,
    pub todo_incomplete_sort: Option<SortOrder>,
    pub todo_completed_sort: Option<SortOrder>,
    pub todo_auto_complete_parent: Option<bool>,
    pub project_sort_by: Option<ProjectSortBy>,
    pub project_sort_order: Option<SortOrder>,
    pub ui_theme: Option<ThemeMode>,
    pub ui_font_size: Option<FontSizeScale>,
    pub project_open_tab_mode: Option<ProjectOpenTabMode>,
    pub note_hover_highlight: Option<bool>,
    pub auto_check_updates: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeletedProjectEntry {
    pub project: Project,
    pub todo_count: i32,
    pub note_paragraph_count: i32,
    pub deleted_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeletedTodoEntry {
    pub todo: TodoItem,
    pub project_title: String,
    pub attachment_count: i32,
    pub deleted_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeletedNoteEntry {
    pub paragraph: NoteParagraph,
    pub project_title: String,
    pub deleted_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeletedAttachmentEntry {
    pub attachment: TodoAttachment,
    pub project_title: String,
    pub todo_content: String,
    pub todo_deleted: bool,
    pub deleted_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinSnapshot {
    pub projects: Vec<DeletedProjectEntry>,
    pub todos: Vec<DeletedTodoEntry>,
    pub notes: Vec<DeletedNoteEntry>,
    pub attachments: Vec<DeletedAttachmentEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataBackupResult {
    pub canceled: bool,
    pub file_path: Option<String>,
    pub project_count: Option<i32>,
    pub attachment_count: Option<i32>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataImportResult {
    pub canceled: bool,
    pub file_path: Option<String>,
    pub project_count: Option<i32>,
    pub attachment_count: Option<i32>,
    pub pre_import_backup_dir: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardImageData {
    pub file_name: String,
    pub mime_type: String,
    pub data: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataChangedEvent {
    pub scope: DataChangedScope,
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OpenDetachedWindowResult {
    pub opened: bool,
    pub replaced: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SwitchDetachedTargetPayload {
    pub project_id: String,
    pub tab: WorkspaceTab,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    pub local_user_id: String,
    pub display_name: String,
    pub avatar_path: Option<String>,
    pub is_authenticated: bool,
    pub remote_account_id: Option<String>,
    pub last_synced_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct StoragePathsInfo {
    pub data_dir: String,
    pub db_path: String,
    pub attachments_dir: String,
    pub is_packaged: bool,
    pub used_fallback: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: UpdateCheckStatus,
    pub current_version: String,
    pub channel: String,
    pub repo_url: Option<String>,
    pub latest_version: Option<String>,
    pub download_url: Option<String>,
    pub release_url: Option<String>,
    pub release_notes: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<i64>,
    pub message: String,
    pub checked_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadProgressEvent {
    pub downloaded_bytes: i64,
    pub total_bytes: Option<i64>,
    pub percent: Option<f64>,
    pub status: UpdateDownloadStatus,
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadResult {
    pub canceled: bool,
    pub file_path: Option<String>,
    pub file_name: Option<String>,
    pub file_size: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticLogEntryInput {
    pub level: String,
    pub source: String,
    pub message: String,
    pub timestamp: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticLogReport {
    pub session_id: String,
    pub started_at: i64,
    pub ended_at: i64,
    pub entry_count: i32,
    pub file_path: String,
    pub file_name: String,
    pub summary_preview: String,
    pub issue_url: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LogCollectionState {
    pub enabled: bool,
    pub started_at: Option<i64>,
    pub entry_count: i32,
    pub last_report: Option<DiagnosticLogReport>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExportDiagnosticLogResult {
    pub canceled: bool,
    pub file_path: Option<String>,
    pub error: Option<String>,
}

// ==================== Command Input/Output DTOs ====================

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectInput {
    pub title: String,
    pub description: Option<String>,
    pub mode: Option<ProjectMode>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProjectInput {
    pub id: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub is_pinned: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateTodoInput {
    pub project_id: String,
    pub parent_id: Option<String>,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTodoContentInput {
    pub id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTodoCompleteInput {
    pub id: String,
    pub is_completed: bool,
    pub auto_complete_parent: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ToggleTodoCompleteResult {
    pub updated_todo: TodoItem,
    pub auto_completed_parent_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DeleteTodoResult {
    pub deleted_todo_ids: Vec<String>,
    pub deleted_attachment_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateNoteParagraphInput {
    pub project_id: String,
    pub content: Option<String>,
    pub after_paragraph_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SplitNoteParagraphInput {
    pub paragraph_id: String,
    pub before_content: String,
    pub after_content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SplitNoteParagraphResult {
    pub updated_paragraph: NoteParagraph,
    pub new_paragraph: NoteParagraph,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoteParagraphInput {
    pub id: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SaveAttachmentBufferInput {
    pub project_id: String,
    pub todo_id: String,
    pub file_name: String,
    pub mime_type: String,
    pub data: Vec<u8>,
}

// ==================== Helpers ====================

pub fn clamp_left_pane_ratio(ratio: f64) -> f64 {
    if !ratio.is_finite() {
        return DEFAULT_LEFT_PANE_RATIO;
    }
    let clamped = ratio.clamp(MIN_LEFT_PANE_RATIO, MAX_LEFT_PANE_RATIO);
    (clamped * 10000.0).round() / 10000.0
}

pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

impl SyncStatus {
    pub fn from_db(raw: &str) -> Self {
        match raw {
            "dirty" => Self::Dirty,
            "synced" => Self::Synced,
            _ => Self::Local,
        }
    }

    pub fn as_db(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Dirty => "dirty",
            Self::Synced => "synced",
        }
    }
}

impl WorkspaceTab {
    pub fn from_db(raw: &str) -> Self {
        if raw == "note" {
            Self::Note
        } else {
            Self::Todo
        }
    }

    pub fn as_db(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::Note => "note",
        }
    }
}

impl ProjectMode {
    pub fn from_db(raw: &str) -> Self {
        if raw == "note" {
            Self::Note
        } else {
            Self::Todo
        }
    }

    pub fn as_db(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::Note => "note",
        }
    }
}
