import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BrowserWindow,
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  protocol,
} from 'electron';
import {
  APP_VERSION,
  APP_WINDOW_TITLE,
  type AppSettings,
  type ClipboardImageData,
  type DataChangedEvent,
  type ExportFormat,
  type OpenDetachedWindowResult,
  type StoragePathsInfo,
  type TodoAttachment,
  type UpdateCheckResult,
  type WorkspaceTab,
} from '../src/domain/models/types';
import type {
  CreateNoteParagraphInput,
  CreateProjectInput,
  CreateTodoInput,
  SaveAttachmentBufferInput,
  SplitNoteParagraphInput,
  ToggleTodoCompleteInput,
  UpdateNoteParagraphInput,
  UpdateProjectInput,
  UpdateTodoContentInput,
} from '../src/domain/ports/adapters';
import {
  ALLOWED_IMAGE_EXTENSIONS,
  AttachmentStore,
  mimeFromExtension,
  resolvePortableStoragePaths,
} from './storage/attachmentStore';
import { BackupService } from './storage/backupService';
import { ExportService } from './storage/exportService';
import { SqliteStore } from './storage/sqliteStore';

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'devmemo-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let detachedWindow: BrowserWindow | null = null;
let detachedProjectId: string | null = null;
let store: SqliteStore | null = null;
let attachmentStore: AttachmentStore | null = null;
let exportService: ExportService | null = null;
let backupService: BackupService | null = null;
let storagePaths: StoragePathsInfo | null = null;

function requireStore(): SqliteStore {
  if (!store) throw new Error('SQLite store is not initialized.');
  return store;
}

function requireAttachmentStore(): AttachmentStore {
  if (!attachmentStore) throw new Error('Attachment store is not initialized.');
  return attachmentStore;
}

function requireExportService(): ExportService {
  if (!exportService) throw new Error('Export service is not initialized.');
  return exportService;
}

function requireBackupService(): BackupService {
  if (!backupService) throw new Error('Backup service is not initialized.');
  return backupService;
}

function requireStoragePaths(): StoragePathsInfo {
  if (!storagePaths) throw new Error('Storage paths are not initialized.');
  return storagePaths;
}

function getAliveWindows(): BrowserWindow[] {
  const wins: BrowserWindow[] = [];
  if (mainWindow && !mainWindow.isDestroyed()) wins.push(mainWindow);
  if (detachedWindow && !detachedWindow.isDestroyed()) wins.push(detachedWindow);
  return wins;
}

function loadAppWindowIcon(): Electron.NativeImage | undefined {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'assets', 'icons', 'windows', 'PNG', 'DevMemo_256x256.png'),
    path.resolve(__dirname, '..', '..', 'assets', 'icons', 'windows', 'DevMemo.ico'),
    path.resolve(process.resourcesPath || '', 'app', 'assets', 'icons', 'windows', 'PNG', 'DevMemo_256x256.png'),
    path.resolve(process.resourcesPath || '', 'app', 'assets', 'icons', 'windows', 'DevMemo.ico'),
  ];

  for (const iconPath of candidates) {
    try {
      if (!iconPath || !fs.existsSync(iconPath)) continue;
      // Read raw bytes to avoid nativeImage.createFromPath issues on Windows non-ASCII paths.
      const bytes = fs.readFileSync(iconPath);
      const image = nativeImage.createFromBuffer(bytes);
      if (!image.isEmpty()) {
        return image;
      }
    } catch {
      // Try next candidate
    }
  }
  return undefined;
}

function broadcastDataChanged(senderWebContentsId: number, event: DataChangedEvent): void {
  for (const win of getAliveWindows()) {
    if (win.webContents.id !== senderWebContentsId) {
      win.webContents.send('sync:dataChanged', event);
    }
  }
}

function closeDetachedWindow(): void {
  if (detachedWindow && !detachedWindow.isDestroyed()) {
    detachedWindow.close();
  }
  detachedWindow = null;
  detachedProjectId = null;
}

function closeDetachedIfShowingProject(projectId: string): void {
  if (detachedWindow && !detachedWindow.isDestroyed() && detachedProjectId === projectId) {
    closeDetachedWindow();
  }
}

function isValidImageFilePath(filePath: string): boolean {
  try {
    const cleaned = filePath.trim();
    if (!cleaned) return false;
    const ext = path.extname(cleaned).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) return false;
    const stat = fs.statSync(cleaned);
    return stat.isFile();
  } catch {
    return false;
  }
}

function resolveClipboardImageFilePath(): string | null {
  try {
    // 1. Windows CF_HDROP / FileNameW (UTF-16LE null-terminated path)
    const formats = clipboard.availableFormats();
    if (formats.includes('FileNameW') || formats.some((f) => f.toLowerCase() === 'filenamew')) {
      const buf = clipboard.readBuffer('FileNameW');
      if (buf && buf.byteLength >= 2) {
        const decoded = buf.toString('utf16le').split('\0')[0]?.trim();
        if (decoded && isValidImageFilePath(decoded)) {
          return decoded;
        }
      }
    }
    // Fallback direct FileNameW read (some Electron versions omit it from availableFormats)
    const directBuf = clipboard.readBuffer('FileNameW');
    if (directBuf && directBuf.byteLength >= 2) {
      const decoded = directBuf.toString('utf16le').split('\0')[0]?.trim();
      if (decoded && isValidImageFilePath(decoded)) {
        return decoded;
      }
    }
  } catch {
    // Ignore format read failure
  }

  try {
    // 2. HTML <img src="file:///..."> (common for QQ/WeChat screenshots)
    const html = clipboard.readHTML();
    if (html) {
      const match = html.match(/<img\b[^>]*\bsrc=["'](file:\/\/\/?[^"']+)["']/i);
      if (match?.[1]) {
        const rawUrl = match[1].replace(/&amp;/gi, '&');
        let filePath: string;
        try {
          filePath = fileURLToPath(rawUrl);
        } catch {
          filePath = decodeURIComponent(rawUrl.replace(/^file:\/\/\/?/i, ''));
        }
        if (isValidImageFilePath(filePath)) {
          return filePath;
        }
      }
    }
  } catch {
    // Ignore HTML parse failure
  }

  return null;
}

function openOrSwitchDetachedWindow(
  projectId: string,
  tab: WorkspaceTab,
): OpenDetachedWindowResult {
  const project = requireStore().getProject(projectId);
  if (!project) {
    throw new Error('目标项目不存在或已被删除。');
  }

  const targetTitle = `${APP_WINDOW_TITLE} - ${project.title}`;

  if (detachedWindow && !detachedWindow.isDestroyed()) {
    detachedProjectId = projectId;
    detachedWindow.setTitle(targetTitle);
    detachedWindow.webContents.send('window:switchDetachedTarget', { projectId, tab });
    if (detachedWindow.isMinimized()) {
      detachedWindow.restore();
    }
    detachedWindow.focus();
    return { opened: true, replaced: true };
  }

  const preloadPath = path.join(__dirname, 'preload.js');
  const appIcon = loadAppWindowIcon();
  detachedProjectId = projectId;
  detachedWindow = new BrowserWindow({
    width: 760,
    height: 640,
    minWidth: 520,
    minHeight: 440,
    title: targetTitle,
    icon: appIcon,
    backgroundColor: '#EEF2F7',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  detachedWindow.once('ready-to-show', () => {
    detachedWindow?.show();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    const url = new URL(devServerUrl);
    url.searchParams.set('window', 'detached');
    url.searchParams.set('projectId', projectId);
    url.searchParams.set('tab', tab);
    void detachedWindow.loadURL(url.toString());
  } else {
    const indexHtml = path.resolve(__dirname, '..', '..', 'dist', 'index.html');
    void detachedWindow.loadFile(indexHtml, {
      query: { window: 'detached', projectId, tab },
    });
  }

  detachedWindow.on('closed', () => {
    detachedWindow = null;
    detachedProjectId = null;
  });

  return { opened: true, replaced: false };
}

async function rebuildStorageServices(): Promise<void> {
  const paths = requireStoragePaths();
  const wasmPath = path.resolve(__dirname, '..', 'sql-wasm.wasm');
  store = await SqliteStore.open(paths.dbPath, {
    wasmPath: fs.existsSync(wasmPath) ? wasmPath : undefined,
  });
  attachmentStore = new AttachmentStore(paths.dataDir);
  exportService = new ExportService(store, attachmentStore);
  backupService = new BackupService(
    () => requireStore(),
    () => requireAttachmentStore(),
    paths.dataDir,
    paths.dbPath,
  );
}

function registerMediaProtocol(): void {
  protocol.handle('devmemo-media', async (request) => {
    try {
      const url = new URL(request.url);
      if (url.hostname !== 'asset') {
        return new Response('Forbidden', { status: 403 });
      }
      const relativePath = url.pathname
        .replace(/^\/+/, '')
        .split('/')
        .map((seg) => decodeURIComponent(seg))
        .join('/');

      const absPath = requireAttachmentStore().resolveSafeAttachmentPath(relativePath);
      if (!fs.existsSync(absPath)) {
        return new Response('Not found', { status: 404 });
      }

      const bytes = await fs.promises.readFile(absPath);
      const mimeType = mimeFromExtension(path.extname(absPath));
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': mimeType,
          'Cache-Control': 'no-cache',
        },
      });
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });
}

function registerIpcHandlers(): void {
  // Projects
  ipcMain.handle('projects:list', () => requireStore().listProjects());
  ipcMain.handle('projects:get', (_e, id: string) => requireStore().getProject(id));
  ipcMain.handle('projects:create', (e, input: CreateProjectInput) => {
    const created = requireStore().createProject(input);
    broadcastDataChanged(e.sender.id, { scope: 'projects', projectId: created.id });
    return created;
  });
  ipcMain.handle('projects:update', (e, input: UpdateProjectInput) => {
    const updated = requireStore().updateProject(input);
    if (
      detachedWindow &&
      !detachedWindow.isDestroyed() &&
      detachedProjectId === updated.id
    ) {
      detachedWindow.setTitle(`${APP_WINDOW_TITLE} - ${updated.title}`);
    }
    broadcastDataChanged(e.sender.id, { scope: 'projects', projectId: updated.id });
    return updated;
  });
  ipcMain.handle('projects:reorder', (e, orderedIds: string[]) => {
    const reordered = requireStore().reorderProjects(orderedIds);
    broadcastDataChanged(e.sender.id, { scope: 'projects' });
    return reordered;
  });
  ipcMain.handle('projects:delete', (e, id: string) => {
    requireStore().deleteProject(id);
    closeDetachedIfShowingProject(id);
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId: id });
    broadcastDataChanged(e.sender.id, { scope: 'projects', projectId: id });
  });
  ipcMain.handle('projects:updateLastTab', (e, id: string, tab: WorkspaceTab) => {
    requireStore().updateProjectLastTab(id, tab);
    broadcastDataChanged(e.sender.id, { scope: 'projects', projectId: id });
  });

  // Todos
  ipcMain.handle('todos:listByProject', (_e, projectId: string) =>
    requireStore().listTodosByProject(projectId),
  );
  ipcMain.handle('todos:create', (e, input: CreateTodoInput) => {
    const created = requireStore().createTodo(input);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: created.projectId });
    return created;
  });
  ipcMain.handle('todos:updateContent', (e, input: UpdateTodoContentInput) => {
    const updated = requireStore().updateTodoContent(input);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: updated.projectId });
    return updated;
  });
  ipcMain.handle('todos:toggleComplete', (e, input: ToggleTodoCompleteInput) => {
    const res = requireStore().toggleTodoComplete(input);
    broadcastDataChanged(e.sender.id, {
      scope: 'projectData',
      projectId: res.updatedTodo.projectId,
    });
    return res;
  });
  ipcMain.handle('todos:delete', (e, id: string) => {
    const raw = requireStore().getRawRow('todo_items', id);
    const projectId = raw?.project_id ? String(raw.project_id) : undefined;
    const res = requireStore().deleteTodo(id);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId });
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId });
    return res;
  });

  // Attachments
  ipcMain.handle('attachments:listByProject', (_e, projectId: string) =>
    requireStore().listAttachmentsByProject(projectId),
  );
  ipcMain.handle(
    'attachments:pickAndSave',
    async (e, projectId: string, todoId: string): Promise<TodoAttachment[]> => {
      const dialogOptions: Electron.OpenDialogOptions = {
        title: '选择图片备注',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: '图片文件',
            extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'],
          },
        ],
      };
      const ownerWindow = BrowserWindow.fromWebContents(e.sender) ?? mainWindow;
      const result = ownerWindow
        ? await dialog.showOpenDialog(ownerWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);

      if (result.canceled || result.filePaths.length === 0) {
        return [];
      }

      const savedRecords: TodoAttachment[] = [];
      for (const filePath of result.filePaths) {
        const savedFile = requireAttachmentStore().copyFromSourceFile(projectId, filePath);
        const record = requireStore().createAttachment({
          id: savedFile.id,
          projectId,
          todoId,
          fileName: savedFile.fileName,
          relativePath: savedFile.relativePath,
          mimeType: savedFile.mimeType,
          fileSize: savedFile.fileSize,
        });
        savedRecords.push(record);
      }
      if (savedRecords.length > 0) {
        broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId });
      }
      return savedRecords;
    },
  );

  ipcMain.handle('attachments:saveBuffer', (e, input: SaveAttachmentBufferInput) => {
    const raw = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
    const savedFile = requireAttachmentStore().saveFromBuffer(
      input.projectId,
      input.fileName,
      input.mimeType,
      raw,
    );
    const created = requireStore().createAttachment({
      id: savedFile.id,
      projectId: input.projectId,
      todoId: input.todoId,
      fileName: savedFile.fileName,
      relativePath: savedFile.relativePath,
      mimeType: savedFile.mimeType,
      fileSize: savedFile.fileSize,
    });
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: input.projectId });
    return created;
  });

  ipcMain.handle('attachments:delete', (e, id: string, removeFile = false) => {
    const deleted = requireStore().deleteAttachment(id);
    if (deleted && removeFile) {
      requireAttachmentStore().removePhysicalFile(deleted.relativePath);
    }
    if (deleted) {
      broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: deleted.projectId });
    }
  });

  // Native Clipboard Image Support (WeChat/QQ screenshots & lightbox copy)
  ipcMain.on('clipboard:hasImageSync', (event) => {
    try {
      const img = clipboard.readImage();
      if (!img.isEmpty()) {
        event.returnValue = true;
        return;
      }
      event.returnValue = resolveClipboardImageFilePath() !== null;
    } catch {
      event.returnValue = false;
    }
  });

  ipcMain.handle('clipboard:readImage', (): ClipboardImageData | null => {
    try {
      const img = clipboard.readImage();
      if (!img.isEmpty()) {
        const png = img.toPNG();
        return {
          fileName: 'clipboard-image.png',
          mimeType: 'image/png',
          data: new Uint8Array(png.buffer, png.byteOffset, png.byteLength),
        };
      }
      const filePath = resolveClipboardImageFilePath();
      if (filePath) {
        const bytes = fs.readFileSync(filePath);
        return {
          fileName: path.basename(filePath),
          mimeType: mimeFromExtension(path.extname(filePath)),
          data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        };
      }
      return null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('attachments:copyToClipboard', (_e, relativePath: string): boolean => {
    try {
      const absPath = requireAttachmentStore().resolveSafeAttachmentPath(relativePath);
      if (!fs.existsSync(absPath)) {
        return false;
      }
      // Use createFromBuffer to avoid Windows non-ASCII path issues with createFromPath
      const bytes = fs.readFileSync(absPath);
      const image = nativeImage.createFromBuffer(bytes);
      if (image.isEmpty()) {
        return false;
      }
      clipboard.writeImage(image);
      return true;
    } catch {
      return false;
    }
  });

  // Note Paragraphs
  ipcMain.handle('notes:listByProject', (_e, projectId: string) =>
    requireStore().listNoteParagraphsByProject(projectId),
  );
  ipcMain.handle('notes:create', (e, input: CreateNoteParagraphInput) => {
    const created = requireStore().createNoteParagraph(input);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: created.projectId });
    return created;
  });
  ipcMain.handle('notes:split', (e, input: SplitNoteParagraphInput) => {
    const res = requireStore().splitNoteParagraph(input);
    broadcastDataChanged(e.sender.id, {
      scope: 'projectData',
      projectId: res.updatedParagraph.projectId,
    });
    return res;
  });
  ipcMain.handle('notes:update', (e, input: UpdateNoteParagraphInput) => {
    const updated = requireStore().updateNoteParagraph(input);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: updated.projectId });
    return updated;
  });
  ipcMain.handle('notes:setArchived', (e, id: string, isArchived: boolean) => {
    const updated = requireStore().setNoteParagraphArchived(id, isArchived);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: updated.projectId });
    return updated;
  });
  ipcMain.handle('notes:delete', (e, id: string) => {
    const raw = requireStore().getRawRow('note_paragraphs', id);
    const projectId = raw?.project_id ? String(raw.project_id) : undefined;
    requireStore().deleteNoteParagraph(id);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId });
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId });
  });

  // Recycle Bin
  ipcMain.handle('recycleBin:list', () => requireStore().listRecycleBin());
  ipcMain.handle('recycleBin:restoreProject', (e, id: string) => {
    const restored = requireStore().restoreProject(id);
    broadcastDataChanged(e.sender.id, { scope: 'projects', projectId: restored.id });
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId: restored.id });
    return restored;
  });
  ipcMain.handle('recycleBin:restoreTodo', (e, id: string) => {
    const restored = requireStore().restoreTodo(id);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: restored.projectId });
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId: restored.projectId });
    return restored;
  });
  ipcMain.handle('recycleBin:restoreNote', (e, id: string) => {
    const restored = requireStore().restoreNoteParagraph(id);
    broadcastDataChanged(e.sender.id, { scope: 'projectData', projectId: restored.projectId });
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId: restored.projectId });
    return restored;
  });
  ipcMain.handle('recycleBin:purgeProject', (e, id: string) => {
    const relPaths = requireStore().purgeProject(id);
    for (const rel of relPaths) {
      requireAttachmentStore().removePhysicalFile(rel);
    }
    closeDetachedIfShowingProject(id);
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin', projectId: id });
  });
  ipcMain.handle('recycleBin:purgeTodo', (e, id: string) => {
    const relPaths = requireStore().purgeTodo(id);
    for (const rel of relPaths) {
      requireAttachmentStore().removePhysicalFile(rel);
    }
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin' });
  });
  ipcMain.handle('recycleBin:purgeNote', (e, id: string) => {
    requireStore().purgeNoteParagraph(id);
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin' });
  });
  ipcMain.handle('recycleBin:empty', (e) => {
    const relPaths = requireStore().emptyRecycleBin();
    for (const rel of relPaths) {
      requireAttachmentStore().removePhysicalFile(rel);
    }
    broadcastDataChanged(e.sender.id, { scope: 'recycleBin' });
  });

  // Full Data Backup / Import
  ipcMain.handle('backup:exportAll', (e) => {
    const ownerWindow = BrowserWindow.fromWebContents(e.sender) ?? mainWindow;
    return requireBackupService().exportAllWithDialog(ownerWindow);
  });
  ipcMain.handle('backup:importAll', async (e) => {
    const ownerWindow = BrowserWindow.fromWebContents(e.sender) ?? mainWindow;
    const wasmPath = path.resolve(__dirname, '..', 'sql-wasm.wasm');
    let storeClosed = false;
    const result = await requireBackupService().importAllWithDialog(ownerWindow, {
      wasmPath: fs.existsSync(wasmPath) ? wasmPath : undefined,
      onBeforeReplace: () => {
        try {
          store?.close();
        } catch {
          // ignore close errors during replacement
        }
        store = null;
        storeClosed = true;
      },
    });

    if (storeClosed) {
      await rebuildStorageServices();
    }
    if (!result.canceled && !result.error) {
      closeDetachedWindow();
      broadcastDataChanged(-1, { scope: 'all' });
    }
    return result;
  });

  // Detached Workspace Window (max 1)
  ipcMain.handle('window:openDetached', (_e, projectId: string, tab: WorkspaceTab) => {
    return openOrSwitchDetachedWindow(projectId, tab);
  });

  // Settings & Profile
  ipcMain.handle('settings:get', () => requireStore().getSettings());
  ipcMain.handle('settings:update', (e, patch: Partial<AppSettings>) => {
    const updated = requireStore().updateSettings(patch);
    broadcastDataChanged(e.sender.id, { scope: 'settings' });
    return updated;
  });
  ipcMain.handle('profile:get', () => requireStore().getUserProfile());
  ipcMain.handle('profile:update', (e, displayName: string) => {
    const updated = requireStore().updateUserProfile(displayName);
    broadcastDataChanged(e.sender.id, { scope: 'profile' });
    return updated;
  });

  // Export & System
  ipcMain.handle('export:project', (e, projectId: string, format: ExportFormat) => {
    const ownerWindow = BrowserWindow.fromWebContents(e.sender) ?? mainWindow;
    return requireExportService().exportProjectWithDialog(ownerWindow, projectId, format);
  });
  ipcMain.handle('system:storagePaths', () => storagePaths);
  ipcMain.handle('system:getTheme', () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'));

  // Updates (reserved channel for GitHub Releases)
  ipcMain.handle('updater:checkForUpdates', (): UpdateCheckResult => ({
    status: 'reserved',
    currentVersion: APP_VERSION,
    channel: 'github',
    repoUrl: null,
    message: `当前已是 ${APP_VERSION}。从 GitHub 仓库自动检测与下载更新功能已预留，将于下个版本正式开放。`,
    checkedAt: Date.now(),
  }));

  nativeTheme.on('updated', () => {
    const nextTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    for (const win of getAliveWindows()) {
      win.webContents.send('system:themeChanged', nextTheme);
    }
  });
}

function createMainWindow(): void {
  const preloadPath = path.join(__dirname, 'preload.js');
  const appIcon = loadAppWindowIcon();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    title: APP_WINDOW_TITLE,
    icon: appIcon,
    backgroundColor: '#EEF2F7',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    const indexHtml = path.resolve(__dirname, '..', '..', 'dist', 'index.html');
    void mainWindow.loadFile(indexHtml);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    closeDetachedWindow();
  });
}

const defaultUserDataPath = app.getPath('userData');
const instanceScopeDir = app.isPackaged
  ? path.dirname(process.execPath)
  : path.resolve(__dirname, '..', '..');
const instanceHash = crypto
  .createHash('sha1')
  .update(instanceScopeDir.toLowerCase())
  .digest('hex')
  .slice(0, 10);

function resolveWritableUserDataPath(): string | null {
  const candidates = [
    process.env.DEVMEMO_USER_DATA,
    path.join(defaultUserDataPath, 'instances', instanceHash),
    path.join(os.tmpdir(), 'dev-memo-instances', instanceHash),
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const candidate of candidates) {
    try {
      fs.mkdirSync(candidate, { recursive: true });
      const probe = path.join(candidate, `.probe-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

const scopedUserDataPath = resolveWritableUserDataPath();
if (scopedUserDataPath) {
  app.setPath('userData', scopedUserDataPath);
}

async function bootstrap(): Promise<void> {
  const devProjectRoot = path.resolve(__dirname, '..', '..');
  storagePaths = resolvePortableStoragePaths({
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    devProjectRoot,
    userDataPath: defaultUserDataPath,
  });

  await rebuildStorageServices();

  registerMediaProtocol();
  registerIpcHandlers();
  createMainWindow();
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    void bootstrap().catch((err) => {
      dialog.showErrorBox(
        'DevMemo 启动失败',
        err instanceof Error ? err.stack || err.message : String(err),
      );
      app.quit();
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('before-quit', () => {
    try {
      store?.close();
    } catch {
      // ignore close error on shutdown
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
