# DevMemo（开发备忘录）标准术语库（独立对照副本）

> 版本：`version_1.0.0-a`  
> 用途：统一界面区域、交互控件、数据模型、业务能力与架构模块的标准称谓，作为需求沟通、设计文档与代码实现的唯一术语基准。本文档为高层开发文档 [`highlevel.md`](./highlevel.md) 中「标准术语库」章节的独立对照副本。

---

## 1. 界面分区总览图（位置与术语对应）

```text
┌────────────────────────────────────────────────────────────────────────────┐
│            主窗口外壳 (AppShell) — 窗口标题：DevMemo · 开发备忘录 version_1.0.0-a │
├──────────────────────────┬┬────────────────────────────────────────────────┤
│ 左侧项目导航栏            ││ 右侧主工作区 (WorkspacePane)                    │
│ (SidebarPane)            ││ ┌────────────────────────────────────────────┐ │
│ ┌──────────────────────┐ ││ │ 工作区顶栏第一行 (WorkspaceTopBar, 44px)    │ │
│ │ 导航栏顶区 (88px)     │ ││ │ [待办|笔记] (+笔记:编辑/预览/展开/归档) [统计]│ │
│ │ · 品牌+版本号+新建项目 │ ││ ├────────────────────────────────────────────┤ │
│ │ · 项目排序工具条      │ ││ │ 工作区顶栏第二行 / 工作区搜索栏 (44px)      │ │
│ ├──────────────────────┤ ││ │ 🔍 搜索待办/笔记 (自动含已完成/已归档)      │ │
│ │ 项目列表滚动区        │ ││ ├────────────────────────────────────────────┤ │
│ │ (ProjectList)        │ ││ │                                            │ │
│ │ · 项目卡片            │ ││ │   待办视图：待办树内容区 (TodoTreeArea)     │ │
│ │   - 置顶标识 + 标题   │ ││ │     · 未完成待办区 / 已完成动态分隔线       │ │
│ │   - 双维统计徽标      │ ││ │     · 待办行(复选框/正文/时间戳/操作按钮组)  │ │
│ │   - 单行省略简介      │ ││ │     · 底部待办输入坞 (TodoComposerDock,54px)│ │
│ │   (悬停弹简介浮窗；   │ ││ │                                            │ │
│ │    0.1s按住流畅拖拽； │ ││ │   笔记视图：笔记一体化画布 (NoteEditorSheet)│ │
│ │    右键独立小窗打开)  │ ││ │     · 笔记段落行 (归档/删除/末行失焦续行)   │ │
│ ├──────────────────────┤ ││ │     · 段落浅灰分隔线 (ParagraphDivider)     │ │
│ │ 导航栏底区 (54px)     │ ││ │                                            │ │
│ │ · 个人资料入口        │ ││ │   回收站模式：回收站工作区（全局黑白视觉）   │ │
│ │ · 回收站按钮 + 设置   │ ││ │     · 已删项目 / 现有项目已删待办与笔记     │ │
│ └──────────────────────┘ ││ └────────────────────────────────────────────┘ │
└──────────────────────────┴┴────────────────────────────────────────────────┘
                           ▲
                   分栏分隔条 (PaneSplitter)

┌────────────────────────────────────────────────────┐
│  独立工作区小窗 (DetachedWorkspaceWindow，全局≤1个)  │
│  无侧栏，复用完整工作区 + 顶栏项目名胶囊，跨窗实时同步 │
└────────────────────────────────────────────────────┘
```

---

## 2. 界面位置与组件标准术语表

### 2.1 整体窗口与分栏布局

| 位置 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 功能与外观定义 |
| :--- | :--- | :--- | :--- | :--- |
| 应用最外层容器 | **主窗口外壳** | `AppShell` / `.app-shell` | `MainLayout.tsx` | 铺满整个 Electron 窗口，无外边距，底层同图层平铺 |
| 窗口标题栏、侧栏与设置页 | **应用品牌图标** | `BrandMarkIcon` / `.brand-mark.has-icon` | `assets/icons/windows/` / `Sidebar.tsx` / `SettingsModal.tsx` | 统一收归仓库内的全平台图标资产，覆盖主程序/安装器/卸载器 PE 图标、窗口任务栏、Favicon、侧栏与设置页品牌展示 |
| 窗口标题栏与侧栏品牌旁 | **版本号标识** | `AppVersionBadge` / `APP_VERSION` / `.brand-version` | `types.ts` / `main.ts` / `Sidebar.tsx` | 窗口标题软件名右侧显示 `version_1.0.0-a`，侧栏品牌旁展示紧凑版本胶囊 `v1.0.0-a` |
| 窗口左侧区域 | **左侧项目导航栏** | `SidebarPane` / `.pane-left` | `MainLayout.tsx` / `Sidebar.tsx` | 宽度限幅 `25% ~ 33.3%`，与右侧同图层贴合，无浮起阴影与圆角；顶区 `88px`、底区 `54px` 与右侧严丝合缝对齐 |
| 左右两栏之间 | **分栏分隔条** | `PaneSplitter` / `.splitter-gutter` | `MainLayout.tsx` | 细分隔线与拖拽热区，支持鼠标拖拽与键盘左右键微调栏宽 |
| 窗口右侧区域 | **右侧主工作区** | `WorkspacePane` / `.pane-right` | `MainLayout.tsx` / `App.tsx` | 展示当前选中项目的待办视图、笔记视图，或回收站模式下的回收站工作区 |
| 右键弹出的独立窗口 | **独立工作区小窗** | `DetachedWorkspaceWindow` / `.detached-shell` | `electron/main.ts` / `App.tsx` | 右键其他项目或视图切换器开启的独立编辑窗口（**全局最多 1 个**，再触发切换目标并置前），无侧栏，与主窗口经 IPC 实时双向同步 |

### 2.2 左侧项目导航栏（SidebarPane）

| 位置 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 功能与外观定义 |
| :--- | :--- | :--- | :--- | :--- |
| 左侧栏最顶部 | **导航栏顶区** | `SidebarHeader` / `.sidebar-header` | `Sidebar.tsx` | 总高严格 `88px`（与工作区双行顶栏齐平），包含品牌标识、版本号胶囊、`新建项目` 按钮及 `项目排序工具条` |
| 顶区第一行右侧 | **新建项目按钮** | `CreateProjectButton` | `Sidebar.tsx` | 点击弹出 `新建项目弹窗`，新建统一项目（不再选模式） |
| 顶区第二行 | **项目排序工具条** | `ProjectSortBar` / `.sort-row` | `Sidebar.tsx` | 包含排序方式下拉框（自定义排序 / 创建时间 / 更新时间 / 项目名称）与升降序切换按钮 |
| 左侧栏中部滚动区 | **项目列表滚动区** | `ProjectList` / `.sidebar-list` | `Sidebar.tsx` | 纵向展示所有未删除项目；字号随设置三档缩放；置顶项目固定在上方，支持按住 **0.1 秒（100ms）** 拖拽调序与边缘自动滚动 |
| 列表中单条项目 | **项目卡片** | `ProjectCard` / `.project-card` | `Sidebar.tsx` | 含项目标题、置顶图钉标识、双维统计徽标（待办+笔记）及下方单行省略简介 |
| 项目卡片按住 0.1s 后 | **悬浮拖拽幽灵卡片** | `ProjectDragGhost` / `.project-card-drag-ghost` | `Sidebar.tsx` / `app.css` | 按住 `100ms`（6px 防误触容差）后经 Portal 渲染至顶层，通过 `requestAnimationFrame` + GPU `translate3d` 零重排跟手移动 |
| 拖拽中的原列表槽位 | **原位虚线占位槽 / 兄弟让位过渡** | `ProjectDragPlaceholder` / `.is-drag-placeholder` / `.is-drag-sibling` | `Sidebar.tsx` / `app.css` | 被拖拽卡片在原列表保持高度稳定的虚线占位框，同组兄弟卡片通过 `translate3d` 实时平滑让位 |
| 项目名称下方小字 | **项目单行简介** | `ProjectCardDescription` / `.project-card-desc` | `Sidebar.tsx` | 项目名称下方单行小字，超长以省略号（`...`）截断 |
| 鼠标悬停项目名称时右侧 | **项目简介浮窗** | `ProjectDescriptionPopover` / `.project-desc-popover` | `Sidebar.tsx` | 悬停项目名称时在项目卡片右侧弹出的主题统一小矩形窗口，展示完整简介（限 300 字） |
| 项目卡片右键菜单 | **项目右键菜单** | `ProjectContextMenu` / `ContextMenu` | `Sidebar.tsx` / `ContextMenu.tsx` | 提供**独立窗口打开**（主窗口有选中项目且右键其他项目时）、置顶固定/取消置顶、编辑项目简介、重命名、导出（MD/JSON/HTML）、**删除（免确认直接移入回收站）** |
| 左侧栏最底部 | **导航栏底区** | `SidebarFooter` / `.sidebar-footer` | `Sidebar.tsx` | 固定高度 `54px`（与 `底部待办输入坞` 默认单行态像素级等高）；左侧为 `个人资料入口`，右侧并排为 **`回收站按钮`** 与 `软件设置按钮` |
| 导航栏底区设置旁 | **回收站按钮** | `RecycleBinToggleButton` / `.recycle-bin-btn` | `Sidebar.tsx` | 带已删项总数角标，点击切换进入/退出全局黑白 `回收站模式` |

### 2.3 右侧主工作区顶栏（WorkspaceHeader）

| 位置 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 功能与外观定义 |
| :--- | :--- | :--- | :--- | :--- |
| 右侧顶栏整体 | **双行等高工作区顶栏** | `WorkspaceHeader` / `.workspace-header` | `WorkspaceTopBar.tsx` / `app.css` | 固定总高 `88px`（第 1 行 `44px` + 第 2 行 `44px`），与左侧 `导航栏顶区` 底边线像素级齐平；待办与笔记顶栏完全同构 |
| 右侧顶栏第一行 | **工作区顶栏第一行** | `WorkspaceTopBar` / `.workspace-top-row` | `WorkspaceTopBar.tsx` | 高 `44px`；左侧为视图切换器（笔记下紧邻笔记工具按钮组），右侧为统计胶囊组（独立小窗额外显示项目名称胶囊 `.detached-project-pill`） |
| 第一行左侧 | **视图切换器** | `WorkspaceTabSwitcher` / `.workspace-tab-switch` | `WorkspaceTopBar.tsx` | 分段式按钮组 `{待办} / {笔记}`；右键点击可弹出菜单在**独立工作区小窗**打开对应视图 |
| 笔记视图第一行左侧 | **笔记工具按钮组** | `NoteInlineToolbar` / `.note-inline-toolbar` | `NoteWorkspace.tsx` | 紧邻视图切换器右侧，同高 `30px` 依次放置 `{文本编辑}`、`{预览}`、`{全部展开}`、`{显示归档}` 按钮 |
| 第一行右侧 | **统计胶囊组** | `WorkspaceStatsGroup` / `.workspace-stats-group` | `WorkspaceTopBar.tsx` | 待办视图显示排序状态与 `未完成/总数`；笔记视图显示 `N 段` 与 `M 字` |
| 右侧顶栏第二行 | **工作区搜索栏** | `WorkspaceSearchBar` / `.workspace-search-row` | `WorkspaceTopBar.tsx` | 高 `44px`；待办与笔记视图共用，内置实时检索输入、状态提示胶囊（如 `含已归档`）、命中计数与清除按钮 |

### 2.4 待办视图（TodoWorkspace）

| 位置 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 功能与外观定义 |
| :--- | :--- | :--- | :--- | :--- |
| 待办视图中部滚动区 | **待办树内容区** | `TodoTreeArea` / `.workspace-scroll` | `TodoWorkspace.tsx` | 承载一级至三级树形待办列表（强制 `MAX_TODO_DEPTH = 3`）；字号随设置三档缩放 |
| 树中单条待办 | **待办行** | `TodoNodeRow` / `.todo-row` | `TodoWorkspace.tsx` | 包含展开箭头、完成复选框、待办文本/编辑框、创建时间、图片备注缩略图与右侧操作按钮组 |
| 待办行右侧操作区 | **待办操作按钮组** | `TodoRowActions` / `.todo-actions` | `TodoWorkspace.tsx` | 自左向右依次为：编辑按钮（笔形图标）、新增子项按钮（L1/L2）、插入图片备注按钮、**移入回收站按钮（免确认软删除）** |
| 待办行下方缩略图带 | **图片备注条** | `AttachmentStrip` / `.att-strip` | `TodoWorkspace.tsx` | 展示该待办关联的图片缩略图，支持点击打开 `图片灯箱` 与右键/按钮移除 |
| 新建/子项输入态下方 | **待提交图片预览条** | `PendingAttachmentStrip` / `.pending-att-strip` | `TodoWorkspace.tsx` | 在底部待办输入坞或新增子项输入态按 `Ctrl+V` 粘贴图片（含微信/QQ 截图）时暂存缩略图预览，提交待办时一并落盘 |
| 未完成与已完成之间 | **已完成动态分隔线** | `CompletedDivider` / `.completed-divider` | `TodoWorkspace.tsx` | 仅当存在 ≥1 条已完成一级待办时显示，支持点击折叠/展开已完成区；搜索态下自动展开命中已完成项 |
| 待办视图最底部固定栏 | **底部待办输入坞** | `TodoComposerDock` / `.todo-composer-dock` | `TodoWorkspace.tsx` | 固定置底，默认单行态高 `54px`（与 `导航栏底区` 像素级等高），含自适应多行输入框、待提交图片预览条与「添加待办」按钮 |
| 底部/子项/行内编辑框 | **自适应待办输入框** | `AutoGrowTodoInput` | `TodoWorkspace.tsx` | 随文本自动换行增高；`Enter` 提交并切下一个待办，`Shift+Enter` 段内换行，全输入态支持 `Ctrl+V` 原生剪贴板贴图 |

### 2.5 笔记视图（NoteWorkspace）

| 位置 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 功能与外观定义 |
| :--- | :--- | :--- | :--- | :--- |
| 笔记工具按钮组第 1 钮 | **文本编辑模式** | `NoteMode: edit` | `NoteWorkspace.tsx` | 默认模式；展示纯文本/Markdown 源码编辑态，与「预览」互斥切换；末行非空失焦时自动在最下方新建空白段落行 |
| 笔记工具按钮组第 2 钮 | **预览模式** | `NoteMode: preview` | `NoteWorkspace.tsx` | 渲染安全过滤后的 Markdown 富文本效果，与「文本编辑」互斥切换 |
| 笔记工具按钮组第 3 钮 | **全部展开开关** | `NoteExpandAllToggle` | `NoteWorkspace.tsx` | 同排开关按钮；开启时临时展开当前项目全部收起段落，再点恢复收起，切换项目自动重置 |
| 笔记工具按钮组第 4 钮 | **显示归档开关** | `NoteShowArchivedToggle` | `NoteWorkspace.tsx` | 位于「全部展开」右侧（默认关闭，切换项目重置）；开启后展示已归档段落，搜索框输入关键词时自动临时开启 |
| 笔记中部唯一主框 | **笔记一体化画布** | `NoteEditorSheet` / `.note-editor-sheet` | `NoteWorkspace.tsx` | 单个连续矩形容器（类代码编辑器紧凑风格，无段落间留白卡片，无斑马纹交替底色）；字号与 2 行折叠高度随字体档位动态联动 |
| 画布内按段划分的块 | **笔记段落行** | `NoteParagraphRow` / `.note-paragraph-row` | `NoteWorkspace.tsx` | 由 `Ctrl+Enter` 划分或末行失焦自动续建的逻辑段落，支持行内 `Enter` 换行、自动折行、归档与免确认移入回收站 |
| 段落行右侧操作区 | **段落归档按钮** | `NoteArchiveButton` / `.note-action-btn` | `NoteWorkspace.tsx` | 位于删除按钮旁，一键归档或取消归档该段落，归档段落呈现微灰底与 `已归档` 胶囊标签 |
| 相邻段落行之间 | **段落浅灰分隔线** | `ParagraphDivider` | `NoteWorkspace.tsx` | 段落之间采用与全局统一的 1px 浅灰分隔线（`--border-subtle`），柔和界定不同时间戳的段落边界 |
| 段落行右侧末尾 | **行尾时间戳 / 展开按钮** | `ParagraphTailMeta` / `.note-paragraph-tail` | `NoteWorkspace.tsx` | 展开态或 ≤2 行时显示创建时间戳；超过 2 行默认收起时隐藏时间戳并替换为单向「展开」按钮 |

### 2.6 回收站模式与弹窗体系

| 位置 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 功能与外观定义 |
| :--- | :--- | :--- | :--- | :--- |
| 点击导航栏底区回收站按钮 | **回收站模式** | `RecycleBinMode` / `data-recycle-bin="true"` | `App.tsx` / `Sidebar.tsx` / `RecycleBinWorkspace.tsx` | 全局色调转为纯正**黑白色**（`grayscale(100%)` + 中性灰变量覆写）；左侧显示分类与现有项目筛选，右侧展示回收站工作区 |
| 回收站右侧主区域 | **回收站工作区** | `RecycleBinWorkspace` | `RecycleBinWorkspace.tsx` | 保持双行 `88px` 顶栏，按「已删除的项目」「已删除的待办（现有项目）」「已删除的笔记段落（现有项目）」分组展示，支持搜索、单项「恢复」、单项「彻底删除」（二次确认）与「清空回收站」（二次确认） |
| 点击「新建项目」弹出 | **新建项目弹窗** | `CreateProjectModal` | `CreateProjectModal.tsx` | 填写项目标题与项目简介（限 300 字），不再区分模式 |
| 右键「编辑项目简介」弹出 | **项目简介编辑弹窗** | `ProjectDescriptionModal` | `ProjectDescriptionModal.tsx` | 独立编辑与保存项目简介（限 300 字，带实时字数统计） |
| 点击左下角齿轮弹出 | **软件设置弹窗** | `SettingsModal` | `SettingsModal.tsx` | 配置外观主题、**界面字体大小（小/中/大）**、**点击项目默认打开（始终待办/离开前的最后页面）**、待办排序、自动勾选父项、笔记悬停高亮、**全量数据打包导出/导入（`.zip`）**、存储路径查看及**软件更新检查入口** |
| 软件设置弹窗底部 | **软件更新分区** | `SoftwareUpdateSection` / `.update-panel-card` | `SettingsModal.tsx` | 展示品牌图标、当前版本徽标、GitHub 仓库更新通道说明及**「检查版本更新」**按钮与状态反馈条 |
| 点击左下角头像弹出 | **个人资料弹窗** | `ProfileModal` | `ProfileModal.tsx` | 管理本地开发者昵称与查看预留云同步状态 |
| 点击图片缩略图弹出 | **图片灯箱** | `ImageLightboxModal` | `ImageLightboxModal.tsx` | 全屏查看大图、左右切换；支持在大图上**右键 → 复制图片**或按 `Ctrl+C` 经主进程写入系统剪贴板 |
| 右下角悬浮提示 | **全局轻提示** | `ToastContainer` / `ToastItem` | `App.tsx` | 操作成功、错误、复制或移入回收站后的自动消失提示条 |

---

## 3. 核心业务、数据模型与分发标准术语表

| 标准中文术语 | 英文 / 代码标识 | 数据表 / 字段 / 模块 | 定义说明 |
| :--- | :--- | :--- | :--- |
| **统一项目** | `Project` / `ProjectWithStats` | `projects` | 顶层容器；同一项目下同时包含待办树与笔记段落列表 |
| **项目置顶状态** | `isPinned` / `pinnedAt` | `projects.is_pinned` / `pinned_at` | 控制项目在左侧列表顶部固定展示 |
| **项目手动排序权重** | `manualOrder` | `projects.manual_order` | 记录 0.1s 按住拖拽后的自定义顺序，数值越小越靠前 |
| **项目最后停留视图** | `lastTab` | `projects.last_tab` | 记录项目离开前的最后视图（`'todo'` / `'note'`），更新时不改 `updated_at` |
| **项目简介** | `description` | `projects.description` | 项目背景说明，严格限制 300 字以内 |
| **界面字体大小档位** | `FontSizeScale` (`small` / `medium` / `large`) | `app_settings['ui.font_size']` | 三档缩放项目列表滚动区与内容区字号（默认 `medium`），不影响顶底栏固定高度 |
| **点击项目默认打开策略** | `ProjectOpenTabMode` (`always_todo` / `last_visited`) | `app_settings['project.open_tab_mode']` | 控制切换项目时固定打开待办，还是恢复项目离开前的最后页面 |
| **工作区视图标签** | `WorkspaceTab` (`'todo' \| 'note'`) | 前端运行时状态 + `projects.last_tab` | 工作区当前展示的是「待办」还是「笔记」 |
| **待办事项** | `TodoItem` / `TodoTreeNode` | `todo_items` | 支持 L1/L2/L3 最多 3 级嵌套的任务节点 |
| **待办图片备注** | `TodoAttachment` | `todo_attachments` | 保存在 `data/attachments/<project_id>/` 的本地图片副本，支持原生剪贴板读/写图与 `devmemo-media://` 安全加载 |
| **笔记段落** | `NoteParagraph` | `note_paragraphs` | 由 `Ctrl+Enter` 拆分或末行失焦新建的独立记录块，拥有不可变的 `created_at` 时间戳 |
| **笔记段落归档** | `isArchived` / `archivedAt` | `note_paragraphs.is_archived` / `archived_at` | 标记归档以减少日常画布干扰，不改动原始 `created_at`；搜索时自动纳入 |
| **全局搜索纯领域引擎** | `SearchEngine` | `src/domain/services/searchEngine.ts` | 纯函数实现：笔记搜索自动含已归档（未归档靠前、已归档靠后，同组按创建时间逆序）；待办搜索自动含已完成（未完成靠前、已完成靠后，同组按创建时间逆序） |
| **单向单次展开** | `expandedParagraphIds` | 前端会话态（按项目隔离） | 长段落（>2 行）点击「展开」后仅展开不提供收起按钮，切换项目再切回恢复默认收起 |
| **悬停段落高亮** | `noteHoverHighlight` | `app_settings['note.hover_highlight']` | 设置项开关（默认开启 `true`），控制鼠标悬停笔记段落时是否高亮背景 |
| **统一项目导出** | `ExportService` / `ExportFormatter` | MD / JSON / HTML | 一次导出单个项目的全部待办事项（含图片）与笔记段落记录 |
| **全量数据迁移备份包** | `BackupService` | `electron/storage/backupService.ts` | 零外部依赖 PKZIP 实现，将全量 `devmemo.db` + `attachments/` + `manifest.json` 打包为单个 `.zip` 跨设备迁移，导入前自动生成防误操作安全快照 |
| **单向版本兼容守卫** | `VersionUtils` / `checkDataCompatibility` | `src/domain/services/versionUtils.ts` / `sqliteStore.ts` / `backupService.ts` / `DevMemoInstaller.cs` | 贯彻「**新版兼容旧版，旧版不兼容新版**」原则：纯领域语义化版本比较器，在安装器覆盖检测、SQLite `PRAGMA user_version` / `meta.schema_version` 打开、`.zip` 备份包导入三层拦截高版本降级 |
| **安装版本清单** | `devmemo-version.json` | 安装根目录 | 记录 `appVersion`、`schemaVersion`、`installedAt`，供安装器准确判定全新安装、覆盖升级、同版修复与高版本降级拦截 |
| **更新检查端口** | `IUpdateAdapter` / `UpdateCheckResult` | `src/domain/ports/adapters.ts` / `electron/main.ts` | 跨平台预留的软件更新检查契约（通道：`github`），当前返回结构化预留状态，为后续接入 GitHub Releases 自动下载更新铺路 |
| **多窗口实时同步总线** | `sync:dataChanged` / `DataChangedEvent` | `electron/main.ts` / `AppStateContext.tsx` | 主进程在写操作后向其他存活窗口定向广播变更作用域，保证主窗口与唯一独立小窗状态实时一致 |
| **一键安装包** | `DevMemoInstaller` | `installer/DevMemoInstaller.cs` / `scripts/build-installer.mjs` | 基于 `.NET Framework 4.x` 64 位 `csc.exe` 编译的自解压图形化安装程序，默认安装至 `C:\Program Files\DevMemo`、浏览目录自动追加 `\DevMemo`、按需 UAC 提权、四态版本检测与防降级拦截、自动终止旧进程、**严格保留本地 `data/` 目录**、释放 `Uninstall.exe` 并注册 Windows 卸载项与快捷方式（支持 HKLM → HKCU 注册表回退） |
| **独立卸载程序** | `DevMemoUninstaller` / `Uninstall.exe` | `installer/DevMemoUninstaller.cs` | 随安装包释放至安装根目录并接入 Windows「应用和功能」与开始菜单，支持图形化与静默（`/S`）双模式、按需 UAC 提权、**默认保留本地数据**（可选 `/PURGE_DATA` 复选框彻底删除）及退出后延迟自删除 |
| **平台抽象端口** | `IPlatformAdapter` | `src/domain/ports/adapters.ts` | 隔离 Electron / Web / iOS 宿主能力的统一接口契约（含存储、附件、剪贴板、备份、窗口与 `updater` 更新端口） |
