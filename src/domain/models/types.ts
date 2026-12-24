export type ProjectMode = 'todo' | 'note';
export type WorkspaceTab = 'todo' | 'note';
export type SortOrder = 'asc' | 'desc';
export type ProjectSortBy = 'manual' | 'created_at' | 'updated_at' | 'title';
export type ThemeMode = 'light' | 'dark' | 'system';
export type SyncStatus = 'local' | 'dirty' | 'synced';
export type FontSizeScale = 'small' | 'medium' | 'large';
export type ProjectOpenTabMode = 'always_todo' | 'last_visited';
export type WindowMode = 'main' | 'detached';

export const APP_VERSION = 'version_1.1.0-b';
export const APP_WINDOW_TITLE = `DevMemo · 开发备忘录 ${APP_VERSION}`;
export const CURRENT_DB_SCHEMA_VERSION = 2;

export const MAX_TODO_DEPTH = 3;
export const MAX_PROJECT_DESCRIPTION_LENGTH = 300;
export const MIN_LEFT_PANE_RATIO = 0.25;
export const MAX_LEFT_PANE_RATIO = 0.333;
export const DEFAULT_LEFT_PANE_RATIO = 0.28;

export interface Project {
  id: string;
  title: string;
  description: string;
  /** 历史兼容字段，v0.0.1-b 起所有项目均同时支持待办与笔记 */
  mode: ProjectMode;
  /** 离开该项目前最后停留的视图标签 */
  lastTab: WorkspaceTab;
  isPinned: boolean;
  pinnedAt: number | null;
  manualOrder: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  syncVersion: number;
  syncStatus: SyncStatus;
}

export interface ProjectWithStats extends Project {
  todoTotalCount: number;
  todoIncompleteCount: number;
  noteParagraphCount: number;
}

export interface TodoItem {
  id: string;
  projectId: string;
  parentId: string | null;
  depth: number;
  content: string;
  isCompleted: boolean;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  syncVersion: number;
  syncStatus: SyncStatus;
}

export interface TodoAttachment {
  id: string;
  projectId: string;
  todoId: string;
  fileName: string;
  relativePath: string;
  mimeType: string;
  fileSize: number;
  createdAt: number;
  deletedAt: number | null;
  syncVersion: number;
  syncStatus: SyncStatus;
}

export interface TodoTreeNode extends TodoItem {
  children: TodoTreeNode[];
  attachments: TodoAttachment[];
  allChildrenCompleted: boolean;
}

export interface GroupedTodoTree {
  incomplete: TodoTreeNode[];
  completed: TodoTreeNode[];
  showCompletedDivider: boolean;
  completedRootCount: number;
  totalCount: number;
  incompleteCount: number;
  completedCount: number;
}

export interface TodoSearchResult {
  incomplete: TodoTreeNode[];
  completed: TodoTreeNode[];
  matchedTodoIds: string[];
  totalMatchedCount: number;
  completedRootCount: number;
  showCompletedDivider: boolean;
}

export interface NoteParagraph {
  id: string;
  projectId: string;
  orderIndex: number;
  content: string;
  isArchived: boolean;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  syncVersion: number;
  syncStatus: SyncStatus;
}

export interface AppSettings {
  layoutLeftPaneRatio: number;
  todoIncompleteSort: SortOrder;
  todoCompletedSort: SortOrder;
  todoAutoCompleteParent: boolean;
  projectSortBy: ProjectSortBy;
  projectSortOrder: SortOrder;
  uiTheme: ThemeMode;
  uiFontSize: FontSizeScale;
  projectOpenTabMode: ProjectOpenTabMode;
  noteHoverHighlight: boolean;
  autoCheckUpdates: boolean;
}

export const APP_SETTING_KEYS = {
  LEFT_PANE_RATIO: 'layout.left_pane_ratio',
  TODO_INCOMPLETE_SORT: 'todo.incomplete_sort',
  TODO_COMPLETED_SORT: 'todo.completed_sort',
  TODO_AUTO_COMPLETE_PARENT: 'todo.auto_complete_parent',
  PROJECT_SORT_BY: 'project.sort_by',
  PROJECT_SORT_ORDER: 'project.sort_order',
  UI_THEME: 'ui.theme',
  UI_FONT_SIZE: 'ui.font_size',
  PROJECT_OPEN_TAB_MODE: 'project.open_tab_mode',
  NOTE_HOVER_HIGHLIGHT: 'note.hover_highlight',
  UPDATE_AUTO_CHECK: 'update.auto_check',
} as const;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  layoutLeftPaneRatio: DEFAULT_LEFT_PANE_RATIO,
  todoIncompleteSort: 'asc',
  todoCompletedSort: 'desc',
  todoAutoCompleteParent: false,
  projectSortBy: 'created_at',
  projectSortOrder: 'desc',
  uiTheme: 'light',
  uiFontSize: 'medium',
  projectOpenTabMode: 'always_todo',
  noteHoverHighlight: true,
  autoCheckUpdates: true,
};

export interface DeletedProjectEntry {
  project: Project;
  todoCount: number;
  noteParagraphCount: number;
  deletedAt: number;
}

export interface DeletedTodoEntry {
  todo: TodoItem;
  projectTitle: string;
  attachmentCount: number;
  deletedAt: number;
}

export interface DeletedNoteEntry {
  paragraph: NoteParagraph;
  projectTitle: string;
  deletedAt: number;
}

export interface DeletedAttachmentEntry {
  attachment: TodoAttachment;
  projectTitle: string;
  todoContent: string;
  todoDeleted: boolean;
  deletedAt: number;
}

export interface RecycleBinSnapshot {
  projects: DeletedProjectEntry[];
  todos: DeletedTodoEntry[];
  notes: DeletedNoteEntry[];
  attachments: DeletedAttachmentEntry[];
}

export interface DataBackupResult {
  canceled: boolean;
  filePath?: string;
  projectCount?: number;
  attachmentCount?: number;
  error?: string;
}

export interface DataImportResult {
  canceled: boolean;
  filePath?: string;
  projectCount?: number;
  attachmentCount?: number;
  preImportBackupDir?: string;
  error?: string;
}

export interface ClipboardImageData {
  fileName: string;
  mimeType: string;
  data: Uint8Array;
}

export interface DataChangedEvent {
  scope: 'projects' | 'projectData' | 'settings' | 'profile' | 'recycleBin' | 'all';
  projectId?: string | null;
}

export interface OpenDetachedWindowResult {
  opened: boolean;
  replaced: boolean;
}

export interface UserProfile {
  localUserId: string;
  displayName: string;
  avatarPath: string | null;
  isAuthenticated: boolean;
  remoteAccountId: string | null;
  lastSyncedAt: number | null;
}

export interface StoragePathsInfo {
  dataDir: string;
  dbPath: string;
  attachmentsDir: string;
  isPackaged: boolean;
  usedFallback: boolean;
}

export type UpdateCheckStatus = 'reserved' | 'up_to_date' | 'available' | 'error';
export type UpdateDownloadStatus = 'downloading' | 'completed' | 'canceled' | 'error';

export interface UpdateCheckResult {
  status: UpdateCheckStatus;
  currentVersion: string;
  channel: 'github';
  repoUrl: string | null;
  latestVersion?: string;
  downloadUrl?: string;
  releaseUrl?: string;
  releaseNotes?: string;
  assetName?: string;
  assetSize?: number;
  message: string;
  checkedAt: number;
}

export interface UpdateDownloadProgressEvent {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  status: UpdateDownloadStatus;
  message: string | null;
}

export interface UpdateDownloadResult {
  canceled: boolean;
  filePath: string | null;
  fileName: string | null;
  fileSize: number | null;
}

export interface DiagnosticLogEntryInput {
  level: string;
  source: string;
  message: string;
  timestamp?: number | null;
}

export interface DiagnosticLogReport {
  sessionId: string;
  startedAt: number;
  endedAt: number;
  entryCount: number;
  filePath: string;
  fileName: string;
  summaryPreview: string;
  issueUrl: string;
}

export interface LogCollectionState {
  enabled: boolean;
  startedAt: number | null;
  entryCount: number;
  lastReport: DiagnosticLogReport | null;
}

export interface ExportDiagnosticLogResult {
  canceled: boolean;
  filePath: string | null;
  error: string | null;
}

export function clampLeftPaneRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    return DEFAULT_LEFT_PANE_RATIO;
  }
  const clamped = Math.min(MAX_LEFT_PANE_RATIO, Math.max(MIN_LEFT_PANE_RATIO, ratio));
  return Math.round(clamped * 10000) / 10000;
}

export function generateId(): string {
  const globalCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }
  // RFC 4122 v4 fallback for environments without crypto.randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
