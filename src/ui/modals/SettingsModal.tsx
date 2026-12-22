import { useState } from 'react';
import { ArchiveRestore, FolderOpen, HardDriveDownload, RefreshCw, X } from 'lucide-react';
import appBrandIcon from '../../assets/icons/DevMemo_128x128.png';
import {
  APP_VERSION,
  formatTimestamp,
  type FontSizeScale,
  type ProjectOpenTabMode,
  type SortOrder,
  type ThemeMode,
  type UpdateCheckResult,
} from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';

export interface SettingsModalProps {
  onClose(): void;
}

const FONT_SIZE_OPTIONS: Array<{ value: FontSizeScale; label: string }> = [
  { value: 'small', label: '小' },
  { value: 'medium', label: '中' },
  { value: 'large', label: '大' },
];

const OPEN_TAB_OPTIONS: Array<{ value: ProjectOpenTabMode; label: string }> = [
  { value: 'always_todo', label: '始终待办' },
  { value: 'last_visited', label: '离开前的最后页面' },
];

export function SettingsModal({ onClose }: SettingsModalProps) {
  const { settings, updateSettings, storagePaths, exportAllData, importAllData, checkForUpdates } =
    useAppState();
  const [backupBusy, setBackupBusy] = useState<'export' | 'import' | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const result = await checkForUpdates();
      setUpdateResult(result);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleExportAll = async () => {
    if (backupBusy) return;
    setBackupBusy('export');
    try {
      await exportAllData();
    } finally {
      setBackupBusy(null);
    }
  };

  const handleImportAll = async () => {
    if (backupBusy) return;
    setBackupBusy('import');
    try {
      await importAllData();
    } finally {
      setBackupBusy(null);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="软件设置"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 className="modal-title">软件设置</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} />
          </button>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">外观</div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>界面外观主题</strong>
              <span>默认浅色模式，也可切换深色或跟随系统</span>
            </div>
            <select
              className="sort-select"
              style={{ width: 160, flex: '0 0 auto' }}
              value={settings.uiTheme}
              onChange={(e) => {
                void updateSettings({ uiTheme: e.target.value as ThemeMode });
              }}
            >
              <option value="light">浅色（Light）</option>
              <option value="dark">深色（Dark）</option>
              <option value="system">跟随系统（System）</option>
            </select>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>界面字体大小</strong>
              <span>缩放项目列表与待办/笔记正文区字号（默认「中」）</span>
            </div>
            <div className="segmented-control" role="radiogroup" aria-label="界面字体大小">
              {FONT_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={settings.uiFontSize === opt.value}
                  className={`segmented-btn${settings.uiFontSize === opt.value ? ' is-active' : ''}`}
                  onClick={() => {
                    void updateSettings({ uiFontSize: opt.value });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title">工作区行为</div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>点击项目默认打开</strong>
              <span>切换项目时固定进入待办，或恢复离开前的最后页面</span>
            </div>
            <div className="segmented-control" role="radiogroup" aria-label="点击项目默认打开">
              {OPEN_TAB_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={settings.projectOpenTabMode === opt.value}
                  className={`segmented-btn${settings.projectOpenTabMode === opt.value ? ' is-active' : ''}`}
                  onClick={() => {
                    void updateSettings({ projectOpenTabMode: opt.value });
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>未完成待办排序</strong>
              <span>控制分隔线上方一级未完成待办的时间顺序</span>
            </div>
            <select
              className="sort-select"
              style={{ width: 160, flex: '0 0 auto' }}
              value={settings.todoIncompleteSort}
              onChange={(e) => {
                void updateSettings({ todoIncompleteSort: e.target.value as SortOrder });
              }}
            >
              <option value="asc">正序（旧 → 新）</option>
              <option value="desc">倒序（新 → 旧）</option>
            </select>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>已完成待办排序</strong>
              <span>控制分隔线下方一级已完成待办的时间顺序</span>
            </div>
            <select
              className="sort-select"
              style={{ width: 160, flex: '0 0 auto' }}
              value={settings.todoCompletedSort}
              onChange={(e) => {
                void updateSettings({ todoCompletedSort: e.target.value as SortOrder });
              }}
            >
              <option value="desc">倒序（新 → 旧）</option>
              <option value="asc">正序（旧 → 新）</option>
            </select>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>子项全完成自动勾选父项</strong>
              <span>开启后，某父项下所有子项都完成时自动标记父项完成</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.todoAutoCompleteParent}
              className={`switch${settings.todoAutoCompleteParent ? ' is-on' : ''}`}
              onClick={() => {
                void updateSettings({
                  todoAutoCompleteParent: !settings.todoAutoCompleteParent,
                });
              }}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>笔记段落悬停高亮</strong>
              <span>开启后，鼠标悬停在笔记段落上时高亮显示当前段落背景</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.noteHoverHighlight}
              className={`switch${settings.noteHoverHighlight ? ' is-on' : ''}`}
              onClick={() => {
                void updateSettings({
                  noteHoverHighlight: !settings.noteHoverHighlight,
                });
              }}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <FolderOpen size={14} />
            <span>本地数据</span>
          </div>

          <div className="backup-actions-card">
            <div className="backup-actions-desc">
              全量迁移包（<code>.zip</code>）包含完整 SQLite 数据库与全部本地图片附件副本；导入还原前会自动生成防误操作备份快照。
            </div>
            <div className="backup-actions-row">
              <button
                type="button"
                className="btn"
                disabled={backupBusy !== null}
                onClick={() => void handleExportAll()}
              >
                <HardDriveDownload size={14} />
                <span>
                  {backupBusy === 'export' ? '正在打包导出...' : '全量打包导出（.zip）'}
                </span>
              </button>
              <button
                type="button"
                className="btn"
                disabled={backupBusy !== null}
                onClick={() => void handleImportAll()}
              >
                <ArchiveRestore size={14} />
                <span>
                  {backupBusy === 'import' ? '正在校验导入...' : '导入备份包（.zip）'}
                </span>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            <div className="path-box">
              <strong>数据库文件：</strong>
              {storagePaths?.dbPath ?? '加载中...'}
            </div>
            <div className="path-box">
              <strong>图片副本目录：</strong>
              {storagePaths?.attachmentsDir ?? '加载中...'}
            </div>
            {storagePaths?.usedFallback && (
              <div className="notice-box notice-box-info">
                <span>
                  说明：程序安装于受保护目录，数据库与图片附件已自动安全保存在当前系统用户数据目录中。
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="settings-section">
          <div className="settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <RefreshCw size={14} />
            <span>软件更新</span>
          </div>

          <div className="update-panel-card">
            <div className="update-panel-header">
              <div className="update-brand-info">
                <img src={appBrandIcon} alt="DevMemo" className="update-brand-icon" />
                <div className="update-brand-meta">
                  <div className="update-brand-name-row">
                    <strong>DevMemo · 开发备忘录</strong>
                    <span className="update-version-badge">{APP_VERSION}</span>
                  </div>
                  <span className="update-channel-note">
                    更新来源：GitHub 仓库（已预留）· 自下个版本起将支持自动检测并从 GitHub 下载更新。
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn"
                disabled={checkingUpdate}
                onClick={() => void handleCheckUpdate()}
                style={{ flexShrink: 0 }}
              >
                <RefreshCw size={14} className={checkingUpdate ? 'is-spinning' : undefined} />
                <span>{checkingUpdate ? '正在检查...' : '检查版本更新'}</span>
              </button>
            </div>

            {updateResult && (
              <div
                className={`update-result-bar${updateResult.status === 'error' ? ' is-error' : ''}`}
              >
                <span className="update-result-message">{updateResult.message}</span>
                <span className="update-result-time">
                  检查时间：{formatTimestamp(updateResult.checkedAt)}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
