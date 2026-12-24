import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Copy, Trash2, X } from 'lucide-react';
import { formatFileSize, formatTimestamp } from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';
import { usePlatform } from '../context/PlatformContext';
import { ContextMenu } from './ContextMenu';

export function ImageLightboxModal() {
  const platform = usePlatform();
  const {
    lightbox,
    closeLightbox,
    setLightboxIndex,
    deleteAttachment,
    copyAttachmentToClipboard,
  } = useAppState();

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

  const current =
    lightbox && lightbox.attachments.length > 0
      ? lightbox.attachments[lightbox.activeIndex] ?? null
      : null;

  useEffect(() => {
    setContextMenu(null);
  }, [lightbox?.activeIndex, current?.id, lightbox]);

  useEffect(() => {
    if (!lightbox || !current) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else {
          closeLightbox();
        }
        return;
      }
      if (e.key === 'ArrowLeft' && lightbox.attachments.length > 1) {
        setLightboxIndex(lightbox.activeIndex - 1);
        return;
      }
      if (e.key === 'ArrowRight' && lightbox.attachments.length > 1) {
        setLightboxIndex(lightbox.activeIndex + 1);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const selection = window.getSelection()?.toString() ?? '';
        if (selection.length === 0) {
          e.preventDefault();
          void copyAttachmentToClipboard(current.relativePath);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [
    lightbox,
    current,
    contextMenu,
    closeLightbox,
    setLightboxIndex,
    copyAttachmentToClipboard,
  ]);

  if (!lightbox || !current) return null;

  const src = platform.attachments.resolveDisplayUrl(current.relativePath);
  const hasMultiple = lightbox.attachments.length > 1;

  return (
    <div className="lightbox-backdrop" onMouseDown={closeLightbox}>
      <div className="lightbox-stage" onMouseDown={(e) => e.stopPropagation()}>
        {hasMultiple && (
          <button
            type="button"
            className="lightbox-nav"
            onClick={() => setLightboxIndex(lightbox.activeIndex - 1)}
            aria-label="上一张"
          >
            <ChevronLeft size={22} />
          </button>
        )}
        <img
          src={src}
          alt={current.fileName}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({ x: e.clientX, y: e.clientY });
          }}
          title="右键点击或按 Ctrl+C 复制图片"
        />
        {hasMultiple && (
          <button
            type="button"
            className="lightbox-nav"
            onClick={() => setLightboxIndex(lightbox.activeIndex + 1)}
            aria-label="下一张"
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>

      <div className="lightbox-bar" onMouseDown={(e) => e.stopPropagation()}>
        <span style={{ fontWeight: 600 }}>{current.fileName}</span>
        <span>{formatFileSize(current.fileSize)}</span>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
          {formatTimestamp(current.createdAt)}
        </span>
        {hasMultiple && (
          <span>
            {lightbox.activeIndex + 1} / {lightbox.attachments.length}
          </span>
        )}
        <button
          type="button"
          className="icon-btn sm"
          style={{ color: '#e2e8f0' }}
          title="复制图片到剪贴板 (Ctrl+C)"
          aria-label="复制图片"
          onClick={() => {
            void copyAttachmentToClipboard(current.relativePath);
          }}
        >
          <Copy size={15} />
        </button>
        {current.deletedAt === null && (
          <button
            type="button"
            className="icon-btn sm danger"
            style={{ color: '#fecaca' }}
            title="移入回收站（可在回收站恢复或彻底删除）"
            onClick={() => {
              void deleteAttachment(current.id);
            }}
          >
            <Trash2 size={15} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn sm"
          style={{ color: '#fff' }}
          title="关闭预览 (Esc)"
          onClick={closeLightbox}
        >
          <X size={16} />
        </button>
      </div>

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={[
            {
              id: 'copy-image',
              label: '复制图片',
              icon: <Copy size={15} />,
              onSelect: () => {
                void copyAttachmentToClipboard(current.relativePath);
              },
            },
          ]}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
