import type {
  AppSettings,
  ClipboardImageData,
  DataBackupResult,
  DataChangedEvent,
  DataImportResult,
  ExportFormat,
  ExportResult,
  NoteParagraph,
  OpenDetachedWindowResult,
  Project,
  ProjectWithStats,
  RecycleBinSnapshot,
  StoragePathsInfo,
  TodoAttachment,
  TodoItem,
  UpdateCheckResult,
  UserProfile,
  WorkspaceTab,
} from '../../domain/models/types';
import type {
  CreateNoteParagraphInput,
  CreateProjectInput,
  CreateTodoInput,
  DeleteTodoResult,
  SaveAttachmentBufferInput,
  SplitNoteParagraphInput,
  SplitNoteParagraphResult,
  ToggleTodoCompleteInput,
  ToggleTodoCompleteResult,
  UpdateNoteParagraphInput,
  UpdateProjectInput,
  UpdateTodoContentInput,
} from '../../domain/ports/adapters';

export interface DevMemoBridge {
  // Projects
  listProjects(): Promise<ProjectWithStats[]>;
  getProject(id: string): Promise<Project | null>;
  createProject(input: CreateProjectInput): Promise<ProjectWithStats>;
  updateProject(input: UpdateProjectInput): Promise<ProjectWithStats>;
  reorderProjects(orderedIds: string[]): Promise<ProjectWithStats[]>;
  deleteProject(id: string): Promise<void>;
  updateProjectLastTab(id: string, tab: WorkspaceTab): Promise<void>;

  // Todos
  listTodosByProject(projectId: string): Promise<TodoItem[]>;
  createTodo(input: CreateTodoInput): Promise<TodoItem>;
  updateTodoContent(input: UpdateTodoContentInput): Promise<TodoItem>;
  toggleTodoComplete(input: ToggleTodoCompleteInput): Promise<ToggleTodoCompleteResult>;
  deleteTodo(id: string): Promise<DeleteTodoResult>;

  // Attachments
  listAttachmentsByProject(projectId: string): Promise<TodoAttachment[]>;
  pickAndSaveImages(projectId: string, todoId: string): Promise<TodoAttachment[]>;
  saveImageFromBuffer(input: SaveAttachmentBufferInput): Promise<TodoAttachment>;
  deleteAttachment(id: string, removeFile?: boolean): Promise<void>;
  hasClipboardImageSync(): boolean;
  readClipboardImage(): Promise<ClipboardImageData | null>;
  copyImageToClipboard(relativePath: string): Promise<boolean>;

  // Note Paragraphs
  listNoteParagraphsByProject(projectId: string): Promise<NoteParagraph[]>;
  createNoteParagraph(input: CreateNoteParagraphInput): Promise<NoteParagraph>;
  splitNoteParagraph(input: SplitNoteParagraphInput): Promise<SplitNoteParagraphResult>;
  updateNoteParagraph(input: UpdateNoteParagraphInput): Promise<NoteParagraph>;
  setNoteParagraphArchived(id: string, isArchived: boolean): Promise<NoteParagraph>;
  deleteNoteParagraph(id: string): Promise<void>;

  // Recycle Bin
  listRecycleBin(): Promise<RecycleBinSnapshot>;
  restoreProject(id: string): Promise<ProjectWithStats>;
  restoreTodo(id: string): Promise<TodoItem>;
  restoreNoteParagraph(id: string): Promise<NoteParagraph>;
  purgeProject(id: string): Promise<void>;
  purgeTodo(id: string): Promise<void>;
  purgeNoteParagraph(id: string): Promise<void>;
  emptyRecycleBin(): Promise<void>;

  // Backup
  exportAllData(): Promise<DataBackupResult>;
  importAllData(): Promise<DataImportResult>;

  // Window & Multi-window Sync
  openDetachedWindow(projectId: string, tab: WorkspaceTab): Promise<OpenDetachedWindowResult>;
  onSwitchDetachedTarget(
    listener: (target: { projectId: string; tab: WorkspaceTab }) => void,
  ): () => void;
  onDataChanged(listener: (event: DataChangedEvent) => void): () => void;

  // Settings & Profile
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  getUserProfile(): Promise<UserProfile>;
  updateUserProfile(displayName: string): Promise<UserProfile>;

  // Export & System
  exportProject(projectId: string, format: ExportFormat): Promise<ExportResult>;
  getStoragePaths(): Promise<StoragePathsInfo>;
  getSystemTheme(): Promise<'light' | 'dark'>;
  onSystemThemeChange(listener: (theme: 'light' | 'dark') => void): () => void;

  // Updates (reserved channel for GitHub Releases)
  checkForUpdates(): Promise<UpdateCheckResult>;
}

declare global {
  interface Window {
    devMemoBridge?: DevMemoBridge;
  }
}
