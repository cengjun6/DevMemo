import React, { useState } from 'react';
import { CloudOff, RefreshCw, X } from 'lucide-react';
import { useAppState } from '../context/AppStateContext';

export interface ProfileModalProps {
  onClose(): void;
}

export function ProfileModal({ onClose }: ProfileModalProps) {
  const { profile, updateProfileDisplayName, showToast } = useAppState();
  const [name, setName] = useState(profile?.displayName ?? '本地开发者');
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('昵称不能为空', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateProfileDisplayName(name.trim());
    } finally {
      setSaving(false);
    }
  };

  const avatarChar = name.trim().slice(0, 1).toUpperCase() || 'D';

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="个人信息与同步"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">个人信息与云同步</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div className="avatar-circle" style={{ width: 52, height: 52, fontSize: 22 }}>
            {avatarChar}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>
              {profile?.displayName ?? '本地开发者'}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="badge badge-success">本地模式运行中</span>
              <span className="badge badge-neutral">离线存储就绪</span>
            </div>
          </div>
        </div>

        <form onSubmit={handleSave} className="form-field">
          <label className="form-label" htmlFor="profile-name-input">
            本地显示昵称
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="profile-name-input"
              className="form-input"
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="btn btn-primary" disabled={saving}>
              保存
            </button>
          </div>
        </form>

        <div className="path-box">
          <strong>本地用户 ID (UUID v4)：</strong>
          {profile?.localUserId ?? '-'}
        </div>

        <div
          style={{
            padding: 14,
            borderRadius: 12,
            border: '1px dashed var(--border-strong)',
            background: 'var(--bg-subtle)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
            <CloudOff size={16} color="var(--text-muted)" />
            <span>联网云同步（预留接口）</span>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            当前版本使用本地 SQLite（<code>LocalNoOpSyncProvider</code>）离线运行。所有记录均内置
            UUID、乐观锁版本号与软删除墓碑字段，后续接入远端同步服务时无需迁移本地数据。
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn" disabled>
              登录云账号（暂未开放）
            </button>
            <button type="button" className="btn" disabled>
              <RefreshCw size={14} />
              <span>立即同步</span>
            </button>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
