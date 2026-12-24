import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Check, ChevronDown, Copy, Trash2 } from 'lucide-react';
import {
  formatTimestamp,
  type FontSizeScale,
  type NoteParagraph,
  type ProjectWithStats,
} from '../../domain/models/types';
import { renderMarkdownSafe } from '../../utils/markdownRenderer';
import {
  autoResizeNoteTextarea,
  copyTextSafely,
  shouldSyncExternalParagraphDraft,
} from '../../utils/noteTextarea';
import { useAppState } from '../context/AppStateContext';
import { usePlatform } from '../context/PlatformContext';
import { WorkspaceTopBar } from './WorkspaceTopBar';

type NoteViewMode = 'edit' | 'preview';

const NOTE_COLLAPSE_MAX_LINES = 2;
const NOTE_LINE_HEIGHT_BY_SCALE: Record<FontSizeScale, number> = {
  small: 20,
  medium: 22,
  large: 26,
};

function isCaretOnFirstLine(el: HTMLTextAreaElement): boolean {
  const pos = el.selectionStart ?? 0;
  return !el.value.slice(0, pos).includes('\n');
}

function isCaretOnLastLine(el: HTMLTextAreaElement): boolean {
  const pos = el.selectionEnd ?? el.value.length;
  return !el.value.slice(pos).includes('\n');
}

interface NoteParagraphRowProps {
  paragraph: NoteParagraph;
  index: number;
  viewMode: NoteViewMode;
  isFocused: boolean;
  isExpandedByUser: boolean;
  expandAll: boolean;
  isSearching: boolean;
  canBackspaceDelete: boolean;
  lineHeightPx: number;
  collapseThresholdPx: number;
  registerRef(id: string, el: HTMLTextAreaElement | null): void;
  onFocusParagraph(id: string): void;
  onBlurParagraph(id: string, draft: string): void;
  onExpandParagraph(id: string): void;
  onClickCollapsedEdit(id: string): void;
  onCommitChange(id: string, content: string): Promise<void>;
  onNotify(message: string, type: 'info' | 'success' | 'error'): void;
  onSplitParagraph(id: string, before: string, after: string): void;
  onBackspaceEmpty(id: string): void;
  onMoveFocus(index: number, direction: 'up' | 'down'): void;
  onToggleArchive(paragraph: NoteParagraph): void;
  onDelete(paragraph: NoteParagraph): void;
}

function NoteParagraphRow({
  paragraph,
  index,
  viewMode,
  isFocused,
  isExpandedByUser,
  expandAll,
  isSearching,
  canBackspaceDelete,
  lineHeightPx,
  collapseThresholdPx,
  registerRef,
  onFocusParagraph,
  onBlurParagraph,
  onExpandParagraph,
  onClickCollapsedEdit,
  onCommitChange,
  onNotify,
  onSplitParagraph,
  onBackspaceEmpty,
  onMoveFocus,
  onToggleArchive,
  onDelete,
}: NoteParagraphRowProps) {
  const [draft, setDraft] = useState(paragraph.content);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [copied, setCopied] = useState(false);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const mirrorRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const draftRef = useRef(paragraph.content);
  const isFocusedRef = useRef(false);
  const isComposingRef = useRef(false);
  const localEditSeqRef = useRef(0);
  const inFlightSavesRef = useRef(0);
  const prevParagraphIdRef = useRef(paragraph.id);
  const lastBodyWidthRef = useRef<number>(-1);
  const prevShowEditorRef = useRef(false);
  const prevLineHeightRef = useRef(lineHeightPx);

  draftRef.current = draft;

  useEffect(() => {
    const paragraphIdChanged = prevParagraphIdRef.current !== paragraph.id;
    if (paragraphIdChanged) {
      prevParagraphIdRef.current = paragraph.id;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      inFlightSavesRef.current = 0;
      isComposingRef.current = false;
    }
    if (
      shouldSyncExternalParagraphDraft({
        paragraphIdChanged,
        isFocused: isFocusedRef.current,
        hasPendingSaveTimer: saveTimerRef.current !== null,
        inFlightSaveCount: inFlightSavesRef.current,
        isComposing: isComposingRef.current,
      })
    ) {
      setDraft(paragraph.content);
      draftRef.current = paragraph.content;
    }
  }, [paragraph.id, paragraph.content]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const renderedHtml = useMemo(() => renderMarkdownSafe(draft), [draft]);

  const measureOverflow = useCallback(() => {
    const mirror = mirrorRef.current;
    if (!mirror) return;
    const overflowing = mirror.scrollHeight > collapseThresholdPx;
    setIsOverflowing((prev) => (prev === overflowing ? prev : overflowing));
  }, [collapseThresholdPx]);

  useLayoutEffect(() => {
    measureOverflow();
  }, [measureOverflow, draft, viewMode, renderedHtml, lineHeightPx]);

  // BUG1-3: Only react to horizontal width changes >= 1px so height changes never trigger feedback oscillation
  useEffect(() => {
    const bodyEl = bodyRef.current;
    if (!bodyEl || typeof ResizeObserver === 'undefined') return;
    lastBodyWidthRef.current = bodyEl.getBoundingClientRect().width;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const nextWidth = entry ? entry.contentRect.width : bodyEl.getBoundingClientRect().width;
      if (Math.abs(nextWidth - lastBodyWidthRef.current) < 1) {
        return;
      }
      lastBodyWidthRef.current = nextWidth;
      measureOverflow();
      if (textareaRef.current) {
        autoResizeNoteTextarea(textareaRef.current, lineHeightPx);
      }
    });
    observer.observe(bodyEl);
    return () => observer.disconnect();
  }, [measureOverflow, lineHeightPx]);

  const isExpanded =
    expandAll || isExpandedByUser || (viewMode === 'edit' && isFocused);
  const isCollapsed = isOverflowing && !isExpanded;
  const showEditor = viewMode === 'edit' && !isCollapsed;

  useLayoutEffect(() => {
    const justExpanded = showEditor && !prevShowEditorRef.current;
    const lineHeightChanged = prevLineHeightRef.current !== lineHeightPx;
    prevShowEditorRef.current = showEditor;
    prevLineHeightRef.current = lineHeightPx;
    if (showEditor && textareaRef.current) {
      autoResizeNoteTextarea(textareaRef.current, lineHeightPx, {
        keepCaretVisible: isFocusedRef.current,
      });
      if (justExpanded || lineHeightChanged) {
        const rafId = window.requestAnimationFrame(() => {
          if (textareaRef.current) {
            autoResizeNoteTextarea(textareaRef.current, lineHeightPx);
          }
        });
        return () => window.cancelAnimationFrame(rafId);
      }
    }
    return undefined;
  }, [showEditor, draft, lineHeightPx]);

  const commitWithTracking = useCallback(
    (content: string) => {
      inFlightSavesRef.current += 1;
      void onCommitChange(paragraph.id, content).finally(() => {
        inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1);
      });
    },
    [onCommitChange, paragraph.id],
  );

  const scheduleSave = (value: string) => {
    if (isComposingRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    const seq = ++localEditSeqRef.current;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (seq === localEditSeqRef.current && value !== paragraph.content) {
        commitWithTracking(value);
      }
    }, 320);
  };

  const flushSave = (value: string) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    onBlurParagraph(paragraph.id, value);
  };

  const handleCopyParagraph = async () => {
    const currentText = draftRef.current;
    if (!currentText) {
      onNotify('当前段落内容为空', 'info');
      return;
    }
    const ok = await copyTextSafely(currentText);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopied(false);
      }, 1500);
      onNotify('已复制笔记内容', 'success');
    } else {
      onNotify('复制失败，请手动选中复制', 'error');
    }
  };

  const mirrorPlainText =
    draft === '' ? ' ' : draft.endsWith('\n') ? `${draft}\u200b` : draft;

  return (
    <article
      className={`note-paragraph-row${viewMode === 'edit' && isFocused ? ' is-focused' : ''}${
        isCollapsed ? ' is-collapsed' : ''
      }${paragraph.isArchived ? ' is-archived' : ''}${isSearching ? ' is-search-match' : ''}`}
    >
      <div className="note-paragraph-body" ref={bodyRef}>
        {/* Hidden mirror at identical width & typography for flicker-free >2 line detection */}
        <div ref={mirrorRef} className="note-measure-mirror" aria-hidden="true">
          {viewMode === 'preview' ? (
            draft.trim() === '' ? (
              <div className="note-empty-placeholder">（空段落）</div>
            ) : (
              <div
                className="markdown-body"
                dangerouslySetInnerHTML={{ __html: renderedHtml }}
              />
            )
          ) : (
            <div className="note-mirror-text">{mirrorPlainText}</div>
          )}
        </div>

        {viewMode === 'edit' ? (
          isCollapsed ? (
            <div
              className="note-collapsed-preview"
              onClick={() => onClickCollapsedEdit(paragraph.id)}
              title="点击展开并编辑该段落"
            >
              {draft}
            </div>
          ) : (
            <textarea
              ref={(el) => {
                textareaRef.current = el;
                registerRef(paragraph.id, el);
              }}
              rows={1}
              spellCheck={false}
              className="note-textarea"
              value={draft}
              placeholder={
                index === 0
                  ? '在此输入笔记内容（Enter 行内换行，Ctrl+Enter 新建段落，末行失焦自动续行）...'
                  : '继续输入...'
              }
              onFocus={() => {
                isFocusedRef.current = true;
                onFocusParagraph(paragraph.id);
              }}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={(e) => {
                isComposingRef.current = false;
                const next = e.currentTarget.value;
                setDraft(next);
                draftRef.current = next;
                autoResizeNoteTextarea(e.currentTarget, lineHeightPx, { keepCaretVisible: true });
                scheduleSave(next);
              }}
              onChange={(e) => {
                const next = e.target.value;
                setDraft(next);
                draftRef.current = next;
                // Keep actively edited paragraph expanded so it doesn't collapse on blur
                onExpandParagraph(paragraph.id);
                autoResizeNoteTextarea(e.target, lineHeightPx, { keepCaretVisible: true });
                scheduleSave(next);
              }}
              onBlur={() => {
                isFocusedRef.current = false;
                isComposingRef.current = false;
                flushSave(draftRef.current);
              }}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                if (
                  (e.ctrlKey || e.metaKey) &&
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  if (saveTimerRef.current !== null) {
                    window.clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = null;
                  }
                  const start = el.selectionStart ?? draft.length;
                  const end = el.selectionEnd ?? draft.length;
                  const before = draft.slice(0, start);
                  const after = draft.slice(end);
                  setDraft(before);
                  onSplitParagraph(paragraph.id, before, after);
                  return;
                }

                // Plain Enter is intentionally NOT intercepted: native inline newline

                if (
                  e.key === 'Backspace' &&
                  draft === '' &&
                  (el.selectionStart ?? 0) === 0 &&
                  canBackspaceDelete
                ) {
                  e.preventDefault();
                  onBackspaceEmpty(paragraph.id);
                  return;
                }

                if (e.key === 'ArrowUp' && isCaretOnFirstLine(el)) {
                  e.preventDefault();
                  onMoveFocus(index, 'up');
                  return;
                }

                if (e.key === 'ArrowDown' && isCaretOnLastLine(el)) {
                  e.preventDefault();
                  onMoveFocus(index, 'down');
                }
              }}
            />
          )
        ) : draft.trim() === '' ? (
          <div className="note-empty-placeholder">（空段落）</div>
        ) : (
          <div className={`note-preview-content${isCollapsed ? ' is-collapsed' : ''}`}>
            <div
              className="markdown-body"
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          </div>
        )}
      </div>

      <div className="note-paragraph-tail">
        {paragraph.isArchived && (
          <span className="note-archived-badge" title="该段落已归档">
            已归档
          </span>
        )}
        {isCollapsed ? (
          <>
            <div className="note-action-group">
              <button
                type="button"
                className="icon-btn sm note-action-btn"
                title="复制此段落内容"
                aria-label="复制此段落内容"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCopyParagraph();
                }}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
            <button
              type="button"
              className="note-expand-btn"
              aria-label="展开该段落"
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                onExpandParagraph(paragraph.id);
              }}
            >
              <ChevronDown size={13} />
              <span>展开</span>
            </button>
          </>
        ) : (
          <>
            <div className="note-action-group">
              <button
                type="button"
                className="icon-btn sm note-action-btn"
                title="复制此段落内容"
                aria-label="复制此段落内容"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCopyParagraph();
                }}
              >
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
              <button
                type="button"
                className="icon-btn sm note-action-btn"
                title={paragraph.isArchived ? '取消归档此段落' : '归档此段落'}
                aria-label={paragraph.isArchived ? '取消归档此段落' : '归档此段落'}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (saveTimerRef.current !== null) {
                    window.clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = null;
                  }
                  if (draftRef.current !== paragraph.content) {
                    commitWithTracking(draftRef.current);
                  }
                  onToggleArchive(paragraph);
                }}
              >
                {paragraph.isArchived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
              </button>
              <button
                type="button"
                className="icon-btn sm danger note-delete-btn"
                title="删除此段落（移入回收站）"
                aria-label="删除此段落"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (saveTimerRef.current !== null) {
                    window.clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = null;
                  }
                  onDelete(paragraph);
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <time className="note-timestamp" title="段落创建时间">
              {formatTimestamp(paragraph.createdAt)}
            </time>
          </>
        )}
      </div>
    </article>
  );
}

export function NoteWorkspace({ project }: { project: ProjectWithStats }) {
  const platform = usePlatform();
  const {
    activeParagraphs,
    loadedProjectId,
    settings,
    createNoteParagraph,
    splitNoteParagraph,
    updateNoteParagraph,
    setNoteParagraphArchived,
    deleteNoteParagraph,
    showToast,
  } = useAppState();

  const [viewMode, setViewMode] = useState<NoteViewMode>('edit');
  const [expandAll, setExpandAll] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NoteParagraph[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [pendingFocus, setPendingFocus] = useState<{ id: string; cursor: 'start' | 'end' } | null>(
    null,
  );

  const textareaRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const autoInitRef = useRef<string | null>(null);
  const suppressAutoAppendForIdRef = useRef<string | null>(null);
  const creatingFallbackRef = useRef(false);
  const searchReqSeqRef = useRef(0);

  const isReady = loadedProjectId === project.id;
  const isSearching = searchQuery.trim().length > 0;
  // R12: Automatically include archived paragraphs while searching; restore user state on clear
  const effectiveShowArchived = isSearching ? true : showArchived;

  const lineHeightPx = NOTE_LINE_HEIGHT_BY_SCALE[settings.uiFontSize] ?? 22;
  const collapseThresholdPx = lineHeightPx * NOTE_COLLAPSE_MAX_LINES + 4;

  // Synchronous derived list when not searching (eliminates async IPC flicker after edits)
  const syncVisibleParagraphs = useMemo(() => {
    if (!isReady) return [];
    const active = activeParagraphs.filter(
      (p) => p.deletedAt === null && (effectiveShowArchived || !p.isArchived),
    );
    const unarchived = active.filter((p) => !p.isArchived);
    const archived = active.filter((p) => p.isArchived);
    return [...unarchived, ...archived];
  }, [isReady, activeParagraphs, effectiveShowArchived]);

  useEffect(() => {
    if (!isReady || !isSearching) {
      searchReqSeqRef.current += 1;
      if (!isSearching) {
        setSearchResults([]);
      }
      return;
    }
    const runQuery = () => {
      const reqSeq = ++searchReqSeqRef.current;
      void platform.storage
        .searchProjectNotes(project.id, searchQuery, effectiveShowArchived)
        .then((rows) => {
          if (searchReqSeqRef.current === reqSeq) {
            setSearchResults(rows);
          }
        })
        .catch(() => {
          // Ignore transient errors during project switch
        });
    };
    const timer = window.setTimeout(runQuery, 60);
    return () => {
      window.clearTimeout(timer);
      searchReqSeqRef.current += 1;
    };
  }, [isReady, isSearching, platform, project.id, activeParagraphs, searchQuery, effectiveShowArchived]);

  const visibleParagraphs = isSearching ? searchResults : syncVisibleParagraphs;

  const archivedCount = useMemo(
    () => (isReady ? activeParagraphs.filter((p) => p.deletedAt === null && p.isArchived).length : 0),
    [isReady, activeParagraphs],
  );

  // Initialize an empty first paragraph on demand when opening a project's Note tab
  useEffect(() => {
    if (!isReady || isSearching) return;
    if (activeParagraphs.length === 0 && autoInitRef.current !== project.id) {
      autoInitRef.current = project.id;
      void createNoteParagraph('', null).then((created) => {
        if (created) {
          setFocusedId(created.id);
          setPendingFocus({ id: created.id, cursor: 'start' });
        }
      });
    }
  }, [isReady, isSearching, activeParagraphs.length, project.id, createNoteParagraph]);

  useEffect(() => {
    if (!pendingFocus) return;
    const el = textareaRefs.current.get(pendingFocus.id);
    if (!el) return;
    el.focus();
    const pos = pendingFocus.cursor === 'start' ? 0 : el.value.length;
    el.setSelectionRange(pos, pos);
    autoResizeNoteTextarea(el, lineHeightPx, { keepCaretVisible: true });
    setPendingFocus(null);
  }, [pendingFocus, expandedIds, expandAll, focusedId, activeParagraphs, viewMode, lineHeightPx]);

  const registerRef = useCallback((id: string, el: HTMLTextAreaElement | null) => {
    if (el) {
      textareaRefs.current.set(id, el);
    } else {
      textareaRefs.current.delete(id);
    }
  }, []);

  const markExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const handleToggleExpandAll = () => {
    if (expandAll) {
      setExpandAll(false);
      setExpandedIds(new Set());
    } else {
      setExpandAll(true);
    }
  };

  const ensureBlankParagraphWhenEmpty = useCallback(
    async (focusNew: boolean) => {
      if (creatingFallbackRef.current) return;
      creatingFallbackRef.current = true;
      try {
        const created = await createNoteParagraph('', null);
        if (created && focusNew) {
          setFocusedId(created.id);
          setPendingFocus({ id: created.id, cursor: 'start' });
        }
      } finally {
        creatingFallbackRef.current = false;
      }
    },
    [createNoteParagraph],
  );

  const charCount = useMemo(
    () => visibleParagraphs.reduce((sum, p) => sum + p.content.length, 0),
    [visibleParagraphs],
  );

  const extraLeftActions = (
    <div className="note-header-actions">
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === 'edit'}
        className={`note-mode-btn${viewMode === 'edit' ? ' is-active' : ''}`}
        onClick={() => setViewMode('edit')}
      >
        文本编辑
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={viewMode === 'preview'}
        className={`note-mode-btn${viewMode === 'preview' ? ' is-active' : ''}`}
        onClick={() => {
          setFocusedId(null);
          setViewMode('preview');
        }}
      >
        预览
      </button>
      <span className="note-mode-sep" aria-hidden="true" />
      <button
        type="button"
        aria-pressed={expandAll}
        className={`note-mode-btn${expandAll ? ' is-active' : ''}`}
        onClick={handleToggleExpandAll}
      >
        全部展开
      </button>
      <button
        type="button"
        aria-pressed={effectiveShowArchived}
        className={`note-mode-btn${effectiveShowArchived ? ' is-active' : ''}`}
        disabled={isSearching}
        title={
          isSearching
            ? '搜索期间已自动包含归档段落，清空搜索后恢复原开关状态'
            : archivedCount > 0
              ? `切换显示已归档段落（共 ${archivedCount} 段）`
              : '切换显示已归档段落'
        }
        onClick={() => setShowArchived((v) => !v)}
      >
        显示归档{archivedCount > 0 ? ` (${archivedCount})` : ''}
      </button>
    </div>
  );

  return (
    <div className="workspace">
      <div className="workspace-header">
        <WorkspaceTopBar
          extraLeftActions={extraLeftActions}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          searchPlaceholder="搜索笔记段落（自动包含已归档，未归档靠前 / 逆序）..."
          searchMatchCount={isSearching ? visibleParagraphs.length : null}
          searchHint={isSearching ? '含已归档' : null}
          rightSlot={
            <>
              <span className="workspace-stat-pill">{visibleParagraphs.length} 段</span>
              <span className="workspace-stat-pill">{charCount} 字</span>
            </>
          }
        />
      </div>

      <div className="workspace-scroll is-note-scroll">
        {isSearching && visibleParagraphs.length === 0 ? (
          <div className="workspace-empty" style={{ paddingTop: 80 }}>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              未找到匹配「{searchQuery.trim()}」的笔记段落
            </div>
            <button type="button" className="btn" onClick={() => setSearchQuery('')}>
              清除搜索
            </button>
          </div>
        ) : visibleParagraphs.length === 0 && isReady ? (
          <button
            type="button"
            className="note-bottom-clickzone"
            onClick={() => void ensureBlankParagraphWhenEmpty(true)}
          >
            当前所有段落已归档，点击此处新建空白笔记段落...
          </button>
        ) : (
          <div
            className={`note-editor-sheet${settings.noteHoverHighlight ? ' has-hover-highlight' : ''}`}
          >
            {visibleParagraphs.map((paragraph, idx) => (
              <NoteParagraphRow
                key={paragraph.id}
                paragraph={paragraph}
                index={idx}
                viewMode={viewMode}
                isFocused={focusedId === paragraph.id}
                isExpandedByUser={expandedIds.has(paragraph.id)}
                expandAll={expandAll}
                isSearching={isSearching}
                canBackspaceDelete={visibleParagraphs.length > 1}
                lineHeightPx={lineHeightPx}
                collapseThresholdPx={collapseThresholdPx}
                registerRef={registerRef}
                onFocusParagraph={(id) => {
                  setFocusedId(id);
                }}
                onBlurParagraph={(id, draft) => {
                  const suppressed = suppressAutoAppendForIdRef.current === id;
                  if (suppressed) {
                    suppressAutoAppendForIdRef.current = null;
                  }
                  const target = activeParagraphs.find((p) => p.id === id);
                  const needsSave = Boolean(target && draft !== target.content);

                  // R11: Compute whether this is the last visible unarchived row before clearing focus
                  const unarchivedVisible = visibleParagraphs.filter((p) => !p.isArchived);
                  const lastUnarchived =
                    unarchivedVisible.length > 0
                      ? unarchivedVisible[unarchivedVisible.length - 1]
                      : null;
                  const shouldAutoAppend =
                    viewMode === 'edit' &&
                    !isSearching &&
                    !suppressed &&
                    Boolean(target && !target.isArchived) &&
                    lastUnarchived?.id === id &&
                    draft.trim().length > 0;

                  setFocusedId((prev) => (prev === id ? null : prev));

                  void (async () => {
                    if (needsSave) {
                      await updateNoteParagraph(id, draft);
                    }
                    if (shouldAutoAppend) {
                      // Append silently without stealing focus from wherever the user clicked
                      await createNoteParagraph('', id);
                    }
                  })();
                }}
                onExpandParagraph={(id) => {
                  markExpanded(id);
                }}
                onClickCollapsedEdit={(id) => {
                  markExpanded(id);
                  setFocusedId(id);
                  setPendingFocus({ id, cursor: 'end' });
                }}
                onCommitChange={(id, content) => updateNoteParagraph(id, content)}
                onNotify={showToast}
                onSplitParagraph={(id, before, after) => {
                  suppressAutoAppendForIdRef.current = id;
                  markExpanded(id);
                  void splitNoteParagraph(id, before, after).then((created) => {
                    if (created) {
                      markExpanded(created.id);
                      setFocusedId(created.id);
                      setPendingFocus({ id: created.id, cursor: 'start' });
                    }
                  });
                }}
                onBackspaceEmpty={(id) => {
                  suppressAutoAppendForIdRef.current = id;
                  const idxToRemove = visibleParagraphs.findIndex((p) => p.id === id);
                  const prevParagraph = idxToRemove > 0 ? visibleParagraphs[idxToRemove - 1] : null;
                  void deleteNoteParagraph(id).then(() => {
                    if (prevParagraph) {
                      markExpanded(prevParagraph.id);
                      setFocusedId(prevParagraph.id);
                      setPendingFocus({ id: prevParagraph.id, cursor: 'end' });
                    }
                  });
                }}
                onMoveFocus={(currentIdx, dir) => {
                  const targetIdx = dir === 'up' ? currentIdx - 1 : currentIdx + 1;
                  const target = visibleParagraphs[targetIdx];
                  if (!target) return;
                  markExpanded(target.id);
                  setFocusedId(target.id);
                  setPendingFocus({ id: target.id, cursor: dir === 'up' ? 'end' : 'start' });
                }}
                onToggleArchive={(p) => {
                  suppressAutoAppendForIdRef.current = p.id;
                  const nextArchived = !p.isArchived;
                  const remainingUnarchived = visibleParagraphs.filter(
                    (row) => row.id !== p.id && !row.isArchived,
                  );
                  void setNoteParagraphArchived(p.id, nextArchived).then(() => {
                    if (
                      nextArchived &&
                      !isSearching &&
                      !showArchived &&
                      remainingUnarchived.length === 0
                    ) {
                      void ensureBlankParagraphWhenEmpty(false);
                    }
                  });
                }}
                onDelete={(p) => {
                  suppressAutoAppendForIdRef.current = p.id;
                  const remainingVisible = visibleParagraphs.filter((row) => row.id !== p.id);
                  // R14: No confirmation dialog — soft delete directly into recycle bin
                  void deleteNoteParagraph(p.id).then(() => {
                    if (!isSearching && remainingVisible.length === 0) {
                      void ensureBlankParagraphWhenEmpty(true);
                    }
                  });
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
