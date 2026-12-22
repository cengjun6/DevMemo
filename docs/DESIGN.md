# DevMemo（开发备忘录）详细设计文档（version_0.0.1-a）

## 1. 概述与需求映射

本文档对应 **DevMemo `version_0.0.1-a`** 正式交付版本，完整记录在基础高层架构之上新增的三项功能设计与跨平台解耦落地实现：

| 需求编号 | 需求描述 | 实现模块 | 验证方式 |
| :--- | :--- | :--- | :--- |
| **基础架构** | 左右圆角图块布局（限幅 25%~33.3%）、项目 CRUD/排序、三级待办树、动态已完成分隔线、本地 SQLite 持久化与 Sync-Ready 预留 | `MainLayout.tsx`、`Sidebar.tsx`、`TodoWorkspace.tsx`、`todoTreeEngine.ts`、`sqliteStore.ts` | Vitest 单测 + CUA 实机截图 |
| **增量 A** | 待办事项（一级父项与二/三级子项均支持）插入图片备注，图片副本随项目存储在安装包目录下，支持缩略图与灯箱大图预览 | `attachmentStore.ts`、`main.ts` (`devmemo-media://`)、`TodoWorkspace.tsx`、`ImageLightboxModal.tsx` | Vitest 单测 + 真实 PNG 挂载与灯箱截图 |
| **增量 B** | 左侧项目列表右键菜单支持导出为 Markdown (`.md`)、JSON (`.json`)、HTML (`.html`)，待办与纯文本双模式完整适配 | `ContextMenu.tsx`、`exportFormatter.ts`、`exportService.ts` | Vitest 单测 + 端到端文件校验 + 右键菜单截图 |
| **增量 C** | 新建项目增加「纯文本记录模式」（创建后不可修改）；类记事本输入 + Markdown 渲染、1.5 倍段间距、白/浅蓝交替底色、最右侧段落时间戳 | `CreateProjectModal.tsx`、`NoteWorkspace.tsx`、`markdownRenderer.ts`、`sqliteStore.ts` (`trg_projects_immutable_mode`) | Vitest 单测 + 4 段落交替底色与时间戳实机截图 |
| **跨平台演进** | 面向未来 Web 端与 iOS 端复用，`src/domain/` 与 `src/ui/` 100% 平台无关，零宿主 API 泄漏 | `src/domain/ports/adapters.ts`、`src/platform/electron/`、`src/ui/context/PlatformContext.tsx` | 静态零违规导入审计 + TS 双端严格类型检查 |

---

## 2. 跨平台分层与边界约束

### 2.1 硬性解耦边界

- **`src/domain/` 与 `src/ui/`**：禁止导入 `electron`、`node:fs`、`node:path` 或访问 `window.require`。所有外部 I/O 均通过 `PlatformContext` 提供的 `IPlatformAdapter` 调用。
- **`src/platform/electron/`**：仅作为 Electron 渲染进程薄适配器，负责将 `IPlatformAdapter` 方法映射到 `window.devMemoBridge`（由 `electron/preload.ts` 通过 `contextBridge` 暴露），并将附件相对路径转换为 `devmemo-media://asset/<relative_path>` 安全 URL。
- **未来多端扩展路径（90%~95% 代码复用）**：
  - **Web 端**：新增 `src/platform/web/webPlatformAdapter.ts`（IndexedDB / 后端 API 存储、OPFS / 对象存储附件、`Blob + <a download>` 文件导出），共享全部 `src/domain/` 与 `src/ui/`。
  - **iOS 端**：使用 Capacitor 或 Tauri 2 Mobile 封装现有 React 构建产物，新增 `src/platform/ios/iosPlatformAdapter.ts`（原生 SQLite、App 沙盒附件 + 系统相册选图、iOS Share Sheet 导出），并在共享样式中补充移动端单栏响应式断点。

### 2.2 平台端口接口摘要（`src/domain/ports/adapters.ts`）

- **项目与模式**：`listProjects`、`getProject`、`createProject`、`updateProject`（不接受 `mode` 变更）、`deleteProject`。
- **待办树**：`listTodosByProject`、`createTodo`、`updateTodoContent`、`toggleTodoComplete`、`deleteTodo`。
- **图片备注**：`listAttachmentsByProject`、`pickAndSaveImages`、`saveImageFromBuffer`（用于 `Ctrl+V` 剪贴板粘贴）、`deleteAttachment`、`getAttachmentUrl(relativePath)`。
- **纯文本段落**：`listNoteParagraphsByProject`、`createNoteParagraph`、`splitNoteParagraph`、`updateNoteParagraph`、`deleteNoteParagraph`。
- **导出与系统**：`exportProject(projectId, format)`、`getStoragePaths()`、`getSettings()`、`updateSettings()`、`getUserProfile()`、`updateUserProfile()`、`getSystemTheme()`、`onSystemThemeChange()`。

---

## 3. 数据库设计与完整性防线（`electron/storage/sqliteStore.ts`）

采用纯 WASM 的 `sql.js`（零 `node-gyp` 编译依赖），开启 `PRAGMA foreign_keys = ON;`，每次写操作通过临时文件 + `fsync` + `renameSync` 原子替换 `devmemo.db`，避免异常退出造成数据库损坏。

### 3.1 七张核心表

1. **`projects`**：增加 `mode TEXT NOT NULL DEFAULT 'todo' CHECK (mode IN ('todo', 'note'))`。
2. **`todo_items`**：`depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 3)`，支持软删除级联整棵子树。
3. **`todo_attachments`**：保存待办图片备注元数据与相对路径 `attachments/<project_id>/<attachment_id>.<ext>`，随待办软删除同步标记墓碑。
4. **`note_paragraphs`**：存储纯文本记录项目的有序段落（`order_index`、`content`、`created_at`、`updated_at`、`deleted_at`）。
5. **`app_settings`**：键值存储布局比例、待办排序、自动勾选父项、项目排序、外观主题。
6. **`user_profile`**：本地用户信息与预留云账号绑定字段。
7. **`sync_outbox`**：预留同步变更队列。

### 3.2 数据库级与服务级双重约束

- **项目模式不可修改**：服务层 `assertImmutableProjectMode()` + SQLite 触发器 `trg_projects_immutable_mode`（`BEFORE UPDATE OF mode ON projects` 直接 `RAISE(ABORT, ...)`）。
- **待办三级深度硬限制**：UI 层在 `depth >= 3` 时隐藏「添加子项」按钮；服务层 `computeChildDepth()` 拒绝越界；数据库层 `CHECK (depth BETWEEN 1 AND 3)` 与 `trg_todo_items_depth_guard` 触发器兜底校验。

---

## 4. 三项增量功能详细设计

### 4.1 增量 A：待办事项图片备注（父项与子项全支持）

- **存储路径解析（`resolvePortableStoragePaths`）**：
  - 打包态（`app.isPackaged === true`）：首选 `<execDir>/data/`（即安装包根目录下的 `data/devmemo.db` 与 `data/attachments/<project_id>/<id>.<ext>`）。启动时通过探测文件验证目录可写；仅在只读目录（如受限 `Program Files`）下自动回退至 `app.getPath('userData')/data/`，并在设置弹窗标注实际路径。
  - 开发态（`app.isPackaged === false`）：存储在 `dev-memo/data/`。
- **双入口插入**：
  1. 待办行右侧图片图标按钮：调用系统文件选择框（支持多选 `.png/.jpg/.jpeg/.gif/.webp/.bmp`），复制文件副本至 `attachments/<project_id>/`。
  2. 待办聚焦或编辑态按 `Ctrl+V`：读取剪贴板中的图片 `File` 对象，通过 `saveImageFromBuffer` 写入副本并即时刷新缩略图条。
- **安全渲染与灯箱**：
  - 主进程注册特权协议 `devmemo-media://`，`AttachmentStore.resolveSafeAttachmentPath()` 严格校验规范化路径必须位于 `attachmentsDir` 内，彻底阻止 `../` 路径穿越读取数据库或系统文件。
  - 点击缩略图弹出 `ImageLightboxModal`，支持键盘 `Esc` / `←` / `→` 浏览、展示文件名/大小/上传时间与单张删除。

### 4.2 增量 B：项目右键多格式导出

- **交互入口**：左侧 `Sidebar` 对每个项目卡片绑定 `onContextMenu`，弹出自适应视口边界防溢出的 `ContextMenu`，包含「导出为 Markdown (`.md`)」「导出为 JSON (`.json`)」「导出为 HTML (`.html`)」「重命名项目」「删除项目」。
- **纯函数格式化（`src/domain/services/exportFormatter.ts`）**：
  - **Markdown**：待办模式区分未完成/已完成并按三级缩进输出 checkbox 与创建时间，图片引用为 `./<stem>_assets/<file>`，主进程 `ExportService` 同步把所有关联图片复制到同级 `<stem>_assets/` 文件夹；纯文本模式逐段输出 Markdown 与写入时间戳。
  - **JSON**：统一包含 `schemaVersion: '1.0'`、`exportedAt`、`project`、待办树或段落数组，便于脚本处理与备份。
  - **HTML**：内嵌完整 CSS 样式；待办模式将附件图片读取为 `data:<mime>;base64,...` 内联至 HTML，实现真正单文件离线预览；纯文本模式通过 `renderMarkdownToSafeHtml()`（`marked` + `DOMPurify` XSS 清洗）渲染 Markdown，并原样保留 **1.5 倍段间距（`gap: 24px`）、白（`#FFFFFF`）/浅蓝（`#EAF4FF`）交替底色与最右侧时间戳列**。

### 4.3 增量 C：纯文本记录模式（`NoteWorkspace.tsx`）

- **记事本式段落编辑流**：
  - `Enter`：调用 `splitNoteParagraph()` 在光标处拆分当前段（或在末尾新建空段），**保留原段 `created_at` 时间戳不动**，为新段写入当前毫秒时间戳并自动聚焦新段。
  - `Shift+Enter`：在当前段内插入 `\n` 软换行，完整支持多行 Markdown 列表、代码块与表格。
  - `Backspace`（空段首）：删除当前空段并将焦点切回上一段末尾。
  - `ArrowUp` / `ArrowDown`：位于段落首行/末行时平滑切换至相邻段落。
  - 失焦自动渲染 Markdown，点击任意段落即刻切回无边框源码编辑；同时提供「混合编辑 / 纯源码 / 纯预览」三种视图切换。
- **视觉排版规格（`src/ui/styles/app.css` & `theme.css`）**：
  - 段落容器：`.note-paragraph-list { display: flex; flex-direction: column; gap: 24px; }`（对应正文 `16px / line-height: 1.6` 的 1.5 倍段间距）。
  - 交替底色：奇数段 `background: var(--note-odd-bg)`（浅色主题 `#FFFFFF`），偶数段 `background: var(--note-even-bg)`（浅色主题 `#EAF4FF`），均配备细边框与圆角卡片轮廓。
  - 右侧时间戳：`.note-paragraph-meta` 固定右侧对齐列（`flex: 0 0 152px; text-align: right; font-variant-numeric: tabular-nums;`），与正文双栏弹性排布互不遮挡。

---

## 5. 代码审核、实机验收与修复记录

### 5.1 审核与修复清单

1. **项目切换竞态修复（`AppStateContext.tsx` & `NoteWorkspace.tsx`）**：修复切换至纯文本项目时因异步加载段落前的空数组短暂帧误触发自动新建空段落、以及旧项目内容闪现的问题（引入加载态隔离与项目 ID 匹配守卫）。
2. **Electron `RunAsNode` 安全加固（`scripts/package.mjs`）**：打包完成后自动将 `DevMemo.exe` 中的 Electron `RunAsNode` fuse 置为关闭（`'0'`），符合 Electron 官方安全最佳实践，同时杜绝父进程环境变量 `ELECTRON_RUN_AS_NODE=1` 导致应用静默以 Node 模式退出。
3. **Windows 沙箱工作区继承 ACL 导致的 Chromium 启动闪退排查与修复**：
   - 实机排查发现，Windows 11 Build 26200 下若打包产物目录继承了 DSH 工作区的 `Low Mandatory Level` 与 `Everyone:(DENY)(DC)` ACL，会触发 Chromium 进程初始化 `0x80000003` 退出；在正常 `Medium Mandatory Level` 目录（含中文路径）下运行完全正常。
   - 在打包与归档流程中对可执行程序目录执行标准化 ACL 整理（取消异常拒绝继承并设置为 `Medium Mandatory Level`），已实机验证可直接稳定启动。

### 5.2 自动化测试与 Computer Use 实机截图验收结果

- **TypeScript 严格类型检查**：渲染层 + Electron 主进程双端 `npm run typecheck` **0 错误**。
- **跨平台边界审计**：`src/domain/` 与 `src/ui/` 零 `electron` / `fs` / `path` / `node:` / `window.require` 导入。
- **Vitest 单元测试**：4 个测试套件 **20 / 20 全部通过**（覆盖待办三级限制、动态分隔线、自动勾选父项、项目排序、不可变模式、段落拆分与时间戳保留、MD/JSON/HTML 导出、SQLite 原子落盘与软删除）。
- **Computer Use 实机截图验收**：全量验证通过——
  - 首屏左右圆角分栏布局与 28% 默认分隔条
  - 新建项目弹窗双模式卡片与「创建后不可修改」提示
  - 待办三级树形嵌套、Level 3 隐藏「添加子项」、完成态动态分隔线（`已完成 · 1`）
  - 重启后 SQLite 数据持久化恢复、父项与子项 PNG 图片备注缩略图渲染（`devmemo-media://`）及灯箱大图预览
  - 纯文本记录模式 4 段 Markdown 渲染、白/浅蓝交替底色、1.5 倍段间距与各段独立右侧时间戳
  - 左侧项目右键导出菜单（MD / JSON / HTML / 重命名 / 删除）与软件设置弹窗便携存储路径展示

---

## 6. 构建、打包与运行说明

```powershell
cd dev-memo
npm install
npm run typecheck   # 双端 TypeScript 检查
npm run test        # Vitest 单元测试
npm run build       # 构建 dist/ 与 electron-dist/（含 sql-wasm.wasm）
npm run package     # 生成便携版 release-build/DevMemo-win32-x64/DevMemo.exe（含 RunAsNode fuse 加固）
```

> **Windows 首次运行提示**：由于本机打包的 `.exe` 未购买商业 EV 代码签名证书，首次双击时 Windows Defender SmartScreen 可能提示「Windows 已保护你的电脑」，点击「更多信息」→「仍要运行」即可放行；后续启动不再提示。所有数据与图片备注副本均默认保存在程序同级 `data/` 目录，可整文件夹拷贝备份迁移。
