import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  MAX_PROJECT_DESCRIPTION_LENGTH,
  type ProjectWithStats,
} from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';

export interface ProjectDescriptionModalProps {
  project: ProjectWithStats;
  onClose(): void;
}

export function ProjectDescriptionModal({ project, onClose }: ProjectDescriptionModalProps) {
  const { updateProject, showToast } = useAppState();
  const [draft, setDraft] = useState(project.description);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    const trimmed = draft.trim();
    if (trimmed.length > MAX_PROJECT_DESCRIPTION_LENGTH) {
      showToast(`项目简介不能超过 ${MAX_PROJECT_DESCRIPTION_LENGTH} 字`, 'error');
      return;
    }
    setSaving(true);
    try {
      await updateProject(project.id, { description: trimmed });
      showToast('已更新项目简介', 'success');
      onClose();
    } catch (err) {
      showToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSave();
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="编辑项目简介"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ minWidth: 0 }}>
            <h2 className="modal-title">编辑项目简介</h2>
            <div className="modal-subtitle">{project.title}</div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-field">
            <textarea
              className="form-textarea"
              rows={5}
              autoFocus
              maxLength={MAX_PROJECT_DESCRIPTION_LENGTH}
              placeholder="输入项目简介或背景备注（限 300 字）..."
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSave();
                } else if (e.key === 'Escape') {
                  onClose();
                }
              }}
            />
            <div className="form-helper-row">
              <span className="form-hint">Ctrl+Enter 快捷保存</span>
              <span
                className={`char-counter${draft.length >= MAX_PROJECT_DESCRIPTION_LENGTH ? ' is-limit' : ''}`}
              >
                {draft.length} / {MAX_PROJECT_DESCRIPTION_LENGTH} 字
              </span>
            </div>
          </div>

          <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setDraft('')}
              disabled={saving || draft.length === 0}
            >
              清空
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? '保存中...' : '保存'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
