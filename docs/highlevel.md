# 开发备忘录（DevMemo）高层架构设计

> 文档版本：`version_1.0.0-a`（已同步**全链路品牌图标资产替换**、**默认 `C:\Program Files\DevMemo` 安装与浏览自动追加 `\DevMemo` / 按需 UAC 提权**、**随包独立卸载程序 `Uninstall.exe`（默认保留数据 + 延迟自删除）**、**三层单向版本兼容守卫（新版兼容旧版、旧版拒绝新版）**、**0.1s 防误触 + Portal/GPU `translate3d` 流畅跟手拖拽动画**及**设置页预留 GitHub 自动更新端口 `IUpdateAdapter`**）  
> 标准术语独立对照副本：[`TERMINOLOGY.md`](./TERMINOLOGY.md)

---

## 1. 产品定位与设计原则

**开发备忘录（DevMemo）** 是一款本地优先的轻量级桌面/跨端备忘与研发记录程序。自 `version_0.0.1-b` 起，每个**统一项目**同时承载「三级树形待办（含图片备注）」与「紧凑一体化 Markdown 段落笔记」，通过右侧工作区顶栏视图切换器一键切换；`version_0.0.1-c` 补齐了跨设备全量数据迁移、全局检索、笔记归档、独立工作区小窗协同与全局黑白回收站；进入 `version_1.0.0-a` 正式里程碑后，进一步完善了全套品牌图标体系、系统级标准安装/卸载与按需提权机制、三层单向版本兼容防降级守卫、0.1s GPU 加速跟手拖拽动画以及面向 GitHub Releases 的更新检查抽象端口。

- **本地优先（Local-First）**：核心读写、图片附件副本与全量 `.zip` 迁移包均在本地离线闭环完成，无需联网即可独立启动与完整使用。
- **跨平台解耦（Web / Desktop / iOS Ready）**：核心领域层（`src/domain/`）与界面层（`src/ui/`）保持 100% 平台无关，严禁直接依赖 `electron` / `fs` / `path` 等宿主 API；所有存储、附件、原生剪贴板、全量备份、窗口管理、导出与软件更新检查能力均经由抽象端口（`IPlatformAdapter`）注入。当前 Windows 桌面版采用 Electron 壳落地，未来可零改核心业务与 UI 直接构建 Web 端，或经 Capacitor / Tauri 2 Mobile 封装为 iOS 端。
- **单向版本兼容（Forward-Only Compatibility）**：贯彻「**新版兼容旧版，旧版不兼容新版**」的生命周期契约；新版本自动幂等迁移老库与旧备份，同时在安装器、SQLite `schema_version` 与 `.zip` 备份导入三层统一拦截高版本降级覆盖或跨高版本读取。
- **同步就绪（Sync-Ready）**：所有业务表统一采用客户端 UUID v4 主键、Unix 毫秒时间戳、`sync_version`、`sync_status` 与 `deleted_at` 软删除墓碑，并预留 `IAuthProvider` / `ISyncProvider` 契约与 `sync_outbox` 表。

---

## 2. 标准术语库（界面位置与功能对照基准）

> 本节与独立对照副本 [`TERMINOLOGY.md`](./TERMINOLOGY.md) 保持完全同步，作为后续迭代需求沟通、设计文档编写与代码实现的唯一标准术语基准。

### 2.1 界面分区总览图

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
| 窗口标题与品牌旁 | **应用品牌图标 / 版本号标识** | `BrandMarkIcon` / `AppVersionBadge` | `assets/icons/windows/` / `types.ts` / `Sidebar.tsx` | 全套品牌图标替换；标题栏显示 `DevMemo · 开发备忘录 version_1.0.0-a`，侧栏显示紧凑胶囊 `v1.0.0-a` |
| 左右顶栏（88px） | **导航栏顶区 / 双行等高工作区顶栏** | `SidebarHeader` / `WorkspaceHeader` | `Sidebar.tsx` / `WorkspaceTopBar.tsx` | 左侧 `88px` 与右侧第 1 行 `44px` + 第 2 行搜索栏 `44px` 像素级齐平 |
| 左右底栏（54px） | **导航栏底区 / 底部待办输入坞** | `SidebarFooter` / `TodoComposerDock` | `Sidebar.tsx` / `TodoWorkspace.tsx` | 默认单行态严格 `54px` 像素级等高，底栏含个人资料、回收站按钮与软件设置 |
| 导航栏中部 | **项目列表滚动区 / 悬浮拖拽幽灵卡片** | `ProjectList` / `ProjectDragGhost` | `Sidebar.tsx` / `app.css` | 置顶优先、0.1s 按住 Portal 悬浮跟手拖拽 + 原位虚线占位 + 兄弟让位动画 + 边缘自动滚动 |
| 顶栏第 1/2 行 | **视图切换器 / 笔记工具按钮组 / 工作区搜索栏** | `WorkspaceTabSwitcher` / `NoteInlineToolbar` / `WorkspaceSearchBar` | `WorkspaceTopBar.tsx` / `NoteWorkspace.tsx` | 待办/笔记同构双行顶栏；右键视图切换器可独立小窗打开；笔记工具并入第 1 行 |
| 独立窗口 | **独立工作区小窗** | `DetachedWorkspaceWindow` / `.detached-shell` | `electron/main.ts` / `App.tsx` | 全局最多 1 个，无侧栏单工作区，与主窗口共享 SQLite 并通过 IPC 实时同步 |
| 回收站 | **回收站模式 / 回收站工作区** | `RecycleBinMode` / `RecycleBinWorkspace` | `RecycleBinWorkspace.tsx` / `Sidebar.tsx` | 全局黑白视觉（`grayscale(100%)`），按项目/待办/笔记分类筛选，支持恢复与彻底删除 |
| 更新与版本守卫 | **软件更新分区 / 单向版本兼容守卫** | `IUpdateAdapter` / `VersionUtils` | `SettingsModal.tsx` / `versionUtils.ts` | 设置页预留 GitHub 自动更新入口；三层单向防降级校验（安装器/SQLite/备份包） |
| 数据迁移与分发 | **一键安装包 / 独立卸载程序** | `DevMemoInstaller` / `DevMemoUninstaller` | `installer/DevMemoInstaller.cs` / `DevMemoUninstaller.cs` | 默认 `C:\Program Files\DevMemo`、浏览自动补 `\DevMemo`、按需 UAC、覆盖升级提示/防降级、含 `Uninstall.exe`（默认保数据 + 自删除） |

---

## 3. 技术栈选型与关键工程决策

- **核心技术栈**：**React 19 + TypeScript + Vite（平台无关核心）+ Electron 34 便携壳 + 纯 WASM `sql.js`**，零原生 C++ 编译依赖，95% 业务与 UI 可直通未来 Web 与 iOS 端。
- **纯 WASM SQLite（`sql.js` + 原子落盘 + Schema 版本守卫）**：开启 `PRAGMA foreign_keys = ON`，维护 `PRAGMA user_version = 2` 及 `app_settings` 内 `meta.schema_version` / `meta.app_version`。启动时先执行单向兼容校验（拒绝由更高版本写入的数据库），再执行 `v0.0.1-a/b/c` 老库的幂等前向迁移，写入经「临时文件 → `fsync` → 原子重命名替换」落盘。
- **全链路图标资产收归与缓冲加载**：将多尺寸 `.ico` / `.png` 图标收归仓库 `assets/icons/windows/`、`public/icons/` 与 `src/assets/icons/`；打包脚本写入 `DevMemo.exe`、`DevMemo-Setup-<ver>.exe` 与 `Uninstall.exe` PE 资源；Electron 主进程经 `fs.readFileSync` + `nativeImage.createFromBuffer` 为主窗与独立小窗加载图标，规避 Windows 中文路径失效问题。
- **便携式目录存储与多实例安全隔离**：
  - 数据目录优先定位在 `<install_dir>/data/`（数据库 `data/devmemo.db`、图片附件 `data/attachments/<project_id>/<attachment_id>.<ext>`）；当程序安装在 `C:\Program Files\DevMemo` 等受保护目录且普通权限运行时，自动回退至 `%APPDATA%\dev-memo\data\` 并在设置页展示清晰信息提示。
  - 主进程按安装目录哈希独立分配运行期 `userData` 锁目录（含可写探测与 `os.tmpdir()` 回退），确保同一路径单实例防库冲突，同时不同版本/不同目录的便携包可安全并存运行。
- **跨平台软件更新抽象端口（预留）**：在 `IPlatformAdapter` 新增 `updater: IUpdateAdapter`（IPC 通道 `updater:checkForUpdates`），返回结构化 `UpdateCheckResult`（`status` / `currentVersion` / `channel: 'github'` / `message` / `checkedAt`），下个版本仅需在宿主端接入 GitHub Releases API 拉取、复用 `compareAppVersion` 比对与拉起安装包即可，UI 与领域层零破坏改动。
- **多窗口共享存储与 IPC 实时同步**：
  - 主窗口与唯一**独立工作区小窗**运行于同一 Electron 主进程，共享同一 `SqliteStore` 实例，彻底杜绝多进程并发写库冲突。
  - 主进程维护 `broadcastDataChanged(senderWebContentsId, { scope, projectId })`，写操作完成后定向推送给其他存活窗口静默刷新对应状态；项目被删除或全量导入覆盖时自动关闭关联小窗。
- **原生剪贴板桥接（微信/QQ 截图兼容 + 中文路径安全复制）**：
  - 读取路径：`clipboard:hasImageSync`（同步低延迟检测）+ `clipboard:readImage`（优先 `clipboard.readImage().toPNG()`，回退 `FileNameW` Windows 文件路径与 `text/html` 本地 `file://` 图片引用），确保 Windows 微信/QQ 截图 `Ctrl+V` 100% 可粘贴且绝不拦截普通文字粘贴。
  - 写入路径：`attachments:copyToClipboard` 先通过安全路径读取文件字节，再调用 `nativeImage.createFromBuffer(bytes)` + `clipboard.writeImage(image)`，规避 Windows 中文路径下 `createFromPath` 偶发空图缺陷。
- **零外部依赖全量 PKZIP 迁移引擎（`backupService.ts`）**：
  - 使用 Node 内置 `node:zlib`（`deflateRawSync` / `inflateRawSync`）+ CRC32 + `node:crypto` SHA-256 自实现标准 PKZIP 编解码，打包 `manifest.json`（含 `schemaVersion: 2`、`appVersion: 'version_1.0.0-a'`）+ `devmemo.db` + `attachments/`。
  - 导入阶段执行严格五重校验（manifest 格式、**单向版本兼容守卫**、SQLite 魔数与 SHA-256、`SqliteStore.openFromBuffer` 表结构验证、Zip Slip 路径穿越拦截），兼容 `v0.0.1-c` 等旧备份并拦截未来高版本备份，替换前自动备份原数据至 `data/_pre_import_backup_<ts>/`。
- **零第三方工具 Windows 一键安装/卸载体系（`installer/`）**：
  - `scripts/build-installer.mjs` 使用 64 位 `.NET Framework 4.x` `csc.exe`（`-platform:x64`，`-win32icon` + `-win32manifest` `asInvoker`）执行两阶段编译：先编译独立图形/静默卸载程序 `Uninstall.exe` 打包入载荷 ZIP（严格排除 `data/`），再编译单文件自解压安装器 `DevMemo-Setup-<version>.exe`。
  - **安装器特性**：默认安装至 `C:\Program Files\DevMemo`（若注册表存在真实有效历史安装则优先回显以便覆盖升级）；「浏览...」选定目录自动追加 `\DevMemo`（末尾已含 `\DevMemo` 或目录直接含 `DevMemo.exe` 时不重复追加）；按需 UAC 提权续跑（`/ELEVATED_AUTOSTART`）；基于 `devmemo-version.json` / `package.json` / 注册表实现四态检测（全新安装 / 覆盖升级 / 同版修复 / 高版本禁止降级拦截，静默返回退出码 `3`）；写入标准 Windows Uninstall 注册表（含 HKLM → HKCU 权限回退）与开始菜单 `DevMemo\` 快捷方式目录。
  - **卸载器特性**：随安装包释放至 `<install_dir>\Uninstall.exe`，自动定位自身目录并校验安全边界，默认**保留本地数据**（提供可选复选框及 `/PURGE_DATA` 开关二次确认清空），清理桌面/开始菜单快捷方式与注册表项，退出前通过隐藏延时命令实现 `Uninstall.exe` 自身延迟自删除（且不破坏保留的 `data/` 目录）。
- **安全隔离与进程加固**：Renderer 强制开启 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，仅通过 `contextBridge` 暴露强类型 `window.devMemoBridge`；图片加载走 `devmemo-media://asset/<relative_path>` 并执行严格路径穿越拦截；打包阶段自动关闭 Electron `RunAsNode` fuse。

---

## 4. 系统分层架构

```mermaid
flowchart TB
    subgraph UI["表现层 — 平台无关 (src/ui)"]
        MainLayout["MainLayout (同图层扁平分栏 + 88px顶栏/54px底栏像素对齐)"]
        DetachedShell["DetachedShell (全局唯一独立工作区小窗壳)"]
        LeftPane["SidebarPane (品牌图标/版本号/0.1s GPU流畅拖拽/置顶/简介浮窗/右键小窗/回收站)"]
        TopBar["WorkspaceTopBar (44px视图与工具行 + 44px工作区搜索栏)"]
        TodoPane["TodoWorkspace (三级树/全输入态Ctrl+V贴图/待提交预览条/搜索排序)"]
        NotePane["NoteWorkspace (一体化画布/归档与显示归档/末行失焦续行/动态字体折叠)"]
        RecyclePane["RecycleBinWorkspace (全局黑白主题/三类已删项检索/恢复与彻底删除)"]
        Modals["弹窗体系 (新建/简介/设置[字体+默认页+全量备份+检查更新]/资料/灯箱右键复制/右键菜单)"]
    end

    subgraph Domain["领域与纯服务层 — 平台无关 (src/domain)"]
        Models["核心模型 (Project+lastTab / NoteParagraph+isArchived / RecycleBinSnapshot / UpdateCheckResult)"]
        TodoEngine["TodoTreeEngine (MAX_TODO_DEPTH=3 / 完成联动 / 动态分组)"]
        SearchEngine["SearchEngine (待办/笔记全局检索、归档/已完成纳入与逆序分组)"]
        ProjectSorter["ProjectSorter (置顶绝对优先 + manual/created_at/updated_at/title)"]
        VersionUtils["VersionUtils (语义化版本解析比较 + 单向兼容防降级守卫)"]
        MdRenderer["MarkdownRenderer (marked + DOMPurify XSS 防护)"]
        ExportFmt["ExportFormatter v2.0.0 (单项目统一导出 MD/JSON/HTML)"]
        Ports["平台抽象端口 (IPlatformAdapter / Storage / Attachment / Backup / Window / Updater)"]
    end

    subgraph Platform["平台适配层 (src/platform/electron + electron/)"]
        ElecAdapter["ElectronPlatformAdapter -> window.devMemoBridge (IPC)"]
        WinMgr["WindowManager & SyncBus (主窗+唯一独立小窗 + sync:dataChanged)"]
        ClipBridge["NativeClipboard (hasImageSync / readImage / createFromBuffer writeImage)"]
        SQLite["SqliteStore (sql.js WASM + schema_version=2 守卫 + 幂等迁移 + 批次恢复)"]
        AttachStore["AttachmentStore (安装包目录图片副本 + devmemo-media:// 安全协议)"]
        BackupSvc["BackupService (零依赖 PKZIP 全量备份 + 单向版本兼容校验导入)"]
        ExportSvc["ExportService (单项目原生保存框 / _assets / 内联 HTML)"]
        UpdateSvc["UpdateHandler (预留 GitHub Releases 更新检查 IPC)"]
    end

    subgraph Dist["分发构建层 (installer/ + scripts/)"]
        Packager["package.mjs (便携包构建 + PE 图标注入 + RunAsNode fuse 加固)"]
        Installer["DevMemoInstaller.cs + DevMemoUninstaller.cs (按需UAC/四态防降级/独立卸载器)"]
    end

    subgraph Sync["同步扩展层 (src/sync - 预留)"]
        SyncIF["IAuthProvider / ISyncProvider"]
        LocalStub["LocalNoOpSyncProvider (默认离线空实现)"]
    end

    UI --> Domain
    Domain --> Ports
    Ports --> ElecAdapter
    ElecAdapter --> WinMgr
    ElecAdapter --> ClipBridge
    ElecAdapter --> SQLite
    ElecAdapter --> AttachStore
    ElecAdapter --> BackupSvc
    ElecAdapter --> ExportSvc
    ElecAdapter --> UpdateSvc
    Domain -.-> SyncIF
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

## 6. 本地数据库 Schema（SQLite / `sql.js`）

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
| `meta.app_version` | `'version_1.0.0-a'` | 最近写入数据库的程序版本号（供单向版本兼容校验使用，不干扰用户设置读取） |

- **`user_profile`**：存储 `local_user_id`、`display_name`、`avatar_path`、`remote_account_id`、`last_synced_at`。
- **`sync_outbox`**：预留增量变更日志表，离线阶段建表备用。

---

## 7. 项目实际目录结构与演进路线

```text
7_开发备忘录/
  highlevel.md                     # 高层架构设计文档（含标准术语库）
  TERMINOLOGY.md                   # 标准术语库独立对照副本
  release/                         # 正式版归档目录（按版本号子目录归档）
    version_1.0.0-a/               # 1.0.0-a 独立设计文档 + 干净源码 + 安装包/绿色便携版
  release_beta/                    # 历史 Beta 阶段归档（v0.0.1-a / b / c）
    version_0.0.1-a/
    version_0.0.1-b/
    version_0.0.1-c/
  dev-memo/
    assets/icons/windows/          # 全套品牌图标源资产（DevMemo.ico + 16~512px PNG）
    public/icons/                  # HTML Favicon 图标
    electron/                      # Windows Electron 宿主与本地存储层
      main.ts                      # 主窗+唯一独立小窗（含图标加载）、多窗同步总线、原生剪贴板、预留更新检查 IPC
      preload.ts                   # contextBridge 类型安全桥接
      storage/
        sqliteStore.ts             # sql.js WASM 持久化、schema_version=2 单向守卫、无损迁移、原子落盘
        attachmentStore.ts         # 安装包目录图片副本存储与路径穿越校验
        backupService.ts           # 零外部依赖 PKZIP 全量数据打包导出与版本兼容校验导入
        exportService.ts           # 单项目统一导出服务（原生保存框 / _assets / 内联 HTML）
    installer/
      DevMemoInstaller.cs          # Windows 一键安装/升级/防降级/按需 UAC 程序源码
      DevMemoUninstaller.cs        # Windows 独立卸载程序源码（图形/静默、默认保数据、延迟自删除）
    src/                           # 100% 平台无关的共享业务与 UI 核心（直通 Web / iOS）
      assets/icons/                # 前端渲染层内联品牌图标（64px / 128px）
      domain/
        models/types.ts            # 全量领域模型、APP_VERSION、CURRENT_DB_SCHEMA_VERSION、UpdateCheckResult
        ports/adapters.ts          # 平台抽象端口契约（含 IUpdateAdapter）
        services/
          todoTreeEngine.ts        # 三级深度校验、动态分隔线分组、完成联动
          searchEngine.ts          # 待办与笔记全局搜索及分组逆序排序纯领域引擎
          projectSorter.ts         # 置顶优先 + manual / 多维排序
          versionUtils.ts          # 语义化版本解析比较与单向兼容防降级守卫
          markdownRenderer.ts      # marked + DOMPurify 安全 Markdown 渲染
          exportFormatter.ts       # v2.0.0 统一 MD / JSON / 独立 HTML 纯函数生成器
      sync/                        # IAuthProvider / ISyncProvider 与 LocalNoOpSyncProvider
      platform/electron/           # Electron 渲染侧适配器与桥接类型
      ui/
        context/                   # PlatformContext / AppStateContext（多窗同步/回收站/字体/默认页/更新检查）
        layout/                    # MainLayout（同图层扁平分栏 + 88px/54px 基准线对齐）
        sidebar/                   # Sidebar（品牌图标/版本号/0.1s GPU跟手拖拽/悬停浮窗/右键小窗/回收站）
        workspace/                 # WorkspaceTopBar / TodoWorkspace / NoteWorkspace / RecycleBinWorkspace
        modals/                    # CreateProject / ProjectDescription / Settings[含软件更新] / Profile / ImageLightbox / ContextMenu
        styles/                    # theme.css & app.css（三档字号变量 + 回收站全局黑白覆写 + 拖拽动画）
    scripts/                       # copy-wasm.mjs / package.mjs / build-installer.mjs
    tests/                         # Vitest 单元测试套件（7 个测试文件，47 项用例全通过）
    docs/
      DESIGN.md                    # v0.0.1-a 设计文档
      DESIGN_v0.0.1-b.md           # v0.0.1-b 独立修改设计文档
      DESIGN_v0.0.1-c.md           # v0.0.1-c 独立修改设计文档（含审核修复与实机验收记录）
      DESIGN_v1.0.0-a.md           # v1.0.0-a 独立修改设计文档（含审核修复与实测验收记录）
```

| 阶段 | 状态 | 交付里程碑 |
| :--- | :--- | :--- |
| **v0.0.1-a** | 已归档 | 左右圆角分栏、双模式不可变项目、三级树形待办与图片备注、纯文本交替底色段落与多格式导出 |
| **v0.0.1-b** | 已归档 | 标准术语库、待办+笔记统一项目合并、同图层扁平化 UI、长按拖拽/置顶/300 字简介浮窗、待办底部输入坞、笔记一体化紧凑画布与便携多实例隔离 |
| **v0.0.1-c** | 已归档 | 版本号展示、三档字体缩放、点击项目默认打开页、零依赖全量 `.zip` 数据迁移包、Windows 一键安装包、全局唯一独立工作区小窗与多窗同步、微信/QQ 截图原生剪贴板贴图、88px/54px 像素对齐、全局搜索栏、笔记段落归档与全局黑白回收站 |
| **v1.0.0-a（当前版本）** | 已完成并归档 | 全链路品牌图标替换（EXE/窗口/侧栏/设置/安装器/卸载器/快捷方式）、默认 `C:\Program Files\DevMemo` 安装与浏览自动补 `\DevMemo`、按需 UAC 提权、随包独立卸载程序 `Uninstall.exe`（默认保数据 + 自删除）、三层单向版本兼容防降级守卫（安装器/SQLite `schema_version=2`/备份包）、0.1s 防误触 + GPU 加速流畅跟手拖拽动画、设置页预留 GitHub 自动更新入口与 `IUpdateAdapter` 端口 |
| **v1.0.0-b（下一版本规划）** | 待启动 | 接入 GitHub Releases 自动版本检测、校验与一键下载更新安装 |
| **v1.1.x（规划）** | 待启动 | 跨项目全局统一检索面板、标签筛选、笔记段落拖拽重排与 Web / iOS 移动端适配 |
| **v2.x（远期）** | 待启动 | 替换 `LocalNoOpSyncProvider`，接入云账号体系与多端增量同步 |
