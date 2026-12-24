# 开发备忘录（DevMemo）高层架构设计

> 文档版本：`version_1.1.0-b`（正式版；在 `version_1.1.0-a` Tauri 2 + Rust WAL 底座基础上，正式开放 **GitHub Releases 自动更新（WinHTTP SChannel 直检 + 应用内带进度下载无损升级）**、新增 **设置页「日志收集模式」（脱敏落盘 + 自动跳转预填 GitHub Issue / 导出独立 `.log` 文件双途径）**、落地 **待办图片附件进回收站二次确认** 与 **原图优先剪贴板防膨胀管线**、升级 **项目列表 0.3s 防误触 + `{拖拽标识}` / 置顶 `{置顶标识}` 不可拖按 `pinned_at ASC` 排序**、新增 **笔记单条复制按钮** 并根治 **笔记工作区 6 项核心渲染/光标/滚动缺陷（BUG1–BUG6）**，同时完善 **NSIS 白名单卸载保护无关文件** 与 **桌面快捷方式图标即时刷新**）  
> 标准术语独立对照副本：[`TERMINOLOGY.md`](./TERMINOLOGY.md)

---

## 1. 产品定位与设计原则

**开发备忘录（DevMemo）** 是一款本地优先的轻量级桌面/跨端备忘与研发记录程序。自 `version_0.0.1-b` 起，每个**统一项目**同时承载「三级树形待办（含图片备注）」与「紧凑一体化 Markdown 段落笔记」，通过右侧工作区顶栏视图切换器一键切换；`version_0.0.1-c` 补齐了跨设备全量数据迁移、全局检索、笔记归档、独立工作区小窗协同与全局黑白回收站；`version_1.0.0-a` 完善了全套品牌图标体系、三层单向版本兼容防降级守卫、0.1s GPU 加速跟手拖拽动画与更新检查预留端口；进入 `version_1.1.0-a` 架构升级里程碑后，彻底将桌面底座由 Electron + WASM `sql.js` 迁移至 **Tauri 2 + Headless Rust Core + 原生 `rusqlite` WAL**，实现安装包体积缩减 97%（`133.26 MiB → 3.99 MiB`）、极速冷启动、原生内存与磁盘安全性，同时保持 100% 向前兼容 `v1.0.0-a` 本地数据与交互体验不变。

- **本地优先（Local-First）**：核心读写、图片附件副本与全量 `.zip` 迁移包均在本地离线闭环完成，无需联网即可独立启动与完整使用。
- **跨平台解耦（Desktop / iOS / Android Ready）**：核心领域逻辑与原生持久化下沉至零 Tauri UI 依赖的无头 Rust 核心（`src-tauri/src/core/` + `src-tauri/src/storage/`），前端（`src/ui/`）退化为纯响应式表现层并经由统一抽象端口 `IPlatformAdapter`（实现为 `TauriPlatformAdapter` + `tauri-specta` 自动生成 `bindings.ts`）与后端通信；未来扩展 Tauri 2 Mobile（iOS / Android）时可零改复用 Rust Core 与 React UI。
- **单向版本兼容（Forward-Only Compatibility）**：贯彻「**新版兼容旧版，旧版不兼容新版**」的生命周期契约；新版本自动幂等迁移老库与旧备份，同时在安装器、SQLite `schema_version` 与 `.zip` 备份导入三层统一拦截高版本降级覆盖或跨高版本读取。
- **同步就绪（Sync-Ready）**：所有业务表统一采用客户端 UUID v4 主键、Unix 毫秒时间戳、`sync_version`、`sync_status` 与 `deleted_at` 软删除墓碑，并预留 `IAuthProvider` / `ISyncProvider` 契约与 `sync_outbox` 表。

---

## 2. 标准术语库（界面位置与功能对照基准）

> 本节与独立对照副本 [`TERMINOLOGY.md`](./TERMINOLOGY.md) 保持完全同步，作为后续迭代需求沟通、设计文档编写与代码实现的唯一标准术语基准。

### 2.1 界面分区总览图

```text
┌────────────────────────────────────────────────────────────────────────────┐
│            主窗口外壳 (AppShell) — 窗口标题：DevMemo · 开发备忘录 version_1.1.0-b │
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
│ │    0.2s按住拖拽换序； │ ││ │   笔记视图：笔记一体化画布 (NoteEditorSheet)│ │
│ │    右键独立小窗打开)  │ ││ │     · 笔记段落行 (归档/删除/末行失焦续行)   │ │
│ ├──────────────────────┤ ││ │     · 段落浅灰分隔线 (ParagraphDivider)     │ │
│ │ 导航栏底区 (54px)     │ ││ │                                            │ │
│ │ · 个人资料入口        │ ││ │   回收站模式：回收站工作区（全局黑白视觉）   │ │
│ │ · 回收站按钮 + 设置   │ ││ │     · 已删项目 / 现有项目已删待办与笔记     │ │
│ └──────────────────────┘ ││ └────────────────────────────────────────────┘ │
└──────────────────────────┴┴────────────────────────────────────────────────┘
                           ▲
                   分栏分隔条 (PaneSplitter)
```

### 2.2 核心术语速查（详细表格见 `TERMINOLOGY.md`）

| 区域 | 标准中文术语 | 英文 / 代码标识 | 所属文件 | 核心说明 |
| :--- | :--- | :--- | :--- | :--- |
| 窗口标题与品牌旁 | **应用品牌图标 / 版本号标识** | `BrandMarkIcon` / `AppVersionBadge` | `src-tauri/icons/` / `types.ts` / `Sidebar.tsx` | 全套品牌图标资产；标题栏显示 `DevMemo · 开发备忘录 version_1.1.0-a`，侧栏显示紧凑胶囊 `v1.1.0-a` |
| 左右顶栏（88px） | **导航栏顶区 / 双行等高工作区顶栏** | `SidebarHeader` / `WorkspaceHeader` | `Sidebar.tsx` / `WorkspaceTopBar.tsx` | 左侧 `88px` 与右侧第 1 行 `44px` + 第 2 行搜索栏 `44px` 像素级齐平 |
| 左右底栏（54px） | **导航栏底区 / 底部待办输入坞** | `SidebarFooter` / `TodoComposerDock` | `Sidebar.tsx` / `TodoWorkspace.tsx` | 默认单行态严格 `54px` 像素级等高，底栏含个人资料、回收站按钮与软件设置 |
| 导航栏中部 | **项目列表滚动区 / 悬浮拖拽幽灵卡片** | `ProjectList` / `ProjectDragGhost` | `Sidebar.tsx` / `app.css` | 置顶优先、0.1s 按住 Portal 悬浮跟手拖拽 + 原位虚线占位 + 兄弟让位动画 + 边缘自动滚动 |
| 顶栏第 1/2 行 | **视图切换器 / 笔记工具按钮组 / 工作区搜索栏** | `WorkspaceTabSwitcher` / `NoteInlineToolbar` / `WorkspaceSearchBar` | `WorkspaceTopBar.tsx` / `NoteWorkspace.tsx` | 待办/笔记同构双行顶栏；右键视图切换器可独立小窗打开；笔记工具并入第 1 行 |
| 独立窗口 | **独立工作区小窗** | `DetachedWorkspaceWindow` / `.detached-shell` | `src-tauri/src/window_mgr.rs` / `App.tsx` | 全局最多 1 个，异步创建防 UI 线程死锁，无侧栏单工作区，共享 `rusqlite` WAL 并通过 Tauri Event (`sync:dataChanged`) 实时同步 |
| 回收站 | **回收站模式 / 回收站工作区** | `RecycleBinMode` / `RecycleBinWorkspace` | `RecycleBinWorkspace.tsx` / `Sidebar.tsx` | 全局黑白视觉（`grayscale(100%)`），按项目/待办/笔记分类筛选，支持恢复与彻底删除 |
| 更新与版本守卫 | **软件更新分区 / 单向版本兼容守卫** | `IUpdateAdapter` / `core::version` | `SettingsModal.tsx` / `src-tauri/src/core/version.rs` | 设置页预留 GitHub 自动更新入口；三层单向防降级校验（NSIS 安装器 / SQLite / 备份包） |
| 数据迁移与分发 | **官方 NSIS 安装包与 Hook / 遗留数据自动迁移** | `NSIS_HOOK_*` / `resolve_data_dir` | `src-tauri/installer/hooks.nsh` / `src-tauri/src/storage/paths.rs` | 3.99 MiB 官方 NSIS 包、Electron 旧文件白名单清理、防降级硬阻断（exit 3）、卸载默认保 `data/` + 清 `.webview2`、自动无损迁移 `%APPDATA%\dev-memo\data` |

---

## 3. 技术栈选型与关键工程决策

- **核心技术栈**：**React 19 + TypeScript + Vite 6（纯表现层）+ Tauri 2（WebView2 系统内核）+ Headless Rust Core + 原生 `rusqlite`（`bundled` SQLite 3 WAL）+ `tauri-specta`**，彻底移除 Chromium 与 Node.js 运行时，全量编译期类型安全契约。
- **原生 `rusqlite` SQLite WAL 与 Schema 版本守卫（`storage/sqlite.rs`）**：
  - 启用 `PRAGMA journal_mode = WAL;`、`PRAGMA synchronous = NORMAL;`、`PRAGMA foreign_keys = ON;` 与 `PRAGMA busy_timeout = 5000;`；彻底告别全库内存反序列化与整库重写。
  - 维护 `PRAGMA user_version = 2` 及 `app_settings` 内 `meta.schema_version` / `meta.app_version`，100% 原位直开 `v1.0.0-a` 老库，同时在打开前先执行单向版本兼容校验（拒绝更高版本写入的数据库），并在应用 `RunEvent::Exit` 时自动执行 `PRAGMA wal_checkpoint(TRUNCATE)` 合并清理 `-wal` / `-shm`。
- **便携式目录存储、遗留数据自动迁移与 `.webview2` 缓存隔离（`storage/paths.rs`）**：
  - 数据目录优先定位在 `<exe_dir>/data/`（数据库 `data/devmemo.db`、图片附件 `data/attachments/<project_id>/<attachment_id>.<ext>`）；当安装目录只读不可写时，自动回退至 `%APPDATA%\com.devmemo.app\data\` 并在设置页展示清晰提示。
  - **遗留数据自动无损迁移**：处于回退目录且新目录无 `devmemo.db` 时，自动检测旧版 Electron 回退目录 `%APPDATA%\dev-memo\data\` 并整份安全复制至新目录（绝不删除原目录，保障零数据丢失）。
  - **WebView2 同级 `.webview2` 隔离**：将 WebView2 `user_data_folder` 显式指向与 `data/` 同级的 `.webview2/` 目录（严禁写入 `data/`，不可写时回退至临时目录），彻底规避终端安全软件拦截 `%LOCALAPPDATA%\com.devmemo.app` 引发的白屏故障，同时支持多目录便携包独立并存。
- **单实例锁与多窗口异步协同（`window_mgr.rs` + `lib.rs`）**：
  - 集成 `tauri-plugin-single-instance`，同路径重复启动自动唤醒并聚焦已有主窗口。
  - 主窗口与全局唯一**独立工作区小窗**共享同一 `AppState`（`Mutex<SqliteStore>`）；`open_detached_window` 采用异步 Command 避免 Windows WebView2 主线程同步建窗死锁；写操作通过 Tauri Event `sync:dataChanged`（携带 `originWindowLabel`）实现防回环跨窗实时同步，且主窗口关闭时自动联动关闭独立小窗。
- **原生剪贴板桥接与自定义媒体协议（`clipboard_win.rs` + `media_protocol.rs`）**：
  - 读取路径：按 **原图文件优先（`CF_HDROP` / `FileNameW` / `HTML Format file://`）→ 剪贴板预压缩格式（`PNG` / `JFIF` / `GIF` / `image/webp`）→ 兜底优化 DIB 编码（去透明通道 RGB8 + `Best/Adaptive` PNG 压缩 / 大照片高质 JPEG）** 的顺序读取，并辅以 `attachments.rs` 剪贴板 PNG 无损体积守卫（`saved_size <= input_size`），彻底避免粘贴图片比原图更大。
  - 写入路径：读取附件字节解码为标准 DIB 写入系统剪贴板（原图本为 PNG 时直接复用原始字节），完全免疫 Windows 中文路径异常。
  - 媒体协议：通过 `register_uri_scheme_protocol("devmemo-media", ...)` 兼容 Windows WebView2 的 `http://devmemo-media.localhost/<relative_path>` 与 `devmemo-media://localhost/<relative_path>`，强制 `canonicalize` + `starts_with` 防路径穿越，并以内存字节响应 + `Cache-Control` 零拷贝渲染图片。
- **WAL 安全流式全量 `.zip` 备份引擎（`storage/backup.rs`）**：
  - **移除冗余单项目导出**：移除项目右键菜单中的「导出为 Markdown / JSON / HTML」三项及旧导出模块，统一收敛为设置页「本地数据导出/导入（`.zip`）」。
  - 导出前先通过 SQLite 原生 `VACUUM INTO` 生成 WAL 事务完全一致的单一静态快照文件，再计算 SHA-256 并与 `manifest.json`（`schemaVersion: 2`、`appVersion: 'version_1.1.0-b'`）及 `attachments/` 一并流式打包为标准 ZIP。
  - 导入阶段执行五重校验（manifest 格式、单向版本兼容守卫、SQLite 魔数与 SHA-256、临时库结构验证、Zip Slip 拦截），替换前自动保存 `data/_pre_import_backup_<ts>/` 快照，任何异常自动回滚恢复原数据库连接。
- **官方 Tauri 2 NSIS 安装包与定制 Hook（`src-tauri/installer/hooks.nsh`）**：
  - 采用官方 Tauri 2 NSIS 打包器（`currentUser` 模式），`version_1.1.0-b` 安装包体积仅 **4.06 MiB**。
  - 全部自定义逻辑严格封装在 5 个官方宏中：`NSIS_HOOK_PREINSTALL`（WebView2 检测、目录补 `\DevMemo`、四态防降级硬阻断退出码 `3`、旧版 Electron 白名单清理）、`NSIS_HOOK_PREFINISHPAGE`（重建桌面快捷方式并显式绑定 `DevMemo.exe,0` 图标，触发 `SHChangeNotify` + `ie4uinit.exe -show` 免重启刷新图标）、`NSIS_HOOK_POSTINSTALL`（写入 `devmemo-version.json`、注册表并同步刷新已有快捷方式图标）、`NSIS_HOOK_PREUNINSTALL`（仅白名单清理 `devmemo-version.json`、`.webview2/` 与 `logs/devmemo-diagnostic-*.log`，绝不递归删安装目录）与 `NSIS_HOOK_POSTUNINSTALL`（正向询问是否保留本地内容备份，默认保留；非递归 `RMDir "$INSTDIR"` 完整保护用户无关文件）。
- **GitHub Releases 自动更新与诊断日志收集（`platform/updater.rs` + `platform/diagnostics.rs`）**：
  - 更新器基于 Windows 原生 `Win32_Networking_WinHttp`（SChannel + 自动代理）直检 `https://github.com/cengjun6/DevMemo` Releases，支持启动静默检测、设置页手动检测、流式带进度下载、取消、`MZ` 头校验及退程拉起 NSIS 无损升级；外部链接经 Win32 `ShellExecuteW` 安全拉起。
  - 诊断日志收集器支持开启→复现→关闭全链路采集前后端脱敏运行日志（5000 条上限、自动脱敏 `C:\Users\<USER>`、不录正文），落盘至 `logs/devmemo-diagnostic-*.log`，提供「自动跳转预填 GitHub Issue 页面」与「导出独立 `.log` 文件供邮件反馈」双通道。

---

## 4. 系统分层架构

```mermaid
flowchart TB
    subgraph UI["表现层 — 纯 React 渲染层 (src/ui)"]
        MainLayout["MainLayout (同图层扁平分栏 + 88px顶栏/54px底栏像素对齐)"]
        DetachedShell["DetachedShell (全局唯一独立工作区小窗壳)"]
        LeftPane["SidebarPane (品牌图标/版本号/0.1s GPU流畅拖拽/置顶/简介浮窗/右键小窗/回收站)"]
        TopBar["WorkspaceTopBar (44px视图与工具行 + 44px工作区搜索栏)"]
        TodoPane["TodoWorkspace (三级树/全输入态Ctrl+V贴图/待提交预览条/搜索排序)"]
        NotePane["NoteWorkspace (一体化画布/归档与显示归档/末行失焦续行/Markdown预览)"]
        RecyclePane["RecycleBinWorkspace (全局黑白主题/三类已删项检索/恢复与彻底删除)"]
        Modals["弹窗体系 (新建/简介/设置[字体+默认页+全量ZIP备份+检查更新]/资料/灯箱右键复制/右键菜单)"]
    end

    subgraph Bridge["类型安全适配层 (src/domain + src/platform/tauri)"]
        Ports["平台抽象端口 (IPlatformAdapter / Storage / Attachment / Backup / Window / Updater)"]
        MdRenderer["MarkdownRenderer (marked + DOMPurify XSS 防护)"]
        TauriAdapter["TauriPlatformAdapter -> tauri-specta bindings.ts (44 Commands)"]
    end

    subgraph RustCore["无头 Rust 核心 — 零 Tauri 依赖 (src-tauri/src/core + storage)"]
        CoreDomain["core/* (models / version / todo_tree / project_sort / search)"]
        Paths["storage/paths.rs (便携data / 遗留自动迁移 / .webview2隔离)"]
        SQLite["storage/sqlite.rs (rusqlite bundled WAL + schema_version=2 守卫 + 幂等迁移)"]
        AttachStore["storage/attachments.rs (图片副本管理与路径安全校验)"]
        BackupSvc["storage/backup.rs (VACUUM INTO + 流式ZIP全量备份 + 失败回滚)"]
    end

    subgraph TauriHost["Tauri 2 桌面宿主层 (src-tauri/src/)"]
        Commands["commands/* (44 个 #[tauri::command] + #[specta::specta])"]
        WinMgr["window_mgr.rs (主窗 + 异步唯一独立小窗 + sync:dataChanged 广播)"]
        ClipBridge["clipboard_win.rs (CF_DIB/CF_HDROP/HTML 异步读图与 DIB 写图)"]
        MediaProto["media_protocol.rs (devmemo-media 自定义协议 + canonicalize 防穿越)"]
        NSIS["installer/hooks.nsh (官方 NSIS: WebView2引导/白名单清Electron/防降级/卸载保data)"]
    end

    subgraph Sync["同步扩展层 (src/sync - 预留)"]
        SyncIF["IAuthProvider / ISyncProvider"]
        LocalStub["LocalNoOpSyncProvider (默认离线空实现)"]
    end

    UI --> Ports
    UI --> MdRenderer
    Ports --> TauriAdapter
    TauriAdapter --> Commands
    Commands --> CoreDomain
    Commands --> SQLite
    Commands --> AttachStore
    Commands --> BackupSvc
    Commands --> WinMgr
    Commands --> ClipBridge
    TauriHost --> MediaProto
    SQLite --> Paths
    TauriHost -.-> NSIS
    Bridge -.-> SyncIF
    SyncIF --> LocalStub
```

---

## 5. 界面布局与核心交互规范

### 5.1 几何基准线与字号缩放解耦
- **全局高度常量**：`--header-row-height: 44px`、`--header-total-height: 88px`、`--bottom-bar-height: 54px`。
- 左侧 `导航栏顶区` 与右侧 `工作区顶栏`（第 1 行 44px + 第 2 行搜索栏 44px）严丝合缝维持 `88px` 基准线；左侧 `导航栏底区` 与待办 `底部待办输入坞` 默认单行态严格维持 `54px` 基准线。
- **三档字号缩放（`data-font-size="small" | "medium" | "large"`）**：通过 CSS 变量仅缩放**项目列表滚动区**与**待办/笔记正文内容区**字号，不破坏顶底栏固定几何对齐；`NoteWorkspace` 随字号档位同步重算行高（`20 / 22 / 26px`）与 2 行折叠阈值。

### 5.2 左侧导航栏与多窗口交互
- **0.1s 防误触与 GPU 流畅跟手拖拽**：按住项目卡片 `100ms`（位移容差 `6px`）激活拖拽，单次测量快照后通过 Portal 渲染 `.project-card-drag-ghost` 悬浮卡片，由单一 `requestAnimationFrame` 直接驱动 GPU `translate3d` 零 React 重排跟手移动；原位显示虚线占位槽，同组兄弟卡片经 `cubic-bezier(0.22, 1, 0.36, 1)` 平滑让位并支持列表上下边缘自动滚动，切换回收站或按 `Esc` 立即取消拖拽，释放无闪烁写入 `manual_order`。
- **独立工作区小窗**：主窗口已打开项目时，右键其他项目卡片或右键工作区顶栏 `{待办}` / `{笔记}` 按钮均可打开独立小窗；全局严格限制最多 1 个独立小窗，再次触发直接切换其目标项目/视图并置前。

### 5.3 待办视图、剪贴板贴图与笔记归档/搜索
- **待办全输入态贴图与灯箱复制**：已有待办行、行内编辑态、新增子项态、底部待办输入坞四处全支持 `Ctrl+V` 粘贴图片（含微信/QQ 截图）；灯箱大图右键支持「复制图片」（`z-index: 1450 > 1400`）及 `Ctrl+C` 快捷复制。
- **笔记归档与末行续行**：每段支持归档/取消归档（不改变 `created_at`）；顶栏「显示归档」默认关闭、切换项目重置、搜索时自动临时开启；「文本编辑」模式下，最后一条可见未归档非空段落失焦时自动在最下方新建一行空白段落（不抢占焦点）。
- **全局搜索排序规则**：
  - 笔记搜索：自动纳入已归档段落，结果**未归档靠前、已归档靠后**，同组内按 `created_at DESC` 逆序。
  - 待办搜索：自动纳入已完成项并展开匹配分支，结果**未完成靠前、已完成靠后**，同组内按 `created_at DESC` 逆序。

### 5.4 无确认软删与回收站黑白模式
- 删除项目、待办或非空笔记段落均取消二次确认弹窗，直接软删移入回收站（空白占位笔记段落直接物理移除避免污染回收站）。
- 点击底栏回收站按钮进入全局黑白模式（`data-recycle-bin="true"` 对应用壳与所有弹层施加 `grayscale(100%)` 并覆写强调色变量），集中浏览已删除项目、现有项目中已删待办与已删笔记，支持按同批次时间戳精确恢复（避免误复活更早删除项）、彻底删除（含物理图片清理，保留二次确认）与清空回收站。

---

## 6. 本地数据库 Schema（原生 SQLite 3 WAL / `rusqlite`）

### 6.1 `projects`（统一项目表）

| 字段名 | 类型 | 约束/默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `id` | TEXT | PRIMARY KEY | UUID v4 |
| `title` | TEXT | NOT NULL | 项目名称（≤80 字） |
| `description` | TEXT | NOT NULL DEFAULT `''` | 项目简介（应用层严格校验 ≤300 字） |
| `mode` | TEXT | NOT NULL DEFAULT `'todo'` | 历史兼容列 |
| `is_pinned` | INTEGER | NOT NULL DEFAULT `0` | 置顶状态（`0`/`1`） |
| `pinned_at` | INTEGER | NULL | 置顶时间戳（Unix ms） |
| `manual_order` | INTEGER | NOT NULL DEFAULT `0` | 拖拽自定义排序权重（越小越靠前） |
| `last_tab` | TEXT | NOT NULL DEFAULT `'todo'` | 离开前最后停留视图（`'todo'` / `'note'`），更新时不改 `updated_at` |
| `created_at` / `updated_at` / `deleted_at` | INTEGER | — | 生命周期与软删除墓碑（项目软删与子记录共享同一批次 `deleted_at`） |
| `sync_version` / `sync_status` | INTEGER / TEXT | `0` / `'local'` | 预留同步字段 |

### 6.2 `todo_items` / `todo_attachments` / `note_paragraphs`
- **`todo_items`**：保留 `depth BETWEEN 1 AND 3` 约束与 `trg_todo_depth_insert` 触发器；恢复时自动校验所属项目存活并修复或提升已删祖先链，杜绝孤儿节点。
- **`todo_attachments`**：保存相对路径 `attachments/<project_id>/<id>.<ext>`；彻底删除项目/待办或清空回收站时同步删除物理图片文件。
- **`note_paragraphs`**：按 `order_index` 维护顺序，严格保留不可变的 `created_at`；新增 `is_archived INTEGER NOT NULL DEFAULT 0` 与 `archived_at INTEGER NULL` 列（老库自动幂等迁移补齐）。

### 6.3 `app_settings`、`user_profile` 与 `sync_outbox`

| 配置键（`app_settings.key`） | 默认值 | 说明 |
| :--- | :--- | :--- |
| `layout.left_pane_ratio` | `0.28` | 左侧栏宽度比例（限幅 `0.25 ~ 0.333`） |
| `todo.incomplete_sort` | `asc` | 未完成区排序方向（`asc` / `desc`） |
| `todo.completed_sort` | `desc` | 已完成区排序方向（`desc` / `asc`） |
| `todo.auto_complete_parent` | `false` | 子项全完成时自动勾选父项开关 |
| `project.sort_by` | `created_at` | 项目列表排序方式（`manual` / `created_at` / `updated_at` / `title`） |
| `project.sort_order` | `desc` | 项目列表排序方向（`asc` / `desc`） |
| `ui.theme` | `light` | 外观主题（`light` / `dark` / `system`） |
| `ui.font_size` | `medium` | 界面字体大小档位（`small` / `medium` / `large`） |
| `project.open_tab_mode` | `always_todo` | 点击项目默认打开页策略（`always_todo` / `last_visited`） |
| `note.hover_highlight` | `true` | 笔记段落鼠标悬停高亮开关（默认开启） |
| `meta.schema_version` | `'2'` | 数据库 Schema 版本元数据（与 `PRAGMA user_version = 2` 协同用于防降级守卫） |
| `meta.app_version` | `'version_1.1.0-a'` | 最近写入数据库的程序版本号（供单向版本兼容校验使用，不干扰用户设置读取） |

- **`user_profile`**：存储 `local_user_id`、`display_name`、`avatar_path`、`remote_account_id`、`last_synced_at`。
- **`sync_outbox`**：预留增量变更日志表，离线阶段建表备用。

---

## 7. 项目实际目录结构与演进路线

```text
7_开发备忘录/
  highlevel.md                     # 高层架构设计文档（含标准术语库）
  TERMINOLOGY.md                   # 标准术语库独立对照副本
  DESIGN_v1.1.0-a.md               # v1.1.0-a 架构升级详细实施设计文档（含审核修复与实测记录）
  release/                         # 正式版归档目录（按版本号子目录归档）
    version_1.0.0-a/               # 1.0.0-a 独立设计文档 + 干净源码 + 安装包/绿色便携版
  release_beta/                    # Beta 与预览里程碑归档
    version_0.0.1-a/
    version_0.0.1-b/
    version_0.0.1-c/
    version_1.1.0-a/               # 1.1.0-a 架构升级独立设计文档 + 干净源码 + NSIS 安装包/单文件便携版
  dev-memo/
    assets/icons/windows/          # 全套品牌图标源资产（DevMemo.ico + 16~512px PNG）
    public/icons/                  # HTML Favicon 图标
    src-tauri/                     # Tauri 2 桌面宿主 + 无头 Rust Core + 原生存储
      Cargo.toml                   # Rust 依赖（tauri 2 / rusqlite bundled / tauri-specta / zip / clipboard-win / image）
      tauri.conf.json              # Tauri 2 与官方 NSIS 构建配置（关联 installer/hooks.nsh）
      capabilities/default.json    # Tauri 2 最小权限声明（main + detached-workspace）
      icons/                       # Tauri 全平台应用图标集
      installer/hooks.nsh          # 官方 NSIS 生命周期 Hook（WebView2引导/白名单清Electron/防降级/卸载保data）
      src/
        main.rs                    # Windows 桌面入口
        lib.rs                     # 应用初始化、自定义媒体协议、单实例、主窗关闭清理与退出 WAL checkpoint
        state.rs                   # AppState 并发容器（Mutex<SqliteStore> + 独立窗口状态）
        error.rs                   # 统一结构化错误类型 AppError
        media_protocol.rs          # devmemo-media 自定义协议与 canonicalize 路径穿越防护
        clipboard_win.rs           # Windows 原生剪贴板图片读写（CF_DIB/CF_HDROP/HTML）
        window_mgr.rs              # 全局唯一独立工作区小窗管理与 sync:dataChanged 事件广播
        core/                      # 无头 Rust 业务核心（零 Tauri 依赖，直通未来移动端）
          models.rs                # 全量领域模型（specta::Type 派生）
          version.rs               # 语义化版本解析比较与单向兼容防降级守卫
          todo_tree.rs             # 三级深度校验、动态分隔线分组、完成联动与树构建
          project_sort.rs          # 置顶优先 + manual / 多维排序引擎
          search.rs                # 待办与笔记全局搜索及分组逆序排序引擎
        storage/                   # 原生持久化与迁移引擎
          paths.rs                 # 便携 data/ 解析、%APPDATA%\dev-memo\data 遗留自动迁移与 .webview2 隔离
          sqlite.rs                # rusqlite WAL 存储、schema_version=2 守卫、幂等老库迁移与批次恢复
          attachments.rs           # 图片附件落盘、校验与清理
          backup.rs                # VACUUM INTO 热快照 + 流式 ZIP 全量导出/校验导入/失败自动回滚
        commands/                  # 44 个端到端类型安全 Tauri Commands（projects/todos/notes/recycle/settings/backup/system）
    src/                           # 精简后的纯 React 19 表现层与平台抽象端口
      assets/icons/                # 前端渲染层内联品牌图标（64px / 128px）
      domain/
        models/types.ts            # 前端共享领域模型、APP_VERSION='version_1.1.0-a'、CURRENT_DB_SCHEMA_VERSION=2
        ports/adapters.ts          # 平台抽象端口契约（已移除单项目导出端口，保留全量备份与 IUpdateAdapter）
        services/markdownRenderer.ts # marked + DOMPurify 安全 Markdown 渲染
      sync/                        # IAuthProvider / ISyncProvider 与 LocalNoOpSyncProvider
      platform/tauri/              # tauri-specta 自动生成 bindings.ts 与 TauriPlatformAdapter 实现
      ui/
        context/                   # PlatformContext / AppStateContext（多窗同步/回收站/字体/默认页/更新检查）
        layout/                    # MainLayout（同图层扁平分栏 + 88px/54px 基准线对齐）
        sidebar/                   # Sidebar（品牌图标/版本号/0.1s GPU跟手拖拽/悬停浮窗/右键小窗[已去导出项]/回收站）
        workspace/                 # WorkspaceTopBar / TodoWorkspace / NoteWorkspace / RecycleBinWorkspace
        modals/                    # CreateProject / ProjectDescription / Settings[含软件更新] / Profile / ImageLightbox / ContextMenu
        styles/                    # theme.css & app.css（三档字号变量 + 回收站全局黑白覆写 + 拖拽动画）
    tests/                         # Vitest 前端测试套件（markdownRenderer.test.ts，6 项全绿；核心业务测试已迁移至 Rust cargo test 29 项全绿）
    docs/
      DESIGN.md                    # v0.0.1-a 设计文档
      DESIGN_v0.0.1-b.md           # v0.0.1-b 独立修改设计文档
      DESIGN_v0.0.1-c.md           # v0.0.1-c 独立修改设计文档（含审核修复与实机验收记录）
      DESIGN_v1.0.0-a.md           # v1.0.0-a 独立修改设计文档（含审核修复与实测验收记录）
      DESIGN_v1.1.0-a.md           # v1.1.0-a 架构升级独立修改设计文档（含审核修复与真机 CUA/NSIS 实测记录）
```

| 阶段 | 状态 | 交付里程碑 |
| :--- | :--- | :--- |
| **v0.0.1-a** | 已归档 | 左右圆角分栏、双模式不可变项目、三级树形待办与图片备注、纯文本交替底色段落与多格式导出 |
| **v0.0.1-b** | 已归档 | 标准术语库、待办+笔记统一项目合并、同图层扁平化 UI、长按拖拽/置顶/300 字简介浮窗、待办底部输入坞、笔记一体化紧凑画布与便携多实例隔离 |
| **v0.0.1-c** | 已归档 | 版本号展示、三档字体缩放、点击项目默认打开页、零依赖全量 `.zip` 数据迁移包、Windows 一键安装包、全局唯一独立工作区小窗与多窗同步、微信/QQ 截图原生剪贴板贴图、88px/54px 像素对齐、全局搜索栏、笔记段落归档与全局黑白回收站 |
| **v1.0.0-a** | 已归档 | 全链路品牌图标替换（EXE/窗口/侧栏/设置/安装器/卸载器/快捷方式）、默认 `C:\Program Files\DevMemo` 安装与浏览自动补 `\DevMemo`、按需 UAC 提权、随包独立卸载程序 `Uninstall.exe`（默认保数据 + 自删除）、三层单向版本兼容防降级守卫（安装器/SQLite `schema_version=2`/备份包）、0.1s 防误触 + GPU 加速流畅跟手拖拽动画、设置页预留 GitHub 自动更新入口与 `IUpdateAdapter` 端口 |
| **v1.1.0-a（当前版本）** | 已完成并归档 | 架构底座由 Electron 34 + `sql.js` 全面升级为 **Tauri 2 + Headless Rust Core + 原生 `rusqlite` WAL + `tauri-specta`**；安装包缩减 97%（`3.99 MiB`）、单文件便携程序 `14.55 MiB`；P0 零数据丢失兼容 `v1.0.0-a` 老库与备份包、自动无损迁移 `%APPDATA%\dev-memo\data`；`.webview2` 同级缓存隔离与异步独立小窗防死锁；移除单项目导出保留全量 `.zip` 迁移；官方 NSIS Hook 实现 Electron 旧文件白名单清理、防降级硬阻断（exit 3）与卸载默认保 `data/` |
| **v1.1.x（后续规划）** | 待启动 | 接入 GitHub Releases 自动版本检测与一键更新、跨项目全局统一检索面板、标签筛选、笔记段落拖拽重排与 Tauri 2 Mobile（iOS / Android）适配 |
| **v2.x（远期）** | 待启动 | 替换 `LocalNoOpSyncProvider`，接入云账号体系与多端增量同步 |
