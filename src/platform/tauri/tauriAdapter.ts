import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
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
} from '../../domain/models/types';
import type {
  CreateNoteParagraphInput,
  CreateProjectInput,
  CreateTodoInput,
  DeleteTodoResult,
  IPlatformAdapter,
  SaveAttachmentBufferInput,
  SplitNoteParagraphInput,
  SplitNoteParagraphResult,
  ToggleTodoCompleteInput,
  ToggleTodoCompleteResult,
  UpdateNoteParagraphInput,
  UpdateProjectInput,
  UpdateTodoContentInput,
} from '../../domain/ports/adapters';
import { commands, type AppError, type Result } from './bindings';

function unwrap<T>(result: Result<T, AppError>): T {
  if (result.status === 'error') {
    throw new Error(result.error.message);
  }
  return result.data;
}

function buildTauriMediaUrl(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const encoded = normalized
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `http://devmemo-media.localhost/${encoded}`;
}

function bindAsyncListener<T>(
  subscribe: (handler: (payload: T) => void) => Promise<UnlistenFn>,
  listener: (payload: T) => void,
): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | null = null;

  void subscribe((payload) => {
    if (!disposed) {
      listener(payload);
    }
  })
    .then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    })
    .catch(() => {
      // Ignore listener errors during window teardown or non-Tauri test environments
    });

  return () => {
    disposed = true;
    if (unlisten) {
      const fn = unlisten;
      unlisten = null;
      fn();
    }
  };
}

export function createTauriPlatformAdapter(): IPlatformAdapter {
  return {
    storage: {
      async listProjects(): Promise<ProjectWithStats[]> {
        return unwrap(await commands.listProjects());
      },
      async getProject(id: string): Promise<Project | null> {
        return unwrap(await commands.getProject(id));
      },
      async createProject(input: CreateProjectInput): Promise<ProjectWithStats> {
        return unwrap(
          await commands.createProject({
            title: input.title,
            description: input.description ?? null,
            mode: input.mode ?? null,
          }),
        );
      },
      async updateProject(input: UpdateProjectInput): Promise<ProjectWithStats> {
        return unwrap(
          await commands.updateProject({
            id: input.id,
            title: input.title ?? null,
            description: input.description ?? null,
            isPinned: input.isPinned ?? null,
          }),
        );
      },
      async reorderProjects(orderedIds: string[]): Promise<ProjectWithStats[]> {
        return unwrap(await commands.reorderProjects(orderedIds));
      },
      async deleteProject(id: string): Promise<void> {
        unwrap(await commands.deleteProject(id));
      },
      async updateProjectLastTab(id: string, tab: WorkspaceTab): Promise<void> {
        unwrap(await commands.updateProjectLastTab(id, tab));
      },

      async listTodosByProject(projectId: string): Promise<TodoItem[]> {
        return unwrap(await commands.listTodosByProject(projectId));
      },
      async getProjectTodoTree(projectId: string): Promise<GroupedTodoTree> {
        return unwrap(await commands.getProjectTodoTree(projectId));
      },
      async searchProjectTodos(projectId: string, query: string): Promise<TodoSearchResult> {
        return unwrap(await commands.searchProjectTodos(projectId, query));
      },
      async createTodo(input: CreateTodoInput): Promise<TodoItem> {
        return unwrap(
          await commands.createTodo({
            projectId: input.projectId,
            parentId: input.parentId ?? null,
            content: input.content,
          }),
        );
      },
      async updateTodoContent(input: UpdateTodoContentInput): Promise<TodoItem> {
        return unwrap(await commands.updateTodoContent(input));
      },
      async toggleTodoComplete(
        input: ToggleTodoCompleteInput,
      ): Promise<ToggleTodoCompleteResult> {
        return unwrap(
          await commands.toggleTodoComplete({
            id: input.id,
            isCompleted: input.isCompleted,
            autoCompleteParent: input.autoCompleteParent ?? null,
          }),
        );
      },
      async deleteTodo(id: string): Promise<DeleteTodoResult> {
        return unwrap(await commands.deleteTodo(id));
      },

      async listAttachmentsByProject(projectId: string): Promise<TodoAttachment[]> {
        return unwrap(await commands.listAttachmentsByProject(projectId));
      },
      async deleteAttachment(id: string, removeFile?: boolean): Promise<void> {
        unwrap(await commands.deleteAttachment(id, removeFile ?? null));
      },

      async listNoteParagraphsByProject(projectId: string): Promise<NoteParagraph[]> {
        return unwrap(await commands.listNoteParagraphsByProject(projectId));
      },
      async searchProjectNotes(
        projectId: string,
        query: string,
        showArchived: boolean,
      ): Promise<NoteParagraph[]> {
        return unwrap(await commands.searchProjectNotes(projectId, query, showArchived));
      },
      async createNoteParagraph(input: CreateNoteParagraphInput): Promise<NoteParagraph> {
        return unwrap(
          await commands.createNoteParagraph({
            projectId: input.projectId,
            content: input.content ?? null,
            afterParagraphId: input.afterParagraphId ?? null,
          }),
        );
      },
      async splitNoteParagraph(
        input: SplitNoteParagraphInput,
      ): Promise<SplitNoteParagraphResult> {
        return unwrap(await commands.splitNoteParagraph(input));
      },
      async updateNoteParagraph(input: UpdateNoteParagraphInput): Promise<NoteParagraph> {
        return unwrap(await commands.updateNoteParagraph(input));
      },
      async setNoteParagraphArchived(id: string, isArchived: boolean): Promise<NoteParagraph> {
        return unwrap(await commands.setNoteParagraphArchived(id, isArchived));
      },
      async deleteNoteParagraph(id: string): Promise<void> {
        unwrap(await commands.deleteNoteParagraph(id));
      },

      async listRecycleBin(): Promise<RecycleBinSnapshot> {
        return unwrap(await commands.listRecycleBin());
      },
      async restoreProject(id: string): Promise<ProjectWithStats> {
        return unwrap(await commands.restoreProject(id));
      },
      async restoreTodo(id: string): Promise<TodoItem> {
        return unwrap(await commands.restoreTodo(id));
      },
      async restoreNoteParagraph(id: string): Promise<NoteParagraph> {
        return unwrap(await commands.restoreNoteParagraph(id));
      },
      async restoreAttachment(id: string): Promise<TodoAttachment> {
        return unwrap(await commands.restoreAttachment(id));
      },
      async purgeProject(id: string): Promise<void> {
        unwrap(await commands.purgeProject(id));
      },
      async purgeTodo(id: string): Promise<void> {
        unwrap(await commands.purgeTodo(id));
      },
      async purgeNoteParagraph(id: string): Promise<void> {
        unwrap(await commands.purgeNoteParagraph(id));
      },
      async purgeAttachment(id: string): Promise<void> {
        unwrap(await commands.purgeAttachment(id));
      },
      async emptyRecycleBin(): Promise<void> {
        unwrap(await commands.emptyRecycleBin());
      },

      async getSettings(): Promise<AppSettings> {
        return unwrap(await commands.getSettings());
      },
      async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
        return unwrap(
          await commands.updateSettings({
            layoutLeftPaneRatio: patch.layoutLeftPaneRatio ?? null,
            todoIncompleteSort: patch.todoIncompleteSort ?? null,
            todoCompletedSort: patch.todoCompletedSort ?? null,
            todoAutoCompleteParent: patch.todoAutoCompleteParent ?? null,
            projectSortBy: patch.projectSortBy ?? null,
            projectSortOrder: patch.projectSortOrder ?? null,
            uiTheme: patch.uiTheme ?? null,
            uiFontSize: patch.uiFontSize ?? null,
            projectOpenTabMode: patch.projectOpenTabMode ?? null,
            noteHoverHighlight: patch.noteHoverHighlight ?? null,
            autoCheckUpdates: patch.autoCheckUpdates ?? null,
          }),
        );
      },

      async getUserProfile(): Promise<UserProfile> {
        return unwrap(await commands.getUserProfile());
      },
      async updateUserProfile(displayName: string): Promise<UserProfile> {
        return unwrap(await commands.updateUserProfile(displayName));
      },
    },

    attachments: {
      async pickAndSaveImages(projectId: string, todoId: string): Promise<TodoAttachment[]> {
        return unwrap(await commands.pickAndSaveImages(projectId, todoId));
      },
      async saveImageFromBuffer(input: SaveAttachmentBufferInput): Promise<TodoAttachment> {
        return unwrap(
          await commands.saveImageFromBuffer({
            projectId: input.projectId,
            todoId: input.todoId,
            fileName: input.fileName,
            mimeType: input.mimeType,
            data: Array.from(input.data),
          }),
        );
      },
      resolveDisplayUrl(relativePath: string): string {
        return buildTauriMediaUrl(relativePath);
      },
      async readClipboardImage(): Promise<ClipboardImageData | null> {
        const res = unwrap(await commands.readClipboardImage());
        if (!res) return null;
        return {
          fileName: res.fileName,
          mimeType: res.mimeType,
          data: new Uint8Array(res.data),
        };
      },
      async copyImageToClipboard(relativePath: string): Promise<boolean> {
        return unwrap(await commands.copyImageToClipboard(relativePath));
      },
    },

    backup: {
      async exportAllData(): Promise<DataBackupResult> {
        const res = unwrap(await commands.exportAllData());
        return {
          canceled: res.canceled,
          filePath: res.filePath ?? undefined,
          projectCount: res.projectCount ?? undefined,
          attachmentCount: res.attachmentCount ?? undefined,
          error: res.error ?? undefined,
        };
      },
      async importAllData(): Promise<DataImportResult> {
        const res = unwrap(await commands.importAllData());
        return {
          canceled: res.canceled,
          filePath: res.filePath ?? undefined,
          projectCount: res.projectCount ?? undefined,
          attachmentCount: res.attachmentCount ?? undefined,
          preImportBackupDir: res.preImportBackupDir ?? undefined,
          error: res.error ?? undefined,
        };
      },
    },

    window: {
      async openDetached(
        projectId: string,
        tab: WorkspaceTab,
      ): Promise<OpenDetachedWindowResult> {
        return unwrap(await commands.openDetachedWindow(projectId, tab));
      },
      onSwitchDetachedTarget(
        listener: (target: { projectId: string; tab: WorkspaceTab }) => void,
      ): () => void {
        return bindAsyncListener<{ projectId: string; tab: WorkspaceTab }>(
          (handler) =>
            listen<{ projectId: string; tab: WorkspaceTab }>(
              'window:switchDetachedTarget',
              (event) => handler(event.payload),
            ),
          listener,
        );
      },
      onDataChanged(listener: (event: DataChangedEvent) => void): () => void {
        return bindAsyncListener<DataChangedEvent>(
          (handler) =>
            listen<DataChangedEvent>('sync:dataChanged', (event) => handler(event.payload)),
          listener,
        );
      },
    },

    updater: {
      async checkForUpdates(): Promise<UpdateCheckResult> {
        const res = unwrap(await commands.checkForUpdates());
        return {
          status: res.status,
          currentVersion: res.currentVersion,
          channel: 'github',
          repoUrl: res.repoUrl,
          latestVersion: res.latestVersion ?? undefined,
          downloadUrl: res.downloadUrl ?? undefined,
          releaseUrl: res.releaseUrl ?? undefined,
          releaseNotes: res.releaseNotes ?? undefined,
          assetName: res.assetName ?? undefined,
          assetSize: res.assetSize ?? undefined,
          message: res.message,
          checkedAt: res.checkedAt,
        };
      },
      async downloadUpdate(downloadUrl: string, assetName: string): Promise<UpdateDownloadResult> {
        return unwrap(await commands.downloadUpdate(downloadUrl, assetName));
      },
      async cancelUpdateDownload(): Promise<void> {
        unwrap(await commands.cancelUpdateDownload());
      },
      async installDownloadedUpdate(installerPath: string): Promise<void> {
        unwrap(await commands.installDownloadedUpdate(installerPath));
      },
      async openExternalUrl(url: string): Promise<void> {
        unwrap(await commands.openExternalUrl(url));
      },
      onDownloadProgress(listener: (event: UpdateDownloadProgressEvent) => void): () => void {
        return bindAsyncListener<UpdateDownloadProgressEvent>(
          (handler) =>
            listen<UpdateDownloadProgressEvent>('update:downloadProgress', (event) =>
              handler(event.payload),
            ),
          listener,
        );
      },
    },

    diagnostics: {
      async getState(): Promise<LogCollectionState> {
        return unwrap(await commands.getLogCollectionState());
      },
      async startCollection(): Promise<LogCollectionState> {
        return unwrap(await commands.startLogCollection());
      },
      async stopCollection(): Promise<DiagnosticLogReport> {
        return unwrap(await commands.stopLogCollection());
      },
      async appendFrontendLog(entries: DiagnosticLogEntryInput[]): Promise<void> {
        unwrap(
          await commands.appendFrontendLog(
            entries.map((e) => ({
              level: e.level,
              source: e.source,
              message: e.message,
              timestamp: e.timestamp ?? null,
            })),
          ),
        );
      },
      async openDiagnosticIssue(issueUrl?: string): Promise<void> {
        unwrap(await commands.openDiagnosticIssue(issueUrl ?? null));
      },
      async revealDiagnosticLog(filePath?: string): Promise<void> {
        unwrap(await commands.revealDiagnosticLog(filePath ?? null));
      },
      async exportDiagnosticLog(sourcePath?: string): Promise<ExportDiagnosticLogResult> {
        return unwrap(await commands.exportDiagnosticLog(sourcePath ?? null));
      },
      onStateChanged(listener: (state: LogCollectionState) => void): () => void {
        return bindAsyncListener<LogCollectionState>(
          (handler) =>
            listen<LogCollectionState>('diagnostics:stateChanged', (event) =>
              handler(event.payload),
            ),
          listener,
        );
      },
    },

    async getStoragePaths(): Promise<StoragePathsInfo> {
      return unwrap(await commands.getStoragePaths());
    },

    async getSystemTheme(): Promise<'light' | 'dark'> {
      const theme = await getCurrentWindow().theme();
      return theme === 'dark' ? 'dark' : 'light';
    },

    onSystemThemeChange(listener: (theme: 'light' | 'dark') => void): () => void {
      return bindAsyncListener<'light' | 'dark'>(
        (handler) =>
          getCurrentWindow().onThemeChanged(({ payload }) => {
            handler(payload === 'dark' ? 'dark' : 'light');
          }),
        listener,
      );
    },
  };
}
