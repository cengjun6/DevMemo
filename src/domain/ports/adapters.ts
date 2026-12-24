import type {
  AppSettings,
  ClipboardImageData,
  DataBackupResult,
  DataChangedEvent,
  DataImportResult,
  DiagnosticLogEntryInput,
  DiagnosticLogReport,
  ExportDiagnosticLogResult,
  GroupedTodoTree,
  LogCollectionState,
  NoteParagraph,
  OpenDetachedWindowResult,
  Project,
  ProjectMode,
  ProjectWithStats,
  RecycleBinSnapshot,
  StoragePathsInfo,
  TodoAttachment,
  TodoItem,
  TodoSearchResult,
  UpdateCheckResult,
  UpdateDownloadProgressEvent,
  UpdateDownloadResult,
  UserProfile,
  WorkspaceTab,
} from '../models/types';

export interface CreateProjectInput {
  title: string;
  description?: string;
  /** 可选，默认 'todo'（仅用于数据库旧列兼容） */
  mode?: ProjectMode;
}

export interface UpdateProjectInput {
  id: string;
  title?: string;
  description?: string;
  isPinned?: boolean;
}

export interface CreateTodoInput {
  projectId: string;
  parentId?: string | null;
  content: string;
}

export interface UpdateTodoContentInput {
  id: string;
  content: string;
}

export interface ToggleTodoCompleteInput {
  id: string;
  isCompleted: boolean;
  autoCompleteParent?: boolean;
}

export interface ToggleTodoCompleteResult {
  updatedTodo: TodoItem;
  autoCompletedParentIds: string[];
}

export interface DeleteTodoResult {
  deletedTodoIds: string[];
  deletedAttachmentIds: string[];
}

export interface CreateNoteParagraphInput {
  projectId: string;
  content?: string;
  afterParagraphId?: string | null;
}

export interface SplitNoteParagraphInput {
  paragraphId: string;
  beforeContent: string;
  afterContent: string;
}

export interface SplitNoteParagraphResult {
  updatedParagraph: NoteParagraph;
  newParagraph: NoteParagraph;
}

export interface UpdateNoteParagraphInput {
  id: string;
  content: string;
}

export interface SaveAttachmentBufferInput {
  projectId: string;
  todoId: string;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
}

export interface IStorageAdapter {
  listProjects(): Promise<ProjectWithStats[]>;
  getProject(id: string): Promise<Project | null>;
  createProject(input: CreateProjectInput): Promise<ProjectWithStats>;
  updateProject(input: UpdateProjectInput): Promise<ProjectWithStats>;
  reorderProjects(orderedIds: string[]): Promise<ProjectWithStats[]>;
  deleteProject(id: string): Promise<void>;
  updateProjectLastTab(id: string, tab: WorkspaceTab): Promise<void>;

  listTodosByProject(projectId: string): Promise<TodoItem[]>;
  getProjectTodoTree(projectId: string): Promise<GroupedTodoTree>;
  searchProjectTodos(projectId: string, query: string): Promise<TodoSearchResult>;
  createTodo(input: CreateTodoInput): Promise<TodoItem>;
  updateTodoContent(input: UpdateTodoContentInput): Promise<TodoItem>;
  toggleTodoComplete(input: ToggleTodoCompleteInput): Promise<ToggleTodoCompleteResult>;
  deleteTodo(id: string): Promise<DeleteTodoResult>;

  listAttachmentsByProject(projectId: string): Promise<TodoAttachment[]>;
  deleteAttachment(id: string, removeFile?: boolean): Promise<void>;

  listNoteParagraphsByProject(projectId: string): Promise<NoteParagraph[]>;
  searchProjectNotes(
    projectId: string,
    query: string,
    showArchived: boolean,
  ): Promise<NoteParagraph[]>;
  createNoteParagraph(input: CreateNoteParagraphInput): Promise<NoteParagraph>;
  splitNoteParagraph(input: SplitNoteParagraphInput): Promise<SplitNoteParagraphResult>;
  updateNoteParagraph(input: UpdateNoteParagraphInput): Promise<NoteParagraph>;
  setNoteParagraphArchived(id: string, isArchived: boolean): Promise<NoteParagraph>;
  deleteNoteParagraph(id: string): Promise<void>;

  listRecycleBin(): Promise<RecycleBinSnapshot>;
  restoreProject(id: string): Promise<ProjectWithStats>;
  restoreTodo(id: string): Promise<TodoItem>;
  restoreNoteParagraph(id: string): Promise<NoteParagraph>;
  restoreAttachment(id: string): Promise<TodoAttachment>;
  purgeProject(id: string): Promise<void>;
  purgeTodo(id: string): Promise<void>;
  purgeNoteParagraph(id: string): Promise<void>;
  purgeAttachment(id: string): Promise<void>;
  emptyRecycleBin(): Promise<void>;

  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;

  getUserProfile(): Promise<UserProfile>;
  updateUserProfile(displayName: string): Promise<UserProfile>;
}

export interface IAttachmentAdapter {
  pickAndSaveImages(projectId: string, todoId: string): Promise<TodoAttachment[]>;
  saveImageFromBuffer(input: SaveAttachmentBufferInput): Promise<TodoAttachment>;
  resolveDisplayUrl(relativePath: string): string;
  readClipboardImage(): Promise<ClipboardImageData | null>;
  copyImageToClipboard(relativePath: string): Promise<boolean>;
}

export interface IBackupAdapter {
  exportAllData(): Promise<DataBackupResult>;
  importAllData(): Promise<DataImportResult>;
}

export interface IWindowAdapter {
  openDetached(projectId: string, tab: WorkspaceTab): Promise<OpenDetachedWindowResult>;
  onSwitchDetachedTarget(
    listener: (target: { projectId: string; tab: WorkspaceTab }) => void,
  ): () => void;
  onDataChanged(listener: (event: DataChangedEvent) => void): () => void;
}

export interface IUpdateAdapter {
  checkForUpdates(): Promise<UpdateCheckResult>;
  downloadUpdate(downloadUrl: string, assetName: string): Promise<UpdateDownloadResult>;
  cancelUpdateDownload(): Promise<void>;
  installDownloadedUpdate(installerPath: string): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  onDownloadProgress(listener: (event: UpdateDownloadProgressEvent) => void): () => void;
}

export interface IDiagnosticsAdapter {
  getState(): Promise<LogCollectionState>;
  startCollection(): Promise<LogCollectionState>;
  stopCollection(): Promise<DiagnosticLogReport>;
  appendFrontendLog(entries: DiagnosticLogEntryInput[]): Promise<void>;
  openDiagnosticIssue(issueUrl?: string): Promise<void>;
  revealDiagnosticLog(filePath?: string): Promise<void>;
  exportDiagnosticLog(sourcePath?: string): Promise<ExportDiagnosticLogResult>;
  onStateChanged(listener: (state: LogCollectionState) => void): () => void;
}

export interface IPlatformAdapter {
  readonly storage: IStorageAdapter;
  readonly attachments: IAttachmentAdapter;
  readonly backup: IBackupAdapter;
  readonly window: IWindowAdapter;
  readonly updater: IUpdateAdapter;
  readonly diagnostics: IDiagnosticsAdapter;
  getStoragePaths(): Promise<StoragePathsInfo>;
  getSystemTheme(): Promise<'light' | 'dark'>;
  onSystemThemeChange(listener: (theme: 'light' | 'dark') => void): () => void;
}
