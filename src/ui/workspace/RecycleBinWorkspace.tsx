import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckSquare,
  FileText,
  Folder,
  Image as ImageIcon,
  LogOut,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { formatFileSize, formatTimestamp } from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';
import { usePlatform } from '../context/PlatformContext';

export type RecycleBinCategory = 'all' | 'projects' | 'todos' | 'notes' | 'attachments';

export interface RecycleBinFilter {
  category: RecycleBinCategory;
  projectId: string | null;
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm(): Promise<void>;
}

function ConfirmDialog({
  state,
  busy,
  onCancel,
  onConfirm,
}: {
  state: ConfirmState;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [busy, onCancel]);

  return (
    <div className="modal-backdrop" onMouseDown={() => !busy && onCancel()}>
      <div
        className="modal-card confirm-dialog-card"
        role="alertdialog"
        aria-modal="true"
        aria-label={state.title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={18} />
            <h2 className="modal-title">{state.title}</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            disabled={busy}
            onClick={onCancel}
            aria-label="关闭确认框"
          >
            <X size={18} />
          </button>
        </div>
        <div className="confirm-dialog-body">{state.description}</div>
        <div className="modal-footer">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? '处理中...' : state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const CATEGORY_LABELS: Record<RecycleBinCategory, string> = {
  all: '全部已删除项',
  projects: '已删除的项目',
  todos: '已删除的待办',
  notes: '已删除的笔记',
  attachments: '已删除的图片',
};

export function RecycleBinWorkspace({ filter }: { filter: RecycleBinFilter }) {
  const platform = usePlatform();
  const {
    recycleBin,
    recycleBinCount,
    setRecycleBinMode,
    restoreProject,
    restoreTodo,
    restoreNoteParagraph,
    restoreAttachment,
    purgeProject,
    purgeTodo,
    purgeNoteParagraph,
    purgeAttachment,
    emptyRecycleBin,
    openLightbox,
  } = useAppState();

  const [searchQuery, setSearchQuery] = useState('');
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  const filtered = useMemo(() => {
    const showProjects = filter.projectId === null && (filter.category === 'all' || filter.category === 'projects');
    const showTodos = filter.category === 'all' || filter.category === 'todos';
    const showNotes = filter.category === 'all' || filter.category === 'notes';
    const showAttachments = filter.category === 'all' || filter.category === 'attachments';

    const projects = showProjects
      ? recycleBin.projects.filter((entry) => {
          if (!normalizedQuery) return true;
          return (
            entry.project.title.toLowerCase().includes(normalizedQuery) ||
            entry.project.description.toLowerCase().includes(normalizedQuery)
          );
        })
      : [];

    const todos = showTodos
      ? recycleBin.todos.filter((entry) => {
          if (filter.projectId && entry.todo.projectId !== filter.projectId) return false;
          if (!normalizedQuery) return true;
          return (
            entry.todo.content.toLowerCase().includes(normalizedQuery) ||
            entry.projectTitle.toLowerCase().includes(normalizedQuery)
          );
        })
      : [];

    const notes = showNotes
      ? recycleBin.notes.filter((entry) => {
          if (filter.projectId && entry.paragraph.projectId !== filter.projectId) return false;
          if (!normalizedQuery) return true;
          return (
            entry.paragraph.content.toLowerCase().includes(normalizedQuery) ||
            entry.projectTitle.toLowerCase().includes(normalizedQuery)
          );
        })
      : [];

    const attachments = showAttachments
      ? recycleBin.attachments.filter((entry) => {
          if (filter.projectId && entry.attachment.projectId !== filter.projectId) return false;
          if (!normalizedQuery) return true;
          return (
            entry.attachment.fileName.toLowerCase().includes(normalizedQuery) ||
            entry.projectTitle.toLowerCase().includes(normalizedQuery) ||
            entry.todoContent.toLowerCase().includes(normalizedQuery)
          );
        })
      : [];

    return {
      projects,
      todos,
      notes,
      attachments,
      total: projects.length + todos.length + notes.length + attachments.length,
    };
  }, [recycleBin, filter, normalizedQuery]);

  const activeProjectFilterName = useMemo(() => {
    if (!filter.projectId) return null;
    const fromTodo = recycleBin.todos.find((t) => t.todo.projectId === filter.projectId);
    if (fromTodo) return fromTodo.projectTitle;
    const fromNote = recycleBin.notes.find((n) => n.paragraph.projectId === filter.projectId);
    if (fromNote) return fromNote.projectTitle;
    const fromAtt = recycleBin.attachments.find((a) => a.attachment.projectId === filter.projectId);
    if (fromAtt) return fromAtt.projectTitle;
    return null;
  }, [filter.projectId, recycleBin.todos, recycleBin.notes, recycleBin.attachments]);

  const headerTitle = activeProjectFilterName
    ? `${activeProjectFilterName} · ${CATEGORY_LABELS[filter.category]}`
    : CATEGORY_LABELS[filter.category];

  const handleConfirmExecute = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
      setConfirmState(null);
    } finally {
      setConfirmBusy(false);
    }
  };

  return (
    <div className="workspace recycle-workspace">
      <div className="workspace-header">
        <div className="workspace-top-row">
          <div className="workspace-top-left">
            <div className="recycle-header-title-wrap">
              <Trash2 size={15} />
              <span className="recycle-header-title">{headerTitle}</span>
            </div>
            <span className="workspace-stat-pill">共 {filtered.total} 项</span>
          </div>

          <div className="workspace-stats-group">
            <button
              type="button"
              className="btn btn-compact"
              onClick={() => setRecycleBinMode(false)}
            >
              <LogOut size={13} />
              <span>退出回收站</span>
            </button>
            <button
              type="button"
              className="btn btn-compact btn-danger"
              disabled={recycleBinCount === 0}
              onClick={() =>
                setConfirmState({
                  title: '清空回收站',
                  description: `即将彻底删除回收站内的全部 ${recycleBinCount} 条记录（含 ${recycleBin.attachments.length} 张独立已删除图片附件）及关联物理图片文件，此操作不可恢复。确定继续吗？`,
                  confirmLabel: '确认清空',
                  onConfirm: () => emptyRecycleBin(),
                })
              }
            >
              <Trash2 size={13} />
              <span>清空回收站</span>
            </button>
          </div>
        </div>

        <div className="workspace-search-row">
          <div className="workspace-search-box">
            <Search size={14} className="workspace-search-icon" aria-hidden="true" />
            <input
              type="text"
              className="workspace-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  e.preventDefault();
                  setSearchQuery('');
                }
              }}
              placeholder="在回收站内搜索项目名、待办或笔记内容..."
              aria-label="在回收站内搜索"
              spellCheck={false}
            />
            {isSearching && (
              <div className="workspace-search-meta">
                <span className="workspace-search-count">命中 {filtered.total} 条</span>
                <button
                  type="button"
                  className="workspace-search-clear"
                  onClick={() => setSearchQuery('')}
                  title="清除搜索 (Esc)"
                  aria-label="清除搜索"
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="workspace-scroll">
        {filtered.total === 0 ? (
          <div className="workspace-empty" style={{ paddingTop: 80 }}>
            <div className="workspace-empty-icon">
              <Trash2 size={26} />
            </div>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              {recycleBinCount === 0
                ? '回收站为空'
                : isSearching
                  ? '没有匹配搜索条件的已删除记录'
                  : '当前筛选分类下暂无已删除记录'}
            </div>
            <div style={{ fontSize: 13 }}>
              {recycleBinCount === 0
                ? '删除项目、待办或非空笔记段落后将暂存在这里，随时可恢复或彻底删除。'
                : '可切换左侧分类筛选或清除搜索关键词查看其他记录。'}
            </div>
          </div>
        ) : (
          <div className="recycle-groups">
            {filtered.projects.length > 0 && (
              <section className="recycle-group">
                <div className="recycle-group-header">
                  <Folder size={14} />
                  <span>已删除的项目</span>
                  <span className="recycle-group-count">{filtered.projects.length}</span>
                </div>
                <div className="recycle-card-list">
                  {filtered.projects.map((entry) => (
                    <article key={entry.project.id} className="recycle-card">
                      <div className="recycle-card-main">
                        <div className="recycle-card-title-row">
                          <span className="recycle-card-title">{entry.project.title}</span>
                          <span className="badge badge-neutral">
                            待办 {entry.todoCount} · 笔记 {entry.noteParagraphCount} 段
                          </span>
                        </div>
                        {entry.project.description.trim() && (
                          <div className="recycle-card-preview">{entry.project.description}</div>
                        )}
                        <div className="recycle-card-meta">
                          <span>删除于 {formatTimestamp(entry.deletedAt)}</span>
                        </div>
                      </div>
                      <div className="recycle-card-actions">
                        <button
                          type="button"
                          className="btn btn-compact"
                          onClick={() => void restoreProject(entry.project.id)}
                        >
                          <RotateCcw size={13} />
                          <span>恢复</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-compact btn-danger-outline"
                          onClick={() =>
                            setConfirmState({
                              title: '彻底删除项目',
                              description: `即将彻底删除项目「${entry.project.title}」及其全部关联待办（${entry.todoCount} 条）、笔记（${entry.noteParagraphCount} 段）与物理图片文件，此操作不可恢复。`,
                              confirmLabel: '彻底删除',
                              onConfirm: () => purgeProject(entry.project.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                          <span>彻底删除</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {filtered.todos.length > 0 && (
              <section className="recycle-group">
                <div className="recycle-group-header">
                  <CheckSquare size={14} />
                  <span>已删除的待办（现有项目）</span>
                  <span className="recycle-group-count">{filtered.todos.length}</span>
                </div>
                <div className="recycle-card-list">
                  {filtered.todos.map((entry) => (
                    <article key={entry.todo.id} className="recycle-card">
                      <div className="recycle-card-main">
                        <div className="recycle-card-title-row">
                          <span className="badge badge-neutral">{entry.projectTitle}</span>
                          <span className="badge badge-neutral">L{entry.todo.depth}</span>
                          {entry.todo.isCompleted && (
                            <span className="badge badge-neutral">已完成</span>
                          )}
                          {entry.attachmentCount > 0 && (
                            <span className="badge badge-neutral">
                              附件 {entry.attachmentCount}
                            </span>
                          )}
                        </div>
                        <div className="recycle-card-content">{entry.todo.content}</div>
                        <div className="recycle-card-meta">
                          <span>删除于 {formatTimestamp(entry.deletedAt)}</span>
                        </div>
                      </div>
                      <div className="recycle-card-actions">
                        <button
                          type="button"
                          className="btn btn-compact"
                          onClick={() => void restoreTodo(entry.todo.id)}
                        >
                          <RotateCcw size={13} />
                          <span>恢复</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-compact btn-danger-outline"
                          onClick={() =>
                            setConfirmState({
                              title: '彻底删除待办',
                              description: `即将彻底删除待办「${entry.todo.content}」及其子项和关联图片文件，此操作不可恢复。`,
                              confirmLabel: '彻底删除',
                              onConfirm: () => purgeTodo(entry.todo.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                          <span>彻底删除</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {filtered.notes.length > 0 && (
              <section className="recycle-group">
                <div className="recycle-group-header">
                  <FileText size={14} />
                  <span>已删除的笔记段落（现有项目）</span>
                  <span className="recycle-group-count">{filtered.notes.length}</span>
                </div>
                <div className="recycle-card-list">
                  {filtered.notes.map((entry) => (
                    <article key={entry.paragraph.id} className="recycle-card">
                      <div className="recycle-card-main">
                        <div className="recycle-card-title-row">
                          <span className="badge badge-neutral">{entry.projectTitle}</span>
                          {entry.paragraph.isArchived && (
                            <span className="badge badge-neutral">
                              <Archive size={11} />
                              <span>已归档</span>
                            </span>
                          )}
                        </div>
                        <div className="recycle-card-content recycle-card-preview">
                          {entry.paragraph.content.trim() || '（空段落）'}
                        </div>
                        <div className="recycle-card-meta">
                          <span>删除于 {formatTimestamp(entry.deletedAt)}</span>
                        </div>
                      </div>
                      <div className="recycle-card-actions">
                        <button
                          type="button"
                          className="btn btn-compact"
                          onClick={() => void restoreNoteParagraph(entry.paragraph.id)}
                        >
                          <RotateCcw size={13} />
                          <span>恢复</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-compact btn-danger-outline"
                          onClick={() =>
                            setConfirmState({
                              title: '彻底删除笔记段落',
                              description: '即将彻底删除该笔记段落，此操作不可恢复。确定继续吗？',
                              confirmLabel: '彻底删除',
                              onConfirm: () => purgeNoteParagraph(entry.paragraph.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                          <span>彻底删除</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {filtered.attachments.length > 0 && (
              <section className="recycle-group">
                <div className="recycle-group-header">
                  <ImageIcon size={14} />
                  <span>已删除的图片附件（现有项目）</span>
                  <span className="recycle-group-count">{filtered.attachments.length}</span>
                </div>
                <div className="recycle-card-list">
                  {filtered.attachments.map((entry) => (
                    <article key={entry.attachment.id} className="recycle-card recycle-att-card">
                      <button
                        type="button"
                        className="recycle-att-thumb-btn"
                        title="点击放大预览"
                        onClick={() => openLightbox([entry.attachment], 0)}
                      >
                        <img
                          src={platform.attachments.resolveDisplayUrl(entry.attachment.relativePath)}
                          alt={entry.attachment.fileName}
                          loading="lazy"
                        />
                      </button>
                      <div className="recycle-card-main">
                        <div className="recycle-card-title-row">
                          <span className="badge badge-neutral">{entry.projectTitle}</span>
                          {entry.todoDeleted && (
                            <span className="badge badge-neutral">所属待办已删</span>
                          )}
                        </div>
                        <div className="recycle-card-content">{entry.attachment.fileName}</div>
                        <div className="recycle-card-meta">
                          <span>{formatFileSize(entry.attachment.fileSize)}</span>
                          {entry.todoContent && (
                            <span>所属待办：{entry.todoContent.slice(0, 48)}</span>
                          )}
                          <span>删除于 {formatTimestamp(entry.deletedAt)}</span>
                        </div>
                      </div>
                      <div className="recycle-card-actions">
                        <button
                          type="button"
                          className="btn btn-compact"
                          onClick={() => void restoreAttachment(entry.attachment.id)}
                          title={
                            entry.todoDeleted
                              ? '所属待办已被删除，请先恢复对应待办'
                              : '恢复图片到原待办'
                          }
                        >
                          <RotateCcw size={13} />
                          <span>恢复</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-compact btn-danger-outline"
                          onClick={() =>
                            setConfirmState({
                              title: '彻底删除图片附件',
                              description: `即将彻底删除图片「${entry.attachment.fileName}」及本地物理文件，此操作不可恢复。确定继续吗？`,
                              confirmLabel: '彻底删除',
                              onConfirm: () => purgeAttachment(entry.attachment.id),
                            })
                          }
                        >
                          <Trash2 size={13} />
                          <span>彻底删除</span>
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {confirmState && (
        <ConfirmDialog
          state={confirmState}
          busy={confirmBusy}
          onCancel={() => setConfirmState(null)}
          onConfirm={() => void handleConfirmExecute()}
        />
      )}
    </div>
  );
}
