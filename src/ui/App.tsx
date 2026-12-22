import { useState } from 'react';
import { AlertCircle, CheckCircle2, FolderPlus, Info, X } from 'lucide-react';
import { useAppState } from './context/AppStateContext';
import { MainLayout } from './layout/MainLayout';
import { CreateProjectModal } from './modals/CreateProjectModal';
import { ImageLightboxModal } from './modals/ImageLightboxModal';
import { ProfileModal } from './modals/ProfileModal';
import { SettingsModal } from './modals/SettingsModal';
import { Sidebar } from './sidebar/Sidebar';
import { NoteWorkspace } from './workspace/NoteWorkspace';
import { RecycleBinWorkspace, type RecycleBinFilter } from './workspace/RecycleBinWorkspace';
import { TodoWorkspace } from './workspace/TodoWorkspace';

export function App() {
  const {
    windowMode,
    isBooting,
    isRecycleBinMode,
    activeProject,
    activeWorkspaceTab,
    toasts,
    dismissToast,
  } = useAppState();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [recycleFilter, setRecycleFilter] = useState<RecycleBinFilter>({
    category: 'all',
    projectId: null,
  });

  const renderActiveWorkspace = () => {
    if (isBooting) {
      return (
        <div className="workspace-empty">
          <div>正在初始化本地数据库...</div>
        </div>
      );
    }
    if (!activeProject) {
      if (windowMode === 'detached') {
        return (
          <div className="workspace-empty">
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>
              目标项目不存在或已被删除
            </div>
            <div style={{ fontSize: 13 }}>可关闭此独立小窗或在主窗口切换其他项目。</div>
          </div>
        );
      }
      return (
        <div className="workspace-empty">
          <div className="workspace-empty-icon">
            <FolderPlus size={26} />
          </div>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
            欢迎使用 DevMemo（开发备忘录）
          </div>
          <div style={{ fontSize: 13.5, maxWidth: 380, lineHeight: 1.6 }}>
            在左侧创建一个项目开始记录：每个项目均同时包含「待办」（三级树 + 图片备注）与「笔记」（紧凑段落 + Markdown 预览）。
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowCreateModal(true)}
          >
            <FolderPlus size={15} />
            <span>新建第一个项目</span>
          </button>
        </div>
      );
    }
    return activeWorkspaceTab === 'todo' ? (
      <TodoWorkspace key={activeProject.id} project={activeProject} />
    ) : (
      <NoteWorkspace key={activeProject.id} project={activeProject} />
    );
  };

  const overlays = (
    <>
      <ImageLightboxModal />

      {toasts.length > 0 && (
        <div className="toast-container" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast-item is-${toast.type}`}>
              {toast.type === 'success' ? (
                <CheckCircle2
                  size={16}
                  color="var(--success)"
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
              ) : toast.type === 'error' ? (
                <AlertCircle
                  size={16}
                  color="var(--danger)"
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
              ) : (
                <Info
                  size={16}
                  color="var(--accent)"
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
              )}
              <span style={{ flex: 1 }}>{toast.message}</span>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => dismissToast(toast.id)}
                aria-label="关闭提示"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );

  if (windowMode === 'detached') {
    return (
      <>
        <div className="detached-shell">{renderActiveWorkspace()}</div>
        {overlays}
      </>
    );
  }

  const rightContent =
    isRecycleBinMode && !isBooting ? (
      <RecycleBinWorkspace filter={recycleFilter} />
    ) : (
      renderActiveWorkspace()
    );

  return (
    <>
      <MainLayout
        leftPane={
          <Sidebar
            onOpenCreateProject={() => setShowCreateModal(true)}
            onOpenSettings={() => setShowSettingsModal(true)}
            onOpenProfile={() => setShowProfileModal(true)}
            recycleFilter={recycleFilter}
            onChangeRecycleFilter={setRecycleFilter}
          />
        }
        rightPane={rightContent}
      />

      {showCreateModal && <CreateProjectModal onClose={() => setShowCreateModal(false)} />}
      {showSettingsModal && <SettingsModal onClose={() => setShowSettingsModal(false)} />}
      {showProfileModal && <ProfileModal onClose={() => setShowProfileModal(false)} />}
      {overlays}
    </>
  );
}
