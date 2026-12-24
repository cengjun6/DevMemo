import { useState } from 'react';
import {
  ArchiveRestore,
  Bug,
  Download,
  ExternalLink,
  FileDown,
  FolderOpen,
  FolderSearch,
  HardDriveDownload,
  RefreshCw,
  Rocket,
  X,
} from 'lucide-react';
import appBrandIcon from '../../assets/icons/DevMemo_128x128.png';
import {
  APP_VERSION,
  formatFileSize,
  formatTimestamp,
  type FontSizeScale,
  type ProjectOpenTabMode,
  type SortOrder,
  type ThemeMode,
} from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';

export interface SettingsModalProps {
  onClose(): void;
}

const GITHUB_REPO_URL = 'https://github.com/cengjun6/DevMemo';
const GITHUB_RELEASES_URL = 'https://github.com/cengjun6/DevMemo/releases';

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
  const {
    settings,
    updateSettings,
    storagePaths,
    exportAllData,
    importAllData,
    latestUpdate,
    updateDownloadProgress,
    downloadedUpdate,
    checkForUpdates,
    downloadUpdate,
    cancelUpdateDownload,
    installDownloadedUpdate,
    openExternalUrl,
    logCollectionState,
    startLogCollection,
    stopLogCollection,
    openDiagnosticIssue,
    revealDiagnosticLog,
    exportDiagnosticLog,
  } = useAppState();

  const [backupBusy, setBackupBusy] = useState<'export' | 'import' | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [logBusy, setLogBusy] = useState(false);

  const isDownloading =
    downloadingUpdate || updateDownloadProgress?.status === 'downloading';

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      await checkForUpdates({ silent: false });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!latestUpdate?.downloadUrl || isDownloading) return;
    setDownloadingUpdate(true);
    try {
      await downloadUpdate(
        latestUpdate.downloadUrl,
        latestUpdate.assetName ?? `DevMemo-${latestUpdate.latestVersion ?? 'latest'}-setup.exe`,
      );
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleToggleLogCollection = async () => {
    if (logBusy) return;
    setLogBusy(true);
    try {
      if (logCollectionState.enabled) {
        await stopLogCollection();
      } else {
        await startLogCollection();
      }
    } finally {
      setLogBusy(false);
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

  const lastReport = logCollectionState.lastReport;
  const downloadPct =
    updateDownloadProgress?.percent !== null && updateDownloadProgress?.percent !== undefined
      ? Math.round(updateDownloadProgress.percent)
      : null;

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
          <div className="settings-section-title">项目与待办行为</div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>打开项目时默认页面</strong>
              <span>点击左侧项目切换时，默认进入待办页还是恢复离开前的最后页面</span>
            </div>
            <div className="segmented-control" role="radiogroup" aria-label="打开项目时默认页面">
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
              <span>同一层级内未完成事项按创建时间排序</span>
            </div>
            <select
              className="sort-select"
              style={{ width: 160, flex: '0 0 auto' }}
              value={settings.todoIncompleteSort}
              onChange={(e) => {
                void updateSettings({ todoIncompleteSort: e.target.value as SortOrder });
              }}
            >
              <option value="asc">正序（早创建的在前）</option>
              <option value="desc">倒序（新创建的在前）</option>
            </select>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>已完成待办排序</strong>
              <span>同一层级内已完成事项按完成时间排序</span>
            </div>
            <select
              className="sort-select"
              style={{ width: 160, flex: '0 0 auto' }}
              value={settings.todoCompletedSort}
              onChange={(e) => {
                void updateSettings({ todoCompletedSort: e.target.value as SortOrder });
              }}
            >
              <option value="desc">倒序（刚完成的在前）</option>
              <option value="asc">正序（早完成的在前）</option>
            </select>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>子项全部完成时自动完成父项</strong>
              <span>默认关闭。开启后，最后一条子待办勾选完成时自动向上勾选父项</span>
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
        </div>

        <div className="settings-section">
          <div className="settings-section-title">笔记行为</div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>悬停段落高亮</strong>
              <span>默认开启。鼠标移至某个笔记段落时显示淡蓝背景高亮以便定位</span>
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

        {/* 1-1: GitHub Releases Auto Update */}
        <div className="settings-section">
          <div className="settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <RefreshCw size={14} />
            <span>软件更新</span>
          </div>

          <div className="setting-row" style={{ marginBottom: 8 }}>
            <div className="setting-label">
              <strong>启动时自动检测更新</strong>
              <span>默认开启。启动 2.5 秒后静默检查 GitHub Releases 是否有新版本</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.autoCheckUpdates}
              className={`switch${settings.autoCheckUpdates ? ' is-on' : ''}`}
              onClick={() => {
                void updateSettings({
                  autoCheckUpdates: !settings.autoCheckUpdates,
                });
              }}
            >
              <span className="switch-thumb" />
            </button>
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
                    更新来源：
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => void openExternalUrl(GITHUB_REPO_URL)}
                    >
                      github.com/cengjun6/DevMemo
                    </button>
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn"
                disabled={checkingUpdate || isDownloading}
                onClick={() => void handleCheckUpdate()}
                style={{ flexShrink: 0 }}
              >
                <RefreshCw size={14} className={checkingUpdate ? 'is-spinning' : undefined} />
                <span>{checkingUpdate ? '正在检查...' : '检查版本更新'}</span>
              </button>
            </div>

            {latestUpdate && (
              <div
                className={`update-result-bar${latestUpdate.status === 'error' ? ' is-error' : latestUpdate.status === 'available' ? ' is-available' : ''}`}
              >
                <span className="update-result-message">{latestUpdate.message}</span>
                <span className="update-result-time">
                  检查时间：{formatTimestamp(latestUpdate.checkedAt)}
                </span>
              </div>
            )}

            {latestUpdate?.status === 'available' && (
              <div className="update-available-box">
                {latestUpdate.releaseNotes && (
                  <pre className="update-release-notes">{latestUpdate.releaseNotes}</pre>
                )}

                {isDownloading && updateDownloadProgress && (
                  <div className="update-progress-wrap">
                    <div className="update-progress-meta">
                      <span>
                        正在下载：{formatFileSize(updateDownloadProgress.downloadedBytes)}
                        {updateDownloadProgress.totalBytes
                          ? ` / ${formatFileSize(updateDownloadProgress.totalBytes)}`
                          : ''}
                      </span>
                      {downloadPct !== null && <span>{downloadPct}%</span>}
                    </div>
                    <div className="update-progress-track">
                      <div
                        className="update-progress-fill"
                        style={{ width: `${downloadPct ?? 35}%` }}
                      />
                    </div>
                  </div>
                )}

                <div className="update-actions-row">
                  {downloadedUpdate?.filePath && !downloadedUpdate.canceled ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-compact"
                      onClick={() => void installDownloadedUpdate(downloadedUpdate.filePath!)}
                    >
                      <Rocket size={13} />
                      <span>立即安装（自动退出并无损升级）</span>
                    </button>
                  ) : isDownloading ? (
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => void cancelUpdateDownload()}
                    >
                      <X size={13} />
                      <span>取消下载</span>
                    </button>
                  ) : latestUpdate.downloadUrl ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-compact"
                      onClick={() => void handleDownloadUpdate()}
                    >
                      <Download size={13} />
                      <span>
                        下载安装包
                        {latestUpdate.assetSize ? `（${formatFileSize(latestUpdate.assetSize)}）` : ''}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    className="btn btn-compact"
                    onClick={() =>
                      void openExternalUrl(latestUpdate.releaseUrl ?? GITHUB_RELEASES_URL)
                    }
                  >
                    <ExternalLink size={13} />
                    <span>前往 Release 页面</span>
                  </button>
                </div>
              </div>
            )}

            {latestUpdate?.status === 'error' && (
              <div className="update-actions-row" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() =>
                    void openExternalUrl(latestUpdate.releaseUrl ?? GITHUB_RELEASES_URL)
                  }
                >
                  <ExternalLink size={13} />
                  <span>手动前往 Release 页面</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 1-2: Diagnostic Log Collection (directly below Auto Check Updates / Software Update) */}
        <div className="settings-section">
          <div className="settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Bug size={14} />
            <span>日志收集模式</span>
          </div>

          <div className="setting-row">
            <div className="setting-label">
              <strong>
                日志收集模式
                {logCollectionState.enabled && (
                  <span className="diag-active-pill">
                    <span className="diag-active-dot" />
                    采集中 · {logCollectionState.entryCount} 条
                  </span>
                )}
              </strong>
              <span>
                开启后记录前后端脱敏运行日志（不含待办/笔记正文与用户名）；复现问题后关闭，可跳转 GitHub Issue 或导出独立日志文件
              </span>
            </div>
            <button
              type="button"
              role="switch"
              disabled={logBusy}
              aria-checked={logCollectionState.enabled}
              aria-label="切换日志收集模式"
              className={`switch${logCollectionState.enabled ? ' is-on' : ''}`}
              onClick={() => void handleToggleLogCollection()}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          {!logCollectionState.enabled && lastReport && (
            <div className="diag-report-card">
              <div className="diag-report-meta">
                <strong>最近一次诊断报告：{lastReport.fileName}</strong>
                <span>
                  {formatTimestamp(lastReport.startedAt)} ~ {formatTimestamp(lastReport.endedAt)} · 共{' '}
                  {lastReport.entryCount} 条
                </span>
              </div>
              <pre className="diag-report-preview">{lastReport.summaryPreview}</pre>
              <div className="diag-report-path">
                <span>保存位置：{lastReport.filePath}</span>
              </div>
              <div className="diag-actions-row">
                <button
                  type="button"
                  className="btn btn-primary btn-compact"
                  onClick={() => void openDiagnosticIssue(lastReport.issueUrl)}
                >
                  <ExternalLink size={13} />
                  <span>跳转 GitHub Issue 反馈</span>
                </button>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => void exportDiagnosticLog(lastReport.filePath)}
                >
                  <FileDown size={13} />
                  <span>导出独立日志文件</span>
                </button>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => void revealDiagnosticLog(lastReport.filePath)}
                >
                  <FolderSearch size={13} />
                  <span>定位日志文件</span>
                </button>
              </div>
              <div className="diag-hint">
                提示：点击「跳转 GitHub Issue 反馈」将自动预填摘要，您可将完整 <code>.log</code> 文件直接拖入 Issue 编辑框上传；也可点击「导出独立日志文件」通过邮件反馈。
              </div>
            </div>
          )}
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
