import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  APP_VERSION,
  APP_WINDOW_TITLE,
  DEFAULT_APP_SETTINGS,
  clampLeftPaneRatio,
  type AppSettings,
  type DataChangedEvent,
  type ExportFormat,
  type NoteParagraph,
  type ProjectWithStats,
  type RecycleBinSnapshot,
  type StoragePathsInfo,
  type TodoAttachment,
  type TodoItem,
  type UpdateCheckResult,
  type UserProfile,
  type WindowMode,
  type WorkspaceTab,
} from '../../domain/models/types';
import { sortProjects } from '../../domain/services/projectSorter';
import { usePlatform } from './PlatformContext';

export interface ToastItem {
  id: string;
  type: 'info' | 'success' | 'error';
  message: string;
}

export interface LightboxState {
  attachments: TodoAttachment[];
  activeIndex: number;
}

const EMPTY_RECYCLE_BIN: RecycleBinSnapshot = {
  projects: [],
  todos: [],
  notes: [],
};

interface InitialWindowParams {
  windowMode: WindowMode;
  projectId: string | null;
  tab: WorkspaceTab | null;
}

function parseInitialWindowParams(): InitialWindowParams {
  if (typeof window === 'undefined') {
    return { windowMode: 'main', projectId: null, tab: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('window');
  const windowMode: WindowMode = rawMode === 'detached' ? 'detached' : 'main';
  const projectId = params.get('projectId') || null;
  const rawTab = params.get('tab');
  const tab: WorkspaceTab | null = rawTab === 'todo' || rawTab === 'note' ? rawTab : null;
  return { windowMode, projectId, tab };
}

interface AppStateContextValue {
  windowMode: WindowMode;
  isBooting: boolean;
  projects: ProjectWithStats[];
  sortedProjects: ProjectWithStats[];
  activeProjectId: string | null;
  loadedProjectId: string | null;
  activeProject: ProjectWithStats | null;
  activeWorkspaceTab: WorkspaceTab;
  activeTodos: TodoItem[];
  activeAttachments: TodoAttachment[];
  activeParagraphs: NoteParagraph[];
  settings: AppSettings;
  resolvedTheme: 'light' | 'dark';
  profile: UserProfile | null;
  storagePaths: StoragePathsInfo | null;
  toasts: ToastItem[];
  lightbox: LightboxState | null;

  isRecycleBinMode: boolean;
  recycleBin: RecycleBinSnapshot;
  recycleBinCount: number;
  setRecycleBinMode(enabled: boolean): void;
  refreshRecycleBin(): Promise<RecycleBinSnapshot>;
  restoreProject(id: string): Promise<void>;
  restoreTodo(id: string): Promise<void>;
  restoreNoteParagraph(id: string): Promise<void>;
  purgeProject(id: string): Promise<void>;
  purgeTodo(id: string): Promise<void>;
  purgeNoteParagraph(id: string): Promise<void>;
  emptyRecycleBin(): Promise<void>;

  showToast(message: string, type?: ToastItem['type']): void;
  dismissToast(id: string): void;
  openLightbox(attachments: TodoAttachment[], activeIndex: number): void;
  closeLightbox(): void;
  setLightboxIndex(index: number): void;

  selectProject(id: string | null): Promise<void>;
  setActiveWorkspaceTab(tab: WorkspaceTab): void;
  createProject(title: string, description: string): Promise<ProjectWithStats>;
  updateProject(
    id: string,
    patch: { title?: string; description?: string; isPinned?: boolean },
  ): Promise<void>;
  reorderProjects(orderedIds: string[]): Promise<void>;
  deleteProject(id: string): Promise<void>;

  createTodo(content: string, parentId?: string | null): Promise<TodoItem | null>;
  updateTodoContent(id: string, content: string): Promise<void>;
  toggleTodoComplete(id: string, isCompleted: boolean): Promise<void>;
  deleteTodo(id: string): Promise<void>;

  pickAndAddImages(todoId: string): Promise<void>;
  pasteImageBuffer(
    todoId: string,
    fileName: string,
    mimeType: string,
    data: Uint8Array,
  ): Promise<void>;
  deleteAttachment(id: string): Promise<void>;
  copyAttachmentToClipboard(relativePath: string): Promise<boolean>;

  createNoteParagraph(
    content?: string,
    afterParagraphId?: string | null,
  ): Promise<NoteParagraph | null>;
  splitNoteParagraph(
    paragraphId: string,
    beforeContent: string,
    afterContent: string,
  ): Promise<NoteParagraph | null>;
  updateNoteParagraph(id: string, content: string): Promise<void>;
  setNoteParagraphArchived(id: string, isArchived: boolean): Promise<void>;
  deleteNoteParagraph(id: string): Promise<void>;

  updateSettings(patch: Partial<AppSettings>): Promise<void>;
  setLocalLeftPaneRatio(ratio: number): void;
  updateProfileDisplayName(displayName: string): Promise<void>;
  exportProject(projectId: string, format: ExportFormat): Promise<void>;

  exportAllData(): Promise<void>;
  importAllData(): Promise<void>;
  checkForUpdates(): Promise<UpdateCheckResult>;
  openDetachedWindow(projectId: string, tab?: WorkspaceTab): Promise<void>;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const platform = usePlatform();
  const initialParams = useMemo(() => parseInitialWindowParams(), []);
  const windowMode = initialParams.windowMode;

  const [isBooting, setIsBooting] = useState(true);
  const [projects, setProjects] = useState<ProjectWithStats[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [loadedProjectId, setLoadedProjectId] = useState<string | null>(null);
  const [activeWorkspaceTab, setActiveWorkspaceTabState] = useState<WorkspaceTab>(
    initialParams.tab ?? 'todo',
  );
  const [activeTodos, setActiveTodos] = useState<TodoItem[]>([]);
  const [activeAttachments, setActiveAttachments] = useState<TodoAttachment[]>([]);
  const [activeParagraphs, setActiveParagraphs] = useState<NoteParagraph[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>('light');
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [storagePaths, setStoragePaths] = useState<StoragePathsInfo | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const [isRecycleBinMode, setIsRecycleBinModeState] = useState(false);
  const [recycleBin, setRecycleBin] = useState<RecycleBinSnapshot>(EMPTY_RECYCLE_BIN);

  const activeProjectIdRef = useRef<string | null>(null);
  activeProjectIdRef.current = activeProjectId;

  const projectsRef = useRef<ProjectWithStats[]>([]);
  projectsRef.current = projects;

  const settingsRef = useRef<AppSettings>(DEFAULT_APP_SETTINGS);
  settingsRef.current = settings;

  const activeParagraphsRef = useRef<NoteParagraph[]>([]);
  activeParagraphsRef.current = activeParagraphs;

  const toastSeqRef = useRef(0);

  const showToast = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    toastSeqRef.current += 1;
    const id = `toast-${Date.now()}-${toastSeqRef.current}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshProjects = useCallback(async () => {
    const list = await platform.storage.listProjects();
    setProjects(list);
    return list;
  }, [platform]);

  const refreshRecycleBin = useCallback(async (): Promise<RecycleBinSnapshot> => {
    const snap = await platform.storage.listRecycleBin();
    setRecycleBin(snap);
    return snap;
  }, [platform]);

  const loadProjectData = useCallback(
    async (project: ProjectWithStats | null) => {
      if (!project) {
        setActiveTodos([]);
        setActiveAttachments([]);
        setActiveParagraphs([]);
        setLoadedProjectId(null);
        return;
      }
      const [todos, attachments, paragraphs] = await Promise.all([
        platform.storage.listTodosByProject(project.id),
        platform.storage.listAttachmentsByProject(project.id),
        platform.storage.listNoteParagraphsByProject(project.id),
      ]);
      if (activeProjectIdRef.current === project.id) {
        setActiveTodos(todos);
        setActiveAttachments(attachments);
        setActiveParagraphs(paragraphs);
        setLoadedProjectId(project.id);
      }
    },
    [platform],
  );

  const resolveDefaultTabForProject = useCallback(
    (project: ProjectWithStats | null, currentSettings: AppSettings): WorkspaceTab => {
      if (!project) return 'todo';
      if (currentSettings.projectOpenTabMode === 'last_visited') {
        return project.lastTab === 'note' ? 'note' : 'todo';
      }
      return 'todo';
    },
    [],
  );

  const bootAll = useCallback(async () => {
    const [
      loadedSettings,
      loadedProfile,
      loadedPaths,
      loadedProjects,
      initialSysTheme,
      loadedRecycleBin,
    ] = await Promise.all([
      platform.storage.getSettings(),
      platform.storage.getUserProfile(),
      platform.getStoragePaths(),
      platform.storage.listProjects(),
      platform.getSystemTheme(),
      platform.storage.listRecycleBin(),
    ]);

    setSettings(loadedSettings);
    setProfile(loadedProfile);
    setStoragePaths(loadedPaths);
    setSystemTheme(initialSysTheme);
    setProjects(loadedProjects);
    setRecycleBin(loadedRecycleBin);

    const sorted = sortProjects(
      loadedProjects,
      loadedSettings.projectSortBy,
      loadedSettings.projectSortOrder,
    );

    let target: ProjectWithStats | null = null;
    if (windowMode === 'detached' && initialParams.projectId) {
      target = loadedProjects.find((p) => p.id === initialParams.projectId) ?? null;
    }
    if (!target) {
      const currentId = activeProjectIdRef.current;
      if (currentId) {
        target = loadedProjects.find((p) => p.id === currentId) ?? null;
      }
    }
    if (!target) {
      target = sorted[0] ?? null;
    }

    if (target) {
      activeProjectIdRef.current = target.id;
      setActiveProjectId(target.id);
      const nextTab =
        windowMode === 'detached' && initialParams.tab
          ? initialParams.tab
          : resolveDefaultTabForProject(target, loadedSettings);
      setActiveWorkspaceTabState(nextTab);
      await loadProjectData(target);
    } else {
      activeProjectIdRef.current = null;
      setActiveProjectId(null);
      setActiveWorkspaceTabState('todo');
      await loadProjectData(null);
    }
  }, [
    platform,
    windowMode,
    initialParams.projectId,
    initialParams.tab,
    resolveDefaultTabForProject,
    loadProjectData,
  ]);

  // Bootstrap application state & subscribe to cross-window events
  useEffect(() => {
    let cancelled = false;

    async function runBoot() {
      try {
        await bootAll();
      } catch (err) {
        if (!cancelled) {
          showToast(
            `初始化失败：${err instanceof Error ? err.message : String(err)}`,
            'error',
          );
        }
      } finally {
        if (!cancelled) {
          setIsBooting(false);
        }
      }
    }

    void runBoot();

    const unsubTheme = platform.onSystemThemeChange((nextTheme) => {
      setSystemTheme(nextTheme);
    });

    const unsubDataChanged = platform.window.onDataChanged((event: DataChangedEvent) => {
      void (async () => {
        try {
          if (event.scope === 'all') {
            setIsRecycleBinModeState(false);
            setLightbox(null);
            await bootAll();
            return;
          }
          if (event.scope === 'settings') {
            const nextSettings = await platform.storage.getSettings();
            setSettings(nextSettings);
            return;
          }
          if (event.scope === 'profile') {
            const nextProfile = await platform.storage.getUserProfile();
            setProfile(nextProfile);
            return;
          }
          if (event.scope === 'recycleBin') {
            await refreshRecycleBin();
            return;
          }
          if (event.scope === 'projects') {
            const list = await refreshProjects();
            const currentId = activeProjectIdRef.current;
            if (currentId && !list.some((p) => p.id === currentId)) {
              const sorted = sortProjects(
                list,
                settingsRef.current.projectSortBy,
                settingsRef.current.projectSortOrder,
              );
              const nextActive = sorted[0] ?? null;
              activeProjectIdRef.current = nextActive?.id ?? null;
              setActiveProjectId(nextActive?.id ?? null);
              setActiveWorkspaceTabState(
                resolveDefaultTabForProject(nextActive, settingsRef.current),
              );
              await loadProjectData(nextActive);
            }
            return;
          }
          if (event.scope === 'projectData') {
            await refreshProjects();
            const currentId = activeProjectIdRef.current;
            if (currentId && (!event.projectId || event.projectId === currentId)) {
              const target =
                projectsRef.current.find((p) => p.id === currentId) ??
                ({ id: currentId } as ProjectWithStats);
              await loadProjectData(target);
            }
          }
        } catch {
          // Ignore transient sync errors from closed/reloading stores
        }
      })();
    });

    const unsubSwitchTarget = platform.window.onSwitchDetachedTarget(({ projectId, tab }) => {
      void (async () => {
        try {
          const list = await refreshProjects();
          const target = list.find((p) => p.id === projectId) ?? null;
          if (!target) return;
          activeProjectIdRef.current = target.id;
          setActiveProjectId(target.id);
          setActiveWorkspaceTabState(tab);
          setIsRecycleBinModeState(false);
          setLightbox(null);
          await loadProjectData(target);
        } catch (err) {
          showToast(
            `切换窗口项目失败：${err instanceof Error ? err.message : String(err)}`,
            'error',
          );
        }
      })();
    });

    return () => {
      cancelled = true;
      unsubTheme();
      unsubDataChanged();
      unsubSwitchTarget();
    };
  }, [
    platform,
    bootAll,
    refreshProjects,
    refreshRecycleBin,
    loadProjectData,
    resolveDefaultTabForProject,
    showToast,
  ]);

  const resolvedTheme: 'light' | 'dark' = useMemo(() => {
    if (settings.uiTheme === 'system') {
      return systemTheme;
    }
    return settings.uiTheme;
  }, [settings.uiTheme, systemTheme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-font-size', settings.uiFontSize);
  }, [settings.uiFontSize]);

  useEffect(() => {
    if (isRecycleBinMode) {
      document.documentElement.setAttribute('data-recycle-bin', 'true');
    } else {
      document.documentElement.removeAttribute('data-recycle-bin');
    }
  }, [isRecycleBinMode]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (windowMode === 'detached' && activeProject) {
      document.title = `${APP_WINDOW_TITLE} - ${activeProject.title}`;
    } else {
      document.title = APP_WINDOW_TITLE;
    }
  }, [windowMode, activeProject]);

  const sortedProjects = useMemo(
    () => sortProjects(projects, settings.projectSortBy, settings.projectSortOrder),
    [projects, settings.projectSortBy, settings.projectSortOrder],
  );

  const recycleBinCount = useMemo(
    () => recycleBin.projects.length + recycleBin.todos.length + recycleBin.notes.length,
    [recycleBin],
  );

  const setRecycleBinMode = useCallback(
    (enabled: boolean) => {
      if (windowMode === 'detached') return;
      setIsRecycleBinModeState(enabled);
      if (enabled) {
        setLightbox(null);
        void refreshRecycleBin();
      }
    },
    [windowMode, refreshRecycleBin],
  );

  const selectProject = useCallback(
    async (id: string | null) => {
      const isChangingProject = id !== activeProjectIdRef.current;
      activeProjectIdRef.current = id;
      setActiveProjectId(id);
      if (!id) {
        setActiveWorkspaceTabState('todo');
        await loadProjectData(null);
        return;
      }
      const target = projectsRef.current.find((p) => p.id === id) ?? null;
      if (isChangingProject) {
        setActiveWorkspaceTabState(resolveDefaultTabForProject(target, settingsRef.current));
      }
      await loadProjectData(target);
    },
    [loadProjectData, resolveDefaultTabForProject],
  );

  const setActiveWorkspaceTab = useCallback(
    (tab: WorkspaceTab) => {
      setActiveWorkspaceTabState(tab);
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, lastTab: tab } : p)),
      );
      void platform.storage.updateProjectLastTab(projectId, tab).catch(() => {
        // Ignore non-fatal lastTab persistence failure
      });
    },
    [platform],
  );

  const createProject = useCallback(
    async (title: string, description: string) => {
      const created = await platform.storage.createProject({ title, description });
      await refreshProjects();
      setIsRecycleBinModeState(false);
      activeProjectIdRef.current = created.id;
      setActiveProjectId(created.id);
      setActiveWorkspaceTabState('todo');
      await loadProjectData(created);
      showToast(`已创建项目「${created.title}」`, 'success');
      return created;
    },
    [platform, refreshProjects, loadProjectData, showToast],
  );

  const updateProject = useCallback(
    async (id: string, patch: { title?: string; description?: string; isPinned?: boolean }) => {
      await platform.storage.updateProject({ id, ...patch });
      await refreshProjects();
    },
    [platform, refreshProjects],
  );

  const reorderProjects = useCallback(
    async (orderedIds: string[]) => {
      const nextList = await platform.storage.reorderProjects(orderedIds);
      setProjects(nextList);
      if (settings.projectSortBy !== 'manual') {
        const updatedSettings = await platform.storage.updateSettings({
          projectSortBy: 'manual',
        });
        setSettings(updatedSettings);
      }
    },
    [platform, settings.projectSortBy],
  );

  const deleteProject = useCallback(
    async (id: string) => {
      const target = projectsRef.current.find((p) => p.id === id);
      await platform.storage.deleteProject(id);
      const [nextList] = await Promise.all([refreshProjects(), refreshRecycleBin()]);
      if (activeProjectIdRef.current === id) {
        const sorted = sortProjects(
          nextList,
          settingsRef.current.projectSortBy,
          settingsRef.current.projectSortOrder,
        );
        const nextActive = sorted[0] ?? null;
        activeProjectIdRef.current = nextActive?.id ?? null;
        setActiveProjectId(nextActive?.id ?? null);
        setActiveWorkspaceTabState(
          resolveDefaultTabForProject(nextActive, settingsRef.current),
        );
        await loadProjectData(nextActive);
      }
      if (target) {
        showToast(`已将项目「${target.title}」移入回收站`, 'info');
      } else {
        showToast('已移入回收站', 'info');
      }
    },
    [platform, refreshProjects, refreshRecycleBin, loadProjectData, resolveDefaultTabForProject, showToast],
  );

  const createTodo = useCallback(
    async (content: string, parentId: string | null = null) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return null;
      try {
        const created = await platform.storage.createTodo({ projectId, parentId, content });
        const todos = await platform.storage.listTodosByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveTodos(todos);
        }
        await refreshProjects();
        return created;
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
        return null;
      }
    },
    [platform, refreshProjects, showToast],
  );

  const updateTodoContent = useCallback(
    async (id: string, content: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        await platform.storage.updateTodoContent({ id, content });
        const todos = await platform.storage.listTodosByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveTodos(todos);
        }
        await refreshProjects();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, refreshProjects, showToast],
  );

  const toggleTodoComplete = useCallback(
    async (id: string, isCompleted: boolean) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        const result = await platform.storage.toggleTodoComplete({
          id,
          isCompleted,
          autoCompleteParent: settings.todoAutoCompleteParent,
        });
        const todos = await platform.storage.listTodosByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveTodos(todos);
        }
        await refreshProjects();
        if (result.autoCompletedParentIds.length > 0) {
          showToast('子项已全部完成，已自动勾选父项', 'success');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, settings.todoAutoCompleteParent, refreshProjects, showToast],
  );

  const deleteTodo = useCallback(
    async (id: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        await platform.storage.deleteTodo(id);
        const [todos, attachments] = await Promise.all([
          platform.storage.listTodosByProject(projectId),
          platform.storage.listAttachmentsByProject(projectId),
          refreshRecycleBin(),
        ]);
        if (activeProjectIdRef.current === projectId) {
          setActiveTodos(todos);
          setActiveAttachments(attachments);
        }
        await refreshProjects();
        showToast('已移入回收站', 'info');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, refreshProjects, refreshRecycleBin, showToast],
  );

  const pickAndAddImages = useCallback(
    async (todoId: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        const added = await platform.attachments.pickAndSaveImages(projectId, todoId);
        if (added.length > 0) {
          const attachments = await platform.storage.listAttachmentsByProject(projectId);
          if (activeProjectIdRef.current === projectId) {
            setActiveAttachments(attachments);
          }
          showToast(`已添加 ${added.length} 张图片备注`, 'success');
        }
      } catch (err) {
        showToast(`添加图片失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, showToast],
  );

  const pasteImageBuffer = useCallback(
    async (todoId: string, fileName: string, mimeType: string, data: Uint8Array) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        await platform.attachments.saveImageFromBuffer({
          projectId,
          todoId,
          fileName,
          mimeType,
          data,
        });
        const attachments = await platform.storage.listAttachmentsByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveAttachments(attachments);
        }
        showToast('已粘贴图片备注并保存副本', 'success');
      } catch (err) {
        showToast(`粘贴图片失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, showToast],
  );

  const deleteAttachment = useCallback(
    async (id: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        await platform.storage.deleteAttachment(id, false);
        const attachments = await platform.storage.listAttachmentsByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveAttachments(attachments);
        }
        setLightbox((prev) => {
          if (!prev) return null;
          const remaining = prev.attachments.filter((a) => a.id !== id);
          if (remaining.length === 0) return null;
          return {
            attachments: remaining,
            activeIndex: Math.min(prev.activeIndex, remaining.length - 1),
          };
        });
        showToast('已移除图片备注', 'info');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, showToast],
  );

  const copyAttachmentToClipboard = useCallback(
    async (relativePath: string): Promise<boolean> => {
      try {
        const ok = await platform.attachments.copyImageToClipboard(relativePath);
        if (ok) {
          showToast('已复制图片到剪贴板', 'success');
        } else {
          showToast('复制图片失败：文件不存在或无法解码', 'error');
        }
        return ok;
      } catch (err) {
        showToast(`复制图片失败：${err instanceof Error ? err.message : String(err)}`, 'error');
        return false;
      }
    },
    [platform, showToast],
  );

  const createNoteParagraph = useCallback(
    async (content = '', afterParagraphId: string | null = null) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return null;
      try {
        const created = await platform.storage.createNoteParagraph({
          projectId,
          content,
          afterParagraphId,
        });
        const paragraphs = await platform.storage.listNoteParagraphsByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveParagraphs(paragraphs);
        }
        await refreshProjects();
        return created;
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
        return null;
      }
    },
    [platform, refreshProjects, showToast],
  );

  const splitNoteParagraph = useCallback(
    async (paragraphId: string, beforeContent: string, afterContent: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return null;
      try {
        const res = await platform.storage.splitNoteParagraph({
          paragraphId,
          beforeContent,
          afterContent,
        });
        const paragraphs = await platform.storage.listNoteParagraphsByProject(projectId);
        if (activeProjectIdRef.current === projectId) {
          setActiveParagraphs(paragraphs);
        }
        await refreshProjects();
        return res.newParagraph;
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
        return null;
      }
    },
    [platform, refreshProjects, showToast],
  );

  const updateNoteParagraph = useCallback(
    async (id: string, content: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        const updated = await platform.storage.updateNoteParagraph({ id, content });
        setActiveParagraphs((prev) => prev.map((p) => (p.id === id ? updated : p)));
        await refreshProjects();
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, refreshProjects, showToast],
  );

  const setNoteParagraphArchived = useCallback(
    async (id: string, isArchived: boolean) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      try {
        const updated = await platform.storage.setNoteParagraphArchived(id, isArchived);
        setActiveParagraphs((prev) => prev.map((p) => (p.id === id ? updated : p)));
        await refreshProjects();
        showToast(isArchived ? '已归档该段落' : '已取消归档', 'info');
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, refreshProjects, showToast],
  );

  const deleteNoteParagraph = useCallback(
    async (id: string) => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) return;
      const target = activeParagraphsRef.current.find((p) => p.id === id);
      const isNonBlank = Boolean(target && target.content.trim().length > 0);
      try {
        await platform.storage.deleteNoteParagraph(id);
        const [paragraphs] = await Promise.all([
          platform.storage.listNoteParagraphsByProject(projectId),
          refreshRecycleBin(),
        ]);
        if (activeProjectIdRef.current === projectId) {
          setActiveParagraphs(paragraphs);
        }
        await refreshProjects();
        if (isNonBlank) {
          showToast('已移入回收站', 'info');
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'error');
      }
    },
    [platform, refreshProjects, refreshRecycleBin, showToast],
  );

  // Recycle Bin Actions
  const restoreProject = useCallback(
    async (id: string) => {
      try {
        const restored = await platform.storage.restoreProject(id);
        await Promise.all([refreshProjects(), refreshRecycleBin()]);
        if (!activeProjectIdRef.current) {
          activeProjectIdRef.current = restored.id;
          setActiveProjectId(restored.id);
          await loadProjectData(restored);
        }
        showToast(`已恢复项目「${restored.title}」`, 'success');
      } catch (err) {
        showToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, refreshProjects, refreshRecycleBin, loadProjectData, showToast],
  );

  const restoreTodo = useCallback(
    async (id: string) => {
      try {
        const restored = await platform.storage.restoreTodo(id);
        await Promise.all([refreshProjects(), refreshRecycleBin()]);
        if (activeProjectIdRef.current === restored.projectId) {
          const [todos, attachments] = await Promise.all([
            platform.storage.listTodosByProject(restored.projectId),
            platform.storage.listAttachmentsByProject(restored.projectId),
          ]);
          setActiveTodos(todos);
          setActiveAttachments(attachments);
        }
        showToast('已恢复待办事项', 'success');
      } catch (err) {
        showToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, refreshProjects, refreshRecycleBin, showToast],
  );

  const restoreNoteParagraph = useCallback(
    async (id: string) => {
      try {
        const restored = await platform.storage.restoreNoteParagraph(id);
        await Promise.all([refreshProjects(), refreshRecycleBin()]);
        if (activeProjectIdRef.current === restored.projectId) {
          const paragraphs = await platform.storage.listNoteParagraphsByProject(restored.projectId);
          setActiveParagraphs(paragraphs);
        }
        showToast('已恢复笔记段落', 'success');
      } catch (err) {
        showToast(`恢复失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, refreshProjects, refreshRecycleBin, showToast],
  );

  const purgeProject = useCallback(
    async (id: string) => {
      try {
        await platform.storage.purgeProject(id);
        await refreshRecycleBin();
        showToast('已彻底删除项目', 'info');
      } catch (err) {
        showToast(`彻底删除失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, refreshRecycleBin, showToast],
  );

  const purgeTodo = useCallback(
    async (id: string) => {
      try {
        await platform.storage.purgeTodo(id);
        await refreshRecycleBin();
        showToast('已彻底删除待办事项', 'info');
      } catch (err) {
        showToast(`彻底删除失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, refreshRecycleBin, showToast],
  );

  const purgeNoteParagraph = useCallback(
    async (id: string) => {
      try {
        await platform.storage.purgeNoteParagraph(id);
        await refreshRecycleBin();
        showToast('已彻底删除笔记段落', 'info');
      } catch (err) {
        showToast(`彻底删除失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, refreshRecycleBin, showToast],
  );

  const emptyRecycleBin = useCallback(async () => {
    try {
      await platform.storage.emptyRecycleBin();
      await refreshRecycleBin();
      showToast('已清空回收站', 'info');
    } catch (err) {
      showToast(`清空失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [platform, refreshRecycleBin, showToast]);

  const setLocalLeftPaneRatio = useCallback((ratio: number) => {
    setSettings((prev) => ({
      ...prev,
      layoutLeftPaneRatio: clampLeftPaneRatio(ratio),
    }));
  }, []);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const updated = await platform.storage.updateSettings(patch);
      setSettings(updated);
    },
    [platform],
  );

  const updateProfileDisplayName = useCallback(
    async (displayName: string) => {
      const updated = await platform.storage.updateUserProfile(displayName);
      setProfile(updated);
      showToast('已更新本地昵称', 'success');
    },
    [platform, showToast],
  );

  const exportProject = useCallback(
    async (projectId: string, format: ExportFormat) => {
      try {
        const result = await platform.exporter.exportProject(projectId, format);
        if (result.canceled) return;
        if (result.error) {
          showToast(`导出失败：${result.error}`, 'error');
          return;
        }
        const assetTip =
          result.copiedAssetCount && result.copiedAssetCount > 0
            ? `（附带 ${result.copiedAssetCount} 张图片）`
            : '';
        showToast(`导出成功${assetTip}：${result.filePath}`, 'success');
      } catch (err) {
        showToast(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    [platform, showToast],
  );

  const exportAllData = useCallback(async () => {
    try {
      const result = await platform.backup.exportAllData();
      if (result.canceled) return;
      if (result.error) {
        showToast(`备份导出失败：${result.error}`, 'error');
        return;
      }
      showToast(
        `已导出全量备份（${result.projectCount ?? 0} 个项目 / ${result.attachmentCount ?? 0} 张图片）`,
        'success',
      );
    } catch (err) {
      showToast(`备份导出失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [platform, showToast]);

  const importAllData = useCallback(async () => {
    try {
      const result = await platform.backup.importAllData();
      if (result.canceled) return;
      if (result.error) {
        showToast(`备份导入失败：${result.error}`, 'error');
        return;
      }
      setIsRecycleBinModeState(false);
      setLightbox(null);
      await bootAll();
      showToast(
        `已导入全量备份（${result.projectCount ?? 0} 个项目 / ${result.attachmentCount ?? 0} 张图片），原数据已快照备份`,
        'success',
      );
    } catch (err) {
      showToast(`备份导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [platform, bootAll, showToast]);

  const checkForUpdates = useCallback(async (): Promise<UpdateCheckResult> => {
    try {
      const result = await platform.updater.checkForUpdates();
      const toastType: ToastItem['type'] =
        result.status === 'error'
          ? 'error'
          : result.status === 'available'
            ? 'success'
            : 'info';
      showToast(result.message, toastType);
      return result;
    } catch (err) {
      const message = `检查更新失败：${err instanceof Error ? err.message : String(err)}`;
      showToast(message, 'error');
      return {
        status: 'error',
        currentVersion: APP_VERSION,
        channel: 'github',
        repoUrl: null,
        message,
        checkedAt: Date.now(),
      };
    }
  }, [platform, showToast]);

  const openDetachedWindow = useCallback(
    async (projectId: string, tab?: WorkspaceTab) => {
      try {
        const targetProject = projectsRef.current.find((p) => p.id === projectId) ?? null;
        const resolvedTab =
          tab ?? resolveDefaultTabForProject(targetProject, settingsRef.current);
        const result = await platform.window.openDetached(projectId, resolvedTab);
        if (result.replaced) {
          showToast('已在独立小窗切换至目标工作区', 'info');
        }
      } catch (err) {
        showToast(
          `打开独立窗口失败：${err instanceof Error ? err.message : String(err)}`,
          'error',
        );
      }
    },
    [platform, resolveDefaultTabForProject, showToast],
  );

  const openLightbox = useCallback((attachments: TodoAttachment[], activeIndex: number) => {
    setLightbox({
      attachments,
      activeIndex: Math.max(0, Math.min(attachments.length - 1, activeIndex)),
    });
  }, []);

  const closeLightbox = useCallback(() => {
    setLightbox(null);
  }, []);

  const setLightboxIndex = useCallback((index: number) => {
    setLightbox((prev) => {
      if (!prev) return null;
      const len = prev.attachments.length;
      if (len === 0) return null;
      const wrapped = ((index % len) + len) % len;
      return { ...prev, activeIndex: wrapped };
    });
  }, []);

  const value = useMemo<AppStateContextValue>(
    () => ({
      windowMode,
      isBooting,
      projects,
      sortedProjects,
      activeProjectId,
      loadedProjectId,
      activeProject,
      activeWorkspaceTab,
      activeTodos,
      activeAttachments,
      activeParagraphs,
      settings,
      resolvedTheme,
      profile,
      storagePaths,
      toasts,
      lightbox,
      isRecycleBinMode,
      recycleBin,
      recycleBinCount,
      setRecycleBinMode,
      refreshRecycleBin,
      restoreProject,
      restoreTodo,
      restoreNoteParagraph,
      purgeProject,
      purgeTodo,
      purgeNoteParagraph,
      emptyRecycleBin,
      showToast,
      dismissToast,
      openLightbox,
      closeLightbox,
      setLightboxIndex,
      selectProject,
      setActiveWorkspaceTab,
      createProject,
      updateProject,
      reorderProjects,
      deleteProject,
      createTodo,
      updateTodoContent,
      toggleTodoComplete,
      deleteTodo,
      pickAndAddImages,
      pasteImageBuffer,
      deleteAttachment,
      copyAttachmentToClipboard,
      createNoteParagraph,
      splitNoteParagraph,
      updateNoteParagraph,
      setNoteParagraphArchived,
      deleteNoteParagraph,
      updateSettings,
      setLocalLeftPaneRatio,
      updateProfileDisplayName,
      exportProject,
      exportAllData,
      importAllData,
      checkForUpdates,
      openDetachedWindow,
    }),
    [
      windowMode,
      isBooting,
      projects,
      sortedProjects,
      activeProjectId,
      loadedProjectId,
      activeProject,
      activeWorkspaceTab,
      activeTodos,
      activeAttachments,
      activeParagraphs,
      settings,
      resolvedTheme,
      profile,
      storagePaths,
      toasts,
      lightbox,
      isRecycleBinMode,
      recycleBin,
      recycleBinCount,
      setRecycleBinMode,
      refreshRecycleBin,
      restoreProject,
      restoreTodo,
      restoreNoteParagraph,
      purgeProject,
      purgeTodo,
      purgeNoteParagraph,
      emptyRecycleBin,
      showToast,
      dismissToast,
      openLightbox,
      closeLightbox,
      setLightboxIndex,
      selectProject,
      setActiveWorkspaceTab,
      createProject,
      updateProject,
      reorderProjects,
      deleteProject,
      createTodo,
      updateTodoContent,
      toggleTodoComplete,
      deleteTodo,
      pickAndAddImages,
      pasteImageBuffer,
      deleteAttachment,
      copyAttachmentToClipboard,
      createNoteParagraph,
      splitNoteParagraph,
      updateNoteParagraph,
      setNoteParagraphArchived,
      deleteNoteParagraph,
      updateSettings,
      setLocalLeftPaneRatio,
      updateProfileDisplayName,
      exportProject,
      exportAllData,
      importAllData,
      checkForUpdates,
      openDetachedWindow,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within an AppStateProvider.');
  }
  return ctx;
}
