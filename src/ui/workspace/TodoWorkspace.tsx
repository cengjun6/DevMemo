import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  ListPlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  MAX_TODO_DEPTH,
  formatTimestamp,
  type GroupedTodoTree,
  type ProjectWithStats,
  type TodoSearchResult,
  type TodoTreeNode,
} from '../../domain/models/types';
import type { IPlatformAdapter } from '../../domain/ports/adapters';
import { useAppState } from '../context/AppStateContext';
import { usePlatform } from '../context/PlatformContext';
import { WorkspaceTopBar } from './WorkspaceTopBar';

const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
const FILE_IMG_IN_HTML_RE = /<img[^>]+src\s*=\s*["']?file:\/\//i;
const EMPTY_GROUPED_TREE: GroupedTodoTree = {
  incomplete: [],
  completed: [],
  showCompletedDivider: false,
  completedRootCount: 0,
  totalCount: 0,
  incompleteCount: 0,
  completedCount: 0,
};

interface PastedImagePayload {
  fileName: string;
  mimeType: string;
  data: Uint8Array;
}

interface PendingDraftImage extends PastedImagePayload {
  id: string;
  previewUrl: string;
}

function autoResizeTodoTextarea(
  el: HTMLTextAreaElement | null,
  minHeight = 32,
  maxHeight = 140,
): void {
  if (!el) return;
  el.style.height = 'auto';
  const next = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight));
  el.style.height = `${next}px`;
  el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
}

function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_FILE_EXT_RE.test(file.name);
}

function inferImageMimeType(file: File): string {
  if (file.type && file.type.startsWith('image/')) return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/png';
}

/**
 * 统一从剪贴板提取粘贴图片：
 * 1. 优先扫描 clipboardData.items 与 clipboardData.files；
 * 2. 若未扫到文件，结合纯文本与 HTML 中是否含 file:// 图片判定；
 *    在允许与纯文本共存、纯文本为空或含 file:// 图片时异步调用 readClipboardImage()。
 * 普通纯文本粘贴绝不拦截。
 */
async function extractPastedImages(
  e: React.ClipboardEvent,
  platform: IPlatformAdapter,
  allowWithPlainText = false,
): Promise<PastedImagePayload[]> {
  const clipboardData = e.clipboardData;
  const files: File[] = [];

  if (clipboardData?.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file && isImageFile(file)) {
          files.push(file);
        }
      }
    }
  }

  if (files.length === 0 && clipboardData?.files) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i];
      if (file && isImageFile(file)) {
        files.push(file);
      }
    }
  }

  if (files.length > 0) {
    e.preventDefault();
    e.stopPropagation();
    const payloads: PastedImagePayload[] = [];
    for (const file of files) {
      const arrayBuf = await file.arrayBuffer();
      const mimeType = inferImageMimeType(file);
      const ext = mimeType.split('/')[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') || 'png';
      const fileName =
        file.name && file.name.trim() ? file.name : `clipboard-${Date.now()}.${ext}`;
      payloads.push({
        fileName,
        mimeType,
        data: new Uint8Array(arrayBuf),
      });
    }

    // 2-3: WebView2 may synthesize an inflated image.png from CF_DIB even when
    // the clipboard holds a smaller original file or compressed JPG/WebP/PNG.
    const rawHtmlCheck = clipboardData?.getData('text/html') ?? '';
    const hasFileHtml = FILE_IMG_IN_HTML_RE.test(rawHtmlCheck);
    const isSingleSyntheticPng =
      files.length === 1 &&
      payloads[0].mimeType === 'image/png' &&
      (!files[0].name ||
        files[0].name.trim() === '' ||
        files[0].name.trim().toLowerCase() === 'image.png');
    if (isSingleSyntheticPng || hasFileHtml) {
      try {
        const nativeImg = await platform.attachments.readClipboardImage();
        if (nativeImg && nativeImg.data.byteLength > 0) {
          const webBytes = payloads[0].data.byteLength;
          const isNativeOriginal =
            nativeImg.mimeType !== 'image/png' ||
            (nativeImg.fileName.trim().toLowerCase() !== 'image.png' &&
              !nativeImg.fileName.trim().toLowerCase().startsWith('clipboard-'));
          if (isNativeOriginal || nativeImg.data.byteLength < webBytes) {
            return [
              {
                fileName: nativeImg.fileName,
                mimeType: nativeImg.mimeType,
                data: nativeImg.data,
              },
            ];
          }
        }
      } catch {
        // Fall back gracefully to browser File payload
      }
    }

    return payloads;
  }

  // Fallback for Windows WeChat / QQ screenshots where DataTransfer items are empty
  const rawPlainText = clipboardData?.getData('text/plain') ?? '';
  const meaningfulText = rawPlainText.replace(/\uFFFC/g, '').trim();
  const rawHtml = clipboardData?.getData('text/html') ?? '';
  const hasFileImgInHtml = FILE_IMG_IN_HTML_RE.test(rawHtml);

  if (allowWithPlainText || meaningfulText.length === 0 || hasFileImgInHtml) {
    if (meaningfulText.length === 0 || hasFileImgInHtml) {
      e.preventDefault();
      e.stopPropagation();
    }
    const nativeImg = await platform.attachments.readClipboardImage();
    if (nativeImg && nativeImg.data.byteLength > 0) {
      return [
        {
          fileName: nativeImg.fileName,
          mimeType: nativeImg.mimeType,
          data: nativeImg.data,
        },
      ];
    }
  }

  return [];
}

function createPendingDraftImage(payload: PastedImagePayload): PendingDraftImage {
  const bytesCopy = new Uint8Array(payload.data.byteLength);
  bytesCopy.set(payload.data);
  const blob = new Blob([bytesCopy], { type: payload.mimeType || 'image/png' });
  const previewUrl = URL.createObjectURL(blob);
  return {
    ...payload,
    id: `draft-img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    previewUrl,
  };
}

function revokeDraftImages(images: PendingDraftImage[]): void {
  for (const img of images) {
    URL.revokeObjectURL(img.previewUrl);
  }
}

function renderHighlightedText(text: string, query: string): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const lowerText = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIdx = lowerText.indexOf(lowerQ, cursor);
  if (matchIdx < 0) return text;

  let key = 0;
  while (matchIdx >= 0) {
    if (matchIdx > cursor) {
      parts.push(text.slice(cursor, matchIdx));
    }
    parts.push(
      <mark key={key} className="search-mark">
        {text.slice(matchIdx, matchIdx + q.length)}
      </mark>,
    );
    key += 1;
    cursor = matchIdx + q.length;
    matchIdx = lowerText.indexOf(lowerQ, cursor);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}

interface TodoNodeRowProps {
  node: TodoTreeNode;
  collapsedMap: Record<string, boolean>;
  isSearching: boolean;
  searchQuery: string;
  matchedTodoIds: Set<string> | null;
  onToggleCollapse(id: string): void;
  onResetCollapse(id: string): void;
  defaultCollapsedWhenCompleted: boolean;
  editingTodoId: string | null;
  onStartEdit(id: string): void;
  onCommitEditAndAdvance(id: string, nextContent: string): void;
  onCommitEditAndClose(id: string, nextContent: string): void;
  onCancelEdit(id: string): void;
}

function TodoNodeRow({
  node,
  collapsedMap,
  isSearching,
  searchQuery,
  matchedTodoIds,
  onToggleCollapse,
  onResetCollapse,
  defaultCollapsedWhenCompleted,
  editingTodoId,
  onStartEdit,
  onCommitEditAndAdvance,
  onCommitEditAndClose,
  onCancelEdit,
}: TodoNodeRowProps) {
  const platform = usePlatform();
  const {
    settings,
    createTodo,
    toggleTodoComplete,
    deleteTodo,
    pickAndAddImages,
    pasteImageBuffer,
    deleteAttachment,
    openLightbox,
  } = useAppState();

  const isEditing = editingTodoId === node.id;
  const [editValue, setEditValue] = useState(node.content);
  const [isAddingChild, setIsAddingChild] = useState(false);
  const [childDraft, setChildDraft] = useState('');
  const [pendingChildImages, setPendingChildImages] = useState<PendingDraftImage[]>([]);

  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const childTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const skipNextBlurRef = useRef(false);
  const pendingChildImagesRef = useRef<PendingDraftImage[]>([]);
  pendingChildImagesRef.current = pendingChildImages;

  useEffect(() => {
    return () => {
      revokeDraftImages(pendingChildImagesRef.current);
    };
  }, []);

  useEffect(() => {
    if (isEditing) {
      setEditValue(node.content);
      skipNextBlurRef.current = false;
      requestAnimationFrame(() => {
        const el = editTextareaRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
          autoResizeTodoTextarea(el, 28, 140);
        }
      });
    }
  }, [isEditing, node.content]);

  useEffect(() => {
    if (isEditing && editTextareaRef.current) {
      autoResizeTodoTextarea(editTextareaRef.current, 28, 140);
    }
  }, [isEditing, editValue, settings.uiFontSize]);

  useEffect(() => {
    if (isAddingChild && childTextareaRef.current) {
      autoResizeTodoTextarea(childTextareaRef.current, 32, 110);
    }
  }, [isAddingChild, childDraft, settings.uiFontSize]);

  const clearPendingChildImages = () => {
    setPendingChildImages((prev) => {
      revokeDraftImages(prev);
      return [];
    });
  };

  const removePendingChildImage = (imgId: string) => {
    setPendingChildImages((prev) => {
      const target = prev.find((item) => item.id === imgId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== imgId);
    });
  };

  const hasChildren = node.children.length > 0;
  // Auto-expand every branch with matches during search
  const isCollapsed = isSearching
    ? false
    : collapsedMap[node.id] !== undefined
      ? collapsedMap[node.id]
      : defaultCollapsedWhenCompleted && node.depth === 1 && node.isCompleted;

  const canAddChild = node.depth < MAX_TODO_DEPTH;
  const isSearchMatch = Boolean(isSearching && matchedTodoIds?.has(node.id));

  const submitChild = async () => {
    const trimmed = childDraft.trim();
    const imagesToSave = [...pendingChildImages];
    if (!trimmed && imagesToSave.length === 0) return;

    const finalContent = trimmed || '图片备注';
    setChildDraft('');
    setPendingChildImages([]);
    if (childTextareaRef.current) {
      childTextareaRef.current.style.height = '32px';
      childTextareaRef.current.style.overflowY = 'hidden';
    }
    try {
      const created = await createTodo(finalContent, node.id);
      if (created) {
        for (const img of imagesToSave) {
          await pasteImageBuffer(created.id, img.fileName, img.mimeType, img.data);
        }
        if (collapsedMap[node.id]) {
          onToggleCollapse(node.id);
        }
        requestAnimationFrame(() => {
          const el = childTextareaRef.current;
          if (el) {
            el.focus();
            autoResizeTodoTextarea(el, 32, 110);
          }
        });
      }
    } finally {
      revokeDraftImages(imagesToSave);
    }
  };

  const handleAddChild = (e: React.FormEvent) => {
    e.preventDefault();
    void submitChild();
  };

  const handlePasteToCurrentTodo = async (e: React.ClipboardEvent, allowWithPlainText = false) => {
    e.stopPropagation();
    const payloads = await extractPastedImages(e, platform, allowWithPlainText);
    if (payloads.length === 0) return;
    for (const payload of payloads) {
      await pasteImageBuffer(node.id, payload.fileName, payload.mimeType, payload.data);
    }
  };

  const handlePasteToChildDraft = async (e: React.ClipboardEvent) => {
    e.stopPropagation();
    const payloads = await extractPastedImages(e, platform);
    if (payloads.length === 0) return;
    const nextDrafts = payloads.map(createPendingDraftImage);
    setPendingChildImages((prev) => [...prev, ...nextDrafts]);
  };

  return (
    <div className="todo-node-wrap">
      <div
        className={`todo-row depth-${node.depth}${node.isCompleted ? ' is-completed' : ''}${
          isSearchMatch ? ' is-search-match' : ''
        }`}
        tabIndex={0}
        onPaste={(e) => {
          const isEditable =
            e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
          if (isEditable) return;
          void handlePasteToCurrentTodo(e, true);
        }}
        title="支持 Ctrl+V 直接粘贴剪贴板图片作为图片备注"
      >
        {hasChildren ? (
          <button
            type="button"
            className="todo-expand-btn"
            onClick={() => onToggleCollapse(node.id)}
            aria-label={isCollapsed ? '展开子项' : '收起子项'}
          >
            {isCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
          </button>
        ) : (
          <span className="todo-expand-spacer" />
        )}

        <button
          type="button"
          className={`todo-checkbox${node.isCompleted ? ' is-checked' : ''}`}
          onClick={() => {
            if (node.depth === 1) {
              onResetCollapse(node.id);
            }
            void toggleTodoComplete(node.id, !node.isCompleted);
          }}
          aria-label={node.isCompleted ? '标记为未完成' : '标记为已完成'}
        >
          {node.isCompleted && <Check size={12} strokeWidth={3} />}
        </button>

        <div className="todo-main">
          <div className="todo-text-line">
            {isEditing ? (
              <textarea
                ref={editTextareaRef}
                rows={1}
                spellCheck={false}
                className="todo-edit-textarea"
                value={editValue}
                onChange={(e) => {
                  setEditValue(e.target.value);
                  autoResizeTodoTextarea(e.target, 28, 140);
                }}
                onPaste={(e) => {
                  void handlePasteToCurrentTodo(e, false);
                }}
                onBlur={() => {
                  if (skipNextBlurRef.current) {
                    skipNextBlurRef.current = false;
                    return;
                  }
                  onCommitEditAndClose(node.id, editValue);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    skipNextBlurRef.current = true;
                    onCommitEditAndAdvance(node.id, editValue);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    skipNextBlurRef.current = true;
                    setEditValue(node.content);
                    onCancelEdit(node.id);
                  }
                }}
              />
            ) : (
              <span
                className="todo-content"
                onDoubleClick={() => onStartEdit(node.id)}
                title="双击编辑待办内容"
              >
                {isSearchMatch ? renderHighlightedText(node.content, searchQuery) : node.content}
              </span>
            )}

            <span className="todo-timestamp">{formatTimestamp(node.createdAt)}</span>

            {!node.isCompleted &&
              node.allChildrenCompleted &&
              !settings.todoAutoCompleteParent && (
                <button
                  type="button"
                  className="badge badge-success"
                  style={{ border: 'none', cursor: 'pointer' }}
                  onClick={() => {
                    void toggleTodoComplete(node.id, true);
                  }}
                  title="所有子项已完成，点击勾选该父项"
                >
                  子项已完成 · 点此勾选
                </button>
              )}
          </div>

          {node.attachments.length > 0 && (
            <div className="att-strip">
              {node.attachments.map((att, idx) => (
                <div
                  key={att.id}
                  className="att-thumb"
                  onClick={() => openLightbox(node.attachments, idx)}
                  title={`${att.fileName}（点击查看大图）`}
                >
                  <img
                    src={platform.attachments.resolveDisplayUrl(att.relativePath)}
                    alt={att.fileName}
                    loading="lazy"
                  />
                  <button
                    type="button"
                    className="att-remove-btn"
                    title="移入回收站（可在回收站恢复或彻底删除）"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteAttachment(att.id);
                    }}
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="todo-actions">
          <button
            type="button"
            className="icon-btn sm"
            title="编辑待办内容（也可双击文本）"
            aria-label="编辑待办内容"
            onClick={() => onStartEdit(node.id)}
          >
            <Pencil size={14} />
          </button>
          {canAddChild && (
            <button
              type="button"
              className="icon-btn sm"
              title={`添加子项（当前 L${node.depth}，最多 L${MAX_TODO_DEPTH}）`}
              aria-label="添加子项"
              onClick={() => {
                if (isAddingChild) {
                  setIsAddingChild(false);
                  setChildDraft('');
                  clearPendingChildImages();
                } else {
                  setIsAddingChild(true);
                  setChildDraft('');
                }
              }}
            >
              <ListPlus size={15} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn sm"
            title="插入图片备注（也可聚焦后按 Ctrl+V 粘贴）"
            aria-label="插入图片备注"
            onClick={() => {
              void pickAndAddImages(node.id);
            }}
          >
            <ImagePlus size={15} />
          </button>
          <button
            type="button"
            className="icon-btn sm danger"
            title={hasChildren ? '移入回收站（含所有子项）' : '移入回收站'}
            aria-label="删除待办"
            onClick={() => {
              // R14: No confirmation dialog — soft delete directly into recycle bin
              void deleteTodo(node.id);
            }}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>

      {isAddingChild && canAddChild && (
        <div className="todo-add-child-wrap">
          {pendingChildImages.length > 0 && (
            <div className="pending-att-strip">
              {pendingChildImages.map((img) => (
                <div key={img.id} className="pending-att-thumb" title={img.fileName}>
                  <img src={img.previewUrl} alt={img.fileName} />
                  <button
                    type="button"
                    className="pending-att-remove"
                    title="移除待提交图片"
                    aria-label="移除待提交图片"
                    onClick={() => removePendingChildImage(img.id)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <form className="todo-add-child-row" onSubmit={handleAddChild}>
            <textarea
              ref={childTextareaRef}
              rows={1}
              spellCheck={false}
              className="todo-add-child-textarea"
              placeholder={`输入 L${node.depth + 1} 子项内容（Enter 连续新增，Shift+Enter 换行，Ctrl+V 贴图）...`}
              autoFocus
              value={childDraft}
              onChange={(e) => {
                setChildDraft(e.target.value);
                autoResizeTodoTextarea(e.target, 32, 110);
              }}
              onPaste={(e) => {
                void handlePasteToChildDraft(e);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submitChild();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setIsAddingChild(false);
                  setChildDraft('');
                  clearPendingChildImages();
                }
              }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              style={{ height: 32, padding: '0 10px' }}
            >
              <Plus size={14} />
              <span>添加</span>
            </button>
            <button
              type="button"
              className="btn"
              style={{ height: 32, padding: '0 10px' }}
              onClick={() => {
                setIsAddingChild(false);
                setChildDraft('');
                clearPendingChildImages();
              }}
            >
              取消
            </button>
          </form>
        </div>
      )}

      {hasChildren && !isCollapsed && (
        <div className="todo-children-wrap">
          {node.children.map((child) => (
            <TodoNodeRow
              key={child.id}
              node={child}
              collapsedMap={collapsedMap}
              isSearching={isSearching}
              searchQuery={searchQuery}
              matchedTodoIds={matchedTodoIds}
              onToggleCollapse={onToggleCollapse}
              onResetCollapse={onResetCollapse}
              defaultCollapsedWhenCompleted={false}
              editingTodoId={editingTodoId}
              onStartEdit={onStartEdit}
              onCommitEditAndAdvance={onCommitEditAndAdvance}
              onCommitEditAndClose={onCommitEditAndClose}
              onCancelEdit={onCancelEdit}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function TodoWorkspace({ project }: { project: ProjectWithStats }) {
  const platform = usePlatform();
  const {
    activeTodos,
    activeAttachments,
    loadedProjectId,
    settings,
    createTodo,
    updateTodoContent,
    pasteImageBuffer,
  } = useAppState();
  const [newTodoText, setNewTodoText] = useState('');
  const [pendingRootImages, setPendingRootImages] = useState<PendingDraftImage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [todoTree, setTodoTree] = useState<GroupedTodoTree>(EMPTY_GROUPED_TREE);
  const [searchResult, setSearchResult] = useState<TodoSearchResult | null>(null);
  const [completedExpanded, setCompletedExpanded] = useState(true);
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingRootImagesRef = useRef<PendingDraftImage[]>([]);
  const treeReqSeqRef = useRef(0);
  const searchReqSeqRef = useRef(0);
  pendingRootImagesRef.current = pendingRootImages;

  useEffect(() => {
    return () => {
      revokeDraftImages(pendingRootImagesRef.current);
    };
  }, []);

  useEffect(() => {
    if (composerRef.current) {
      autoResizeTodoTextarea(composerRef.current, 36, 140);
    }
  }, [settings.uiFontSize]);

  const isReady = loadedProjectId === project.id;
  const isSearching = searchQuery.trim().length > 0;

  useEffect(() => {
    if (!isReady) {
      treeReqSeqRef.current += 1;
      setTodoTree(EMPTY_GROUPED_TREE);
      return;
    }
    const reqSeq = ++treeReqSeqRef.current;
    void platform.storage
      .getProjectTodoTree(project.id)
      .then((nextTree) => {
        if (treeReqSeqRef.current === reqSeq) {
          setTodoTree(nextTree);
        }
      })
      .catch(() => {
        // Ignore transient errors during project switch
      });
  }, [
    isReady,
    platform,
    project.id,
    activeTodos,
    activeAttachments,
    settings.todoIncompleteSort,
    settings.todoCompletedSort,
  ]);

  useEffect(() => {
    const trimmedQuery = searchQuery.trim();
    if (!isReady || !trimmedQuery) {
      searchReqSeqRef.current += 1;
      setSearchResult(null);
      return;
    }
    const timer = window.setTimeout(() => {
      const reqSeq = ++searchReqSeqRef.current;
      void platform.storage
        .searchProjectTodos(project.id, trimmedQuery)
        .then((nextResult) => {
          if (searchReqSeqRef.current === reqSeq) {
            setSearchResult(nextResult);
          }
        })
        .catch(() => {
          // Ignore transient errors during project switch
        });
    }, 60);
    return () => {
      window.clearTimeout(timer);
      searchReqSeqRef.current += 1;
    };
  }, [
    isReady,
    platform,
    project.id,
    searchQuery,
    activeTodos,
    activeAttachments,
    settings.todoIncompleteSort,
    settings.todoCompletedSort,
  ]);

  const matchedTodoIdSet = useMemo(
    () => (searchResult ? new Set(searchResult.matchedTodoIds) : null),
    [searchResult],
  );

  const grouped = todoTree;
  const displayIncomplete = searchResult ? searchResult.incomplete : grouped.incomplete;
  const displayCompleted = searchResult ? searchResult.completed : grouped.completed;
  const showCompletedDivider = searchResult
    ? searchResult.showCompletedDivider
    : grouped.showCompletedDivider;
  const completedRootCount = searchResult
    ? searchResult.completedRootCount
    : grouped.completedRootCount;
  const isCompletedSectionExpanded = isSearching ? true : completedExpanded;

  // Flattened DFS visible order for Enter-to-advance editing
  const visibleTodoIds = useMemo(() => {
    const ids: string[] = [];
    const visit = (nodes: TodoTreeNode[], defaultCollapsedWhenCompleted: boolean) => {
      for (const node of nodes) {
        ids.push(node.id);
        const isCollapsed = isSearching
          ? false
          : collapsedMap[node.id] !== undefined
            ? collapsedMap[node.id]
            : defaultCollapsedWhenCompleted && node.depth === 1 && node.isCompleted;
        if (node.children.length > 0 && !isCollapsed) {
          visit(node.children, false);
        }
      }
    };
    visit(displayIncomplete, false);
    if (isCompletedSectionExpanded) {
      visit(displayCompleted, true);
    }
    return ids;
  }, [displayIncomplete, displayCompleted, collapsedMap, isCompletedSectionExpanded, isSearching]);

  const handleToggleCollapse = (id: string) => {
    setCollapsedMap((prev) => {
      const targetNode = activeTodos.find((t) => t.id === id);
      const defaultVal = Boolean(targetNode && targetNode.depth === 1 && targetNode.isCompleted);
      const currentVal = prev[id] !== undefined ? prev[id] : defaultVal;
      return { ...prev, [id]: !currentVal };
    });
  };

  const handleResetCollapse = (id: string) => {
    setCollapsedMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const saveEditIfNeeded = (id: string, nextContent: string) => {
    const trimmed = nextContent.trim();
    const existing = activeTodos.find((t) => t.id === id);
    if (existing && trimmed && trimmed !== existing.content) {
      void updateTodoContent(id, trimmed);
    }
  };

  const handleCommitEditAndAdvance = (id: string, nextContent: string) => {
    saveEditIfNeeded(id, nextContent);
    const idx = visibleTodoIds.indexOf(id);
    if (idx >= 0 && idx + 1 < visibleTodoIds.length) {
      setEditingTodoId(visibleTodoIds[idx + 1]);
    } else {
      setEditingTodoId(null);
      requestAnimationFrame(() => {
        composerRef.current?.focus();
      });
    }
  };

  const handleCommitEditAndClose = (id: string, nextContent: string) => {
    saveEditIfNeeded(id, nextContent);
    setEditingTodoId((prev) => (prev === id ? null : prev));
  };

  const handleCancelEdit = (id: string) => {
    setEditingTodoId((prev) => (prev === id ? null : prev));
  };

  const removePendingRootImage = (imgId: string) => {
    setPendingRootImages((prev) => {
      const target = prev.find((item) => item.id === imgId);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== imgId);
    });
  };

  const handlePasteToRootDraft = async (e: React.ClipboardEvent) => {
    const payloads = await extractPastedImages(e, platform);
    if (payloads.length === 0) return;
    const nextDrafts = payloads.map(createPendingDraftImage);
    setPendingRootImages((prev) => [...prev, ...nextDrafts]);
  };

  const submitQuickAdd = async () => {
    const trimmed = newTodoText.trim();
    const imagesToSave = [...pendingRootImages];
    if (!trimmed && imagesToSave.length === 0) return;

    const finalContent = trimmed || '图片备注';
    setNewTodoText('');
    setPendingRootImages([]);
    if (composerRef.current) {
      composerRef.current.style.height = '36px';
      composerRef.current.style.overflowY = 'hidden';
    }
    try {
      const created = await createTodo(finalContent, null);
      if (created) {
        for (const img of imagesToSave) {
          await pasteImageBuffer(created.id, img.fileName, img.mimeType, img.data);
        }
      }
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (el) {
          el.focus();
          autoResizeTodoTextarea(el, 36, 140);
        }
      });
    } finally {
      revokeDraftImages(imagesToSave);
    }
  };

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuickAdd();
  };

  const incSortLabel = settings.todoIncompleteSort === 'asc' ? '未完成 ↑ 正序' : '未完成 ↓ 倒序';
  const compSortLabel = settings.todoCompletedSort === 'desc' ? '已完成 ↓ 倒序' : '已完成 ↑ 正序';

  return (
    <div className="workspace">
      <div className="workspace-header">
        <WorkspaceTopBar
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          searchPlaceholder="搜索待办事项（自动包含已完成，未完成靠前 / 逆序）..."
          searchMatchCount={searchResult ? searchResult.totalMatchedCount : null}
          searchHint={isSearching ? '含已完成' : null}
          rightSlot={
            <>
              <span className="workspace-stat-pill">{incSortLabel}</span>
              <span className="workspace-stat-pill">{compSortLabel}</span>
              <span className="workspace-stat-pill">
                {grouped.incompleteCount}/{grouped.totalCount}
              </span>
            </>
          }
        />
      </div>

      <div className="workspace-scroll">
        {grouped.totalCount === 0 ? (
          <div className="workspace-empty" style={{ paddingTop: 80 }}>
            <div className="workspace-empty-icon">
              <CheckSquare size={26} />
            </div>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>暂无待办事项</div>
            <div style={{ fontSize: 13 }}>
              在下方输入框按 Enter 快速创建待办（Shift+Enter 换行）；支持最多 3 级子项和图片备注（含 Ctrl+V 粘贴截图）。
            </div>
          </div>
        ) : isSearching && searchResult && searchResult.totalMatchedCount === 0 ? (
          <div className="workspace-empty" style={{ paddingTop: 80 }}>
            <div className="workspace-empty-icon">
              <CheckSquare size={26} />
            </div>
            <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
              未找到匹配「{searchQuery.trim()}」的待办事项
            </div>
            <button type="button" className="btn" onClick={() => setSearchQuery('')}>
              清除搜索
            </button>
          </div>
        ) : (
          <>
            <div className="todo-list">
              {displayIncomplete.map((root) => (
                <TodoNodeRow
                  key={root.id}
                  node={root}
                  collapsedMap={collapsedMap}
                  isSearching={isSearching}
                  searchQuery={searchQuery}
                  matchedTodoIds={matchedTodoIdSet}
                  onToggleCollapse={handleToggleCollapse}
                  onResetCollapse={handleResetCollapse}
                  defaultCollapsedWhenCompleted={false}
                  editingTodoId={editingTodoId}
                  onStartEdit={(id) => setEditingTodoId(id)}
                  onCommitEditAndAdvance={handleCommitEditAndAdvance}
                  onCommitEditAndClose={handleCommitEditAndClose}
                  onCancelEdit={handleCancelEdit}
                />
              ))}
            </div>

            {showCompletedDivider && (
              <>
                <div className="completed-divider">
                  <span className="completed-divider-line" />
                  <button
                    type="button"
                    className="completed-divider-pill"
                    onClick={() => {
                      if (!isSearching) {
                        setCompletedExpanded((v) => !v);
                      }
                    }}
                  >
                    {isCompletedSectionExpanded ? (
                      <ChevronDown size={14} />
                    ) : (
                      <ChevronRight size={14} />
                    )}
                    <span>
                      {isSearching ? `已完成命中 · ${completedRootCount}` : `已完成 · ${completedRootCount}`}
                    </span>
                  </button>
                  <span className="completed-divider-line" />
                </div>

                {isCompletedSectionExpanded && (
                  <div className="todo-list">
                    {displayCompleted.map((root) => (
                      <TodoNodeRow
                        key={root.id}
                        node={root}
                        collapsedMap={collapsedMap}
                        isSearching={isSearching}
                        searchQuery={searchQuery}
                        matchedTodoIds={matchedTodoIdSet}
                        onToggleCollapse={handleToggleCollapse}
                        onResetCollapse={handleResetCollapse}
                        defaultCollapsedWhenCompleted={true}
                        editingTodoId={editingTodoId}
                        onStartEdit={(id) => setEditingTodoId(id)}
                        onCommitEditAndAdvance={handleCommitEditAndAdvance}
                        onCommitEditAndClose={handleCommitEditAndClose}
                        onCancelEdit={handleCancelEdit}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>

      <div className="todo-composer-dock">
        {pendingRootImages.length > 0 && (
          <div className="pending-att-strip">
            {pendingRootImages.map((img) => (
              <div key={img.id} className="pending-att-thumb" title={img.fileName}>
                <img src={img.previewUrl} alt={img.fileName} />
                <button
                  type="button"
                  className="pending-att-remove"
                  title="移除待提交图片"
                  aria-label="移除待提交图片"
                  onClick={() => removePendingRootImage(img.id)}
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}
        <form className="quick-add-form" onSubmit={handleQuickAdd}>
          <textarea
            ref={composerRef}
            rows={1}
            spellCheck={false}
            className="quick-add-textarea"
            placeholder="输入一级待办事项，Enter 快速连建，Shift+Enter 换行，Ctrl+V 贴图..."
            value={newTodoText}
            onChange={(e) => {
              setNewTodoText(e.target.value);
              autoResizeTodoTextarea(e.target, 36, 140);
            }}
            onPaste={(e) => {
              void handlePasteToRootDraft(e);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submitQuickAdd();
              }
            }}
          />
          <button type="submit" className="btn btn-primary todo-composer-submit">
            <Plus size={15} />
            <span>添加待办</span>
          </button>
        </form>
      </div>
    </div>
  );
}
