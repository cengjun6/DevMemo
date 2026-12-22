import React, { useState } from 'react';
import { X } from 'lucide-react';
import { MAX_PROJECT_DESCRIPTION_LENGTH } from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';

export interface CreateProjectModalProps {
  onClose(): void;
}

export function CreateProjectModal({ onClose }: CreateProjectModalProps) {
  const { createProject, showToast } = useAppState();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      showToast('请输入项目标题', 'error');
      return;
    }
    const trimmedDesc = description.trim();
    if (trimmedDesc.length > MAX_PROJECT_DESCRIPTION_LENGTH) {
      showToast(`项目简介不能超过 ${MAX_PROJECT_DESCRIPTION_LENGTH} 字`, 'error');
      return;
    }
    setSubmitting(true);
    try {
      await createProject(trimmed, trimmedDesc);
      onClose();
    } catch (err) {
      showToast(`创建失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="新建项目"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">新建项目</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
          <div className="form-field">
            <label className="form-label" htmlFor="new-project-title">
              项目标题
            </label>
            <input
              id="new-project-title"
              className="form-input"
              placeholder="例如：DevMemo v0.0.1-b 开发清单"
              value={title}
              autoFocus
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="form-field">
            <div className="form-label-row">
              <label className="form-label" htmlFor="new-project-desc">
                项目简介（可选）
              </label>
              <span
                className={`char-counter${description.length >= MAX_PROJECT_DESCRIPTION_LENGTH ? ' is-limit' : ''}`}
              >
                {description.length} / {MAX_PROJECT_DESCRIPTION_LENGTH}
              </span>
            </div>
            <textarea
              id="new-project-desc"
              className="form-textarea"
              rows={3}
              placeholder="简单记录该项目目标或背景（限 300 字，新建项目均同时支持待办与笔记）"
              value={description}
              maxLength={MAX_PROJECT_DESCRIPTION_LENGTH}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? '创建中...' : '创建项目'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
