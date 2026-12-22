# DevMemo（开发备忘录）`version_0.0.1-c` 版本修改设计文档

> **目标版本**：`version_0.0.1-c`  
> **基准版本**：`version_0.0.1-b`  
> **配套术语基准**：[`TERMINOLOGY.md`](../../TERMINOLOGY.md)（标准术语库独立对照副本）  
> **适用范围**：本设计文档面向本次版本更新的全栈代码实现（交由子智能体编码）、单元测试、一键安装包构建及实机界面验收。

---

## 1. 变更总览（需求映射清单）

| 编号 | 模块领域 | 需求摘要 | 涉及核心文件 |
| :--- | :--- | :--- | :--- |
| **R1** | 版本标识展示 | 窗口标题栏软件名称 `DevMemo · 开发备忘录` 右侧显示版本号 `version_0.0.1-c`；左侧导航栏顶区品牌标识旁同步展示紧凑版本标签 | `types.ts`, `index.html`, `electron/main.ts`, `Sidebar.tsx`, `app.css`, `package.json` |
| **R2** | 设置 — 字体大小 | 设置页新增字体大小 `{小}`、`{中}`（默认，即 `v0.0.1-b` 现行字号）、`{大}`；切换时对**项目列表滚动区**与**内容区**（待办树 + 笔记画布）字体调小 1 号或增大 1 号，笔记折叠阈值动态适配 | `types.ts`, `sqliteStore.ts`, `AppStateContext.tsx`, `SettingsModal.tsx`, `NoteWorkspace.tsx`, `theme.css`, `app.css` |
| **R3** | 设置 — 全量数据打包导出 / 导入 | 支持将当前设备全部本地数据（`devmemo.db` + `attachments/` 全量图片副本 + `manifest.json` 校验清单）打包导出为单个 `.zip` 迁移包，并在另一台设备一键导入还原（含结构校验、导入前自动防误操作备份、跨窗口刷新） | `electron/storage/backupService.ts`, `electron/main.ts`, `preload.ts`, `adapters.ts`, `bridgeTypes.ts`, `electronPlatformAdapter.ts`, `AppStateContext.tsx`, `SettingsModal.tsx` |
| **R4** | 设置 — 点击项目打开页面 | 设置页新增「点击项目打开页面」选项：`始终待办`（默认）或 `离开前的最后页面`；为项目记录 `last_tab`，切换项目及启动时按设置生效 | `types.ts`, `sqliteStore.ts`, `adapters.ts`, `AppStateContext.tsx`, `SettingsModal.tsx` |
| **R5** | 一键安装包 | 新增 Windows 图形化一键安装包 `DevMemo-Setup-version_0.0.1-c.exe`；支持同路径升级覆盖旧版、**严格保留本地 `data/` 目录（数据库与图片附件）**、自动检测并提示关闭旧进程、创建桌面快捷方式 | `installer/DevMemoInstaller.cs`, `scripts/build-installer.mjs`, `scripts/package.mjs`, `package.json` |
| **R6** | 独立工作区小窗（最多 1 个） | ① 主工作区已打开项目时，右键**其他项目卡片**可独立窗口打开编辑；② 在当前工作区右键**视图切换器按钮**（如待办下右键「笔记」），可独立窗口打开该视图；③ 全局最多同时存在 **1 个**独立窗口（再触发时切换该唯一小窗内容并置前）；④ 主窗口与独立小窗共享 SQLite 并通过 IPC 实时同步数据变更 | `electron/main.ts`, `preload.ts`, `bridgeTypes.ts`, `adapters.ts`, `electronPlatformAdapter.ts`, `AppStateContext.tsx`, `App.tsx`, `Sidebar.tsx`, `WorkspaceTopBar.tsx`, `app.css` |
| **R7** | 项目卡片拖拽触发时长优化 | 长按 1 秒改为按住 **0.2 秒（200ms 防误触）** 即可上浮拖拽换序，保持 6px 移动防误触容差 | `Sidebar.tsx` |
| **R8** | 待办剪贴板截图粘贴修复 & 输入时粘贴 | ① 修复微信 / QQ 截图到剪贴板后 `Ctrl+V` 粘贴进待办备注失败（新增 Electron 主进程原生 `clipboard.readImage()` + `FileNameW` / HTML `file://` 回退）；② 在待办树内容区任意输入状态（行内编辑、新增子项、底部待办输入坞）均可直接 `Ctrl+V` 粘贴图片进备注（新建态支持待发送图片预览条，提交时一并落盘） | `electron/main.ts`, `preload.ts`, `bridgeTypes.ts`, `adapters.ts`, `electronPlatformAdapter.ts`, `AppStateContext.tsx`, `TodoWorkspace.tsx`, `app.css` |
| **R9** | 图片灯箱右键复制 | 点击查看待办图片（`ImageLightboxModal`）时，支持对图片**右键 → 复制图片**（经 Electron 主进程 `nativeImage.createFromBuffer` + `clipboard.writeImage` 写入系统剪贴板，规避中文路径问题），并支持 `Ctrl+C` | `electron/main.ts`, `preload.ts`, `bridgeTypes.ts`, `adapters.ts`, `electronPlatformAdapter.ts`, `ImageLightboxModal.tsx` |
| **R10** | 导航栏底区与底部待办输入坞等高 | 降低**导航栏底区（`.sidebar-footer`）**高度，使其与**底部待办输入坞（`.todo-composer-dock`）**单行默认态像素级严格等高（统一 `--bottom-bar-height: 54px`），底部分隔线左右严丝合缝对齐 | `app.css`, `Sidebar.tsx`, `TodoWorkspace.tsx` |
| **R11** | 笔记末行失焦自动新建段落行 | 笔记「文本编辑」模式下，当在最后一行未归档「笔记段落行」输入完非空内容、未按 `Ctrl+Enter` 拆分而是鼠标点击其他位置结束编辑（失焦）时，自动在最下方新建一行空白段落行（不抢占焦点） | `NoteWorkspace.tsx` |
| **R12** | 笔记段落归档与「显示归档」开关 | 笔记段落行删除按钮旁新增**归档/取消归档**按钮；顶栏「全部展开」按钮旁新增**「显示归档」**按钮（默认关闭，切换项目重置） | `types.ts`, `sqliteStore.ts`, `adapters.ts`, `electron/main.ts`, `preload.ts`, `bridgeTypes.ts`, `electronPlatformAdapter.ts`, `AppStateContext.tsx`, `NoteWorkspace.tsx`, `app.css` |
| **R13** | 工作区顶栏重构对齐 & 全局搜索栏 | ① 笔记工作区 `{文本编辑}`、`{预览}`、`{全部展开}`、`{显示归档}` 移至**工作区顶栏第一行**、视图切换器右侧，删除 `Enter 行内换行 · Ctrl+Enter 新段落` 提示；② **工作区顶栏第二行**改为搜索栏（待办与笔记工作区均有）；③ 顶栏第 1 行与第 2 行等高（各 `44px`），合计高度（`88px`）与**导航栏顶区**严格一致，待办与笔记顶栏像素级同步；④ 搜索规则：笔记搜索自动开启「显示归档」，结果未归档靠前、已归档靠后，同组按创建时间逆序；待办搜索包含已完成项，结果未完成靠前、已完成靠后，同组按创建时间逆序 | `src/domain/services/searchEngine.ts`, `WorkspaceTopBar.tsx`, `TodoWorkspace.tsx`, `NoteWorkspace.tsx`, `Sidebar.tsx`, `app.css` |
| **R14** | 回收站模式（黑白视觉 + 软删免确认 + 恢复/彻底删除） | ① 取消项目、待办、笔记删除的二次确认弹窗，改为点击删除直接移入回收站；② 导航栏底区设置按钮旁新增「回收站」按钮，点击切换回收站模式；③ 进入回收站模式后全局色调转为**黑白色**；④ 可查看**已删除的项目**、**现有项目中被删除的待办**、**现有项目中被删除的笔记**，支持单项**恢复**、**彻底删除**及**清空回收站** | `types.ts`, `sqliteStore.ts`, `adapters.ts`, `electron/main.ts`, `preload.ts`, `bridgeTypes.ts`, `electronPlatformAdapter.ts`, `AppStateContext.tsx`, `App.tsx`, `Sidebar.tsx`, `TodoWorkspace.tsx`, `NoteWorkspace.tsx`, `RecycleBinWorkspace.tsx`, `theme.css`, `app.css` |

---

## 2. 领域模型与数据层设计

### 2.1 类型与常量扩展（`src/domain/models/types.ts`）

```ts
export const APP_VERSION = 'version_0.0.1-c';
export const APP_WINDOW_TITLE = `DevMemo · 开发备忘录 ${APP_VERSION}`;

export type FontSizeScale = 'small' | 'medium' | 'large';
export type ProjectOpenTabMode = 'always_todo' | 'last_visited';
export type WindowMode = 'main' | 'detached';
```

1. **`Project` 扩展**：
   - 新增 `lastTab: WorkspaceTab;`（默认 `'todo'`，记录该项目离开前最后停留的视图标签）。
2. **`NoteParagraph` 扩展**：
   - 新增 `isArchived: boolean;`（默认 `false`）。
   - 新增 `archivedAt: number | null;`（默认 `null`）。
3. **`AppSettings` 与 `APP_SETTING_KEYS` 扩展**：
   ```ts
   export interface AppSettings {
     layoutLeftPaneRatio: number;
     todoIncompleteSort: SortOrder;
     todoCompletedSort: SortOrder;
     todoAutoCompleteParent: boolean;
     projectSortBy: ProjectSortBy;
     projectSortOrder: SortOrder;
     uiTheme: ThemeMode;
     uiFontSize: FontSizeScale;           // 新增，默认 'medium'
     projectOpenTabMode: ProjectOpenTabMode; // 新增，默认 'always_todo'
     noteHoverHighlight: boolean;
   }

   export const APP_SETTING_KEYS = {
     LEFT_PANE_RATIO: 'layout.left_pane_ratio',
     TODO_INCOMPLETE_SORT: 'todo.incomplete_sort',
     TODO_COMPLETED_SORT: 'todo.completed_sort',
     TODO_AUTO_COMPLETE_PARENT: 'todo.auto_complete_parent',
     PROJECT_SORT_BY: 'project.sort_by',
     PROJECT_SORT_ORDER: 'project.sort_order',
     UI_THEME: 'ui.theme',
     UI_FONT_SIZE: 'ui.font_size',
     PROJECT_OPEN_TAB_MODE: 'project.open_tab_mode',
     NOTE_HOVER_HIGHLIGHT: 'note.hover_highlight',
   } as const;
   ```
4. **回收站与全量备份模型**：
   ```ts
   export interface DeletedProjectEntry {
     project: Project;
     todoCount: number;
     noteParagraphCount: number;
     deletedAt: number;
   }

   export interface DeletedTodoEntry {
     todo: TodoItem;
     projectTitle: string;
     attachmentCount: number;
     deletedAt: number;
   }

   export interface DeletedNoteEntry {
     paragraph: NoteParagraph;
     projectTitle: string;
     deletedAt: number;
   }

   export interface RecycleBinSnapshot {
     projects: DeletedProjectEntry[];
     todos: DeletedTodoEntry[];
     notes: DeletedNoteEntry[];
   }

   export interface DataBackupResult {
     canceled: boolean;
     filePath?: string;
     projectCount?: number;
     attachmentCount?: number;
     error?: string;
   }

   export interface DataImportResult {
     canceled: boolean;
     filePath?: string;
     projectCount?: number;
     attachmentCount?: number;
     preImportBackupDir?: string;
     error?: string;
   }

   export interface ClipboardImageData {
     fileName: string;
     mimeType: string;
     data: Uint8Array;
   }

   export interface DataChangedEvent {
     scope: 'projects' | 'projectData' | 'settings' | 'profile' | 'recycleBin' | 'all';
     projectId?: string;
   }

   export interface OpenDetachedWindowResult {
     opened: boolean;
     replaced: boolean;
   }
   ```

### 2.2 SQLite 存储与无损迁移（`electron/storage/sqliteStore.ts`）

1. **DDL 与前向幂等迁移（`initializeSchema`）**：
   - `projects` 表新增列：
     - `last_tab TEXT NOT NULL DEFAULT 'todo' CHECK (last_tab IN ('todo', 'note'))`
     - 老库迁移：若缺 `last_tab`，执行 `ALTER TABLE projects ADD COLUMN last_tab TEXT NOT NULL DEFAULT 'todo';`
   - `note_paragraphs` 表新增列：
     - `is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1))`
     - `archived_at INTEGER NULL`
     - 老库迁移：若缺 `is_archived`，执行 `ALTER TABLE note_paragraphs ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0;`；若缺 `archived_at`，执行 `ALTER TABLE note_paragraphs ADD COLUMN archived_at INTEGER NULL;`
   - `seedDefaults()` 增加 `APP_SETTING_KEYS.UI_FONT_SIZE -> 'medium'` 与 `APP_SETTING_KEYS.PROJECT_OPEN_TAB_MODE -> 'always_todo'`。
   - 新增方法 `exportDatabaseBytes(): Uint8Array` 供全量备份导出直接获取当前一致快照。

2. **项目最后视图持久化**：
   - 新增 `updateProjectLastTab(id: string, tab: WorkspaceTab): void`：仅更新 `last_tab`（**不修改 `updated_at`**，避免污染“按更新时间”排序）。

3. **笔记段落归档与空段落删除处理**：
   - 新增 `setNoteParagraphArchived(id: string, isArchived: boolean): NoteParagraph`：
     - 更新 `is_archived = isArchived ? 1 : 0`、`archived_at = isArchived ? now : null`、`updated_at = now`、`sync_version = sync_version + 1`、`sync_status = 'dirty'`，**严格保持 `created_at` 不变**。
   - `deleteNoteParagraph(id: string)`：
     - 若段落内容为空白（`content.trim() === ''`），直接物理删除（`DELETE FROM note_paragraphs WHERE id = ?`），避免空白占位行污染回收站；
     - 若包含实质内容，保持软删除（`SET deleted_at = now`）进入回收站。
   - `listProjects()` / `getProjectStatsRow()` 保持 `note_paragraph_count` 统计未删除段落总数（含归档）。

4. **回收站查询、恢复与彻底删除**：
   - **`listRecycleBin(): RecycleBinSnapshot`**：
     - `projects`：`SELECT p.*, (SELECT COUNT(*) FROM todo_items t WHERE t.project_id = p.id AND t.deleted_at = p.deleted_at) AS todo_count, (SELECT COUNT(*) FROM note_paragraphs n WHERE n.project_id = p.id AND n.deleted_at = p.deleted_at) AS note_count FROM projects p WHERE p.deleted_at IS NOT NULL ORDER BY p.deleted_at DESC, p.id ASC;`
     - `todos`：仅查询**现有未删除项目**中被删除的待办（`SELECT t.*, p.title AS project_title, (SELECT COUNT(*) FROM todo_attachments a WHERE a.todo_id = t.id AND a.deleted_at = t.deleted_at) AS attachment_count FROM todo_items t INNER JOIN projects p ON p.id = t.project_id WHERE t.deleted_at IS NOT NULL AND p.deleted_at IS NULL ORDER BY t.deleted_at DESC, t.created_at DESC;`）
     - `notes`：仅查询**现有未删除项目**中被删除的笔记段落（`SELECT n.*, p.title AS project_title FROM note_paragraphs n INNER JOIN projects p ON p.id = n.project_id WHERE n.deleted_at IS NOT NULL AND p.deleted_at IS NULL ORDER BY n.deleted_at DESC, n.created_at DESC;`）
   - **`restoreProject(id: string): ProjectWithStats`**：
     - 读取被删项目的 `deleted_at`（记为 `ts`）；
     - 事务内将 `projects.deleted_at = NULL`，并**仅恢复同一批次连带软删除的子记录**（`todo_items` / `todo_attachments` / `note_paragraphs` 中 `project_id = id AND deleted_at = ts` 的记录）；在删除项目之前就已经独立删掉的待办/笔记仍留在回收站，不会被误复活。
   - **`restoreTodo(id: string): TodoItem`**：
     - 校验所属项目 `projects.deleted_at IS NULL`；
     - 读取目标待办的 `deleted_at`（记为 `ts`）；
     - 若该待办的 `parent_id` 非空：
       - 若祖先存在且已软删除，连同其已软删除的祖先链一并恢复（确保树结构完整、不产生孤儿节点）；
       - 若祖先已被彻底物理删除，则将当前节点提升为 L1 根节点（`parent_id = NULL, depth = 1`），并按相对偏移重算后代 `depth`（保证 `1 <= depth <= 3`）；
     - 同时恢复以 `id` 为根且 `deleted_at = ts` 的全部后代待办及对应 `todo_attachments`（`deleted_at = ts`）。
   - **`restoreNoteParagraph(id: string): NoteParagraph`**：
     - 校验所属项目 `projects.deleted_at IS NULL`；
     - 置 `deleted_at = NULL`，调用 `reindexParagraphs(projectId)` 重新排齐 `order_index`，刷新项目 `updated_at`。
   - **`purgeProject(id: string): string[]`**（返回待清理物理图片相对路径列表）：
     - 查询 `todo_attachments WHERE project_id = id` 的 `relative_path`；
     - `DELETE FROM projects WHERE id = ? AND deleted_at IS NOT NULL;`（外键 `ON DELETE CASCADE` 级联清理所有子记录）。
   - **`purgeTodo(id: string): string[]`**（返回待清理物理图片相对路径列表）：
     - 收集 `id` 及其全部后代 `todo_items`（不论删除态）的关联 `todo_attachments.relative_path`；
     - `DELETE FROM todo_items WHERE id = ? AND deleted_at IS NOT NULL;`（外键级联删除子待办与附件记录）。
   - **`purgeNoteParagraph(id: string): void`**：
     - `DELETE FROM note_paragraphs WHERE id = ? AND deleted_at IS NOT NULL;`
   - **`emptyRecycleBin(): string[]`**（返回全部待清理物理图片相对路径列表）：
     - 事务内先收集所有 `deleted_at IS NOT NULL` 的 `todo_attachments` 及已删项目下所有附件的 `relative_path`；
     - 依次 `DELETE FROM projects WHERE deleted_at IS NOT NULL;`、`DELETE FROM todo_items WHERE deleted_at IS NOT NULL;`、`DELETE FROM note_paragraphs WHERE deleted_at IS NOT NULL;`、`DELETE FROM todo_attachments WHERE deleted_at IS NOT NULL;`。
   - `electron/main.ts` 在调用 `purge*` / `emptyRecycleBin` 后，逐一调用 `attachmentStore.removePhysicalFile(relPath)` 释放磁盘文件。

---

## 3. 全局搜索纯领域引擎（`src/domain/services/searchEngine.ts`）

保持 100% 纯函数与平台无关，便于完整 Vitest 单元测试：

### 3.1 笔记搜索 `filterAndSortNoteParagraphs(paragraphs, query, showArchived)`
- 规范化 `q = query.trim().toLowerCase()`。
- **非搜索态（`q === ''`）**：
  - 若 `showArchived === false`，过滤出 `p.deletedAt === null && !p.isArchived`；
  - 若 `showArchived === true`，保留所有 `p.deletedAt === null`；
  - 维持 `orderIndex ASC` 原始文档顺序。
- **搜索态（`q !== ''`）**：
  - 无视 `showArchived` 外部开关，始终纳入所有未删除段落（含已归档），等价于**自动开启显示归档**；
  - 匹配条件：`p.content.toLowerCase().includes(q)`；
  - 严格排序规则：
    1. **未归档靠前，已归档靠后**：`Number(a.isArchived) - Number(b.isArchived)`；
    2. **同组内按创建时间逆序（由近期到远期）**：`b.createdAt - a.createdAt`；
    3. 平局兜底：`a.id.localeCompare(b.id)`。

### 3.2 待办搜索 `searchTodoTree(items, attachments, query)`
- 规范化 `q = query.trim().toLowerCase()`。
- 当 `q !== ''` 时：
  - 基于所有未删除待办（**包含未完成与已完成**）构建完整子树；
  - 判定节点命中：`node.content.toLowerCase().includes(q)`；
  - 对一级根节点进行树剪枝保留：若根节点自身命中或其任意 L2/L3 后代命中，则保留该根节点及其命中路径上的分支（同时返回 `matchedTodoIds: Set<string>` 以便 UI 高亮匹配项并自动展开含命中子项的节点与已完成区）；
  - 严格排序规则：
    1. **未完成靠前（`incomplete` 组），已完成靠后（`completed` 组）**；
    2. **两组内部均强制按创建时间逆序（由近期到远期）排列**：`b.createdAt - a.createdAt`（子项同样保留完整上下文；搜索态默认展开「已完成」分组与所有命中父项，无需用户手动点开）。

---

## 4. 全量数据打包导出与导入（`electron/storage/backupService.ts`）

采用零外部依赖的纯 TypeScript **标准 PKZIP 编解码实现**（使用 Node 内置 `node:zlib` `deflateRawSync` / `inflateRawSync` + CRC32 + `node:crypto` SHA-256），确保产物 `.zip` 可被任意系统解压工具核验，且无需额外原生编译依赖。

### 4.1 备份包结构（`devmemo-backup-YYYYMMDD-HHmmss.zip`）
```text
devmemo-backup-20261222-150000.zip
├── manifest.json           # { format: "devmemo-full-backup", schemaVersion: 1, appVersion: "version_0.0.1-c", exportedAt, projectCount, attachmentCount, dbSha256 }
├── devmemo.db              # 当前完整 SQLite 数据库快照
└── attachments/            # 完整附件目录（保持 <projectId>/<file> 相对结构）
    └── <projectId>/...
```

### 4.2 导出流程（`backup:exportAll`）
1. 弹出原生保存文件对话框，默认文件名 `devmemo-backup-YYYYMMDD-HHmmss.zip`，过滤器 `DevMemo 数据备份包 (*.zip)`。
2. 导出当前 `SqliteStore` 字节流 `dbBytes`，计算 SHA-256；递归遍历 `attachmentStore.attachmentsDir` 收集所有实体文件。
3. 组装 `manifest.json` + `devmemo.db` + `attachments/...` 写入 `.zip`（先写临时文件再原子重命名）。
4. 返回 `DataBackupResult`。

### 4.3 导入流程（`backup:importAll`）
1. 弹出原生打开文件对话框选择 `.zip`。
2. 解析并严格校验：
   - 必须包含合法 `manifest.json`（`format === 'devmemo-full-backup'`）；
   - 必须包含 `devmemo.db`，校验 SQLite 文件头魔数 `SQLite format 3\0`、SHA-256（若提供），并调用 `SqliteStore.openFromBuffer(dbBytes)` 试打开验证表结构完整性（`projects` / `todo_items` / `note_paragraphs` / `app_settings`）；
   - 所有 `attachments/...` 条目严格校验不含 `..`、盘符或绝对路径，杜绝 Zip Slip 路径穿越攻击。
3. 弹出原生二次确认框（展示备份包版本、导出时间、项目数与图片数，提示「将覆盖当前设备本地数据，并自动在同级保留导入前安全快照」）。
4. 原子替换：
   - 先把当前 `data/devmemo.db` 与 `data/attachments/` 复制一份至 `data/_pre_import_backup_<timestamp>/` 兜底；
   - 关闭当前 `store`；
   - 写入新的 `devmemo.db`；
   - 将新附件解压至临时目录 `data/_attachments_staging_<ts>/`，替换原 `data/attachments/`；
   - 重新打开 `SqliteStore.open(storagePaths.dbPath)`（自动向前执行任何兼容迁移）；
   - 若存在独立小窗则自动关闭，向主窗口广播 `sync:dataChanged({ scope: 'all' })` 重新引导状态。

---

## 5. 原生剪贴板、图片复制与独立工作区小窗（`electron/main.ts`）

### 5.1 微信 / QQ 截图 `Ctrl+V` 修复与图片灯箱右键复制
1. **剪贴板读图（`clipboard:readImage`）**：
   - 在 Electron 主进程使用 `electron.clipboard`：
     1. 优先 `const img = clipboard.readImage();`：若 `!img.isEmpty()`，调用 `img.toPNG()` 得到标准 PNG `Buffer`（直接解决 Windows 微信/QQ 截图以 `CF_DIB` / `CF_BITMAP` 写入剪贴板、但 Chromium `DataTransfer.items` 识别为空或失效的问题！）。
     2. 若 `img.isEmpty()`，检查 `clipboard.availableFormats()`：
        - 检查 `FileNameW`（Windows `CF_HDROP` 文件路径，UTF-16LE 去末尾 `\0`），若指向本地存在的合法图片文件（扩展名在 `ALLOWED_IMAGE_EXTENSIONS`），直接读取文件字节返回；
        - 检查 `text/html` 中 `<img ... src="file:///...">` 匹配出的本地图片路径（QQ 截图常见格式），解码 URL 并读取本地图片字节返回。
     3. 均无图片时返回 `null`。
   - 同时提供一个同步检测通道 `clipboard:hasImageSync`（`ipcMain.on` + `event.returnValue`），检查原生剪贴板是否包含非空位图或有效图片文件路径（耗时 < 2ms）。
   - **渲染层粘贴策略（`TodoWorkspace.tsx`）**：
     - 统一封装 `extractPastedImages(e: React.ClipboardEvent, platform)`：
       1. 先扫描 `e.clipboardData.items`（含 `item.type.startsWith('image/')` 或文件扩展名属于图片）与 `e.clipboardData.files`；
       2. 若未扫到文件，同步调用 `platform.attachments.hasClipboardImageSync()`（若当前剪贴板原生位图非空，或 `text/plain` 为空且存在原生图片文件）：一旦确认存在图片，立刻 `e.preventDefault(); e.stopPropagation();`，随后异步调用 `platform.attachments.readClipboardImage()` 拿回字节数据；
       3. 若剪贴板仅含普通文字，**绝不拦截**，保障正常文字粘贴 100% 不受影响。
2. **图片灯箱右键复制（`attachments:copyToClipboard`）**：
   - 主进程根据 `relativePath` 经 `attachmentStore.resolveSafeAttachmentPath()` 校验并读取文件字节，使用 `nativeImage.createFromBuffer(bytes)` 创建图像对象（规避 Windows 中文路径下 `createFromPath` 偶尔返回空图的坑），调用 `clipboard.writeImage(image)` 写入系统剪贴板。
   - 渲染层 `ImageLightboxModal.tsx` 在大图 `<img>` 上绑定 `onContextMenu`，弹出复用组件 `ContextMenu`（菜单项：`复制图片`），并监听 `Ctrl+C` 快捷复制，复制成功弹 Toast 提示 `已复制图片到剪贴板`。

### 5.2 独立工作区小窗架构（最多 1 个）
1. **主进程管理（`electron/main.ts`）**：
   - 维护单一引用 `let detachedWindow: BrowserWindow | null = null;`。
   - IPC：`window:openDetached(projectId: string, tab: WorkspaceTab): Promise<OpenDetachedWindowResult>`：
     - 校验 `projectId` 对应未删除项目存在；
     - 若 `detachedWindow` 不存在或已销毁：新建 `BrowserWindow`（默认 `760 × 640`，最小 `520 × 440`，`autoHideMenuBar: true`，标题 `DevMemo · 开发备忘录 version_0.0.1-c - <项目名>`），加载入口页并带查询参数 `?window=detached&projectId=<id>&tab=<tab>`；返回 `{ opened: true, replaced: false }`。
     - 若 `detachedWindow` 已存在（严格限制**最多 1 个独立窗口**）：直接复用该唯一窗口，通过 IPC 事件 `window:switchDetachedTarget` 通知其切换到新的 `{ projectId, tab }`，更新窗口标题并 `restore()` + `focus()` 置前；返回 `{ opened: true, replaced: true }`。
   - 主窗口关闭（`mainWindow.on('closed')`）时若 `detachedWindow` 仍存活则一并安全关闭，避免残留孤立子窗。
   - 当某项目被软删除或彻底删除，若恰好是 `detachedWindow` 当前展示的项目，主进程自动关闭 `detachedWindow`。
2. **多窗口实时状态同步**：
   - 封装 `broadcastDataChanged(senderWebContentsId: number, event: DataChangedEvent)`：在所有写操作 IPC 完成后，向除触发者以外的其他存活窗口发送 `sync:dataChanged`。
   - `AppStateContext` 监听 `platform.window.onDataChanged(event)`，按 `scope` 增量静默刷新本地 React 状态（如在独立小窗勾选待办或编辑笔记，主窗口立即同步统计与内容；在主窗口改字体/主题，独立小窗即时同步生效）。
3. **两个右键触发入口**：
   - **入口 1（项目列表右键）**：在主窗口且 `activeProjectId !== null`、非回收站模式下，对**其他项目卡片**（`project.id !== activeProjectId`）右键菜单最上方增加**「独立窗口打开」**，打开后默认视图遵循当前 `settings.projectOpenTabMode` 设置（`始终待办` 或 `project.lastTab`）。
   - **入口 2（视图切换器右键）**：在主窗口的 `WorkspaceTopBar` 中，右键点击 `{待办}` 或 `{笔记}` 切换按钮，弹出右键菜单「在独立窗口打开「待办」工作区」/「在独立窗口打开「笔记」工作区」，立即以独立小窗打开当前项目的对应视图。
4. **独立小窗界面呈现**：
   - `App.tsx` 检测 `windowMode === 'detached'` 时，不渲染 `Sidebar` 与 `MainLayout` 分栏，直接全窗渲染当前项目的 `TodoWorkspace` 或 `NoteWorkspace`（顶栏右侧补充项目名标识胶囊，支持在独立小窗内照常切换待办/笔记、搜索、粘贴图片、编辑、打开图片灯箱、归档与软删）。

---

## 6. 界面布局、交互与样式精确规格

### 6.1 版本号展示
- **Windows 窗口标题栏**：`DevMemo · 开发备忘录 version_0.0.1-c`（覆盖 `index.html <title>` 与 `electron/main.ts` 的 `BrowserWindow.title`）。
- **左侧导航栏顶区品牌标识**：在 `DevMemo` 文字右侧紧邻展示低调紧凑胶囊 `.brand-version`（文案 `v0.0.1-c`，悬浮 `title="version_0.0.1-c"`）。

### 6.2 字体大小三档缩放（`小` / `中` / `大`）
- 在 `document.documentElement` 维护属性 `data-font-size="small" | "medium" | "large"`（默认 `medium`，与 `v0.0.1-b` 100% 保持一致）。
- 通过 CSS 变量精准作用于**项目列表滚动区**（`.sidebar-list`）与**内容区**（待办树 + 笔记画布），不影响顶栏/底栏固定几何高度：

| 区域 / 元素 | `small`（小，-1号） | `medium`（中，默认 / v0.0.1-b） | `large`（大，+1号） |
| :--- | :--- | :--- | :--- |
| 项目标题 `--fs-project-title` | `12.5px` | `14px` | `16px` |
| 项目简介 `--fs-project-desc` | `11px` | `12px` | `13.5px` |
| 项目统计 `--fs-project-count` | `10.5px` | `11.5px` | `13px` |
| 待办正文/输入框 `--fs-todo-body` | `12.5px` (行高 `18px`) | `14px` (行高 `20px`) | `16px` (行高 `24px`) |
| 待办时间戳 `--fs-todo-meta` | `10px` | `11px` | `12.5px` |
| 笔记正文/Markdown `--fs-note-body` | `12.5px` (行高 `20px`) | `14px` (行高 `22px`) | `16px` (行高 `26px`) |
| 笔记时间戳 `--fs-note-meta` | `10.5px` | `11.5px` | `13px` |

- `NoteWorkspace.tsx` 根据 `settings.uiFontSize` 动态取 `lineHeightPx`（`20` / `22` / `26`），折叠判定阈值 `lineHeightPx * 2 + 4`，并在 `uiFontSize` 变更时重新执行 `measureOverflow()` 与 `autoResizeNoteTextarea()`；CSS 中 `.note-collapsed-preview` 与 `.note-preview-content.is-collapsed` 使用 `max-height: calc(var(--note-line-height) * 2)`。

### 6.3 顶栏与底栏像素级高度严格对齐
在 `theme.css` / `app.css` 定义全局布局高度常量：
```css
:root {
  --header-row-height: 44px;
  --header-total-height: 88px;   /* 第1行 44px + 第2行 44px = 88px，与 .sidebar-header 总高完全一致 */
  --bottom-bar-height: 54px;     /* .sidebar-footer 与 .todo-composer-dock 单行默认高度完全一致 */
}
```
1. **顶栏对齐（`88px` 水平基准线）**：
   - `.sidebar-header`：`height: var(--header-total-height); padding: 0 14px; display: flex; flex-direction: column; justify-content: center;` 内部两行（`.brand-row` `44px` + `.sort-row` `44px`），底边框 `1px solid var(--border-subtle)`。
   - `.workspace-header`（待办与笔记完全同构）：
     - **第一行（`.workspace-top-row`）**：`height: var(--header-row-height); padding: 0 20px;`
       - 左侧区域（`.workspace-top-left`）：`[待办 | 笔记]` 视图切换器；**笔记视图下紧邻其右侧**放置 `{文本编辑}` / `{预览}` / `|` / `{全部展开}` / `{显示归档}` 按钮组（高度统一为 `30px` 与视图切换器齐平）。
       - 右侧区域（`.workspace-stats-group`）：统计胶囊组（独立小窗额外显示项目名称胶囊）。
     - **第二行（`.workspace-search-row`）**：`height: var(--header-row-height); padding: 0 20px; border-top: 1px solid var(--border-subtle);`
       - 待办视图与笔记视图均放置统一的**工作区搜索栏**（搜索图标 + 输入框 `height: 28px` + 命中计数胶囊 + 清除按钮；笔记视图删去原有 `Enter 行内换行 · Ctrl+Enter 新段落` 文案）。
       - `44px + 44px = 88px`，与 `.sidebar-header` 底边线左右齐平！
2. **底栏对齐（`54px` 水平基准线）**：
   - `.sidebar-footer`：`height: var(--bottom-bar-height); min-height: var(--bottom-bar-height); padding: 0 12px; border-top: 1px solid var(--border-subtle);` 左侧紧凑个人资料入口（头像 `28px × 28px`），右侧并排放置「回收站按钮」与「软件设置按钮」。
   - `.todo-composer-dock`：`min-height: var(--bottom-bar-height); padding: 8px 20px; border-top: 1px solid var(--border-subtle);` 内含 `.quick-add-textarea`（`min-height: 36px`）与 `.todo-composer-submit`（`height: 36px`），单行态精确等于 `54px`（`8 + 36 + 8 + 1px border + 1px rounding = 54px`，使用 `box-sizing: border-box` 精确核准）。

### 6.4 待办输入态粘贴图片交互
- 在以下 4 处全部支持 `Ctrl+V` 粘贴剪贴板图片（含微信/QQ 截图）：
  1. 聚焦已有待办行 `.todo-row` → 直接保存为该待办附件；
  2. 编辑已有待办文本框 `.todo-edit-textarea` → 直接保存为该待办附件，不丢弃当前未提交的文字编辑；
  3. 新增子项文本框 `.todo-add-child-textarea` → 暂存到子项草稿的「待提交图片预览条」（缩略图 + 删除 `×`），按 `Enter` 或点击「添加」提交子项时自动保存为该新子项的附件（若仅粘贴了图片未输入文字，自动使用 `"图片备注"` 作为内容兜底）；
  4. 底部待办输入坞 `.quick-add-textarea` → 暂存到底部草稿的「待提交图片预览条」，按 `Enter` 或点击「添加待办」时自动保存为新 L1 待办的附件。

### 6.5 笔记末行失焦自动新建 & 段落归档
- **末行失焦自动新建**：
  - 仅在 `viewMode === 'edit'` 且非搜索态（`searchQuery.trim() === ''`）触发；
  - 当最后一条可见未归档段落触发 `onBlurParagraph(id, draft)` 时，若 `draft.trim().length > 0` 且本次失焦不是由 `Ctrl+Enter` 拆分、删除或归档引起（通过 `suppressAutoAppendRef` 标记）：先保存改动，再静默调用 `createNoteParagraph('', id)` 在底部追加新空白行（不调用 `setPendingFocus`，不抢走用户点击位置焦点）。
- **段落归档**：
  - 每个 `NoteParagraphRow` 尾部操作区：时间戳 / 展开按钮 + **归档/取消归档按钮**（`Archive` / `ArchiveRestore`） + **删除按钮**（`Trash2`）。
  - 归档段落显示微弱灰底与 `已归档` 小标签；当 `显示归档` 关闭且未搜索时隐藏；当用户在搜索框输入非空关键词时，自动临时开启 `显示归档`（清空搜索时恢复搜索前的开关状态）。

### 6.6 回收站模式（`RecycleBinWorkspace.tsx` + 全局黑白主题）
- **进入/退出**：点击导航栏底区设置按钮旁的「回收站」图标按钮切换 `isRecycleBinMode`（支持高亮激活态 + 回收站总数角标）；在回收站模式顶栏提供明显的「退出回收站」按钮。
- **全局黑白色调**：
  - 激活时在 `document.documentElement` 设置 `data-recycle-bin="true"`；
  - CSS 为 `.app-shell`、`.modal-backdrop`、`.context-menu`、`.toast-container`、`.lightbox-backdrop`、`.project-desc-popover` 施加 `filter: grayscale(100%)`（不作用于 `html` 以彻底规避 `position: fixed` 包含块副作用），同时覆写 `--accent` 系变量为中性深灰，确保整屏呈现纯正黑白色调。
- **视图布局**：
  - **左侧导航栏**：顶区显示「回收站模式」标题与「退出回收站」按钮；列表区提供分类筛选（`全部`、`已删除的项目`、`已删除的待办`、`已删除的笔记`）以及按现有项目筛选（列出含已删待办/笔记的现有项目）。
  - **右侧主区域（`RecycleBinWorkspace`）**：顶栏保持相同双行 `88px` 高度（第一行：分类切换 + 数量统计 +「清空回收站」按钮；第二行：回收站内搜索栏），主体区按分组清晰展示每条已删项目 / 现有项目已删待办 / 现有项目已删笔记（含所属项目名、内容预览、删除时间），每条提供「**恢复**」与「**彻底删除**」（仅彻底删除 / 清空回收站保留二次确认弹窗）。

---

## 7. Windows 一键安装包设计（`installer/` & `scripts/build-installer.mjs`）

### 7.1 技术选型
- 利用 Windows 系统内置 .NET Framework 4.x 编译器 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`，将图形化 WinForms 安装程序源码 `dev-memo/installer/DevMemoInstaller.cs` 与打包好的 `DevMemo-win32-x64.zip`（**严格排除 `data/` 目录**）内嵌编译为单个自解压可执行安装包：`DevMemo-Setup-version_0.0.1-c.exe`。
- 零第三方打包依赖、离线 100% 可复现构建、无需目标用户安装任何额外运行库。

### 7.2 安装与升级行为规范
1. **默认路径记忆**：读取注册表 `HKCU\Software\DevMemo\InstallDir` 作为默认安装目录，首次安装默认 `%LOCALAPPDATA%\DevMemo`，允许用户浏览更改。
2. **同路径升级覆盖 & 保留本地数据**：
   - 自动检测目标目录是否存在 `DevMemo.exe` 或 `data/`，若存在则在界面醒目提示「检测到旧版本，将在当前路径执行覆盖升级，完整保留本地数据（`data/`）」。
   - 检测是否有运行中的 `DevMemo.exe` 位于目标安装目录内，如有则提示用户并自动结束该进程，等待文件句柄释放后继续。
   - 清理旧程序文件时**白名单严格跳过 `data` 目录**（既不删除 `data/`，也不覆盖 `data/devmemo.db` 与 `data/attachments/`），再将新版本全部程序文件完整解压覆盖至目标目录。
   - 写入注册表 `HKCU\Software\DevMemo\InstallDir` 与 `HKCU\Software\DevMemo\Version = "version_0.0.1-c"`。
3. **快捷方式与启动**：
   - 勾选「创建桌面快捷方式」（默认勾选）：通过 `WScript.Shell` COM 在当前用户桌面创建 `DevMemo · 开发备忘录.lnk`（指向 `<InstallDir>\DevMemo.exe`，`WorkingDirectory = <InstallDir>`），同步在开始菜单创建快捷方式。
   - 勾选「安装完成后立即启动 DevMemo」（默认勾选）。
4. **静默测试参数支持**：支持命令行 `/S /D="<目录>"`（可选 `/NODESKTOP`）用于自动化验证全新安装与覆盖升级保留数据场景。

---

## 8. 端口与 IPC 契约增量清单

| 通道名 | 方向 | 说明 |
| :--- | :--- | :--- |
| `projects:updateLastTab` | R → M | 更新项目最后停留视图标签（不改 `updated_at`） |
| `notes:setArchived` | R → M | 切换笔记段落归档状态 |
| `clipboard:hasImageSync` | R → M (sync) | 同步判断原生剪贴板是否含图片位图/图片文件 |
| `clipboard:readImage` | R → M | 经 Electron 原生剪贴板读取截图位图或本地图片文件字节 |
| `attachments:copyToClipboard` | R → M | 将本地附件图片写入系统剪贴板（灯箱右键复制） |
| `recycleBin:list` | R → M | 获取回收站快照（已删项目 + 现有项目已删待办 + 现有项目已删笔记） |
| `recycleBin:restoreProject` | R → M | 恢复已删项目及同批次连带子数据 |
| `recycleBin:restoreTodo` | R → M | 恢复现有项目下已删待办（含同批次子树与必要祖先） |
| `recycleBin:restoreNote` | R → M | 恢复现有项目下已删笔记段落 |
| `recycleBin:purgeProject` | R → M | 彻底删除项目及物理图片文件 |
| `recycleBin:purgeTodo` | R → M | 彻底删除待办子树及物理图片文件 |
| `recycleBin:purgeNote` | R → M | 彻底删除笔记段落 |
| `recycleBin:empty` | R → M | 清空回收站并清理关联物理图片文件 |
| `backup:exportAll` | R → M | 全量数据打包导出为 `.zip` |
| `backup:importAll` | R → M | 选择 `.zip` 校验并全量导入覆盖（含导入前备份） |
| `window:openDetached` | R → M | 打开或切换唯一独立工作区小窗（最多 1 个） |
| `window:switchDetachedTarget` | M → R | 通知已打开的独立小窗切换项目/视图 |
| `sync:dataChanged` | M → R | 主进程向其他窗口广播数据变更以实时同步 |

---

## 9. 新增标准术语预登记（完成后同步至 `TERMINOLOGY.md` 与 `highlevel.md`）

| 标准中文术语 | 英文 / 代码标识 | 所属文件 | 定义说明 |
| :--- | :--- | :--- | :--- |
| **版本号标识** | `AppVersionBadge` / `APP_VERSION` | `types.ts`, `main.ts`, `Sidebar.tsx` | 显示在窗口标题栏软件名旁及侧栏品牌标识旁的当前版本号 |
| **字体大小档位** | `FontSizeScale` (`small` / `medium` / `large`) | `types.ts`, `SettingsModal.tsx` | 控制项目列表滚动区与内容区字号三档切换（默认 `medium`） |
| **项目默认打开页策略** | `ProjectOpenTabMode` (`always_todo` / `last_visited`) | `types.ts`, `SettingsModal.tsx` | 控制点击项目时固定进待办页还是恢复离开前最后页面 |
| **全量数据备份与导入** | `BackupService` | `backupService.ts`, `SettingsModal.tsx` | 将 SQLite 数据库与全部图片附件打包为 `.zip` 用于跨设备迁移 |
| **独立工作区小窗** | `DetachedWorkspaceWindow` | `electron/main.ts`, `App.tsx` | 右键其他项目或视图切换按钮开启的独立编辑窗口（全局最多 1 个） |
| **工作区搜索栏** | `WorkspaceSearchBar` / `.workspace-search-row` | `TodoWorkspace.tsx`, `NoteWorkspace.tsx` | 位于工作区顶栏第二行（44px）的内容检索栏，支持归档/已完成自动纳入与逆序分组排序 |
| **笔记段落归档** | `NoteParagraphArchive` (`isArchived`) | `NoteWorkspace.tsx`, `sqliteStore.ts` | 将笔记段落标记归档以减少日常干扰，配合顶栏「显示归档」开关控制显隐 |
| **显示归档开关** | `NoteShowArchivedToggle` | `NoteWorkspace.tsx` | 位于笔记顶栏第一行「全部展开」旁的开关按钮（默认关闭，搜索时自动开启） |
| **回收站模式** | `RecycleBinMode` / `RecycleBinWorkspace` | `RecycleBinWorkspace.tsx`, `Sidebar.tsx` | 通过导航栏底区回收站按钮切换的黑白视觉管理模式，集中查看、恢复或彻底删除软删项目/待办/笔记 |
| **一键安装包** | `DevMemoInstaller` | `installer/DevMemoInstaller.cs`, `scripts/build-installer.mjs` | 自解压图形化安装程序，支持同路径覆盖升级并保留本地 `data/` 目录及创建桌面快捷方式 |

---

## 10. 验证与验收标准

1. **自动化验证**：
   - `npm run typecheck` 零错误；
   - `npm run test` 全量通过（覆盖既有 24 项用例 + 新增 `searchEngine`、`sqliteStore` 归档/lastTab/回收站恢复与彻底删除、`backupService` ZIP 打包校验与导入测试）；
   - `npm run build`、`npm run package`、`npm run installer` 全部成功；
   - 静默测试一键安装包全新安装 + 在 `data/` 写入测试数据库与图片后执行同路径覆盖升级，验证 `data/` 完整保留且桌面快捷方式生成正确。
2. **实机与界面截图验收**：
   - 窗口标题栏与侧栏版本号显示正确；
   - 顶栏两行等高（44+44=88px）与左侧导航栏顶区对齐；底栏（导航栏底区与底部待办输入坞）等高（54px）对齐；
   - 字体大小 `{小}` / `{中}` / `{大}` 实时生效；
   - 笔记归档/显示归档、搜索自动开启显示归档与排序、末行失焦自动新建段落行；
   - 待办搜索排序、输入态 `Ctrl+V` 粘贴图片、灯箱右键复制图片；
   - 右键其他项目 / 右键视图切换器打开独立小窗（最多 1 个且数据实时同步）；
   - 卡片 0.2s 按住拖拽；
   - 删除无二次确认直接进回收站、回收站全局黑白色调、恢复与彻底删除正常。

---

## 11. 主控审核修复记录与实机验收结论

### 11.1 审核发现与主控直接修复（4 处）
1. **图片灯箱右键菜单层级遮挡修复（`src/ui/styles/app.css`）**：将 `.context-menu` 的 `z-index` 从 `1200` 调整至 `1450`（高于 `.lightbox-backdrop` 的 `1400`），避免灯箱打开时右键「复制图片」菜单被遮挡。
2. **待办行/编辑态贴图事件冒泡吞噬修复（`src/ui/workspace/TodoWorkspace.tsx`）**：修正待办粘贴事件在子输入框与父行之间的拦截顺序，确保任意编辑/新增输入态均可稳定接收原生剪贴板图片而不误吞普通文本粘贴。
3. **独立小窗窗口标题动态同步修复（`electron/main.ts`、`src/ui/App.tsx`）**：独立小窗创建与 `window:switchDetachedTarget` 切换项目时同步更新 `document.title` 与原生窗口标题为 `DevMemo · 开发备忘录 version_0.0.1-c - <项目名>`。
4. **底部待办输入坞在「大号字体」下严格保持 `54px` 高度对齐（`src/ui/styles/app.css`）**：微调 `.quick-add-textarea` 内边距与行高计算，确保「小 / 中 / 大」三档字号下单行输入坞与左侧 `导航栏底区` 始终维持 `54px` 像素级齐平。

### 11.2 自动化与实机截图验收结果
- **静态类型检查**：`npm run typecheck`（`tsc --noEmit` + `tsc -p tsconfig.electron.json --noEmit`）0 错误。
- **完整单元测试**：`npm run test`（Vitest）全量通过（6 个测试文件共 **41 项用例**全绿：涵盖既有 24 项用例 + 新增 17 项 `searchEngine`、`sqliteStore` 迁移/归档/`last_tab`/回收站批次恢复与清理、`backupService` PKZIP 编解码与防路径穿越校验）。
- **构建与一键安装包验证**：
  - `npm run build`、`npm run package`、`npm run installer` 全流程零报错、零警告完成；
  - 隔离目录静默实测验证 `DevMemo-Setup-version_0.0.1-c.exe` 全新安装 + 写入 `data/` 测试库与图片附件后同路径覆盖升级：旧进程自动关闭、程序文件完整更新且冗余旧文件清理、`data/devmemo.db` 与 `data/attachments/` 100% 完好无损、桌面与开始菜单快捷方式正常生成。
- **实机打包程序 E2E 与 8 张界面截图验收（`27 / 27` 全部通过）**：
  - 实机启动打包产物 `DevMemo.exe`，逐项验证并截图视觉复核：主工作区待办视图（顶栏 `88px` 齐平、底栏 `54px` 齐平、标题与品牌版本号）、图片灯箱右键菜单（`z-index: 1450 > 1400`）及原生剪贴板写入/读回闭环（6831 字节 PNG）、软件设置弹窗、大号字体模式（底栏保持 `54px` 齐平）、笔记工作区（顶栏 `88px`、按钮组上移第一行、末行失焦自动新建空白行）、笔记搜索（自动开启显示归档、未归档优先、同组逆序）、独立工作区小窗（无侧栏 + 项目胶囊 + 全局最多 1 个切换验证）、回收站全局黑白模式（免确认软删、三类分组展示与一键恢复退出）。

