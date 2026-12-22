# DevMemo（开发备忘录）`version_0.0.1-b` 版本修改设计文档

> **目标版本**：`version_0.0.1-b`  
> **基准版本**：`version_0.0.1-a`  
> **配套术语基准**：[`TERMINOLOGY.md`](../../TERMINOLOGY.md)（标准术语库独立对照副本）  
> **适用范围**：本设计文档面向本次版本更新的全栈代码实现、单元测试及实机界面验收。

---

## 1. 变更总览（需求映射清单）

| 编号 | 模块领域 | 需求摘要 | 涉及核心文件 |
| :--- | :--- | :--- | :--- |
| **R1** | 架构与术语 | 建立标准术语库（`highlevel.md` + 独立对照副本 `TERMINOLOGY.md`）；取消新建项目时的模式选择，**待办与笔记合并在同一项目下**；打开项目右侧默认进入待办视图，顶部左上角增加「待办 / 笔记」视图切换器 | `types.ts`, `adapters.ts`, `sqliteStore.ts`, `AppStateContext.tsx`, `App.tsx`, `CreateProjectModal.tsx`, `WorkspaceTopBar.tsx`, `exportService.ts`, `exportFormatter.ts` |
| **R2** | 整体 UI 扁平化 | **左侧项目导航栏**与**右侧主工作区**取消浮起卡片（无外边距、无圆角、无投影阴影），与主窗口底层同图层平铺贴合 | `MainLayout.tsx`, `app.css`, `theme.css` |
| **R3** | 左侧项目列表增强 | ① **长按 1 秒拖拽换序**（达 1 秒卡片 UI 上浮提示可拖动，松开落盘）；② 右键菜单新增**置顶固定 / 取消置顶**；③ 右键菜单新增**编辑项目简介（限 300 字）**，项目名下方单行小字省略展示，鼠标悬停项目名称时右侧弹出主题统一的小矩形简介浮窗 | `types.ts`, `adapters.ts`, `projectSorter.ts`, `sqliteStore.ts`, `main.ts`, `preload.ts`, `bridgeTypes.ts`, `electronPlatformAdapter.ts`, `AppStateContext.tsx`, `Sidebar.tsx`, `ProjectDescriptionModal.tsx`, `app.css` |
| **R4** | 右侧待办视图改版 | ① 顶栏删去项目名编辑、模式标签与备注区，第一行左侧替换为「待办 / 笔记」视图切换器，高度与右侧统计胶囊严格一致；② 「添加待办」输入区移至下方**固定置底**；③ 输入/编辑待办时输入框随文字自动换行增高；④ 每条待办「新增子项」左侧新增**编辑按钮（笔形图标）**，点击按钮或双击待办均可进入编辑态 | `WorkspaceTopBar.tsx`, `TodoWorkspace.tsx`, `app.css` |
| **R5** | 右侧笔记视图改版 | ① 顶栏第一行与待办视图完全同高同构（左：视图切换器，右：段数/字数统计），删去项目名/备注与右上角「新建段落」按钮；② 顶栏第二行独立放置 `{文本编辑}` / `{预览}` / `{全部展开}`；③ 正文改为**单个紧凑一体化矩形画布**（类代码编辑器风格，按段落分行，每段创建时间戳标在段落末尾） | `WorkspaceTopBar.tsx`, `NoteWorkspace.tsx`, `app.css` |
| **R6** | 快捷键体系重构 | ① **待办视图**：`Enter` 提交当前待办并自动切到下一个待办（`Shift+Enter` 段内换行）；② **笔记视图**：`Enter` 行内回车换行，`Ctrl+Enter`（兼容 `Cmd+Enter`）创建/切分新段落并记录新时间戳 | `TodoWorkspace.tsx`, `NoteWorkspace.tsx` |
| **R7** | 笔记样式与悬停高亮设置 | 笔记各段落之间以**全局统一浅灰线**分隔，取消交替明暗（斑马纹）底色；**软件设置弹窗**新增「笔记段落悬停高亮」开关（**默认开启**） | `types.ts`, `sqliteStore.ts`, `SettingsModal.tsx`, `NoteWorkspace.tsx`, `app.css`, `theme.css` |
| **R8** | 笔记长段落默认折叠与全部展开 | ① 单个段落（`Ctrl+Enter` 划分的一块）内部内容**超过 2 行**时默认收起仅显示前 2 行；② 收起态**隐藏时间戳**，原位置替换为**「展开」按钮**；③ 单段展开为**单向单次展开**（展开后显示全文与时间戳，不提供收起按钮，切换别的项目再切回来恢复默认收起）；④ 顶栏第二行按钮组 `{文本编辑}` / `{预览}` 互斥切换（预览可见 Markdown 效果），`{全部展开}` 为同排开关按钮（点击高亮展开当前项目全部收起行，再点恢复收起，在编辑与预览下均生效，切换项目自动重置） | `NoteWorkspace.tsx`, `app.css` |

---

## 2. 领域模型与数据层设计

### 2.1 类型定义变更（`src/domain/models/types.ts`）

1. 新增常量与联合类型：
   ```ts
   export type WorkspaceTab = 'todo' | 'note';
   export type ProjectSortBy = 'manual' | 'created_at' | 'updated_at' | 'title';
   export const MAX_PROJECT_DESCRIPTION_LENGTH = 300;
   ```
   > `ProjectMode`（`'todo' | 'note'`）保留用于向后兼容旧数据库记录与历史导出字段，不再限制项目能力。

2. `Project` 接口扩展：
   ```ts
   export interface Project {
     id: string;
     title: string;
     description: string;
     /** 历史兼容字段，v0.0.1-b 起所有项目均同时支持待办与笔记 */
     mode: ProjectMode;
     isPinned: boolean;
     pinnedAt: number | null;
     manualOrder: number;
     createdAt: number;
     updatedAt: number;
     deletedAt: number | null;
     syncVersion: number;
     syncStatus: SyncStatus;
   }
   ```

3. `AppSettings` 与键名扩展：
   ```ts
   export interface AppSettings {
     layoutLeftPaneRatio: number;
     todoIncompleteSort: SortOrder;
     todoCompletedSort: SortOrder;
     todoAutoCompleteParent: boolean;
     projectSortBy: ProjectSortBy;
     projectSortOrder: SortOrder;
     uiTheme: ThemeMode;
     noteHoverHighlight: boolean; // 新增：默认 true
   }

   export const APP_SETTING_KEYS = {
     // ...保留既有键名
     NOTE_HOVER_HIGHLIGHT: 'note.hover_highlight',
   } as const;

   export const DEFAULT_APP_SETTINGS: AppSettings = {
     // ...保留既有默认值
     noteHoverHighlight: true,
   };
   ```

### 2.2 端口契约与 IPC 扩展

涉及文件：`src/domain/ports/adapters.ts`、`src/platform/electron/bridgeTypes.ts`、`src/platform/electron/electronPlatformAdapter.ts`、`electron/preload.ts`、`electron/main.ts`。

1. `CreateProjectInput`：
   ```ts
   export interface CreateProjectInput {
     title: string;
     description?: string;
     /** 可选，默认 'todo'（仅用于数据库旧列兼容） */
     mode?: ProjectMode;
   }
   ```
2. `UpdateProjectInput`：
   ```ts
   export interface UpdateProjectInput {
     id: string;
     title?: string;
     description?: string;
     isPinned?: boolean;
   }
   ```
3. `IStorageAdapter` / `DevMemoBridge` / IPC 新增批量重排接口：
   - 方法签名：`reorderProjects(orderedIds: string[]): Promise<ProjectWithStats[]>`
   - IPC 通道名：`projects:reorder`
   - 语义：事务内依次为传入的 `orderedIds` 赋 `manual_order = index`（从 `0` 开始），并对未包含在列表中的其他未删除项目保持相对顺序顺延；同步 `sync_version = sync_version + 1, sync_status = 'dirty'`，**注意不修改 `updated_at`**，避免拖拽排序污染“按更新时间”排序。

### 2.3 SQLite 存储与无损迁移（`electron/storage/sqliteStore.ts`）

1. **DDL 与前向幂等迁移（`initializeSchema`）**：
   - `projects` 建表语句包含 `is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1))`、`pinned_at INTEGER NULL`、`manual_order INTEGER NOT NULL DEFAULT 0`。
   - 对既有 `v0.0.1-a` 老数据库执行幂等迁移：
     - 若缺 `is_pinned` 列：`ALTER TABLE projects ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;`
     - 若缺 `pinned_at` 列：`ALTER TABLE projects ADD COLUMN pinned_at INTEGER NULL;`
     - 若缺 `manual_order` 列：`ALTER TABLE projects ADD COLUMN manual_order INTEGER NOT NULL DEFAULT 0;`，并立即按 `created_at DESC` 为现有所有行初始化连续 `manual_order = 0, 1, 2, ...`。
   - **解除旧版模式互斥约束**：
     - 迁移时执行 `DROP TRIGGER IF EXISTS trg_projects_immutable_mode;`（旧库已建的触发器会被平滑移除）。
     - 删除 `createTodo()` 中 `if (project.mode !== 'todo') throw ...` 的拦截检查。
     - 删除 `createNoteParagraph()` 中 `if (project.mode !== 'note') throw ...` 的拦截检查。
     - 删除 `updateProject()` 中对 `assertImmutableProjectMode` 的强制拦截。
2. **项目简介字数校验**：
   - `createProject` 与 `updateProject` 对 `description` 做 `.trim()` 后校验长度：若 `description.length > MAX_PROJECT_DESCRIPTION_LENGTH`（300），抛出明确错误 `'项目简介不能超过 300 字。'`。
3. **新建项目（`createProject`）**：
   - `mode` 默认 `'todo'`（兼容旧列 `CHECK (mode IN ('todo', 'note'))`）。
   - `manual_order` 取 `COALESCE(MIN(manual_order), 1) - 1`（让新建项目在自定义排序下自动位于非置顶区最前面，体验符合直觉）。
   - 不必强制在新建时插入空笔记段落（当用户切到该项目的「笔记」视图且发现 `paragraphs.length === 0` 时，由 `NoteWorkspace` 自动按需初始化首段）。
4. **更新项目（`updateProject`）**：
   - 支持更新 `title`、`description`、`isPinned`。
   - 若传入 `isPinned` 且与旧值不同：更新 `is_pinned = isPinned ? 1 : 0`、`pinned_at = isPinned ? now : null`；仅切换置顶状态时可不强改 `updated_at`（或仅在标题/简介变更时改 `updated_at`）。
5. **批量重排（`reorderProjects(orderedIds)`）**：
   - 在单个 `withTransaction` 内更新每个有效项目 `SET manual_order = ?, sync_version = sync_version + 1, sync_status = 'dirty'`，返回最新 `listProjects()`。
6. **设置持久化（`seedDefaults` / `getSettings` / `updateSettings`）**：
   - `seedDefaults` 增加 `[APP_SETTING_KEYS.NOTE_HOVER_HIGHLIGHT, 'true']`。
   - `getSettings` 读取 `note.hover_highlight`：若缺失则默认 `true`（仅当明确为 `'false'` 或 `'0'` 时返回 `false`）。
   - `updateSettings` 支持写入 `patch.noteHoverHighlight`。

### 2.4 项目排序引擎（`src/domain/services/projectSorter.ts`）

`sortProjects(projects, sortBy, sortOrder)` 升级规则：

1. **第一优先级（绝对置顶）**：`isPinned === true` 的项目**永远排在** `isPinned === false` 之前，不受任何排序方式和升降序影响。
2. **同分组内排序**：
   - 若 `sortBy === 'manual'`：按 `a.manualOrder - b.manualOrder`（升序，小在前）；相等时按 `b.createdAt - a.createdAt`，最后按 `a.id.localeCompare(b.id)`。
   - 若 `sortBy === 'title'`：按 `zh-CN` 本地化标题排序（乘以 `sortOrder` 方向）。
   - 若 `sortBy === 'updated_at'`：按 `updatedAt` 排序（乘以 `sortOrder` 方向）。
   - 若 `sortBy === 'created_at'`：按 `createdAt` 排序（乘以 `sortOrder` 方向）。
   - 注意：当两个置顶项目在非 `manual` 排序下字段相同时，可按 `pinnedAt DESC` 再按标题/ID 打破平局，保持稳定无抖动。

### 2.5 统一项目导出（`electron/storage/exportService.ts` & `src/domain/services/exportFormatter.ts`）

1. `ExportService.exportProjectToPath` 不再根据 `project.mode` 过滤数据，而是**始终同时查询**该项目的 `todos`、`attachments` 与 `paragraphs`。
2. `exportFormatter.ts`：
   - `EXPORT_SCHEMA_VERSION = '2.0.0'`。
   - **Markdown 导出**：移除旧的 `- **模式**：...` 行；依次输出「## 待办事项」（含未完成/已完成分组与图片备注）和「## 笔记记录」（含各段落正文与创建时间戳）。若某板块无有效内容，输出简洁占位提示（如 `_暂无待办事项。_` / `_暂无笔记内容。_`）。
   - **JSON 导出**：顶层始终同时包含 `todos`（含 `incomplete`/`completed`/`attachments`）和 `notes`（含 `paragraphs`）两个完整节点，且 `project` 节点增加 `isPinned` 与 `manualOrder`。
   - **HTML 导出**：单文件内同时渲染「待办事项」与「笔记记录」两节；其中笔记记录区同步更新为一体化紧凑矩形容器 + 全局统一浅灰线分隔 + 段落末尾时间戳，去除旧版白/浅蓝交替底色。

---

## 3. 全局状态与工作区切换设计（`AppStateContext.tsx` & `App.tsx`）

1. `AppStateContext` 变更：
   - 新增状态：`activeWorkspaceTab: WorkspaceTab`（默认 `'todo'`）及 setter `setActiveWorkspaceTab(tab: WorkspaceTab): void`。
   - 新增方法：`reorderProjects(orderedIds: string[]): Promise<void>`（调用 `platform.storage.reorderProjects` 并同步更新 `projects` 状态，若当前 `settings.projectSortBy !== 'manual'`，同步调用 `updateSettings({ projectSortBy: 'manual' })`）。
   - `createProject(title: string, description: string)`：移除 `mode` 必填参数；创建成功后选中新项目并将 `activeWorkspaceTab` 设为 `'todo'`。
   - `updateProject(id, patch)`：`patch` 扩展为 `{ title?: string; description?: string; isPinned?: boolean }`。
   - `loadProjectData(project)`：**并行加载** `listTodosByProject`、`listAttachmentsByProject`、`listNoteParagraphsByProject` 三份数据并写入 state，不再受 `project.mode` 分支控制。
   - `selectProject(id)`：
     - 当选中项目发生变化（`id !== activeProjectIdRef.current`）时，**强制重置 `setActiveWorkspaceTab('todo')`**，保证点开任意项目右侧默认展示「待办」视图。
     - 启动 `boot()` 默认选中首个项目时，初始 `activeWorkspaceTab` 为 `'todo'`。
2. `App.tsx` 变更：
   - 欢迎空态文案更新为：“在左侧创建一个项目开始记录：每个项目均同时包含「待办」（三级树 + 图片备注）与「笔记」（紧凑段落 + Markdown 预览）。”
   - 右侧主工作区渲染条件改为依据 `activeWorkspaceTab`：
     ```tsx
     activeWorkspaceTab === 'todo' ? (
       <TodoWorkspace key={activeProject.id} project={activeProject} />
     ) : (
       <NoteWorkspace key={activeProject.id} project={activeProject} />
     )
     ```
   - 注意：因为 `NoteWorkspace` 绑定了 `key={activeProject.id}` 且只在 `activeWorkspaceTab === 'note'` 时挂载，切换到其他项目再切回来时，其本地折叠/展开态（`expandedIds`、`expandAll`）天然清空并恢复默认收起！

---

## 4. UI 与交互详细设计

### 4.1 整体 UI 同图层扁平化（R2）

修改 `MainLayout.tsx`、`src/ui/styles/app.css`、`src/ui/styles/theme.css`：

1. `.app-shell`：
   - `padding: 0;`（取消 `12px` 四周外边距）。
   - `background: var(--bg-surface);`（与左右工作区同图层融为一体，不再露出灰色画布底衬）。
2. `.pane-tile`：
   - `border: none;`
   - `border-radius: 0;`
   - `box-shadow: none;`
   - `background: var(--bg-surface);`
   - 左侧栏 `.pane-left` 保持干净平面，可通过极轻微底色区分或同底色 + 右侧 1px 细分隔线，**严禁浮起阴影、圆角或外边距**。
3. `.splitter-gutter`：
   - 宽度缩窄为 `6px`（`flex: 0 0 6px;`），居中绘制 `1px` 贯穿全高的细分隔线（`background: var(--border-subtle)`）；hover / focus / resizing 时变为 `2px` 宽的 `--accent` 高亮线（取消旧版胶囊块 `.splitter-handle` 的浮起感，改为贴合平面的细竖线）。
   - `MainLayout.tsx` 中宽度计算同步更新：
     - `availableWidth = rect.width - 6`
     - `rawLeft = e.clientX - rect.left`
     - `leftWidthStyle = calc((100% - 6px) * ${clampedRatio})`
     - 保持 `MIN_LEFT_PANE_RATIO = 0.25`、`MAX_LEFT_PANE_RATIO = 0.333` 限幅不变。

### 4.2 左侧项目列表增强（R3）

修改 `Sidebar.tsx`、新增 `src/ui/modals/ProjectDescriptionModal.tsx`、`app.css`：

#### 4.2.1 排序工具条
- 下拉框选项顺序：
  - `manual` → `自定义排序`
  - `created_at` → `按创建时间`
  - `updated_at` → `按更新时间`
  - `title` → `按项目名称`
- 当 `projectSortBy === 'manual'` 时，升降序切换按钮可设为禁用态并提示“自定义拖拽排序下按手动顺序展示”。

#### 4.2.2 项目卡片结构
- **不再渲染**旧的单模式角标（`待办` / `笔记` badge）。
- **第一行（`.project-card-top`）**：
  - 左侧：置顶图钉图标（仅 `project.isPinned` 时展示 `Pin` 图标，accent 色）+ `.project-card-title`（单行省略，**鼠标悬停此标题区触发简介浮窗**）。
  - 右侧：双维紧凑统计（例如 `<span className="project-count">{todoIncomplete}/{todoTotal} · {noteCount}段</span>`，等宽数字 `tabular-nums`，清晰简洁不换行）。
- **第二行（仅当 `project.description.trim()` 非空时显示）**：
  - `.project-card-desc`：字号 `12px`，颜色 `var(--text-muted)`，`white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`（严格单行显示，末尾省略号收尾）。

#### 4.2.3 鼠标悬停项目名称 → 右侧弹出简介小矩形浮窗
- 触发条件：
  1. `project.description.trim().length > 0`；
  2. 鼠标进入该项目卡片的**项目名称区域**（`.project-card-title-wrap`，也可覆盖卡片上半部名称区以确保流畅），且当前不在拖拽态、不在重命名态、右键菜单未打开。
  3. 离开名称区域时关闭（可加 `120ms` 防抖，避免鼠标微移导致闪烁；浮窗自身设 `pointer-events: none` 不阻挡用户点击右侧工作区内容）。
- 渲染方式：使用 `createPortal(..., document.body)` 渲染 `.project-desc-popover`，彻底规避 `.sidebar-list` 的 `overflow-y: auto` 裁剪问题。
- 定位算法：
  - 基于对应 `.project-card` 的 `getBoundingClientRect()`：
  - `left = Math.min(cardRect.right + 10, window.innerWidth - 300)`
  - `top = Math.max(10, Math.min(cardRect.top, window.innerHeight - 220))`
- 视觉规范（主题统一）：
  - 宽度 `260px ~ 280px`，最大高度 `220px`，圆角 `8px`；
  - `background: var(--bg-surface)`，`border: 1px solid var(--border-default)`，`box-shadow: var(--shadow-float)`，`color: var(--text-primary)`；
  - 顶部小标题显示项目名称 + `项目简介` 细字标识，下方正文以 `13px`、`line-height: 1.55`、`white-space: pre-wrap; word-break: break-word;` 完整展示 300 字以内内容。

#### 4.2.4 长按 1 秒拖拽换序（Pointer Events 状态机）
- **交互状态机**：
  1. `onPointerDown`（仅左键 `e.button === 0`，排除重命名态）：
     - 记录 `startX`, `startY`, `projectId`, `groupPinned = project.isPinned`。
     - 启动 `1000ms` 定时器（`LONG_PRESS_DELAY_MS = 1000`）。
  2. **等待 1 秒期间（`pointermove` / `pointerup` / `pointercancel`）**：
     - 若指针移动距离 `hypot(dx, dy) > 6` 或提前松开：清除定时器，走正常点击逻辑（松开时由 `onClick` 切换项目）。
  3. **满 1000ms 进入拖拽态（`dragState` 激活）**：
     - 立即关闭可能存在的简介浮窗和右键菜单。
     - 被拖动的卡片添加 `.is-dragging` 类：**UI 上浮**（`transform: translateY(-3px) scale(1.02)`, `box-shadow: 0 12px 28px rgba(15, 23, 42, 0.18)`, `border-color: var(--accent)`, `background: var(--bg-surface)`, `z-index: 20`），同时给整个页面/列表加上 `cursor: grabbing` 与轻量化视觉提示（如卡片右侧/顶部出现微小的抓手图标或“拖动排序中”提示）。
     - 在 `window` 上监听 `pointermove`：遍历当前列表各卡片的 DOM rect，根据 `e.clientY` 定位落点索引 `targetIndex`；**严格限定在同分组内**（置顶项只在置顶段内移动，非置顶项只在非置顶段内移动，拖出分组边界则钳制到本组首/末位）。
     - 在落点对应卡片的顶部或底部渲染高亮蓝色插入指示线（`.is-drop-before` / `.is-drop-after`，`2px solid var(--accent)`）。
  4. **松开指针（`pointerup`）**：
     - 标记 `suppressNextClickRef.current = true`（下一帧清零），避免松手触发误点击。
     - 若位置确实发生变化，计算重排后的全量 `orderedIds`，调用 `reorderProjects(orderedIds)` 持久化并自动切至 `自定义排序`。
     - 清理所有监听与拖拽样式。
- **边界保障**：`window` 失焦或按 `Escape` 立即取消拖拽恢复原状。

#### 4.2.5 右键菜单与项目简介编辑弹窗
- 右键菜单项：
  1. `置顶固定` / `取消置顶`（`Pin` / `PinOff` 图标）→ 调用 `updateProject(project.id, { isPinned: !project.isPinned })`
  2. `编辑项目简介`（`AlignLeft` 图标）→ 打开 `ProjectDescriptionModal`
  3. `重命名项目`（`Pencil` 图标）→ 进入卡片行内重命名态
  4. 分隔线
  5. `导出为 Markdown (.md)` / `导出为 JSON (.json)` / `导出为 HTML (.html)`
  6. 分隔线
  7. `删除项目`（danger）
- `ProjectDescriptionModal.tsx`：
  - 标题：`编辑项目简介`（副标题显示项目名）。
  - 多行 `<textarea rows={5} maxLength={300} />`，下方实时显示 `{draft.length} / 300 字`。
  - 按钮：`清空`（可选）、`取消`、`保存`（支持 `Ctrl+Enter` 快捷保存）。
- `CreateProjectModal.tsx`：
  - **彻底删除**「项目模式」单选卡片组及「创建后项目模式不可修改」提示框。
  - 项目简介改为多行 `<textarea rows={3} maxLength={300} />` 并附带 `{description.length} / 300` 字数统计。

---

### 4.3 右侧统一顶栏组件（`src/ui/workspace/WorkspaceTopBar.tsx`）

待办视图与笔记视图**共用** `WorkspaceTopBar` 渲染第一行，彻底保证尺寸、位置、对齐像素级一致：

```tsx
interface WorkspaceTopBarProps {
  rightSlot: React.ReactNode;
}
```
- **结构**：
  - `.workspace-top-row`：`display: flex; align-items: center; justify-content: space-between; min-height: 46px; padding: 8px 20px; border-bottom: 1px solid var(--border-subtle);`（注：笔记页若紧跟第二行工具栏，可在 `.workspace-header` 底部统一设细边框，第一行与第二行之间保持清晰紧凑间距）。
  - **左侧**：`.workspace-tab-switch`（分段式切换器）：
    - 严格固定总高度 `height: 30px;`（`padding: 2px; border-radius: 8px; background: var(--bg-subtle); border: 1px solid var(--border-subtle);`）。
    - 两个等宽紧凑按钮：`待办`（`CheckSquare` 13px + 文字）、`笔记`（`FileText` 13px + 文字），内部高度 `24px`，字号 `12.5px`，激活态高对比高亮（`background: var(--bg-surface); color: var(--accent); font-weight: 600; box-shadow: var(--shadow-sm);`）。
  - **右侧**：`.workspace-stats-group`：
    - 所有统计胶囊 `.workspace-stat-pill` 严格设定 `height: 30px; padding: 0 10px; display: inline-flex; align-items: center; border-radius: 8px; font-size: 12px;`——**与左侧切换按钮高度 100% 严格一致（均为 30px）**！
    - 待办视图传入：`未完成 ↑/↓`、`已完成 ↓/↑`、`{incompleteCount}/{totalCount}`。
    - 笔记视图传入：`{visibleParagraphs.length} 段`、`{charCount} 字`。

---

### 4.4 右侧待办视图详细设计（`src/ui/workspace/TodoWorkspace.tsx`，R4 & R6）

1. **顶部精简**：
   - 仅渲染 `<WorkspaceTopBar rightSlot={...} />`，彻底移除原项目标题编辑、旧模式标签、项目简介区以及顶部快速新建表单。
2. **中部待办列表（`.workspace-scroll`）**：
   - 保持三级树形结构（L1/L2/L3）、未完成/已完成动态分隔线、图片备注缩略图与 `Ctrl+V` 粘贴图片能力不变。
   - **待办文本多行展示**：`.todo-content` 添加 `white-space: pre-wrap; word-break: break-word;`。
   - **新增编辑按钮（笔形图标）**：
     - 在 `.todo-actions` 中，位于「新增子项（`ListPlus`）」**左侧**新增编辑按钮：
       ```tsx
       <button
         type="button"
         className="icon-btn sm"
         title="编辑待办内容（也可双击文本）"
         aria-label="编辑待办内容"
         onClick={() => onStartEdit(node.id)}
       >
         <Pencil size={14} />
       </button>
       ```
     - 对所有层级（L1/L2/L3）均可见。点击该按钮或双击 `.todo-content` 文本均进入行内编辑模式。
3. **自适应高度输入框（三处统一）**：
   - 抽取共用函数 `autoResizeTodoTextarea(el: HTMLTextAreaElement | null, minHeight = 32, maxHeight = 140)`：
     ```ts
     el.style.height = 'auto';
     const next = Math.min(maxHeight, Math.max(minHeight, el.scrollHeight));
     el.style.height = `${next}px`;
     el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
     ```
   - 应用位置：
     1. **底部待办输入坞（`.todo-composer-dock`）**：`<textarea rows={1} className="quick-add-textarea" />`，`minHeight = 38`, `maxHeight = 140`。
     2. **新增子项输入行（`.todo-add-child-row`）**：`<textarea rows={1} className="todo-add-child-textarea" />`，`minHeight = 32`, `maxHeight = 110`。
     3. **行内编辑输入框（`.todo-edit-textarea`）**：`<textarea rows={1} className="todo-edit-textarea" />`，`minHeight = 28`, `maxHeight = 140`。
4. **底部固定待办输入坞（`.todo-composer-dock`）**：
   - 放置在 `.workspace-scroll` 下方、`.workspace` 最底部（`flex-shrink: 0; padding: 12px 20px; border-top: 1px solid var(--border-subtle); background: var(--bg-surface);`）。
   - 表单横向 flex 底对齐（`align-items: flex-end; gap: 10px;`），左侧自适应 `<textarea>`，右侧「添加待办」按钮（`height: 38px; flex-shrink: 0;`）。
   - 空态提示文案同步改为：“在下方输入框按 Enter 快速创建待办（Shift+Enter 换行）；支持最多 3 级子项和图片备注（含 Ctrl+V 粘贴）。”
5. **待办快捷键：Enter 自动切下一个待办（R6）**：
   - **提升编辑态 ID 到 `TodoWorkspace`**：由 `TodoWorkspace` 统一管理 `editingTodoId: string | null`，并计算当前屏幕可见顺序的扁平 ID 列表 `visibleTodoIds: string[]`（按 `grouped.incomplete` 深度优先遍历展开的子节点，若 `completedExpanded` 为真则继续遍历 `grouped.completed` 展开的子节点）。
   - **行内编辑框按 `Enter`**（`!e.shiftKey && !e.nativeEvent.isComposing`）：
     - `e.preventDefault()`；
     - 保存当前待办变更（若有修改调用 `updateTodoContent`）；
     - 查找 `idx = visibleTodoIds.indexOf(node.id)`：
       - 若存在 `visibleTodoIds[idx + 1]`：设置 `setEditingTodoId(visibleTodoIds[idx + 1])`，自动进入下一条待办的编辑态并聚焦；
       - 若已是最后一条：关闭编辑态（`setEditingTodoId(null)`），并自动将焦点移至底部「添加待办」输入框（`composerRef.current?.focus()`）！
   - **行内编辑框按 `Shift+Enter`**：允许默认换行，触发高度自适应增大。
   - **行内编辑框按 `Escape`**：放弃修改并退出编辑态。
   - **底部新建待办框按 `Enter`**（`!e.shiftKey && !e.nativeEvent.isComposing`）：
     - `e.preventDefault()`；提交新建一级待办，清空输入、复位高度为 38px，并保持焦点在底部输入框准备输入下一条待办。
   - **新增子项框按 `Enter`**（`!e.shiftKey && !e.nativeEvent.isComposing`）：
     - `e.preventDefault()`；提交新建子项，清空草稿、复位高度、**保持子项输入框打开与聚焦**以便连续输入下一条子项（按 `Escape` 或点击「取消」关闭）。

---

### 4.5 右侧笔记视图详细设计（`src/ui/workspace/NoteWorkspace.tsx`，R5 / R6 / R7 / R8）

#### 4.5.1 双行顶栏结构
1. **第一行**：复用 `<WorkspaceTopBar rightSlot={<><span className="workspace-stat-pill">{visibleParagraphs.length} 段</span><span className="workspace-stat-pill">{charCount} 字</span></>} />` —— 与待办视图顶栏第一行尺寸、高度、排布 100% 一致。
2. **第二行（`.note-mode-bar`）**：
   - 紧贴第一行下方，`padding: 7px 20px; border-bottom: 1px solid var(--border-subtle); display: flex; align-items: center; justify-content: space-between; gap: 12px;`。
   - **左侧按钮组（`.note-mode-group`）**：三个按钮并排放置在同一视觉容器条中：
     1. **`文本编辑`**（`role="tab"`, `aria-selected={viewMode === 'edit'}`）：与「预览」互斥，默认选中。
     2. **`预览`**（`role="tab"`, `aria-selected={viewMode === 'preview'}`）：与「文本编辑」互斥；切换至预览态展示 Markdown 渲染效果。
     3. 细竖分隔符（`1px` subtle）+ **`全部展开`**（`role="button"`, `aria-pressed={expandAll}`）：同排开关按钮。
        - 点击开启（`expandAll = true`）：高亮激活，当前项目所有超过 2 行的段落全部临时展开，展示全文与时间戳（在「文本编辑」与「预览」模式下均生效）。
        - 再次点击关闭（`expandAll = false`）：取消高亮，并清空单段展开记录 `expandedIds`（恢复所有超 2 行段落的默认收起状态）。
        - 切换至其他项目再切回来时，因组件卸载重建，`expandAll` 自动重置为 `false`，`expandedIds` 自动清空。
   - **右侧提示**：`<span className="note-shortcut-hint">Enter 行内换行 · Ctrl+Enter 新段落</span>`。
   - **彻底移除**右上角「+ 新建段落」按钮。

#### 4.5.2 一体化紧凑矩形画布与浅灰分隔线（R5 & R7）
- 取消原 `.note-paragraph-list` 的 `gap: 24px`、每段圆角卡片和 `.is-odd` / `.is-even` 交替底色。
- 使用单个连续矩形容器 `.note-editor-sheet`：
  - `background: var(--bg-surface);`
  - `border: 1px solid var(--border-default);`
  - `border-radius: 6px;`
  - `overflow: hidden;`
  - 外层 `.workspace-scroll.is-note-scroll` 使用紧凑内边距（如 `padding: 14px 20px 20px;`），使画布呈现干净利落的单一整体矩形块。
- 相邻段落之间通过 `.note-paragraph-row + .note-paragraph-row { border-top: 1px solid var(--note-divider); }` 绘制**全局统一浅灰分隔线**：
  - 浅色 / 深色主题统一复用 `--note-divider: var(--border-subtle);`（浅色 `#e3e8f0`、深色 `#253147`），与顶栏、侧栏分隔条、设置行分隔线保持视觉一致，柔和不突兀。
- **悬停高亮受设置开关控制（R7）**：
  - `.note-editor-sheet` 根据 `settings.noteHoverHighlight` 动态挂载 `.has-hover-highlight`。
  - 仅当存在 `.has-hover-highlight` 时，`.note-paragraph-row:hover` 应用 `background: var(--note-hover-bg);`（浅色 `#edf4ff`，深色 `#23324a`）。
  - 当前聚焦编辑中的段落可保留极轻微左边框指示（如 `box-shadow: inset 2px 0 0 var(--accent);`），不破坏整体无斑马纹的统一底色。

#### 4.5.3 段落行布局与末尾时间戳 / 展开按钮（R5 & R8）
- 每段 `.note-paragraph-row` 采用两列 Grid：
  - `display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; align-items: end; padding: 8px 14px;`
  - 统一文本排版尺度（编辑器、折叠预览、Markdown 预览一致）：`font-size: 14px; line-height: 22px;`（2 行精确高度 = `44px`）。
- **右列（`.note-paragraph-tail`）**：
  - 贴合段落末尾右下角（`align-self: end`），横向排列，预留稳定最小宽度 `min-width: 148px; justify-content: flex-end;` 避免折行抖动。
  - **当段落处于收起态（`isCollapsed === true`）**：
    - **隐藏创建时间戳**；
    - 在原时间戳位置显示**「展开」按钮**（`.note-expand-btn`，含 `ChevronDown` 13px + `展开` 文字）。
    - 点击「展开」按钮：将该 `paragraph.id` 加入 `expandedIds`（**单向单次展开**，展开后显示全文与时间戳，**不显示任何「收起」按钮**）。
  - **当段落处于展开态（`isCollapsed === false`）**：
    - 显示创建时间戳 `<time className="note-timestamp">{formatTimestamp(paragraph.createdAt)}</time>`；
    - 当总段数 > 1 时，悬停该段落显示小巧的删除图标按钮（放在时间戳右侧或左侧紧凑呈现）。

#### 4.5.4 超过 2 行精准折叠判定与交互状态机（R8 关键实现）
设常量 `NOTE_LINE_HEIGHT_PX = 22`，`NOTE_COLLAPSE_MAX_LINES = 2`，`NOTE_COLLAPSE_THRESHOLD_PX = 44 + 4`（`48px`，容忍 4px 亚像素与段落微边距误差）。

1. **如何准确判定 `isOverflowing`（内容是否超过 2 行）**：
   - 在每个 `NoteParagraphRow` 内部，对当前可见内容区域测量真实未裁剪高度，或在折叠态用 `scrollHeight > clientHeight + 2` 判定：
     - **文本编辑模式（`viewMode === 'edit'`）**：
       - 为避免折叠 `<textarea>` 无法优雅做 2 行省略裁剪及测量失真，采用「**双态无缝渲染 + 隐藏/同宽镜像测量**」：
         - 方案（推荐且最稳健）：每段放一个同宽只读测量或直接根据展开态决定渲染元素：
           - 当段落处于**未展开且未聚焦**时，先用带精确同字体同 `line-height: 22px` 的 `.note-collapsed-preview`（`white-space: pre-wrap; word-break: break-word;` + CSS `-webkit-line-clamp: 2`）渲染：通过 `el.scrollHeight > el.clientHeight + 2` 即可**一帧内精准判定**该段（无论因显式 `\n` 还是因自动折行）是否超过 2 行！
           - 若测量得出 `el.scrollHeight <= el.clientHeight + 2`（即 ≤2 行，不溢出），则 `isOverflowing = false`，该段在文本编辑模式下直接呈现完整 `<textarea>` 与末尾时间戳！
           - 若测量得出 `isOverflowing = true` 且未展开，保持 `.note-collapsed-preview`（仅显示前 2 行，省略号截断）并在右侧显示「展开」按钮。
           - **如何避免测量循环震荡？** 在 `NoteParagraphRow` 中保留一个极轻量的 `aria-hidden` 隐藏测量镜像层（`.note-measure-mirror`，与正文同宽同字号同 `line-height: 22px`，`position: absolute; visibility: hidden; pointer-events: none; z-index: -1; inset: 0 0 auto 0;`）或仅在预览/折叠层用 `ResizeObserver` 监听宽度变化重算 `isOverflowing`！
           - **镜像测量法优势（100% 零闪烁、零震荡）**：
             - 文本编辑模式下，`.note-measure-mirror` 渲染纯文本 `{draft || ' '}`（`white-space: pre-wrap; word-break: break-word; font-size: 14px; line-height: 22px;`），实测 `mirrorEl.scrollHeight > 48` 即为 `isOverflowing = true`！
             - 预览模式下，`.note-measure-mirror` 渲染相同 `.markdown-body` HTML（或在展开/折叠的 `.note-preview-content` 上用 `scrollHeight > 48` 判定），实测 `scrollHeight > 48` 即为 `isOverflowing = true`！
             - 配合 `ResizeObserver` 监听正文列宽变化（比如用户拖动左侧分栏分隔条改变窗口宽度导致文本折行变成 3 行），自动实时重新判定 `isOverflowing`！
     - **展开判定公式**：
       ```ts
       const isExpanded =
         expandAll ||
         expandedIds.has(paragraph.id) ||
         (viewMode === 'edit' && focusedId === paragraph.id);
       const isCollapsed = isOverflowing && !isExpanded;
       ```
     - **用户点击折叠段正文的行为**：
       - 在「文本编辑」模式下点击已折叠段落正文：自动将该段落加入 `expandedIds`（单向展开）并立即聚焦 `<textarea>` 进入编辑，光标定位到末尾。
       - 在「预览」模式下：点击右侧「展开」按钮将其加入 `expandedIds` 单向展开完整 Markdown 效果。
     - **用户在某段落内正在输入（按 `Enter` 输入到第 3 行）**：
       - 一旦用户在该段发生编辑输入或新建拆分，顺带将其加入 `expandedIds`，这样失焦后不会突然把刚刚正在写的内容缩回去；当用户切换到其他项目再切回来时，所有超过 2 行的段落都会自动恢复默认收起！

#### 4.5.5 笔记快捷键（R6）
- 在 `<textarea>` 的 `onKeyDown` 中：
  1. **`Ctrl+Enter` 或 `Meta+Enter`（且 `!e.nativeEvent.isComposing`）**：
     - `e.preventDefault()`；
     - 取消未触发的防抖保存定时器；
     - 按当前光标位置 `selectionStart` / `selectionEnd` 拆分当前段落内容为 `before` 与 `after`，调用 `onSplitParagraph(paragraph.id, before, after)`；
     - 后端保持原段落 `created_at` 不变，生成新段落并写入全新 `created_at`，前端自动展开并聚焦到新段落开头！
  2. **普通 `Enter`（无 `Ctrl`/`Meta` 修饰键）**：
     - **不拦截！** 交由 `<textarea>` 执行原生行内回车换行，自动增高并防抖保存。
  3. **`Backspace`**：
     - 当 `draft === ''` 且 `canDelete`（总段数 > 1）时，`e.preventDefault()`，删除该空段落并聚焦至上一段末尾。
  4. **`ArrowUp` / `ArrowDown`**：
     - 光标在首行按 `ArrowUp` 或在末行按 `ArrowDown` 时，平滑聚焦至上一段/下一段（若目标段处于折叠态，自动将其展开以便编辑）。

---

## 5. 设置弹窗更新（`SettingsModal.tsx`）

在「子项全完成自动勾选父项」与「界面外观主题」之间新增一行设置：
- 标题：**笔记段落悬停高亮**
- 说明：**开启后，鼠标悬停在笔记段落上时高亮显示当前段落背景**
- 控件：`<button role="switch" aria-checked={settings.noteHoverHighlight} className={...} />`
- 默认值：`true`（默认开启）。

---

## 6. 单元测试与验收标准

### 6.1 单元测试更新（`dev-memo/tests/`）
1. `tests/sqliteStore.test.ts`：
   - 验证同一项目可同时创建待办事项与笔记段落（不再因 `mode` 抛错）。
   - 验证旧库迁移：含 `trg_projects_immutable_mode` 且缺 `is_pinned`/`pinned_at`/`manual_order` 的库打开后平滑升级且无数据丢失。
   - 验证 `description` 超过 300 字被拒绝，300 字以内正常保存。
   - 验证置顶切换（`updateProject({ id, isPinned: true/false })`）与批量排序持久化（`reorderProjects(orderedIds)`）。
   - 验证 `settings.noteHoverHighlight` 默认值为 `true`，可正常关闭/开启并持久化。
2. `tests/projectSorter.test.ts`：
   - 验证置顶项目在 `manual` / `created_at` / `updated_at` / `title` 任意排序和升降序下均稳居最上方。
   - 验证 `manual` 排序按 `manualOrder ASC` 生效。
3. `tests/exportFormatter.test.ts`：
   - 验证统一项目同时包含待办（含图片）和笔记段落时，MD / JSON / HTML 三种格式均完整导出两部分内容，且 HTML 笔记区无交替斑马纹底色、包含细线分隔样式。
4. `tests/todoTreeEngine.test.ts`：
   - 保持三级深度限制（`MAX_TODO_DEPTH = 3`）、动态分隔线与自动联动测试全绿。

### 6.2 构建与实机验收清单
1. `npm run typecheck` 通过（零 TS 错误）。
2. `npm run test` 全部单测通过。
3. `npm run build`（renderer + electron）构建成功。
4. Computer Use 实机启动 Electron 应用并截图逐项验证：
   - 同图层扁平布局（无圆角浮起与外边距）；
   - 新建项目弹窗无模式选择、简介限 300 字；
   - 左侧列表：右键置顶固定、编辑简介、悬停项目名称右侧弹简介小浮窗、长按 1 秒拖拽换序上浮；
   - 右侧待办视图：顶栏第一行「待办/笔记」切换与统计等高、底部置底自适应多行输入框、行内笔形编辑按钮与双击编辑、`Enter` 自动切下一个待办；
   - 右侧笔记视图：第一行与待办完全等高对齐、第二行 `{文本编辑}` / `{预览}` / `{全部展开}`、一体化紧凑矩形画布 + 全局统一浅灰线分隔无斑马纹、`Enter` 行内换行与 `Ctrl+Enter` 新段落、超 2 行默认折叠隐藏时间戳显示「展开」按钮、单向单次展开、预览态 Markdown 渲染、`全部展开` 开关及切换项目自动恢复收起；
   - 设置页「笔记段落悬停高亮」开关（默认开启）及关闭后悬停无高亮效果。
