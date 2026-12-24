import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  ArrowDownAZ,
  ArrowUpAZ,
  CheckSquare,
  ExternalLink,
  FileText,
  Folder,
  FolderPlus,
  GripVertical,
  Image as ImageIcon,
  Layers,
  LogOut,
  Pencil,
  Pin,
  PinOff,
  Settings,
  Trash2,
} from 'lucide-react';
import appBrandIcon from '../../assets/icons/DevMemo_64x64.png';
import {
  APP_VERSION,
  type ProjectSortBy,
  type ProjectWithStats,
} from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';
import { ContextMenu, type ContextMenuItem } from '../modals/ContextMenu';
import { ProjectDescriptionModal } from '../modals/ProjectDescriptionModal';
import type { RecycleBinCategory, RecycleBinFilter } from '../workspace/RecycleBinWorkspace';

const LONG_PRESS_DELAY_MS = 300;
const LONG_PRESS_MOVE_TOLERANCE_PX = 6;
const SIDEBAR_LIST_GAP_PX = 6;
const AUTO_SCROLL_EDGE_PX = 36;
const SHORT_APP_VERSION = APP_VERSION.replace(/^version_/, 'v');

interface HoverPopoverState {
  project: ProjectWithStats;
  left: number;
  top: number;
}

interface MeasuredGroupCard {
  id: string;
  top: number;
  height: number;
}

interface DragSessionSnapshot {
  projectId: string;
  groupPinned: boolean;
  groupIds: string[];
  fromIdx: number;
  toIdx: number;
  items: MeasuredGroupCard[];
  cardLeft: number;
  cardWidth: number;
  cardHeight: number;
  pointerOffsetY: number;
  slotSpan: number;
  initialScrollTop: number;
  listTop: number;
  listBottom: number;
  currentClientY: number;
}

interface ActiveDragState {
  project: ProjectWithStats;
  groupPinned: boolean;
  groupIds: string[];
  fromIdx: number;
  toIdx: number;
  slotSpan: number;
  cardLeft: number;
  cardWidth: number;
  cardHeight: number;
  initialGhostTop: number;
}

interface PendingPressState {
  projectId: string;
  groupPinned: boolean;
  startX: number;
  startY: number;
  timerId: number;
}

export interface SidebarProps {
  onOpenCreateProject(): void;
  onOpenSettings(): void;
  onOpenProfile(): void;
  recycleFilter?: RecycleBinFilter;
  onChangeRecycleFilter?(filter: RecycleBinFilter): void;
}

export function Sidebar({
  onOpenCreateProject,
  onOpenSettings,
  onOpenProfile,
  recycleFilter = { category: 'all', projectId: null },
  onChangeRecycleFilter,
}: SidebarProps) {
  const {
    windowMode,
    sortedProjects,
    activeProjectId,
    selectProject,
    settings,
    updateSettings,
    profile,
    updateProject,
    reorderProjects,
    deleteProject,
    openDetachedWindow,
    isRecycleBinMode,
    setRecycleBinMode,
    recycleBin,
    recycleBinCount,
    logCollectionState,
  } = useAppState();

  const [menuState, setMenuState] = useState<{
    x: number;
    y: number;
    project: ProjectWithStats;
  } | null>(null);
  const [descModalProject, setDescModalProject] = useState<ProjectWithStats | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState('');

  const [popover, setPopover] = useState<HoverPopoverState | null>(null);
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const hidePopoverTimerRef = useRef<number | null>(null);
  const pendingPressRef = useRef<PendingPressState | null>(null);
  const dragSessionRef = useRef<DragSessionSnapshot | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef(false);
  const sortedProjectsRef = useRef(sortedProjects);
  sortedProjectsRef.current = sortedProjects;

  const clearHidePopoverTimer = useCallback(() => {
    if (hidePopoverTimerRef.current !== null) {
      window.clearTimeout(hidePopoverTimerRef.current);
      hidePopoverTimerRef.current = null;
    }
  }, []);

  const hidePopoverNow = useCallback(() => {
    clearHidePopoverTimer();
    setPopover(null);
  }, [clearHidePopoverTimer]);

  const scheduleHidePopover = useCallback(() => {
    clearHidePopoverTimer();
    hidePopoverTimerRef.current = window.setTimeout(() => {
      hidePopoverTimerRef.current = null;
      setPopover(null);
    }, 120);
  }, [clearHidePopoverTimer]);

  const showPopoverForProject = useCallback(
    (project: ProjectWithStats) => {
      if (
        isRecycleBinMode ||
        !project.description.trim() ||
        dragSessionRef.current ||
        renamingId === project.id ||
        menuState !== null
      ) {
        return;
      }
      const cardEl = cardRefs.current.get(project.id);
      if (!cardEl) return;
      clearHidePopoverTimer();
      const cardRect = cardEl.getBoundingClientRect();
      const left = Math.min(cardRect.right + 10, window.innerWidth - 300);
      const top = Math.max(10, Math.min(cardRect.top, window.innerHeight - 220));
      setPopover((prev) =>
        prev && prev.project.id === project.id && prev.left === left && prev.top === top
          ? prev
          : { project, left, top },
      );
    },
    [clearHidePopoverTimer, isRecycleBinMode, menuState, renamingId],
  );

  const cancelPendingPress = useCallback(() => {
    if (pendingPressRef.current) {
      window.clearTimeout(pendingPressRef.current.timerId);
      pendingPressRef.current = null;
    }
  }, []);

  const stopDragRaf = useCallback(() => {
    if (dragRafRef.current !== null) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
  }, []);

  const commitDragReorder = useCallback(
    (session: DragSessionSnapshot) => {
      if (session.fromIdx === session.toIdx || session.groupIds.length <= 1) {
        return;
      }
      const allProjects = sortedProjectsRef.current;
      const pinnedIds = allProjects.filter((p) => p.isPinned).map((p) => p.id);
      const unpinnedIds = allProjects.filter((p) => !p.isPinned).map((p) => p.id);
      const groupIds = session.groupPinned ? [...pinnedIds] : [...unpinnedIds];

      const fromIdx = groupIds.indexOf(session.projectId);
      if (fromIdx < 0) return;

      const clampedTo = Math.max(0, Math.min(groupIds.length - 1, session.toIdx));
      if (fromIdx === clampedTo) return;

      groupIds.splice(fromIdx, 1);
      groupIds.splice(clampedTo, 0, session.projectId);

      const nextFullIds = session.groupPinned
        ? [...groupIds, ...unpinnedIds]
        : [...pinnedIds, ...groupIds];
      const prevFullIds = allProjects.map((p) => p.id);

      const changed = nextFullIds.some((id, idx) => id !== prevFullIds[idx]);
      if (changed) {
        void reorderProjects(nextFullIds);
      }
    },
    [reorderProjects],
  );

  const endDrag = useCallback(
    (shouldCommit: boolean) => {
      stopDragRaf();
      const current = dragSessionRef.current;
      dragSessionRef.current = null;
      setDragState(null);
      document.body.classList.remove('is-project-dragging');
      if (shouldCommit && current) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 60);
        commitDragReorder(current);
      }
    },
    [commitDragReorder, stopDragRaf],
  );

  const runDragFrame = useCallback(() => {
    const session = dragSessionRef.current;
    if (!session) {
      dragRafRef.current = null;
      return;
    }

    const listEl = listRef.current;
    if (listEl) {
      let scrollDeltaY = 0;
      const topDist = session.listTop + AUTO_SCROLL_EDGE_PX - session.currentClientY;
      const bottomDist = session.currentClientY - (session.listBottom - AUTO_SCROLL_EDGE_PX);
      if (topDist > 0) {
        const ratio = Math.min(1, topDist / AUTO_SCROLL_EDGE_PX);
        scrollDeltaY = -(2 + ratio * 6);
      } else if (bottomDist > 0) {
        const ratio = Math.min(1, bottomDist / AUTO_SCROLL_EDGE_PX);
        scrollDeltaY = 2 + ratio * 6;
      }
      if (scrollDeltaY !== 0) {
        listEl.scrollTop += scrollDeltaY;
      }
    }

    const ghostTop = session.currentClientY - session.pointerOffsetY;
    if (ghostRef.current) {
      ghostRef.current.style.transform = `translate3d(${session.cardLeft}px, ${ghostTop}px, 0) scale(1.02)`;
    }

    if (session.items.length > 1 && session.fromIdx >= 0 && session.fromIdx < session.items.length) {
      const scrollDelta = listEl ? listEl.scrollTop - session.initialScrollTop : 0;
      const pointerContentY = ghostTop + session.cardHeight / 2 + scrollDelta;
      const originItem = session.items[session.fromIdx];
      const originMidY = originItem.top + originItem.height / 2;

      let nextToIdx = session.fromIdx;
      if (pointerContentY > originMidY) {
        for (let i = session.fromIdx + 1; i < session.items.length; i += 1) {
          const item = session.items[i];
          if (pointerContentY > item.top + item.height / 2) {
            nextToIdx = i;
          } else {
            break;
          }
        }
      } else {
        for (let i = session.fromIdx - 1; i >= 0; i -= 1) {
          const item = session.items[i];
          if (pointerContentY < item.top + item.height / 2) {
            nextToIdx = i;
          } else {
            break;
          }
        }
      }

      if (nextToIdx !== session.toIdx) {
        session.toIdx = nextToIdx;
        setDragState((prev) => (prev ? { ...prev, toIdx: nextToIdx } : null));
      }
    }

    dragRafRef.current = window.requestAnimationFrame(runDragFrame);
  }, []);

  const startDragSession = useCallback(
    (project: ProjectWithStats, startY: number) => {
      if (project.isPinned) return;
      const listEl = listRef.current;
      const draggedEl = cardRefs.current.get(project.id);
      if (!listEl || !draggedEl) return;

      const groupProjects = sortedProjectsRef.current.filter(
        (p) => p.isPinned === project.isPinned,
      );
      const items: MeasuredGroupCard[] = [];
      const groupIds: string[] = [];
      for (const p of groupProjects) {
        const el = cardRefs.current.get(p.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        items.push({ id: p.id, top: rect.top, height: rect.height });
        groupIds.push(p.id);
      }

      const fromIdx = groupIds.indexOf(project.id);
      if (fromIdx < 0) return;

      const cardRect = draggedEl.getBoundingClientRect();
      const listRect = listEl.getBoundingClientRect();
      const pointerOffsetY = startY - cardRect.top;
      const initialGhostTop = startY - pointerOffsetY;

      const session: DragSessionSnapshot = {
        projectId: project.id,
        groupPinned: project.isPinned,
        groupIds,
        fromIdx,
        toIdx: fromIdx,
        items,
        cardLeft: cardRect.left,
        cardWidth: cardRect.width,
        cardHeight: cardRect.height,
        pointerOffsetY,
        slotSpan: cardRect.height + SIDEBAR_LIST_GAP_PX,
        initialScrollTop: listEl.scrollTop,
        listTop: listRect.top,
        listBottom: listRect.bottom,
        currentClientY: startY,
      };

      dragSessionRef.current = session;
      setDragState({
        project,
        groupPinned: project.isPinned,
        groupIds,
        fromIdx,
        toIdx: fromIdx,
        slotSpan: session.slotSpan,
        cardLeft: cardRect.left,
        cardWidth: cardRect.width,
        cardHeight: cardRect.height,
        initialGhostTop,
      });
      document.body.classList.add('is-project-dragging');
      stopDragRaf();
      dragRafRef.current = window.requestAnimationFrame(runDragFrame);
    },
    [runDragFrame, stopDragRaf],
  );

  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      const pending = pendingPressRef.current;
      if (pending) {
        const dist = Math.hypot(e.clientX - pending.startX, e.clientY - pending.startY);
        if (dist > LONG_PRESS_MOVE_TOLERANCE_PX) {
          cancelPendingPress();
        }
        return;
      }

      if (dragSessionRef.current) {
        dragSessionRef.current.currentClientY = e.clientY;
      }
    };

    const handleWindowPointerUp = () => {
      if (pendingPressRef.current) {
        cancelPendingPress();
      }
      if (dragSessionRef.current) {
        endDrag(true);
      }
    };

    const handleWindowPointerCancel = () => {
      cancelPendingPress();
      if (dragSessionRef.current) {
        endDrag(false);
      }
    };

    const handleWindowBlur = () => {
      cancelPendingPress();
      if (dragSessionRef.current) {
        endDrag(false);
      }
    };

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragSessionRef.current) {
        cancelPendingPress();
        endDrag(false);
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerCancel);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerCancel);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [cancelPendingPress, endDrag]);

  useEffect(() => {
    return () => {
      cancelPendingPress();
      stopDragRaf();
      clearHidePopoverTimer();
      document.body.classList.remove('is-project-dragging');
    };
  }, [cancelPendingPress, clearHidePopoverTimer, stopDragRaf]);

  // Existing projects that have deleted todos or notes inside the recycle bin
  const recycleProjectEntries = useMemo(() => {
    const map = new Map<string, { projectId: string; title: string; count: number }>();
    for (const entry of recycleBin.todos) {
      const existing = map.get(entry.todo.projectId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(entry.todo.projectId, {
          projectId: entry.todo.projectId,
          title: entry.projectTitle,
          count: 1,
        });
      }
    }
    for (const entry of recycleBin.notes) {
      const existing = map.get(entry.paragraph.projectId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(entry.paragraph.projectId, {
          projectId: entry.paragraph.projectId,
          title: entry.projectTitle,
          count: 1,
        });
      }
    }
    for (const entry of recycleBin.attachments) {
      const existing = map.get(entry.attachment.projectId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(entry.attachment.projectId, {
          projectId: entry.attachment.projectId,
          title: entry.projectTitle,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.title.localeCompare(b.title));
  }, [recycleBin.todos, recycleBin.notes, recycleBin.attachments]);

  useEffect(() => {
    if (
      isRecycleBinMode &&
      recycleFilter.projectId &&
      !recycleProjectEntries.some((entry) => entry.projectId === recycleFilter.projectId)
    ) {
      onChangeRecycleFilter?.({ ...recycleFilter, projectId: null });
    }
  }, [isRecycleBinMode, recycleFilter, recycleProjectEntries, onChangeRecycleFilter]);

  useEffect(() => {
    if (isRecycleBinMode) {
      hidePopoverNow();
      setMenuState(null);
      cancelPendingPress();
      if (dragSessionRef.current) {
        endDrag(false);
      }
    }
  }, [isRecycleBinMode, hidePopoverNow, cancelPendingPress, endDrag]);

  const handleCardPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    project: ProjectWithStats,
  ) => {
    if (e.button !== 0 || renamingId === project.id || isRecycleBinMode || project.isPinned) {
      return;
    }
    cancelPendingPress();
    const startX = e.clientX;
    const startY = e.clientY;
    const timerId = window.setTimeout(() => {
      pendingPressRef.current = null;
      hidePopoverNow();
      setMenuState(null);
      startDragSession(project, startY);
    }, LONG_PRESS_DELAY_MS);

    pendingPressRef.current = {
      projectId: project.id,
      groupPinned: project.isPinned,
      startX,
      startY,
      timerId,
    };
  };

  const handleDragHandlePointerDown = (
    e: React.PointerEvent<HTMLSpanElement>,
    project: ProjectWithStats,
  ) => {
    if (e.button !== 0 || renamingId === project.id || isRecycleBinMode || project.isPinned) {
      return;
    }
    e.stopPropagation();
    cancelPendingPress();
    hidePopoverNow();
    setMenuState(null);
    startDragSession(project, e.clientY);
  };

  const handleSortByChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    void updateSettings({ projectSortBy: e.target.value as ProjectSortBy });
  };

  const handleToggleSortOrder = () => {
    if (settings.projectSortBy === 'manual') return;
    void updateSettings({
      projectSortOrder: settings.projectSortOrder === 'asc' ? 'desc' : 'asc',
    });
  };

  const startRename = (project: ProjectWithStats) => {
    hidePopoverNow();
    setRenamingId(project.id);
    setRenamingValue(project.title);
  };

  const commitRename = async () => {
    if (!renamingId) return;
    const trimmed = renamingValue.trim();
    const id = renamingId;
    setRenamingId(null);
    if (trimmed) {
      await updateProject(id, { title: trimmed });
    }
  };

  const buildMenuItems = (project: ProjectWithStats): ContextMenuItem[] => {
    const items: ContextMenuItem[] = [];

    // R6: Right-click another project card in main window -> open in detached window
    if (
      windowMode === 'main' &&
      !isRecycleBinMode &&
      activeProjectId !== null &&
      project.id !== activeProjectId
    ) {
      items.push(
        {
          id: 'open-detached',
          label: '独立窗口打开',
          icon: <ExternalLink size={15} />,
          onSelect: () => {
            void openDetachedWindow(project.id);
          },
        },
        {
          id: 'sep-detached',
          label: '',
          separator: true,
          onSelect: () => {},
        },
      );
    }

    items.push(
      {
        id: 'toggle-pin',
        label: project.isPinned ? '取消置顶' : '置顶固定',
        icon: project.isPinned ? <PinOff size={15} /> : <Pin size={15} />,
        onSelect: () => {
          void updateProject(project.id, { isPinned: !project.isPinned });
        },
      },
      {
        id: 'edit-desc',
        label: '编辑项目简介',
        icon: <AlignLeft size={15} />,
        onSelect: () => {
          hidePopoverNow();
          setDescModalProject(project);
        },
      },
      {
        id: 'rename',
        label: '重命名项目',
        icon: <Pencil size={15} />,
        onSelect: () => startRename(project),
      },
      {
        id: 'sep-2',
        label: '',
        separator: true,
        onSelect: () => {},
      },
      {
        id: 'delete',
        label: '删除项目',
        icon: <Trash2 size={15} />,
        danger: true,
        onSelect: () => {
          // R14: No confirmation dialog — soft delete directly into recycle bin
          void deleteProject(project.id);
        },
      },
    );

    return items;
  };

  const isManualSort = settings.projectSortBy === 'manual';
  const displayName = profile?.displayName ?? '本地开发者';
  const avatarChar = displayName.trim().slice(0, 1).toUpperCase() || 'D';

  const dragGroupIndexMap = useMemo(() => {
    if (!dragState) return null;
    const map = new Map<string, number>();
    dragState.groupIds.forEach((id, idx) => {
      map.set(id, idx);
    });
    return map;
  }, [dragState]);

  const footer = (
    <div className="sidebar-footer">
      <button
        type="button"
        className="profile-trigger"
        onClick={onOpenProfile}
        title="查看个人信息与预留云同步入口"
      >
        <span className="avatar-circle">{avatarChar}</span>
        <span className="profile-meta">
          <span className="profile-name">{displayName}</span>
          <span className="profile-status">
            <span className="status-dot" />
            <span>本地模式</span>
          </span>
        </span>
      </button>

      <div className="sidebar-footer-actions">
        <button
          type="button"
          className={`icon-btn recycle-bin-trigger${isRecycleBinMode ? ' is-active' : ''}`}
          onClick={() => setRecycleBinMode(!isRecycleBinMode)}
          title={isRecycleBinMode ? '退出回收站模式' : `打开回收站（${recycleBinCount} 项）`}
          aria-label={isRecycleBinMode ? '退出回收站模式' : '打开回收站'}
          aria-pressed={isRecycleBinMode}
        >
          <Trash2 size={17} />
          {recycleBinCount > 0 && (
            <span className="recycle-bin-badge" aria-hidden="true">
              {recycleBinCount > 99 ? '99+' : recycleBinCount}
            </span>
          )}
        </button>

        <button
          type="button"
          className="icon-btn settings-btn-wrap"
          onClick={onOpenSettings}
          title={logCollectionState.enabled ? '软件设置（日志采集中）' : '软件设置'}
          aria-label="打开软件设置"
        >
          <Settings size={17} />
          {logCollectionState.enabled && (
            <span className="settings-diag-dot" aria-label="日志采集中" />
          )}
        </button>
      </div>
    </div>
  );

  if (isRecycleBinMode) {
    const categories: Array<{
      id: RecycleBinCategory;
      label: string;
      count: number;
      icon: React.ReactNode;
    }> = [
      { id: 'all', label: '全部', count: recycleBinCount, icon: <Layers size={14} /> },
      {
        id: 'projects',
        label: '已删除的项目',
        count: recycleBin.projects.length,
        icon: <Folder size={14} />,
      },
      {
        id: 'todos',
        label: '已删除的待办',
        count: recycleBin.todos.length,
        icon: <CheckSquare size={14} />,
      },
      {
        id: 'notes',
        label: '已删除的笔记',
        count: recycleBin.notes.length,
        icon: <FileText size={14} />,
      },
      {
        id: 'attachments',
        label: '已删除的图片',
        count: recycleBin.attachments.length,
        icon: <ImageIcon size={14} />,
      },
    ];

    return (
      <div className="sidebar recycle-sidebar">
        <div className="sidebar-header">
          <div className="brand-row">
            <div className="brand-title">
              <span className="brand-mark">
                <Trash2 size={13} />
              </span>
              <span>回收站模式</span>
            </div>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => setRecycleBinMode(false)}
            >
              <LogOut size={13} />
              <span>退出回收站</span>
            </button>
          </div>
          <div className="sort-row recycle-sidebar-summary">
            <span>共 {recycleBinCount} 条可恢复或彻底删除的记录</span>
          </div>
        </div>

        <div className="sidebar-list recycle-sidebar-list">
          <div className="recycle-nav-section-title">分类筛选</div>
          {categories.map((cat) => {
            const active = recycleFilter.category === cat.id && recycleFilter.projectId === null;
            return (
              <button
                key={cat.id}
                type="button"
                className={`recycle-nav-item${active ? ' is-active' : ''}`}
                onClick={() =>
                  onChangeRecycleFilter?.({
                    category: cat.id,
                    projectId: null,
                  })
                }
              >
                <span className="recycle-nav-item-label">
                  {cat.icon}
                  <span>{cat.label}</span>
                </span>
                <span className="recycle-nav-item-count">{cat.count}</span>
              </button>
            );
          })}

          {recycleProjectEntries.length > 0 && (
            <>
              <div className="recycle-nav-section-title" style={{ marginTop: 12 }}>
                按现有项目筛选
              </div>
              {recycleProjectEntries.map((entry) => {
                const active = recycleFilter.projectId === entry.projectId;
                return (
                  <button
                    key={entry.projectId}
                    type="button"
                    className={`recycle-nav-item${active ? ' is-active' : ''}`}
                    onClick={() =>
                      onChangeRecycleFilter?.({
                        category:
                          recycleFilter.category === 'projects' ? 'all' : recycleFilter.category,
                        projectId: active ? null : entry.projectId,
                      })
                    }
                    title={`筛选项目「${entry.title}」内的已删除待办与笔记`}
                  >
                    <span className="recycle-nav-item-label">
                      <Folder size={14} />
                      <span className="recycle-nav-item-text">{entry.title}</span>
                    </span>
                    <span className="recycle-nav-item-count">{entry.count}</span>
                  </button>
                );
              })}
            </>
          )}
        </div>

        {footer}
      </div>
    );
  }

  return (
    <div className="sidebar">
      {/* Top fixed area (88px = 44px + 44px) */}
      <div className="sidebar-header">
        <div className="brand-row">
          <div className="brand-title">
            <span className="brand-mark has-icon">
              <img src={appBrandIcon} alt="DevMemo" className="brand-mark-img" />
            </span>
            <span>DevMemo</span>
            <span className="brand-version" title={APP_VERSION}>
              {SHORT_APP_VERSION}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-compact"
            onClick={onOpenCreateProject}
          >
            <FolderPlus size={14} />
            <span>新建项目</span>
          </button>
        </div>

        <div className="sort-row">
          <select
            className="sort-select"
            value={settings.projectSortBy}
            onChange={handleSortByChange}
            aria-label="项目排序字段"
          >
            <option value="manual">自定义排序</option>
            <option value="created_at">按创建时间</option>
            <option value="updated_at">按更新时间</option>
            <option value="title">按项目名称</option>
          </select>
          <button
            type="button"
            className="icon-btn"
            disabled={isManualSort}
            onClick={handleToggleSortOrder}
            title={
              isManualSort
                ? '自定义拖拽排序下按手动顺序展示'
                : settings.projectSortOrder === 'asc'
                  ? '当前正序，点击切换倒序'
                  : '当前倒序，点击切换正序'
            }
            aria-label="切换项目排序方向"
          >
            {settings.projectSortOrder === 'asc' ? (
              <ArrowUpAZ size={16} />
            ) : (
              <ArrowDownAZ size={16} />
            )}
          </button>
        </div>
      </div>

      {/* Middle scrollable project list */}
      <div ref={listRef} className="sidebar-list" onScroll={hidePopoverNow}>
        {sortedProjects.length === 0 ? (
          <div className="sidebar-empty">
            <div>还没有任何项目</div>
            <button type="button" className="btn" onClick={onOpenCreateProject}>
              <FolderPlus size={14} />
              <span>创建第一个项目</span>
            </button>
          </div>
        ) : (
          sortedProjects.map((project) => {
            const isActive = project.id === activeProjectId;
            const isDragging = dragState?.project.id === project.id;
            const hasDesc = project.description.trim().length > 0;

            let siblingShiftY = 0;
            let isDragSibling = false;
            if (dragState && !isDragging && project.isPinned === dragState.groupPinned) {
              isDragSibling = true;
              const groupIdx = dragGroupIndexMap?.get(project.id);
              if (groupIdx !== undefined) {
                const { fromIdx, toIdx, slotSpan } = dragState;
                if (fromIdx < toIdx && groupIdx > fromIdx && groupIdx <= toIdx) {
                  siblingShiftY = -slotSpan;
                } else if (fromIdx > toIdx && groupIdx >= toIdx && groupIdx < fromIdx) {
                  siblingShiftY = slotSpan;
                }
              }
            }

            if (renamingId === project.id) {
              return (
                <div key={project.id} className="project-card is-active">
                  <input
                    className="form-input"
                    value={renamingValue}
                    autoFocus
                    onChange={(e) => setRenamingValue(e.target.value)}
                    onBlur={() => {
                      void commitRename();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        void commitRename();
                      } else if (e.key === 'Escape') {
                        setRenamingId(null);
                      }
                    }}
                  />
                </div>
              );
            }

            const cardClass = [
              'project-card',
              isActive ? 'is-active' : '',
              project.isPinned ? 'is-pinned' : '',
              isDragging ? 'is-drag-placeholder' : '',
              isDragSibling ? 'is-drag-sibling' : '',
            ]
              .filter(Boolean)
              .join(' ');

            const cardStyle = isDragSibling
              ? { transform: `translate3d(0, ${siblingShiftY}px, 0)` }
              : undefined;

            return (
              <div
                key={project.id}
                ref={(el) => {
                  if (el) {
                    cardRefs.current.set(project.id, el);
                  } else {
                    cardRefs.current.delete(project.id);
                  }
                }}
                role="button"
                tabIndex={0}
                className={cardClass}
                style={cardStyle}
                onPointerDown={(e) => handleCardPointerDown(e, project)}
                onClick={() => {
                  if (suppressNextClickRef.current) {
                    suppressNextClickRef.current = false;
                    return;
                  }
                  void selectProject(project.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void selectProject(project.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  hidePopoverNow();
                  setMenuState({ x: e.clientX, y: e.clientY, project });
                }}
                title={
                  project.isPinned
                    ? '置顶项目按添加置顶先后顺序排列（不可拖拽）· 右键管理项目'
                    : '点击切换项目 · 拖动左侧标识或按住 0.3 秒排序 · 右键管理项目'
                }
              >
                <div className="project-card-top">
                  <div
                    className="project-card-title-wrap"
                    onMouseEnter={() => showPopoverForProject(project)}
                    onMouseMove={() => showPopoverForProject(project)}
                    onMouseLeave={scheduleHidePopover}
                  >
                    {project.isPinned ? (
                      <span
                        className="project-leading-icon is-pinned"
                        aria-label="已置顶（不可拖拽）"
                        title="已置顶，按添加置顶先后顺序固定排列"
                      >
                        <Pin size={13} className="project-pin-icon" />
                      </span>
                    ) : (
                      <span
                        className="project-leading-icon project-drag-handle"
                        aria-label="拖拽排序"
                        title="按住立即拖拽排序"
                        onPointerDown={(e) => handleDragHandlePointerDown(e, project)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <GripVertical size={13} />
                      </span>
                    )}
                    <span className="project-card-title">{project.title}</span>
                  </div>
                  <div className="project-card-right">
                    <span className="project-count">
                      {project.todoIncompleteCount}/{project.todoTotalCount} ·{' '}
                      {project.noteParagraphCount}段
                    </span>
                  </div>
                </div>
                {hasDesc && <div className="project-card-desc">{project.description}</div>}
              </div>
            );
          })
        )}
      </div>

      {footer}

      {dragState &&
        createPortal(
          <div
            ref={ghostRef}
            className={[
              'project-card',
              'project-card-drag-ghost',
              dragState.project.id === activeProjectId ? 'is-active' : '',
              dragState.project.isPinned ? 'is-pinned' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{
              width: dragState.cardWidth,
              minHeight: dragState.cardHeight,
              transform: `translate3d(${dragState.cardLeft}px, ${
                dragSessionRef.current
                  ? dragSessionRef.current.currentClientY - dragSessionRef.current.pointerOffsetY
                  : dragState.initialGhostTop
              }px, 0) scale(1.02)`,
            }}
            aria-hidden="true"
          >
            <div className="project-card-top">
              <div className="project-card-title-wrap">
                {dragState.project.isPinned && <Pin size={13} className="project-pin-icon" />}
                <span className="project-card-title">{dragState.project.title}</span>
              </div>
              <div className="project-card-right">
                <span className="project-drag-badge">
                  <GripVertical size={12} />
                  <span>拖动排序中</span>
                </span>
              </div>
            </div>
            {dragState.project.description.trim().length > 0 && (
              <div className="project-card-desc">{dragState.project.description}</div>
            )}
          </div>,
          document.body,
        )}

      {popover &&
        createPortal(
          <div
            className="project-desc-popover"
            role="tooltip"
            style={{ left: popover.left, top: popover.top }}
          >
            <div className="project-desc-popover-header">
              <span className="project-desc-popover-title">{popover.project.title}</span>
              <span className="project-desc-popover-label">项目简介</span>
            </div>
            <div className="project-desc-popover-body">{popover.project.description}</div>
          </div>,
          document.body,
        )}

      {menuState && (
        <ContextMenu
          x={menuState.x}
          y={menuState.y}
          items={buildMenuItems(menuState.project)}
          onClose={() => setMenuState(null)}
        />
      )}

      {descModalProject && (
        <ProjectDescriptionModal
          project={descModalProject}
          onClose={() => setDescModalProject(null)}
        />
      )}
    </div>
  );
}
