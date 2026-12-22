import React, { useState } from 'react';
import { CheckSquare, ExternalLink, FileText, Search, X } from 'lucide-react';
import type { WorkspaceTab } from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';
import { ContextMenu, type ContextMenuItem } from '../modals/ContextMenu';

export interface WorkspaceTopBarProps {
  rightSlot: React.ReactNode;
  extraLeftActions?: React.ReactNode;
  searchQuery?: string;
  onSearchQueryChange?(value: string): void;
  searchPlaceholder?: string;
  searchMatchCount?: number | null;
  searchHint?: string | null;
}

export function WorkspaceTopBar({
  rightSlot,
  extraLeftActions,
  searchQuery = '',
  onSearchQueryChange,
  searchPlaceholder = '搜索内容...',
  searchMatchCount = null,
  searchHint = null,
}: WorkspaceTopBarProps) {
  const {
    windowMode,
    activeProject,
    activeProjectId,
    activeWorkspaceTab,
    setActiveWorkspaceTab,
    openDetachedWindow,
  } = useAppState();

  const [tabMenu, setTabMenu] = useState<{
    x: number;
    y: number;
    targetTab: WorkspaceTab;
  } | null>(null);

  const handleTabContextMenu = (e: React.MouseEvent, targetTab: WorkspaceTab) => {
    if (windowMode !== 'main' || !activeProjectId) return;
    e.preventDefault();
    e.stopPropagation();
    setTabMenu({ x: e.clientX, y: e.clientY, targetTab });
  };

  const tabMenuItems: ContextMenuItem[] = tabMenu
    ? [
        {
          id: 'open-tab-detached',
          label:
            tabMenu.targetTab === 'todo'
              ? '在独立窗口打开「待办」工作区'
              : '在独立窗口打开「笔记」工作区',
          icon: <ExternalLink size={15} />,
          onSelect: () => {
            if (activeProjectId) {
              void openDetachedWindow(activeProjectId, tabMenu.targetTab);
            }
          },
        },
      ]
    : [];

  const isSearching = searchQuery.trim().length > 0;

  return (
    <>
      <div className="workspace-top-row">
        <div className="workspace-top-left">
          <div className="workspace-tab-switch" role="tablist" aria-label="工作区视图切换">
            <button
              type="button"
              role="tab"
              aria-selected={activeWorkspaceTab === 'todo'}
              className={`workspace-tab-btn${activeWorkspaceTab === 'todo' ? ' is-active' : ''}`}
              onClick={() => setActiveWorkspaceTab('todo')}
              onContextMenu={(e) => handleTabContextMenu(e, 'todo')}
              title={
                windowMode === 'main'
                  ? '点击切换至待办视图 · 右键在独立窗口打开'
                  : '切换至待办视图'
              }
            >
              <CheckSquare size={13} />
              <span>待办</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeWorkspaceTab === 'note'}
              className={`workspace-tab-btn${activeWorkspaceTab === 'note' ? ' is-active' : ''}`}
              onClick={() => setActiveWorkspaceTab('note')}
              onContextMenu={(e) => handleTabContextMenu(e, 'note')}
              title={
                windowMode === 'main'
                  ? '点击切换至笔记视图 · 右键在独立窗口打开'
                  : '切换至笔记视图'
              }
            >
              <FileText size={13} />
              <span>笔记</span>
            </button>
          </div>
          {extraLeftActions}
        </div>

        <div className="workspace-stats-group">
          {windowMode === 'detached' && activeProject && (
            <span className="detached-project-pill" title={`当前独立窗口项目：${activeProject.title}`}>
              {activeProject.title}
            </span>
          )}
          {rightSlot}
        </div>
      </div>

      {onSearchQueryChange && (
        <div className="workspace-search-row">
          <div className="workspace-search-box">
            <Search size={14} className="workspace-search-icon" aria-hidden="true" />
            <input
              type="text"
              className="workspace-search-input"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  e.preventDefault();
                  onSearchQueryChange('');
                }
              }}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              spellCheck={false}
            />
            {isSearching && (
              <div className="workspace-search-meta">
                {searchHint && <span className="workspace-search-hint">{searchHint}</span>}
                {searchMatchCount !== null && (
                  <span className="workspace-search-count">命中 {searchMatchCount} 条</span>
                )}
                <button
                  type="button"
                  className="workspace-search-clear"
                  onClick={() => onSearchQueryChange('')}
                  title="清除搜索 (Esc)"
                  aria-label="清除搜索"
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {tabMenu && (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={tabMenuItems}
          onClose={() => setTabMenu(null)}
        />
      )}
    </>
  );
}
