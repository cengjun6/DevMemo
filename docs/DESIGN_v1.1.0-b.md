# DevMemo `version_1.1.0-b`（正式版）设计文档

> **目标版本**：`version_1.1.0-b`（正式版，基线 `version_1.1.0-a`，`CURRENT_DB_SCHEMA_VERSION = 2`）  
> **GitHub 仓库**：`https://github.com/cengjun6/DevMemo`  
> **适用范围**：本会话确认的 6 组共 14 项变更（新增功能、功能优化与缺陷修复）

---

## 1. 目标与非目标

### 1.1 目标
1. **开放自动更新（1-1）**：基于 GitHub Releases API（`cengjun6/DevMemo`）实现启动静默检测、设置页手动检测、发布说明展示、应用内带进度流式下载 NSIS 安装包并启动无损升级。
2. **日志收集模式（1-2）**：在设置页「自动检测更新」正下方新增「日志收集模式」开关；开启至关闭期间采集前后端脱敏运行日志并落盘，关闭后提供两条反馈途径——**途径 1：自动跳转预填 GitHub Issue 页面**、**途径 2：导出独立 `.log` 文件供邮件反馈**。
3. **卸载程序安全优化（2-1）**：卸载时正向询问用户「是否保留内容备份」，严格按白名单仅删除 DevMemo 软件文件，绝不粗暴递归删除安装目录，确保用户误放入安装目录的其他无关文件 100% 留存。
4. **项目列表拖拽与置顶排序优化（2-2）**：卡片长按防误触延迟调整为 `300ms`；非置顶项目标题前新增 `{拖拽标识}`，按住即刻拖拽；置顶后 `{拖拽标识}` 转为 `{置顶标识}` 且禁止拖拽，置顶项目恒定按添加置顶先后顺序（`pinned_at ASC`，先置顶靠前）排序。
5. **待办图片附件体积治理（2-3）**：修复剪贴板粘贴/保存图片后体积比原图更大的问题，优先保留原始文件/预压缩流，DIB 兜底采用去透明通道 + 高压缩编码并施加以原字节为上限的体积守卫。
6. **待办图片附件回收站二次确认（2-4）**：删除待办图片附件直接软删进入回收站，在回收站新增「已删除的图片」分类与缩略图预览，支持恢复及二次确认彻底删除（同步清理物理文件）。
7. **桌面快捷方式图标即时刷新（3-1）**：安装与创建/更新桌面快捷方式时显式绑定图标源并触发 Windows Shell 图标缓存刷新（`SHChangeNotify` + `ie4uinit.exe -show`），无需重启电脑即可生效最新图标。
8. **笔记工作区复制按钮与 6 项核心缺陷根治（3-2~3-5、4-1、5-1、6-1）**：
   - 在归档按钮左侧新增单条笔记复制按钮，收紧三按钮间距不挤压正文现有宽度；
   - 根治独立窗口与多条未展开笔记导致的下半部分抖动与 60Hz 叠影重叠（BUG1–BUG3）；
   - 根治超长输入视口跳回顶部（BUG4）；
   - 根治正文中间编辑时光标跳至段落末尾（BUG5）；
   - 根治收起段落展开后最后一行不可见（BUG6）。

### 1.2 非目标
- 不变更数据库 Schema 版本（保持 `CURRENT_DB_SCHEMA_VERSION = 2`，`todo_attachments.deleted_at` 与 `app_settings` 键值表已原生支持全部新需求，确保 `1.1.0-a` / `1.0.0-a` 零迁移无损升级）。
- 不引入需要私密签名密钥或外部中转服务器的更新/反馈基础设施（不引入 `tauri-plugin-updater` 与硬编码 GitHub Token）。
- 不重构无关模块，不擅自提交或 `git push`。

---

## 2. 版本标识同步清单

| 配置项 | 目标取值 | 涉及文件 |
| --- | --- | --- |
| `APP_VERSION` | `"version_1.1.0-b"` | `dev-memo/src-tauri/src/core/models.rs`、`dev-memo/src/domain/models/types.ts`、`dev-memo/src-tauri/installer/hooks.nsh`（`DEVMEMO_CURRENT_APP_VERSION`） |
| SemVer | `"1.1.0-b"` | `dev-memo/package.json`、`dev-memo/src-tauri/Cargo.toml`、`dev-memo/src-tauri/tauri.conf.json` |
| `APP_WINDOW_TITLE` | `"DevMemo · 开发备忘录 version_1.1.0-b"` | `dev-memo/src-tauri/src/core/models.rs`、`dev-memo/src/domain/models/types.ts`、`dev-memo/src-tauri/tauri.conf.json`、`dev-memo/index.html` |
| 侧栏版本胶囊 | `"v1.1.0-b"` | `Sidebar.tsx` 自动派生 |

---

## 3. 分模块方案与数据流

### 3.1 自动更新（需求 1-1）
- **数据流**：
  1. `AppSettings` 新增 `auto_check_updates: bool`（设置键 `update.auto_check`，默认 `true`），经 `sqlite.rs` 读写与跨窗广播同步。
  2. 新增 `dev-memo/src-tauri/src/platform/updater.rs`（采用已内置的 `windows-0.58` 原生 `Win32_Networking_WinHttp` 实现——零新增外部 crate、同样直通 Windows SChannel 系统 TLS 与自动代理，安装包体积仅 4.06 MiB）：
     - 固定仓库常量 `GITHUB_REPO_OWNER = "cengjun6"`、`GITHUB_REPO_NAME = "DevMemo"`、`GITHUB_REPO_URL = "https://github.com/cengjun6/DevMemo"`。
     - `check_for_updates()` 异步请求 `https://api.github.com/repos/cengjun6/DevMemo/releases?per_page=15`（Header：`User-Agent: DevMemo/{APP_VERSION}`、`Accept: application/vnd.github+json`，超时 15s）。
     - 过滤 `draft == true`，对每个 release 的 `tag_name`（回退 `name`）用 `core::version::parse_app_version()` 解析并按 `compare_app_version()` 选取最高版本。
     - 若无已发布版本或最高版本 `<= APP_VERSION`，返回 `UpdateCheckStatus::UpToDate`；若 `> APP_VERSION`，筛选 Windows x64 安装包资产（优先 `*setup*.exe`，次选任意 `.exe`），填充 `UpdateCheckResult`（新增可选字段 `release_url`, `release_notes`, `asset_name`, `asset_size`）并返回 `UpdateCheckStatus::Available`；网络/限流失败返回 `UpdateCheckStatus::Error` 及可读中文提示。
     - `download_update(download_url, asset_name)`：校验下载 URL 为 `https://` 且属于 GitHub 域名（`github.com` / `*.githubusercontent.com` / `*.github.com`），落盘至 `%TEMP%\DevMemo-Updates\<safe_asset_name>.part`，支持 `AtomicBool` 取消标志（存于 `AppState`），流式写入并节流发送 `update:downloadProgress` 事件（`downloadedBytes`, `totalBytes`, `percent`, `status`）；完成后校验非空且文件头为 `MZ`（`[0x4D, 0x5A]`），重命名为正式 `.exe` 并返回路径。
     - `cancel_update_download()`：置位取消标志并清理 `.part` 临时文件。
     - `install_downloaded_update(installer_path)`：校验路径位于 `%TEMP%\DevMemo-Updates\` 且为 `.exe` 含 `MZ` 头；启动安装包进程（`Command::new(&path)`），调用 `state.checkpoint_and_close_store()` 完成 SQLite WAL 落盘并执行 `app.exit(0)`，交由 NSIS 向导完成无损覆盖升级。
     - `open_external_url(url)`：仅放行 `https://` / `http://` 且无换行/空字符的 URL，Windows 下调用 Win32 `ShellExecuteW` 直接拉起默认浏览器（绝不经过 `cmd /C start`，避免 URL 中 `&` 被 shell 截断）。
  3. 前端 `AppStateContext`：主窗口启动完成 2.5s 后若 `settings.autoCheckUpdates === true`，静默检查一次；仅发现新版本时缓存 `latestUpdate` 并弹出轻提示（无新版本或网络错误不打扰用户）。`SettingsModal` 在「软件更新」区提供「启动时自动检测更新」开关、当前版本与仓库链接、手动检查按钮、发现新版后的更新日志摘要、下载进度条/取消按钮、安装按钮与「前往 Release 页面」链接。

### 3.2 日志收集模式（需求 1-2）
- **UI 位置**：在 `SettingsModal.tsx` 中紧邻「自动检测更新 / 软件更新」区块正下方新增「日志收集模式」区块（`Diagnostic Log Collection`）。
- **后端模块 `dev-memo/src-tauri/src/platform/diagnostics.rs` & `commands/diagnostics.rs`**：
  - 在 `AppState` 中持有 `Arc<Mutex<DiagnosticLogger>>`：
    - 状态结构 `LogCollectionState`：`enabled: bool`, `started_at: Option<i64>`, `entry_count: i32`, `last_report: Option<DiagnosticLogReport>`。
    - `DiagnosticLogReport`：`session_id`, `started_at`, `ended_at`, `entry_count`, `file_path`, `file_name`, `summary_preview`, `issue_url`。
    - 脱敏规则：不记录用户待办/笔记正文内容；对路径中的 `C:\Users\<name>` 统一替换为 `C:\Users\<USER>`；单次采集上限 5000 条（超限时保留头部环境信息与最新条目并注明截断计数）。
  - **采集周期**：
    1. `start_log_collection()`：重置缓冲，记录环境头（`APP_VERSION`、OS/Arch、Schema 版本、存储模式 `portable/fallback`、当前设置摘要），置 `enabled = true`，广播 `diagnostics:stateChanged` 至 `main` 与 `detached` 双窗口。
    2. 开启期间：
       - 后端核心命令（项目/待办/笔记/附件/回收站/备份/更新/独立窗）记录命令名、耗时与错误摘要；
       - 前端（`main` 与 `detached` 均挂载全局采集器，仅 `enabled === true` 时激活）捕获 `window.onerror`、`unhandledrejection`、`console.error`、`console.warn` 及关键 UI 状态变更，经 250ms 批量队列调用 `append_frontend_log(entries)` 上报后端。
       - 侧栏底部或设置入口在采集态展示轻量化「日志采集中」状态点提示，提醒用户复现后关闭。
    3. `stop_log_collection()`：冻结 `started_at..ended_at` 日志，写入 `<data_dir_parent>/logs/devmemo-diagnostic-YYYYMMDD-HHMMSS.log`（不可写则回退 `%TEMP%\DevMemo-Logs\`），生成 `DiagnosticLogReport` 并构造 GitHub Issue 预填 URL：
       - `https://github.com/cengjun6/DevMemo/issues/new?title=<urlencoded>&body=<urlencoded>`
       - `body` 预填版本号、采集时段、条目数、关键 WARN/ERROR 摘要（控制总 URL 长度 ≤ 5500 字符防止浏览器截断），并附复现步骤模板与「可将本地完整 `.log` 文件直接拖入此文本框上传」提示。
  - **双反馈途径**（关闭日志收集后立即呈现）：
    - **途径 1（自动跳转 Issue 页面）**：按钮「跳转 GitHub Issue 反馈」→ 调用 `open_diagnostic_issue()` 直接通过 `ShellExecuteW` 打开预填好的 `cengjun6/DevMemo/issues/new` 页面，并辅以提示告知完整 `.log` 保存路径（附带「定位日志文件」快捷按钮调用 `explorer.exe /select,<path>` 方便拖拽附件）。
    - **途径 2（导出独立文件供邮件反馈）**：按钮「导出独立日志文件」→ 调用 `export_diagnostic_log()` 弹出原生保存对话框（默认 `DevMemo-diagnostic-YYYYMMDD-HHMMSS.log`），复制生成完整独立 `.log` 文件供用户发送邮件。

### 3.3 NSIS 卸载优化与快捷方式图标即时刷新（需求 2-1 & 3-1）
- 修改 `dev-memo/src-tauri/installer/hooks.nsh`（严格遵守 Tauri 2 Hook 规范，不定义 `.onInit`/`un.onInit` 冲突函数）：
  1. **图标缓存即时刷新（需求 3-1）**：
     - 新增宏 `DM_RefreshShellIcons`：依次调用 Win32 `shell32::SHChangeNotify` 发出 `SHCNE_UPDATEITEM`（对 `$INSTDIR\${MAINBINARYNAME}.exe`、`$DESKTOP\${PRODUCTNAME}.lnk`、`$SMPROGRAMS\${PRODUCTNAME}.lnk`）、`SHCNE_UPDATEDIR`（对 `$DESKTOP`）、`SHCNE_ASSOCCHANGED`（`0x08000000, 0x0000`），并静默执行 `ie4uinit.exe -show`。
     - 新增 `!macro NSIS_HOOK_PREFINISHPAGE`（在 `installer.nsi` 中于 `${PRODUCTNAME}`/`${MAINBINARYNAME}`/`shortcuts.nsh` 之后展开）：定义 `Function DM_CreateDesktopShortcutAndRefresh` 并重定义 `MUI_FINISHPAGE_SHOWREADME_FUNCTION` 指向该函数；执行时先删除旧 `$DESKTOP\${PRODUCTNAME}.lnk`，再以显式图标参数 `CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0` 创建快捷方式、写入 `AppUserModelId`，并立即调用 `DM_RefreshShellIcons`。
     - 在 `NSIS_HOOK_POSTINSTALL` 中：若 `$DESKTOP\${PRODUCTNAME}.lnk` 已存在（如静默安装、覆盖升级），同样先删旧再以显式图标重建并调用 `DM_RefreshShellIcons`；同步刷新开始菜单快捷方式图标。
  2. **卸载程序精准白名单与内容备份询问（需求 2-1）**：
     - `NSIS_HOOK_PREUNINSTALL`（非 `/UPDATE` 时）：仅精准删除软件自身文件 `devmemo-version.json`、`.webview2`、`logs\devmemo-diagnostic-*.log` 及非递归 `RMDir "$INSTDIR\logs"`，清理 `HKCU\Software\DevMemo` 注册表项；**严禁 `RMDir /r "$INSTDIR"`**。
     - `NSIS_HOOK_POSTUNINSTALL`（非 `/UPDATE` 时）：
       - 探测 `$INSTDIR\data` 与 `%APPDATA%\DevMemo\data` 是否存在业务数据；
       - 交互态使用正向文案询问，默认选项为「是（保留）」(`MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON1`)：明确告知「是否保留 DevMemo 的本地内容备份（项目、待办、笔记与图片附件）？选『是』（默认）保留备份且不影响安装目录中的其他无关文件；选『否』将经二次确认仅删除 DevMemo 的 data 目录，绝不触碰您存放的其他无关文件」；
       - 仅当用户选「否」且通过二次警示确认（`MB_DEFBUTTON2`）或静默模式显式传入 `/PURGE_DATA` 时，仅删除 `data` 目录（`$INSTDIR\data` / `%APPDATA%\DevMemo\data`）；
       - 最后执行**非递归** `RMDir "$INSTDIR"`（若目录中留有 `data\` 或用户误放的任何其他无关文件/子目录，`$INSTDIR` 与所有无关文件 100% 完整保留）并调用 `DM_RefreshShellIcons`。

### 3.4 项目列表滚动区拖拽与置顶排序优化（需求 2-2）
- **后端排序 (`dev-memo/src-tauri/src/core/project_sort.rs` & `storage/sqlite.rs`)**：
  - `compare_projects()`：
    1. 置顶项目恒定排在非置顶项目上方；
    2. 当双方均为置顶项目（`a.is_pinned && b.is_pinned`）时，**无论当前 `sort_by`/`sort_order` 为何值**，一律按 `pinned_at ASC` 排序（先置顶的排在最上面，空值排后，同时间戳按 `created_at ASC`, `id ASC` 稳定兜底）；
    3. 非置顶项目维持现有 `Manual` / `Title` / `UpdatedAt` / `CreatedAt` 排序规则。
  - `sqlite.rs::update_project()`：由未置顶变为置顶时，计算 `next_pinned_at = now.max(max_existing_pinned_at + 1)`，保证多次连续置顶时间戳严格单调递增；取消置顶时清零 `pinned_at = NULL`。
  - `sqlite.rs::reorder_projects()`：仅对 `is_pinned = 0` 的非置顶项目更新 `manual_order`，置顶项目保持原置顶顺序不受拖拽接口影响。
- **前端交互 (`dev-memo/src/ui/sidebar/Sidebar.tsx` & `app.css`)**：
  - `LONG_PRESS_DELAY_MS` 由 `100` 调整为 `300`（0.3s 防误触）。
  - 项目标题前设立统一尺寸槽位 `.project-leading-icon`（`width: 15px; height: 15px; flex-shrink: 0`）：
    - **非置顶项目**：展示 `<GripVertical size={13} />`（`{拖拽标识}`，`.project-drag-handle`，`cursor: grab`），左键 `onPointerDown` 阻止冒泡并**立即触发** `startDragSession(project, e.clientY)`（无需等待 0.3s）；卡片其余区域仍支持按住 `300ms` 触发拖拽（移动超过 6px 即判定为滚动并取消）。
    - **置顶项目**：`{拖拽标识}` 切换为 `<Pin size={13} />`（`{置顶标识}`），禁用卡片长按拖拽与 `startDragSession`（`if (project.isPinned) return;`），且拖拽 ghost 与兄弟位移仅在非置顶组内生效。

### 3.5 待办图片附件体积治理（需求 2-3）
- **根因**：`clipboard_win.rs` 原逻辑优先读取 `CF_DIBV5`/`CF_DIB` 原始未压缩位图并以默认参数重编码为 PNG，导致复制的 JPG/WebP/压缩 PNG 体积暴涨 3~20 倍；同时前端 WebView2 粘贴事件可能返回 Chromium 从 `CF_DIB` 合成的膨胀 `image.png`。
- **修复方案**：
  1. `dev-memo/src-tauri/src/platform/clipboard_win.rs`：
     - 调整 `read_clipboard_image()` 优先级为：
       1. **原始文件优先**：`CF_HDROP` → `FileNameW` → `HTML Format (<img src="file:///...">)`，直接读取原图原始字节（保留原格式与原体积，完整支持 GIF 动图）；
       2. **预压缩剪贴板格式次之**：检测已注册剪贴板格式 `"PNG"`、`"image/png"`、`"JFIF"`、`"image/jpeg"`、`"GIF"`、`"image/webp"`，校验对应魔数后直接使用原始压缩流；
       3. **原始 DIB 兜底**：仅在无文件且无预压缩流时解码 `CF_DIBV5`/`CF_DIB`，通过 `encode_optimized_image(&img)` 处理——若所有像素完全不透明（`alpha == 255`）先转为 `RGB8` 去除冗余 Alpha 通道，使用 `image::codecs::png::PngEncoder::new_with_quality(..., CompressionType::Best, FilterType::Adaptive)` 编码；若图像完全不透明、无损高压缩 PNG 仍超过 `384 KiB` 且高质量 JPEG（`quality = 88`）体积不足 PNG 的 `50%`（典型照片类剪贴板位图），改存 JPEG 以避免数 MB 体积膨胀。
     - `copy_image_to_clipboard()`：若源文件本身为 `.png`，直接将原文件字节写入 `"PNG"` 剪贴板格式，避免重复解码再膨胀。
  2. `dev-memo/src-tauri/src/storage/attachments.rs`：
     - 新增 `optimize_clipboard_png_if_smaller(file_name, mime_type, data)` 辅助函数并在 `save_from_buffer()` 中调用：仅针对来自剪贴板的通用 PNG（如 `image.png` / `clipboard-*.png` 且 `> 128 KiB`）尝试去全不透明 Alpha + `Best/Adaptive` 无损重压，**严格只在产出更小时才替换**，数学保证 `saved_size <= input_size`。
  3. `dev-memo/src/ui/workspace/TodoWorkspace.tsx`：
     - `extractPastedImages()`：当 `clipboardData` 仅含单个合成 PNG（`image/png` 且文件名为空或 `image.png`）或 HTML 含 `file://` 图片时，先调用原生 `platform.attachments.readClipboardImage()`；若原生返回了原文件（非合成名/非 PNG）或字节更小的图片则优先采用原生结果，否则回退浏览器 `File` 字节。
  4. `app.css`：为 `.lightbox-stage img` 显式补充 `width: auto; height: auto; object-fit: contain;`，确保预览绝不拉伸变形。

### 3.6 回收站优化：待办图片附件进回收站二次确认（需求 2-4）
- **数据模型与 SQLite（不升 Schema 版本，复用 `todo_attachments.deleted_at`）**：
  - `core/models.rs` 新增 `DeletedAttachmentEntry { attachment: TodoAttachment, project_title: String, todo_content: String, todo_deleted: bool, deleted_at: i64 }`，并在 `RecycleBinSnapshot` 新增 `attachments: Vec<DeletedAttachmentEntry>`。
  - `storage/sqlite.rs`：
    - `list_recycle_bin()` 增加 `attachments` 查询：`WHERE a.deleted_at IS NOT NULL AND p.deleted_at IS NULL AND (t.deleted_at IS NULL OR a.deleted_at <> t.deleted_at)`（仅展示单独删除的图片附件；随待办同批次删除的附件仍归属该待办卡片计数并随待办一体恢复/清除，避免重复展示）。
    - 新增 `restore_attachment(&mut self, id: &str) -> Result<TodoAttachment, AppError>`：校验所属项目与所属待办均未删除（若待办已删返回提示「所属待办已被删除，请先恢复对应待办」），清除 `deleted_at = NULL` 并更新项目 `updated_at`。
    - 新增 `purge_attachment(&mut self, id: &str) -> Result<Option<String>, AppError>`：物理删除 `todo_attachments` 软删记录，若无其他记录引用相同 `relative_path` 则返回路径交由命令层删除物理文件。
  - `commands/attachments.rs`：`delete_attachment` 在软删时同步广播 `DataChangedScope::RecycleBin`。
  - `commands/recycle_bin.rs` & `lib.rs`：新增 `restore_attachment`、`purge_attachment` 并注册至 Specta Builder 重新导出 `bindings.ts`。
- **前端联动**：
  - `TodoWorkspace.tsx` 与 `ImageLightboxModal.tsx`：删除图片附件时移除 `window.confirm` 弹窗，直接软删进回收站，在 `AppStateContext::deleteAttachment` 中同步调用 `refreshRecycleBin()` 并提示「已将图片附件移入回收站」。
  - `AppStateContext.tsx`：`recycleBinCount` 计入 `recycleBin.attachments.length`，暴露 `restoreAttachment` 与 `purgeAttachment`。
  - `Sidebar.tsx`：回收站导航新增「已删除的图片」（`category = 'attachments'`），按项目筛选统计同步计入已删除图片。
  - `RecycleBinWorkspace.tsx`：新增「已删除的图片附件（现有项目）」分组卡片，展示图片缩略图（可点击放大预览）、文件名、体积、所属项目与待办摘录、删除时间，提供「恢复」与触发 `ConfirmDialog` 二次确认的「彻底删除」按钮；清空回收站二次确认文案同步列出图片附件数量。

### 3.7 笔记工作区复制按钮与 BUG1–BUG6 综合根治（需求 3-2~3-5、4-1、5-1、6-1）
1. **BUG1 / BUG2 / BUG3（独立窗与多条未展开笔记下半部分抖动 + 60Hz 叠影重叠）**：
   - **已定位双重反馈环根因**：
     - (a) `.note-paragraph-row` 原使用 `grid-template-columns: minmax(0, 1fr) auto`，收起态右列仅渲染 `[展开]`（`148px`），展开态渲染 `[归档][删除][时间戳]`（`~184px`），36px 宽差导致处于 2/3 行边界的段落出现「宽→不溢出→展开→变窄→溢出→收起→变宽」的 60Hz 无限翻转，将其下方全部段落以 60Hz 推拉抖动（手机长曝光拍成叠影，单帧截图正常）；
     - (b) `.workspace-scroll.is-note-scroll` 使用 `overflow-y: auto` 未保留滚动槽，总高跨视口阈值时 7px 滚动条显隐触发二次水平重排；
     - (c) `ResizeObserver` 监听 `bodyEl` 全量盒尺寸变化并在回调中调用 `autoResizeNoteTextarea`，高度变动反触发新一轮观测。
   - **根治方案**：
     - 在 `theme.css` 定义分字号固定尾列宽 `--note-tail-width`（small: `172px`, medium: `182px`, large: `200px`），`.note-paragraph-row` 使用固定尾列宽 `grid-template-columns: minmax(0, 1fr) var(--note-tail-width)`（已归档行 `.is-archived` 无论收起或展开均固定为 `calc(var(--note-tail-width) + 46px)`），保证收起/展开切换时正文列宽 0px 变化；
     - `.workspace-scroll.is-note-scroll` 增加 `scrollbar-gutter: stable;`，消除 7px 滚动条显隐重排；
     - `NoteParagraphRow` 的 `ResizeObserver` 仅在宽度变化 `Math.abs(nextWidth - lastWidthRef.current) >= 1` 时触发测量与自增高，完全忽略高度变化；
     - `NoteWorkspace` 在非搜索态直接通过 `useMemo` 从 `activeParagraphs` 与 `effectiveShowArchived` 同步计算 `visibleParagraphs`，消除每次输入保存后的异步 IPC 刷新抖动。
2. **需求 4-1（单条笔记复制按钮，位于归档左侧，间距收紧不挤压正文宽）**：
   - 展开态尾列顺序为 `[复制] [归档] [删除] [时间戳]`，三按钮置于 `.note-action-group`（`gap: 2px`，单按钮 `20×20px`），尾列 `gap: 4px`，行 `gap: 10px`（原 `14px`），总占用宽 `<=` 原有 `194px`，零挤压正文宽度；收起态悬停同样在 `[展开]` 左侧提供 `[复制]` 按钮。
   - 点击复制当前段落 `draft`（兼容 `navigator.clipboard.writeText` 与 `execCommand('copy')` 兜底），成功切 `<Check size={13} />` 持续 1.5s 并轻提示「已复制笔记内容」；空段落提示「当前段落内容为空」。
3. **BUG4（超长内容输入跳回顶部）**：
   - 重写 `autoResizeNoteTextarea(el, minLineHeight, options?: { keepCaretVisible?: boolean })`：
     - 同步测高前记录最近 `.workspace-scroll` 容器的 `scrollTop`；
     - 设 `el.style.height = '0px'` 读取完整 `scrollHeight`，应用新高度后**立即同步恢复 `scrollParent.scrollTop = prevScrollTop`**，彻底阻止浏览器因临时塌缩而将 `scrollTop` 归零；
     - 当 `keepCaretVisible === true`（主动输入/换行时），通过精确光标行位置估算或镜面定位计算光标 Y 坐标，仅当光标超出滚动容器可视区底部（预留 24px 缓冲）或顶部（预留 12px 缓冲）时微调 `scrollTop`，实现自然跟随向上滚动。
4. **BUG5（正文中间编辑打字光标跳至末尾）**：
   - 在 `NoteParagraphRow` 中维护 `draftRef`、`isFocusedRef`、`localEditSeqRef`、`inFlightSavesRef`、`isComposingRef`：
     - 仅当 `paragraph.id` 切换，或当前段落**未聚焦且无待执行防抖定时器且无在途保存**时，才允许外部 `paragraph.content` 同步覆盖 `draft`；
     - 输入法组合输入（`onCompositionStart` / `onCompositionEnd`）期间暂缓触发防抖保存，组合结束后统一调度，避免打断中文输入与重置光标。
5. **BUG6（收起段落展开后看不到最后一行）**：
   - 统一 `.note-textarea`、`.note-mirror-text` 与 `.note-collapsed-preview` 的字体与断行 CSS（显式补齐 `white-space: pre-wrap; overflow-wrap: break-word; word-break: break-word; box-sizing: border-box;`）；
   - `autoResizeNoteTextarea` 采用 `height: '0px'` 测量并执行二次安全校验：`if (el.scrollHeight > el.clientHeight) { el.style.height = `${Math.ceil(el.scrollHeight) + 2}px`; }`，同时重置 `el.scrollTop = 0`，消除高 DPI 小数像素舍入导致的末行裁切；
   - 当 `showEditor` 由 `false → true`（点击「展开」或「全部展开」）或字体缩放变化时，在 `useLayoutEffect` 同步测高后追加一次 `requestAnimationFrame` 复测（卸载时取消），确保首帧渲染完成后 100% 展示含末行在内的全部内容。

---

## 4. 涉及文件与改动要点

### 后端 (`dev-memo/src-tauri/`)
- `Cargo.toml`：版本号升级 `1.1.0-b`；在 `windows-0.58` 中启用 `Win32_Networking_WinHttp` 与 `Win32_UI_WindowsAndMessaging`（零新增外部 crate）。
- `tauri.conf.json`：版本 `1.1.0-b`、窗口标题 `version_1.1.0-b`。
- `installer/hooks.nsh`：版本号更新为 `version_1.1.0-b`；实现 2-1 卸载白名单清理与正向内容备份询问、3-1 `NSIS_HOOK_PREFINISHPAGE` 快捷方式图标重建与 `DM_RefreshShellIcons`。
- `src/core/models.rs`：升级版本常量；新增 `setting_keys::UPDATE_AUTO_CHECK`、`AppSettings.auto_check_updates`、`DeletedAttachmentEntry`、`RecycleBinSnapshot.attachments`、更新扩展字段与下载进度/诊断日志 DTO。
- `src/core/project_sort.rs`：置顶组固定按 `pinned_at ASC` 排序并补充单测。
- `src/storage/sqlite.rs`：支持 `update.auto_check` 读写；置顶 `pinned_at` 单调递增、`reorder_projects` 不改置顶顺序；`list_recycle_bin` 增加独立软删附件；新增 `restore_attachment` / `purge_attachment` 及单测。
- `src/storage/attachments.rs`：新增剪贴板大体积 PNG 无损体积守卫及单测。
- `src/platform/clipboard_win.rs`：调整读取优先级（原文件 → 预压缩流 → 优化 DIB 编码）；优化复制 PNG 复用原字节并补单测。
- `src/platform/updater.rs`（新增）：GitHub Releases 检测、流式带进度下载、取消与启动安装、安全 `ShellExecuteW` 外链打开及单测。
- `src/platform/diagnostics.rs`（新增）：日志收集器状态管理、路径脱敏、日志文件写入与 GitHub Issue 预填 URL 构造及单测。
- `src/platform/mod.rs`：导出 `updater` 与 `diagnostics`。
- `src/state.rs`：挂接 `diagnostics` 与 `update_cancel_flag`。
- `src/commands/system.rs`、`src/commands/diagnostics.rs`（新增）、`src/commands/attachments.rs`、`src/commands/recycle_bin.rs`、`src/commands/mod.rs`、`src/lib.rs`：新增/更新 Tauri 命令，挂接日志收集点，注册至 Specta Builder 并更新 `export_ts_bindings` 测试。

### 前端 (`dev-memo/src/` & `dev-memo/tests/`)
- `package.json`、`index.html`：版本号与标题升级为 `1.1.0-b` / `version_1.1.0-b`。
- `src/domain/models/types.ts`、`src/domain/ports/adapters.ts`、`src/platform/tauri/bindings.ts`（Specta 生成）、`src/platform/tauri/tauriAdapter.ts`：同步新增字段、类型、命令与事件订阅（`update:downloadProgress`、`diagnostics:stateChanged`）。
- `src/utils/noteTextarea.ts`（新增纯工具模块）：抽离 `autoResizeNoteTextarea`、光标可见性计算与文本复制工具，便于 Vitest 单测覆盖 BUG4/BUG6 与复制逻辑。
- `src/utils/diagnosticsCollector.ts`（新增）：前端日志收集钩子（错误/告警捕获与批量节流上报）。
- `src/ui/context/AppStateContext.tsx`：接入启动静默检测更新、下载进度与取消/安装、日志收集状态同步、回收站图片附件恢复/清除及 `recycleBinCount`。
- `src/ui/modals/SettingsModal.tsx`：完善「软件更新」区（自动检测开关 + 手动检查 + 下载进度 + 安装）并在其正下方新增「日志收集模式」区（开关 + 跳转 GitHub Issue + 定位文件 + 导出独立日志文件）。
- `src/ui/sidebar/Sidebar.tsx`：300ms 长按延迟、非置顶 `{拖拽标识}` 即时拖拽、置顶 `{置顶标识}` 禁用拖拽、回收站新增「已删除的图片」分类。
- `src/ui/workspace/TodoWorkspace.tsx` & `src/ui/modals/ImageLightboxModal.tsx`：粘贴图片优先采用原生原图/更小体积；删除图片附件直接软删进回收站（去 `window.confirm`）。
- `src/ui/workspace/RecycleBinWorkspace.tsx`：新增「已删除的图片附件」分组、缩略图预览、恢复与二次确认彻底删除。
- `src/ui/workspace/NoteWorkspace.tsx`：单条笔记复制按钮（归档左侧）+ BUG1–BUG6 全面修复。
- `src/ui/styles/theme.css` & `src/ui/styles/app.css`：固定 `--note-tail-width`、`scrollbar-gutter: stable`、三按钮紧凑样式、拖拽标识与设置页更新/日志收集面板样式。
- `tests/noteWorkspaceHelpers.test.ts`（新增）：覆盖 BUG4 滚动保存/恢复、BUG5 并发编辑保护判定、BUG6 高度补差逻辑等核心前端单测。

---

## 5. 验证命令与验收标准

### 5.1 自动化验证命令（大输出均重定向至 `.tmp/*.log`）
1. `cargo test --manifest-path dev-memo/src-tauri/Cargo.toml`（含 `export_ts_bindings` 同步生成 `bindings.ts` 及全部新增 Rust 单测，退出码 0）。
2. `npm --prefix dev-memo run typecheck`（TypeScript 零错误，退出码 0）。
3. `npm --prefix dev-memo test`（Vitest 全部单测通过，退出码 0）。
4. `npm --prefix dev-memo run tauri:build`（构建前端、Rust release 可执行文件 `DevMemo.exe` 及 NSIS 安装包 `DevMemo_1.1.0-b_x64-setup.exe`，退出码 0）。

### 5.2 实测与验收标准
1. **NSIS 安装与卸载实测**：在临时沙箱目录静默安装 `DevMemo_1.1.0-b_x64-setup.exe /S /D=<tmp>\DevMemo`，放置业务 `data\devmemo.db` 与用户无关文件 `user-important.txt`，分别测试默认静默卸载（保留 `data\` 与无关文件）与 `/PURGE_DATA` 卸载（仅删 `data\`，保留无关文件），并检查快捷方式与 `installer.nsi` 生成的图标刷新指令。
2. **UI 与交互 CUA 确认**：启动实机 `DevMemo.exe`，验证侧栏 `{拖拽标识}` / `{置顶标识}` 与版本 `v1.1.0-b`、设置页自动更新与日志收集模式位置/交互、回收站图片分类、笔记复制按钮布局与独立窗+多条未展开笔记无抖动/展开可见末行/中间编辑不跳光标。

---

## 6. 风险与缓解

| 风险 | 影响 | 缓解措施 |
| --- | --- | --- |
| GitHub API 匿名速率限制（60 次/小时）或离线环境 | 检查更新失败 | 启动仅检查一次且静默忽略网络错误；手动检查展示友好错误提示并附 Release 页面直链 |
| 日志收集开启后高频日志造成 IPC 阻塞或泄漏隐私 | 性能下降/隐私风险 | 严格脱敏不记录正文与用户名；前端 250ms 批量节流；条目上限 5000 条 |
| NSIS `NSIS_HOOK_PREFINISHPAGE` 宏展开位置或 `ShellExecuteW`/Win32 符号编译错误 | 构建失败 | 实机运行完整 `npm run tauri:build` 编译 NSIS 安装包并检查生成的 `installer.nsi` 与实装卸载 |
| WebView2 `scrollbar-gutter: stable` 或高 DPI 亚像素影响笔记行高 | 末行裁切或轻微跳动 | 结合 `height: 0px` 测量、`scrollHeight > clientHeight` `+2px` 安全补差与展开后单次 `rAF` 复测兜底 |

---

## 7. 全量需求对照表

| 编号 | 需求摘要 | 核心改动点 | 验证方式 | 验收结论 |
| --- | --- | --- | --- | --- |
| 1-1 | 开放 GitHub 自动更新（直检 + 应用内下载安装包） | `platform/updater.rs`、`commands/system.rs`、`AppSettings.auto_check_updates`、`SettingsModal.tsx`、`AppStateContext.tsx` | Rust 单测 + `typecheck` + `tauri:build` | 通过（验收修复设置开关样式后全通过） |
| 1-2 | 设置新增日志收集模式（自动检测更新下方；途径1自动跳转 Issue；途径2导出独立文件） | `platform/diagnostics.rs`、`commands/diagnostics.rs`、`diagnosticsCollector.ts`、`SettingsModal.tsx` | Rust 单测 + `typecheck` + `tauri:build` | 通过（验收修复设置开关样式后全通过） |
| 2-1 | Uninstall 卸载优化（询问保留内容备份；白名单删软件文件，保留无关文件） | `installer/hooks.nsh`（`PREUNINSTALL` 白名单 + `POSTUNINSTALL` 正向询问 + 非递归 `RMDir`） | NSIS 全量编译与 `installer.nsi` 宏展开核验 | 通过（未强行覆盖本机运行中生产实例） |
| 2-2 | 项目列表拖拽优化（0.3s 防误触；`{拖拽标识}` 直接拖；置顶转 `{置顶标识}` 不可拖且 `pinned_at ASC`） | `core/project_sort.rs`、`storage/sqlite.rs`、`Sidebar.tsx`、`app.css` | Rust 单测 + `typecheck` + 代码核验 | 通过 |
| 2-3 | 待办工作区图片过大（避免比原图更大） | `clipboard_win.rs` 优先级与高压缩编码、`attachments.rs` 体积守卫、`TodoWorkspace.tsx` 粘贴优选 | Rust 单测 + `typecheck` + 代码核验 | 通过 |
| 2-4 | 回收站优化（待办图片附件进回收站二次确认） | `models.rs`、`sqlite.rs`、`commands/recycle_bin.rs`、`TodoWorkspace.tsx`、`ImageLightboxModal.tsx`、`Sidebar.tsx`、`RecycleBinWorkspace.tsx` | Rust 单测 + `typecheck` + 代码核验 | 通过（验收补充回收站灯箱隐藏软删按钮） |
| 3-1 | 桌面快捷方式即时应用最新图标（无需重启） | `installer/hooks.nsh`（`NSIS_HOOK_PREFINISHPAGE` 重建快捷方式 + 显式图标 + `SHChangeNotify` + `ie4uinit.exe -show`） | NSIS 全量编译与 `installer.nsi` 核验 | 通过 |
| 3-2 | BUG1：同项目主窗待办 + 独立窗笔记，笔记下半部分抖动 | `NoteWorkspace.tsx`、`theme.css`、`app.css`（固定 `--note-tail-width`、`scrollbar-gutter: stable`、宽度门控 `ResizeObserver`、同步派生列表） | Vitest 单测 + `typecheck` + 代码核验 | 通过 |
| 3-3 | BUG2：同项目独立窗笔记下半部分叠影重叠（单帧截图正常） | 与 3-2 同源 60Hz 布局振荡根治 | Vitest 单测 + 代码核验 | 通过 |
| 3-4 | BUG3：多条未展开笔记时下半部分抖动 | 与 3-2 同源边界翻转振荡根治 | Vitest 单测 + 代码核验 | 通过 |
| 3-5 | BUG4：笔记输入超长内容跳回顶部而非向上滚动 | `noteTextarea.ts` + `NoteWorkspace.tsx`（先恢复 `scrollTop` 再测矩形防双算 + 中文宽度感知光标可视区跟随） | Vitest 单测 + `typecheck` | 通过（验收修复 `scrollTop` 恢复次序） |
| 4-1 | 笔记单条增加复制按钮（归档左侧、紧间距、不挤压宽度） | `NoteWorkspace.tsx`、`app.css`（`.note-action-group`、`20×20` 按钮、`gap: 2px`） | Vitest 单测 + `typecheck` + 样式核验 | 通过 |
| 5-1 | BUG5：笔记正文中间编辑打字光标跳到末尾 | `NoteWorkspace.tsx`（聚焦/在途保存/IME 状态保护，禁止旧快照回写 `draft`） | Vitest 单测 + `typecheck` | 通过 |
| 6-1 | BUG6：收起段落展开后看不到最后一行 | `NoteWorkspace.tsx`、`noteTextarea.ts`、`app.css`（统一断行、`height: 0px` 测高 + `+2px` 补差 + 展开/字号变化 `rAF` 复测） | Vitest 单测 + `typecheck` | 通过（验收收敛 `rAF` 仅在展开/字号变化触发） |

---

## 8. 验收核验与实测记录

1. **验收阶段局部修复（4 处）**：
   - `SettingsModal.tsx`：将 4 处误写的 `.toggle-switch` 修正为项目既有样式 `.switch` + `.switch-thumb`，避免设置页开关无样式；
   - `noteTextarea.ts`：修正 `autoResizeNoteTextarea` 中先恢复 `scrollParent.scrollTop` 再调用 `getBoundingClientRect()`，消除高度塌缩后二次加 `prevScrollTop` 的偏移并补充中英文混合字符宽度估算；
   - `NoteWorkspace.tsx`：将 `useLayoutEffect` 中的 `rAF` 复测收敛为仅在 `justExpanded || lineHeightChanged` 时触发，并传递 `keepCaretVisible: isFocusedRef.current`；
   - `ImageLightboxModal.tsx`：对回收站内已软删图片隐藏「移入回收站」按钮；同步清理 `updater.rs` 3 处编译告警。
2. **自动化验证结果（全量通过）**：
   - `cargo test --offline --manifest-path dev-memo/src-tauri/Cargo.toml`：退出码 `0`（`41 passed, 0 failed`，含 `export_ts_bindings` 同步生成 `bindings.ts`）；
   - `npm --prefix dev-memo run typecheck`：退出码 `0`；
   - `npm --prefix dev-memo test`：退出码 `0`（`2 test files, 9 passed`）；
   - `npm --prefix dev-memo run tauri:build -- -- --offline`：退出码 `0`，产出 `DevMemo.exe`（14.90 MiB）与 `DevMemo_1.1.0-b_x64-setup.exe`（4.06 MiB）。
3. **运行态保护说明**：验收时检测到本机正在运行生产实例 `D:\2_MyApp\DevMemo\DevMemo.exe`（`version_1.1.0-a`，启用 `tauri-plugin-single-instance`），为避免强杀用户正在使用的软件或改写现有 `HKCU\Software\DevMemo` 与桌面快捷方式，未在本机强跑静默安装/卸载及单实例覆盖启动；待用户关闭当前实例后直接双击安装包即可无损升级。
