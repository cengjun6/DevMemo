import { buildMediaUrl } from '../../domain/models/types';
import type { IPlatformAdapter } from '../../domain/ports/adapters';
import type { DevMemoBridge } from './bridgeTypes';

function getBridge(): DevMemoBridge {
  if (typeof window === 'undefined' || !window.devMemoBridge) {
    throw new Error('DevMemo Electron bridge is not available on window.');
  }
  return window.devMemoBridge;
}

export function createElectronPlatformAdapter(): IPlatformAdapter {
  const bridge = getBridge();

  return {
    storage: {
      listProjects: () => bridge.listProjects(),
      getProject: (id) => bridge.getProject(id),
      createProject: (input) => bridge.createProject(input),
      updateProject: (input) => bridge.updateProject(input),
      reorderProjects: (orderedIds) => bridge.reorderProjects(orderedIds),
      deleteProject: (id) => bridge.deleteProject(id),
      updateProjectLastTab: (id, tab) => bridge.updateProjectLastTab(id, tab),

      listTodosByProject: (projectId) => bridge.listTodosByProject(projectId),
      createTodo: (input) => bridge.createTodo(input),
      updateTodoContent: (input) => bridge.updateTodoContent(input),
      toggleTodoComplete: (input) => bridge.toggleTodoComplete(input),
      deleteTodo: (id) => bridge.deleteTodo(id),

      listAttachmentsByProject: (projectId) => bridge.listAttachmentsByProject(projectId),
      deleteAttachment: (id, removeFile) => bridge.deleteAttachment(id, removeFile),

      listNoteParagraphsByProject: (projectId) => bridge.listNoteParagraphsByProject(projectId),
      createNoteParagraph: (input) => bridge.createNoteParagraph(input),
      splitNoteParagraph: (input) => bridge.splitNoteParagraph(input),
      updateNoteParagraph: (input) => bridge.updateNoteParagraph(input),
      setNoteParagraphArchived: (id, isArchived) =>
        bridge.setNoteParagraphArchived(id, isArchived),
      deleteNoteParagraph: (id) => bridge.deleteNoteParagraph(id),

      listRecycleBin: () => bridge.listRecycleBin(),
      restoreProject: (id) => bridge.restoreProject(id),
      restoreTodo: (id) => bridge.restoreTodo(id),
      restoreNoteParagraph: (id) => bridge.restoreNoteParagraph(id),
      purgeProject: (id) => bridge.purgeProject(id),
      purgeTodo: (id) => bridge.purgeTodo(id),
      purgeNoteParagraph: (id) => bridge.purgeNoteParagraph(id),
      emptyRecycleBin: () => bridge.emptyRecycleBin(),

      getSettings: () => bridge.getSettings(),
      updateSettings: (patch) => bridge.updateSettings(patch),

      getUserProfile: () => bridge.getUserProfile(),
      updateUserProfile: (displayName) => bridge.updateUserProfile(displayName),
    },
    attachments: {
      pickAndSaveImages: (projectId, todoId) => bridge.pickAndSaveImages(projectId, todoId),
      saveImageFromBuffer: (input) => bridge.saveImageFromBuffer(input),
      resolveDisplayUrl: (relativePath) => buildMediaUrl(relativePath),
      hasClipboardImageSync: () => bridge.hasClipboardImageSync(),
      readClipboardImage: () => bridge.readClipboardImage(),
      copyImageToClipboard: (relativePath) => bridge.copyImageToClipboard(relativePath),
    },
    exporter: {
      exportProject: (projectId, format) => bridge.exportProject(projectId, format),
    },
    backup: {
      exportAllData: () => bridge.exportAllData(),
      importAllData: () => bridge.importAllData(),
    },
    window: {
      openDetached: (projectId, tab) => bridge.openDetachedWindow(projectId, tab),
      onSwitchDetachedTarget: (listener) => bridge.onSwitchDetachedTarget(listener),
      onDataChanged: (listener) => bridge.onDataChanged(listener),
    },
    updater: {
      checkForUpdates: () => bridge.checkForUpdates(),
    },
    getStoragePaths: () => bridge.getStoragePaths(),
    getSystemTheme: () => bridge.getSystemTheme(),
    onSystemThemeChange: (listener) => bridge.onSystemThemeChange(listener),
  };
}
