import { contextBridge, ipcRenderer } from 'electron';
import type { DevMemoBridge } from '../src/platform/electron/bridgeTypes';

const bridge: DevMemoBridge = {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  getProject: (id) => ipcRenderer.invoke('projects:get', id),
  createProject: (input) => ipcRenderer.invoke('projects:create', input),
  updateProject: (input) => ipcRenderer.invoke('projects:update', input),
  reorderProjects: (orderedIds) => ipcRenderer.invoke('projects:reorder', orderedIds),
  deleteProject: (id) => ipcRenderer.invoke('projects:delete', id),
  updateProjectLastTab: (id, tab) => ipcRenderer.invoke('projects:updateLastTab', id, tab),

  listTodosByProject: (projectId) => ipcRenderer.invoke('todos:listByProject', projectId),
  createTodo: (input) => ipcRenderer.invoke('todos:create', input),
  updateTodoContent: (input) => ipcRenderer.invoke('todos:updateContent', input),
  toggleTodoComplete: (input) => ipcRenderer.invoke('todos:toggleComplete', input),
  deleteTodo: (id) => ipcRenderer.invoke('todos:delete', id),

  listAttachmentsByProject: (projectId) => ipcRenderer.invoke('attachments:listByProject', projectId),
  pickAndSaveImages: (projectId, todoId) => ipcRenderer.invoke('attachments:pickAndSave', projectId, todoId),
  saveImageFromBuffer: (input) => ipcRenderer.invoke('attachments:saveBuffer', input),
  deleteAttachment: (id, removeFile) => ipcRenderer.invoke('attachments:delete', id, removeFile),
  hasClipboardImageSync: () => Boolean(ipcRenderer.sendSync('clipboard:hasImageSync')),
  readClipboardImage: () => ipcRenderer.invoke('clipboard:readImage'),
  copyImageToClipboard: (relativePath) =>
    ipcRenderer.invoke('attachments:copyToClipboard', relativePath),

  listNoteParagraphsByProject: (projectId) => ipcRenderer.invoke('notes:listByProject', projectId),
  createNoteParagraph: (input) => ipcRenderer.invoke('notes:create', input),
  splitNoteParagraph: (input) => ipcRenderer.invoke('notes:split', input),
  updateNoteParagraph: (input) => ipcRenderer.invoke('notes:update', input),
  setNoteParagraphArchived: (id, isArchived) =>
    ipcRenderer.invoke('notes:setArchived', id, isArchived),
  deleteNoteParagraph: (id) => ipcRenderer.invoke('notes:delete', id),

  listRecycleBin: () => ipcRenderer.invoke('recycleBin:list'),
  restoreProject: (id) => ipcRenderer.invoke('recycleBin:restoreProject', id),
  restoreTodo: (id) => ipcRenderer.invoke('recycleBin:restoreTodo', id),
  restoreNoteParagraph: (id) => ipcRenderer.invoke('recycleBin:restoreNote', id),
  purgeProject: (id) => ipcRenderer.invoke('recycleBin:purgeProject', id),
  purgeTodo: (id) => ipcRenderer.invoke('recycleBin:purgeTodo', id),
  purgeNoteParagraph: (id) => ipcRenderer.invoke('recycleBin:purgeNote', id),
  emptyRecycleBin: () => ipcRenderer.invoke('recycleBin:empty'),

  exportAllData: () => ipcRenderer.invoke('backup:exportAll'),
  importAllData: () => ipcRenderer.invoke('backup:importAll'),

  openDetachedWindow: (projectId, tab) =>
    ipcRenderer.invoke('window:openDetached', projectId, tab),
  onSwitchDetachedTarget: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      target: { projectId: string; tab: 'todo' | 'note' },
    ) => {
      listener(target);
    };
    ipcRenderer.on('window:switchDetachedTarget', handler);
    return () => {
      ipcRenderer.removeListener('window:switchDetachedTarget', handler);
    };
  },
  onDataChanged: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: {
        scope: 'projects' | 'projectData' | 'settings' | 'profile' | 'recycleBin' | 'all';
        projectId?: string;
      },
    ) => {
      listener(payload);
    };
    ipcRenderer.on('sync:dataChanged', handler);
    return () => {
      ipcRenderer.removeListener('sync:dataChanged', handler);
    };
  },

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),

  getUserProfile: () => ipcRenderer.invoke('profile:get'),
  updateUserProfile: (displayName) => ipcRenderer.invoke('profile:update', displayName),

  exportProject: (projectId, format) => ipcRenderer.invoke('export:project', projectId, format),
  getStoragePaths: () => ipcRenderer.invoke('system:storagePaths'),
  getSystemTheme: () => ipcRenderer.invoke('system:getTheme'),
  onSystemThemeChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, theme: 'light' | 'dark') => {
      listener(theme);
    };
    ipcRenderer.on('system:themeChanged', handler);
    return () => {
      ipcRenderer.removeListener('system:themeChanged', handler);
    };
  },

  checkForUpdates: () => ipcRenderer.invoke('updater:checkForUpdates'),
};

contextBridge.exposeInMainWorld('devMemoBridge', bridge);
