# DevMemo（开发备忘录）`version_1.0.0-a` 版本修改设计文档

> **目标版本**：`version_1.0.0-a`  
> **基准版本**：`version_0.0.1-c`  
> **配套术语基准**：[`TERMINOLOGY.md`](../../TERMINOLOGY.md)（标准术语库独立对照副本）  
> **适用范围**：本设计文档面向本次版本更新的全栈代码实现（交由 Gemini Helium 子智能体编码）、单元测试、图标资源替换、Windows 安装/卸载程序构建及主控实机审核验收。

---

## 1. 变更总览（需求映射清单）

| 编号 | 模块领域 | 需求摘要 | 涉及核心文件 |
| :--- | :--- | :--- | :--- |
| **R1** | 版本号升级至 `version_1.0.0-a` | 全局版本标识统一升级为 `version_1.0.0-a`（含包信息、窗口标题、侧栏紧凑版本胶囊 `v1.0.0-a`、安装器/卸载器、备份清单与数据库 schema 元数据） | `types.ts`, `package.json`, `index.html`, `package.mjs`, `build-installer.mjs`, `DevMemoInstaller.cs`, `DevMemoUninstaller.cs` |
| **R2** | 全套图标更新替换（含安装包与卸载程序） | 收归 `D:\1_itboy\Icon\DevMemo_Icons_AllPlatforms-v2\Windows` 图标资产至仓库内；全量替换 `DevMemo.exe`、主窗与独立小窗窗口/任务栏图标、HTML Favicon、侧栏品牌图标、设置页关于图标、**安装包 EXE 与向导窗体图标**、**卸载程序 EXE 与窗体图标**、桌面与开始菜单快捷方式图标 | `assets/icons/windows/**`, `public/icons/**`, `src/assets/icons/**`, `index.html`, `electron/main.ts`, `Sidebar.tsx`, `SettingsModal.tsx`, `app.css`, `scripts/package.mjs`, `scripts/build-installer.mjs`, `installer/DevMemoInstaller.cs`, `installer/DevMemoUninstaller.cs` |
| **R3** | 默认安装目录与浏览自动追加 `\DevMemo` | 默认安装目录改为 `C:\Program Files\DevMemo`；用户通过「浏览...」选择新目录时自动追加 `\DevMemo`（若末尾已是 `\DevMemo` 或所选目录已直接包含 `DevMemo.exe` 则不重复追加）；实现**按需 UAC 提权**（受保护目录点击安装时提权续跑，普通可写目录与静默测试免 UAC）并优化回退数据目录说明文案 | `installer/DevMemoInstaller.cs`, `scripts/build-installer.mjs`, `SettingsModal.tsx` |
| **R4** | 安装包含卸载程序（`Uninstall.exe`） | 新增图形化/静默两用卸载程序 `Uninstall.exe` 随安装包释放至安装根目录；写入标准 Windows Uninstall 注册表项接入「应用和功能 / 控制面板」；开始菜单建立 `DevMemo` 目录包含主程序与卸载快捷方式；默认**保留**本地数据（提供可选复选框删除数据）；支持自身延迟自删除与按需 UAC 提权 | `installer/DevMemoUninstaller.cs`, `installer/DevMemoInstaller.cs`, `scripts/build-installer.mjs` |
| **R5** | 已有安装覆盖升级提示 & 单向版本兼容守卫 | 安装时检测目标目录已有 DevMemo 并区分「全新安装 / 覆盖升级 / 同版本覆盖修复 / **高版本禁止降级**」四态提示；贯彻**「新版兼容旧版，但旧版不兼容新版」**：新增纯领域语义化版本比较器，同时在安装器、SQLite `schema_version` 与全量 `.zip` 备份导入三层落盘防降级守卫 | `src/domain/services/versionUtils.ts`, `electron/storage/sqliteStore.ts`, `electron/storage/backupService.ts`, `installer/DevMemoInstaller.cs`, `tests/versionUtils.test.ts`, `tests/sqliteStore.test.ts`, `tests/backupService.test.ts` |
| **R6** | 拖拽防误触 0.1s 与流畅跟手动画优化 | 项目卡片长按防误触延迟由 `200ms` 降至 **`100ms`（0.1s）**；重构拖拽交互为 GPU 加速流畅动画：Portal 悬浮跟手卡片 + `requestAnimationFrame` `translate3d` 零 React 重排拖动 + 原位虚线占位槽 + 同组兄弟卡片平滑让位过渡 + 列表边缘自动滚动 | `src/ui/sidebar/Sidebar.tsx`, `src/ui/styles/app.css` |
| **R7** | 设置页预留「检查版本更新」入口 | 在软件设置弹窗新增「软件更新」分区，展示品牌图标、当前版本 `version_1.0.0-a`、GitHub 仓库自动更新通道说明与「检查版本更新」按钮；完整预留跨平台 `IUpdateAdapter` 端口与 Electron IPC 契约，为下个版本接入 GitHub Releases 自动下载更新铺路 | `types.ts`, `adapters.ts`, `bridgeTypes.ts`, `electronPlatformAdapter.ts`, `preload.ts`, `electron/main.ts`, `AppStateContext.tsx`, `SettingsModal.tsx`, `app.css` |

---

## 2. 版本号与资产规范（R1 & R2）

### 2.1 全局版本常量与元数据（R1）
1. **`dev-memo/src/domain/models/types.ts`**：
   - `export const APP_VERSION = 'version_1.0.0-a';`
   - `export const APP_WINDOW_TITLE = \`DevMemo · 开发备忘录 \${APP_VERSION}\`;`
   - `export const CURRENT_DB_SCHEMA_VERSION = 2;`
2. **`dev-memo/package.json`**：
   - `"version": "1.0.0-a"`
3. **`dev-memo/index.html`**：
   - `<title>DevMemo · 开发备忘录 version_1.0.0-a</title>`
4. **`dev-memo/scripts/package.mjs`**：
   - `appVersion: '1.0.0'`
5. **`dev-memo/scripts/build-installer.mjs`**：
   - 输出安装包文件名：`DevMemo-Setup-version_1.0.0-a.exe`
   - 临时卸载程序文件名：`Uninstall.exe`（打包进 `DevMemoPayload.zip` 根目录）
6. **`dev-memo/installer/DevMemoInstaller.cs` & `DevMemoUninstaller.cs`**：
   - `AssemblyVersion("1.0.0.0")`、`AssemblyFileVersion("1.0.0.0")`
   - `AppVersion = "version_1.0.0-a"`
   - 安装向导标题：`DevMemo · 开发备忘录 version_1.0.0-a 安装向导`
   - 卸载向导标题：`DevMemo · 开发备忘录 version_1.0.0-a 卸载向导`
   - 快捷方式描述：`DevMemo · 开发备忘录 version_1.0.0-a`

### 2.2 全套图标资产收归与 7 处替换点（R2）
为确保源码仓与 `release/version_1.0.0-a/source/` 完全自包含、可脱离外部绝对路径独立构建，将 `D:\1_itboy\Icon\DevMemo_Icons_AllPlatforms-v2\Windows` 下全部文件复制到仓库内部：

- `dev-memo/assets/icons/windows/DevMemo.ico`
- `dev-memo/assets/icons/windows/PNG/DevMemo_{16x16,24x24,32x32,48x48,64x64,128x128,256x256,512x512}.png`
- `dev-memo/public/icons/DevMemo_32x32.png`（用于 `index.html` favicon）
- `dev-memo/src/assets/icons/DevMemo_64x64.png` 与 `DevMemo_128x128.png`（供 Vite 静态 import 内联或输出至 `dist/assets/`，保证渲染层 100% 离线可用）

> **注意**：`dev-memo/scripts/package.mjs` 的 `ignore` 列表不得忽略 `/^\/assets($|\/)/`，确保打包后的 `resources/app/assets/icons/windows/` 可被主进程读取。

全链路 **7 处图标替换要求**：
1. **`DevMemo.exe` 可执行文件图标**：`dev-memo/scripts/package.mjs` 在 `@electron/packager` 选项中配置：
   ```js
   icon: path.join(projectRoot, 'assets', 'icons', 'windows', 'DevMemo.ico'),
   ```
   （`@electron/packager` 18.x 内置纯 JS `resedit`，直接写入 PE 图标资源。）
2. **Electron 主窗口 & 独立工作区小窗图标（标题栏左上角与 Windows 任务栏）**：
   - 在 `dev-memo/electron/main.ts` 新增 `loadAppWindowIcon(): Electron.NativeImage | undefined`：
     - 依次探测候选路径：`assets/icons/windows/PNG/DevMemo_256x256.png`、`assets/icons/windows/DevMemo.ico`（同时兼容开发态 `__dirname/../../assets/...` 与打包态 `resources/app/assets/...`）。
     - 使用 `fs.readFileSync(iconPath)` + `nativeImage.createFromBuffer(bytes)` 加载，彻底规避 Windows 中文目录路径下 `nativeImage.createFromPath` 偶发失效的问题。
   - 在 `createMainWindow()` 和 `openOrSwitchDetachedWindow()` 的 `new BrowserWindow({ ..., icon: appIcon })` 中传入该图标。
3. **HTML Favicon**：`dev-memo/index.html` 在 `<head>` 中加入 `<link rel="icon" type="image/png" href="./icons/DevMemo_32x32.png" />`。
4. **应用内品牌图标（侧栏与设置页）**：
   - `dev-memo/src/ui/sidebar/Sidebar.tsx` 正常模式下将 `<span className="brand-mark">D</span>` 替换为：
     ```tsx
     <span className="brand-mark has-icon">
       <img src={appBrandIcon} alt="DevMemo" className="brand-mark-img" />
     </span>
     ```
     CSS `.brand-mark.has-icon` 去除蓝色渐变背景，设置 `overflow: hidden; padding: 0; background: transparent;`，`.brand-mark-img { width: 100%; height: 100%; display: block; object-fit: cover; border-radius: 7px; }`。
   - 回收站模式下 `.brand-mark` 仍保留 `<Trash2 size={13} />` 以便视觉区分黑白回收站态。
   - 设置页新增的「软件更新」分区左侧展示 `36×36` 圆角品牌图标。
5. **安装包 `DevMemo-Setup-version_1.0.0-a.exe` 文件图标与向导窗体图标**：
   - `scripts/build-installer.mjs` 调用 `csc.exe` 编译安装器时增加：
     - `-win32icon:<dev-memo/assets/icons/windows/DevMemo.ico>`
     - `-resource:<dev-memo/assets/icons/windows/PNG/DevMemo_64x64.png>,DevMemoIcon.png`（可选用于向导 Header 展示）
   - `DevMemoInstaller.cs` 删除手绘 `"D"` 图标逻辑 `CreateBrandIcon()`，改为直接通过 `Icon.ExtractAssociatedIcon(Application.ExecutablePath)` 加载嵌入 EXE 的 Win32 `.ico` 作为窗体 `Icon`；并在蓝色渐变 Header 左侧展示 `44×44` 圆角品牌图标（从内嵌 `DevMemoIcon.png` 或 `_appIcon.ToBitmap()` 绘制），文字区域相应右移避免重叠。
6. **卸载程序 `Uninstall.exe` 文件图标与窗体图标**：
   - `scripts/build-installer.mjs` 编译 `DevMemoUninstaller.cs` 时同样传入 `-win32icon:<DevMemo.ico>` 与 `-resource:<DevMemo_64x64.png>,DevMemoIcon.png`，卸载窗体左上角、任务栏与 Header 全部使用新图标。
7. **桌面与开始菜单快捷方式图标**：
   - `DevMemo · 开发备忘录.lnk` 指向 `<installDir>\DevMemo.exe,0`；
   - `卸载 DevMemo.lnk` 指向 `<installDir>\Uninstall.exe,0`；
   - Windows 控制面板/应用和功能卸载项 `DisplayIcon` 指向 `<installDir>\DevMemo.exe,0`。

---

## 3. 安装目录规则、按需 UAC 与卸载程序（R3 & R4）

### 3.1 默认安装目录与「浏览...」自动追加 `\DevMemo`（R3）

1. **默认安装目录逻辑 `InstallerCore.GetDefaultInstallDir()`**：
   - 常量 `AppFolderName = "DevMemo"`。
   - 标准系统默认路径：
     ```csharp
     string programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
     if (string.IsNullOrEmpty(programFiles)) programFiles = @"C:\Program Files";
     string defaultDir = Path.Combine(programFiles, Constants.AppFolderName);
     ```
     在 64 位 Windows 上恒为 `C:\Program Files\DevMemo`（`build-installer.mjs` 使用 64 位 `Framework64\v4.0.30319\csc.exe` 编译，默认为 AnyCPU/64-bit，确保 `SpecialFolder.ProgramFiles` 解析为 `C:\Program Files` 而非 `Program Files (x86)`；编译参数显式加 `-platform:x64` 或 `-platform:anycpu` 确保 64 位系统始终解析到 `C:\Program Files`！推荐显式传 `-platform:x64`，与 `DevMemo-win32-x64` 架构完全对齐）。
   - 历史安装路径记忆策略：
     - 依次检查 `HKLM\Software\DevMemo\InstallDir` 与 `HKCU\Software\DevMemo\InstallDir`；
     - **仅当**读取到的历史路径在磁盘上真实存在且 `IsExistingInstallation(stored)` 为 `true` 时，才默认回显历史安装目录以方便老用户直接覆盖升级；否则一律返回 `C:\Program Files\DevMemo`。
     - 若命令行通过 `/D=<dir>` 显式传入目录，则以命令行参数为准。

2. **「浏览...」自动拼接 `\DevMemo` 规则 `InstallerCore.AppendAppFolderIfNeeded(string selectedPath)`**：
   - 行为规范：
     1. 去除前后空白；调用 `Path.GetFullPath(...)` 规范化。
     2. 计算去除末尾分隔符后的路径 `trimmed`（注意处理磁盘根目录如 `D:\`）。
     3. 提取末级目录名 `leaf = Path.GetFileName(trimmed)`。
     4. **不重复追加的两种例外**：
        - `leaf` 与 `"DevMemo"` 忽略大小写相等（例如用户直接选中了 `D:\Apps\DevMemo` 或 `C:\Program Files\DevMemo`）；
        - 所选目录下已经直接存在 `DevMemo.exe`（例如老版本曾安装在用户自定义的 `D:\MyTools\MemoApp` 文件夹中，用户浏览指向该目录进行覆盖升级）。
     5. **其他所有情况**（例如用户浏览选中 `C:\Users\win\Desktop`、`D:\Software`、`E:\`）：
        - 自动返回 `Path.Combine(normalized, "DevMemo")` -> `C:\Users\win\Desktop\DevMemo`、`D:\Software\DevMemo`、`E:\DevMemo`。
   - `OnBrowseClick` 调用逻辑：
     - 打开 `FolderBrowserDialog` 前，若当前输入框目录存在则定位到它，若不存在则定位到其已存在的最近父目录；
     - 用户点击确定后，调用 `InstallerCore.AppendAppFolderIfNeeded(dialog.SelectedPath)` 回填 `_txtInstallDir.Text`，立即触发 `UpdateDetectionBanner()` 与底部权限提示更新。

3. **按需 UAC 管理员提权机制**：
   - `INSTALLER_MANIFEST` 保持 `level="asInvoker"`，使以下场景零打扰：
     - 打开向导预览路径与版本检测；
     - 安装到用户自有目录（如 `D:\DevMemo`）；
     - 自动化静默测试安装到临时目录（`/S /D=<temp>`）。
   - 新增辅助方法：
     - `InstallerCore.IsAdministrator()`：使用 `WindowsIdentity.GetCurrent()` + `WindowsPrincipal.IsInRole(WindowsBuiltInRole.Administrator)`。
     - `InstallerCore.RequiresElevationForDirectory(string targetDir)`：从 `targetDir` 向上回溯至第一个已存在的祖先目录，尝试创建并删除一个临时探测文件 `.devmemo-acl-probe-<pid>.tmp`；若抛出 `UnauthorizedAccessException` 或 `SecurityException` 则返回 `true`。
   - **提权续跑流程**：
     - 当用户在图形界面点击主按钮（「立即安装」/「覆盖升级」/「覆盖修复」）且 `RequiresElevationForDirectory(targetDir)` 为 `true` 且 `!IsAdministrator()`：
       1. 先执行版本兼容校验与覆盖升级确认弹窗（防止高版本降级或用户反悔前无谓弹 UAC）；
       2. 构造提权参数：`/D="<targetDir>"` + `/ELEVATED_AUTOSTART` +（若未勾选桌面快捷方式则带 `/NODESKTOP`）+（若未勾选完成后启动则带 `/NOLAUNCH`）+（若原有 `/SHORTCUT_DIR=` 或 `/DESKTOP=` 则原样透传）；
       3. 通过 `ProcessStartInfo { FileName = currentExe, Arguments = args, Verb = "runas", UseShellExecute = true }` 启动提权实例；
       4. 启动成功后关闭当前非提权窗体；若用户取消 UAC（`Win32Exception` `NativeErrorCode == 1223`），保持当前窗体并给出清晰提示“已取消管理员授权，可重新点击安装授权或改选其他可写目录。”
     - 提权后的新实例检测到 `/ELEVATED_AUTOSTART` 后，自动填充所选目录与勾选状态，在窗体 `Shown` 后自动开始执行安装进度！
   - **底部动态提示文案**：
     - 若 `!IsAdministrator() && RequiresElevationForDirectory(normalized)`：显示 `安装到系统目录需要管理员权限 · 点击安装时将请求 UAC 授权`；
     - 否则显示 `当前目录可直接写入 · 升级时完整保留本地数据`。
   - **应用内回退提示优化（`SettingsModal.tsx`）**：
     - 当应用安装在 `C:\Program Files\DevMemo` 且以普通用户权限运行时，`resolvePortableStoragePaths` 会自动回退到 `%APPDATA%\dev-memo\data` 保存数据库与附件，这是标准 Windows 系统安装下的正常安全行为。
     - 将 `SettingsModal.tsx` 中 `storagePaths?.usedFallback` 的提示文案调整为温和清晰的信息提示：`说明：程序安装于受保护目录，数据库与图片附件已自动安全保存在当前系统用户数据目录中。`

---

### 3.2 卸载程序设计与实现（R4）

1. **新增源码与构建流水线**：
   - 新增 `dev-memo/installer/DevMemoUninstaller.cs`（独立 WinForms + 静默 CLI 双模式 .NET 4.x 单文件程序，零第三方依赖）。
   - `dev-memo/scripts/build-installer.mjs` 升级为两阶段编译：
     1. 调用 `csc.exe`（`-platform:x64`, `-target:winexe`, `-win32icon:DevMemo.ico`, `-win32manifest:uninstaller.manifest`, `-resource:DevMemo_64x64.png,DevMemoIcon.png`）编译 `DevMemoUninstaller.cs` -> 临时产物 `release-build/Uninstall.exe`；
     2. 打包 `DevMemoPayload.zip` 时，排除 `data/` 目录，并将 `Uninstall.exe` 一并写入 zip 根目录；
     3. 调用 `csc.exe`（`-platform:x64`, `-target:winexe`, `-win32icon:DevMemo.ico`, `-win32manifest:installer.manifest`, `-resource:DevMemoPayload.zip,DevMemoPayload.zip`, `-resource:DevMemo_64x64.png,DevMemoIcon.png`）编译 `DevMemoInstaller.cs` -> `release-build/DevMemo-Setup-version_1.0.0-a.exe`；
     4. `finally` 中清理临时文件（`DevMemoPayload.zip`、`Uninstall.exe`、`*.manifest`）。

2. **安装阶段的卸载集成注册**：
   - 安装器释放 `Uninstall.exe` 到 `<targetDir>\Uninstall.exe`。
   - **Windows 标准 Uninstall 注册表键**（优先判断：若 `IsAdministrator()` 写入 `HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall\DevMemo`，否则写入 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\DevMemo`；同时在对应根键写入 `Software\DevMemo` 的 `InstallDir`、`Version`、`UninstallExe`）：
     - `DisplayName` = `"DevMemo · 开发备忘录"`
     - `DisplayVersion` = `"version_1.0.0-a"`
     - `Publisher` = `"DevMemo"`
     - `InstallLocation` = `<targetDir>`
     - `DisplayIcon` = `"<targetDir>\DevMemo.exe,0"`
     - `UninstallString` = `"\"<targetDir>\Uninstall.exe\""`
     - `QuietUninstallString` = `"\"<targetDir>\Uninstall.exe\" /S"`
     - `NoModify` = `1` (DWord)
     - `NoRepair` = `1` (DWord)
     - `EstimatedSize` = 实测安装目录程序文件总字节数 `/ 1024` (DWord)
   - **开始菜单快捷方式目录**：
     - 启用开始菜单快捷方式时，在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\DevMemo\` 创建：
       - `DevMemo · 开发备忘录.lnk` -> `<targetDir>\DevMemo.exe`
       - `卸载 DevMemo.lnk` -> `<targetDir>\Uninstall.exe`
     - 同时若发现旧版 `v0.0.1-c` 直接遗留在 `Programs\DevMemo · 开发备忘录.lnk` 的快捷方式，自动清理避免开始菜单出现重复项。
     - 注：当通过 `/SHORTCUT_DIR=` 或 `/DESKTOP=` 进行隔离测试时，保持不触碰真实用户开始菜单（仅在指定覆盖目录生成测试快捷方式）。

3. **卸载程序核心功能（`DevMemoUninstaller.cs`）**：
   - **自动定位卸载目录**：默认以 `Uninstall.exe` 自身所在目录为卸载目标目录（允许命令行 `/D=<dir>` 覆盖，带安全校验：禁止磁盘根目录，且校验目录内含 `DevMemo.exe` 或 `devmemo-version.json` 或 `Uninstall.exe`）。
   - **图形界面（WinForms）**：
     - 简洁清晰的卸载向导窗口（带新图标、版本号与即将卸载目录展示）；
     - 复选框（默认**不勾选**）：`同时删除本地数据（data/ 目录与用户数据目录中的待办、笔记和图片附件）`；
     - 勾选该复选框时展示醒目红色警告，并在点击「立即卸载」时弹出二次确认框防止误删个人数据；
     - 若未勾选，明确提示“仅卸载程序与快捷方式，您的本地数据将被完整保留”。
   - **按需 UAC 提权**：
     - 点击「立即卸载」时检测目标目录写权限；若需要管理员权限且当前非管理员，自动以 `Verb = "runas"` 重启自身并透传 `/AUTOSTART`（及勾选的 `/PURGE_DATA`、`/D=...`）。
   - **卸载执行步骤**：
     1. 检测目标目录中运行中的 `DevMemo.exe` 进程，图形态确认关闭、静默态自动优雅关闭并等待句柄释放；
     2. 清理快捷方式：删除桌面 `DevMemo · 开发备忘录.lnk`、开始菜单 `Programs\DevMemo\` 目录（含主程序与卸载快捷方式）及旧版 `Programs\DevMemo · 开发备忘录.lnk`（若指定 `/SHORTCUT_DIR=<dir>`，则仅清理该覆盖目录，绝不碰真实桌面/开始菜单）；
     3. 清理注册表：安全删除 `HKCU`（以及有权限时的 `HKLM`）下 `Software\DevMemo` 与 `Software\Microsoft\Windows\CurrentVersion\Uninstall\DevMemo`（仅当其 `InstallLocation` / `InstallDir` 指向当前卸载目录或无值时删除，防止误清其他目录的独立安装记录；隔离测试支持 `/NOREGISTRY` 或在指向当前目录时自动精准清理）；
     4. 删除程序文件与子目录：
        - 保留 `Uninstall.exe`（待自删除）；
        - 若**未勾选**删除本地数据：严格跳过顶层 `data/` 目录；
        - 若**已勾选**删除本地数据：删除 `<targetDir>\data\`，并且若当前卸载目录无本地 `data/`（如 `C:\Program Files\DevMemo` 回退模式），同步删除 `%APPDATA%\dev-memo\data\`（需在确认弹窗中明确列出将要删除的具体数据路径！）；
     5. **延迟自删除机制**：
        - 卸载完成后，在进程退出前启动隐藏的 `cmd.exe /C ping 127.0.0.1 -n 2 >nul & del /F /Q "<uninstallExePath>" & rmdir "<targetDir>"`（注意 `rmdir` 不带 `/S`，只会在目录已完全为空时删除目录本身，如果保留了 `data/`，则 `data/` 和父目录毫发无伤！）。
   - **命令行静默测试支持**：
     - `/S` 或 `--silent`：静默卸载（退出码 `0` 成功，非零失败）
     - `/PURGE_DATA`：连同本地数据一起删除（默认不删）
     - `/SHORTCUT_DIR=<dir>`：仅清理该目录中的快捷方式（用于隔离自动化测试）
     - `/NO_SELF_DELETE`：仅用于调试或避免测试等待（默认开启自删除，自动化测试可直接等待 2~3 秒验证 `Uninstall.exe` 已被彻底自删）

---

## 4. 已有安装覆盖升级提示 & 单向版本兼容守卫（R5）

> 核心原则：**新版兼容旧版（支持旧版无缝覆盖升级与旧数据/旧备份迁移），但旧版不兼容新版（拦截高版本降级覆盖、拦截高版本数据库打开、拦截高版本备份包导入）。**

### 4.1 统一语义化版本解析与比较规则
格式：`[version_|v]<major>.<minor>.<patch>[-<prerelease>]`

排序示例：
`version_0.0.1-a` < `version_0.0.1-b` < `version_0.0.1-c` < `version_1.0.0-a` < `version_1.0.0-b` < `version_1.0.0` < `version_1.0.1-a`

比较算法（TypeScript 端 `src/domain/services/versionUtils.ts` 与 C# 端 `DevMemoInstaller.cs` 保持 100% 一致）：
1. 去除前后空白与可选前缀 `version_` 或 `v`（忽略大小写）；
2. 提取 `major.minor.patch` 三个非负整数与可选 `-prerelease` 标签；
3. 依次比较 `major`、`minor`、`patch`；
4. 若三者相等：
   - 均无 prerelease -> 相等（`0`）；
   - 一方无 prerelease、一方有 prerelease -> 无 prerelease（正式版）大于有 prerelease（预发布版）；
   - 均有 prerelease -> 按 `.` 分段逐段比较（纯数字段按数值比，否则按 ASCII 忽略大小写字典序比）。

### 4.2 安装器四态检测与版本文件（`DevMemoInstaller.cs`）
1. **版本元信息文件**：安装完成后在目标目录根目录写入 `devmemo-version.json`（UTF-8，不带 BOM）：
   ```json
   {
     "appVersion": "version_1.0.0-a",
     "schemaVersion": 2,
     "installedAt": "2026-12-22T17:30:00Z"
   }
   ```
2. **已有安装与版本探测 `InstallerCore.DetectExistingInstallation(string targetDir)`**：
   - 返回结构 `ExistingInstallInfo { Exists, VersionText, ParsedVersion, Compatibility }`：
   - 检测目录是否存在安装痕迹：`DevMemo.exe`、`devmemo-version.json`、`resources\app\package.json` 或 `data\`；
   - 版本号读取优先级：
     1. `<targetDir>\devmemo-version.json` 中的 `"appVersion"`；
     2. `<targetDir>\resources\app\package.json` 中的 `"version"`（完美兼容 `v0.0.1-a` / `v0.0.1-b` / `v0.0.1-c` 历史版本！）；
     3. 注册表 `HKLM/HKCU\Software\DevMemo`（仅当 `InstallDir` 规范化后与 `<targetDir>` 相等时取 `Version`）；
     4. 若目录存在安装痕迹但无法解析版本号，标记为 `LegacyUnknown`（视为旧版允许覆盖升级）。
3. **四种安装状态与 UI/CLI 行为**：

| 状态枚举 | 判定条件 | 横幅颜色与提示文案 | 主按钮文案与状态 | 点击 / 静默行为 |
| :--- | :--- | :--- | :--- | :--- |
| `FreshInstall` | 目录无已有安装 | 蓝色：`将在所选目录全新安装 DevMemo · 开发备忘录 version_1.0.0-a。` | `立即安装`（启用） | 直接执行全新安装 |
| `Upgrade` | 已装版本 `< version_1.0.0-a` 或 `LegacyUnknown` | 绿色：`检测到已有旧版（<oldVer>），本次将覆盖升级至 version_1.0.0-a（新版兼容旧版，完整保留本地数据）。` | `覆盖升级`（启用） | 图形态弹出覆盖升级确认框（明确告知新版兼容旧版、升级后旧版将不兼容新版，且本地数据完整保留）；静默态直接升级 |
| `SameVersion` | 已装版本 `== version_1.0.0-a` | 蓝绿色：`检测到所选目录已安装相同版本（version_1.0.0-a），继续将覆盖修复程序文件并保留本地数据。` | `覆盖修复`（启用） | 图形态弹出覆盖修复确认框；静默态直接覆盖修复 |
| `IncompatibleDowngrade` | 已装版本 `> version_1.0.0-a` | 红色：`检测到所选目录已安装更高版本（<installedVer>）。旧版不兼容新版，无法覆盖降级，请更换目录或先卸载高版本。` | `无法降级覆盖`（**禁用**） | 图形态按钮禁用不可点击；静默态拒绝安装，向 stderr 输出明确不兼容错误并返回退出码 **`3`** |

### 4.3 纯领域版本模块 & 数据库 / 备份包单向兼容守卫
1. **新增纯领域服务 `dev-memo/src/domain/services/versionUtils.ts`**（并从 `src/domain/index.ts` 导出）：
   - `parseAppVersion(raw: string): ParsedAppVersion | null`
   - `compareAppVersion(a: string, b: string): -1 | 0 | 1 | null`
   - `checkDataCompatibility(dataSchemaVersion: number, dataAppVersion: string | null | undefined, currentSchemaVersion?: number, currentAppVersion?: string): { compatible: boolean; reason?: string }`
2. **SQLite Schema 版本守卫（`dev-memo/electron/storage/sqliteStore.ts`）**：
   - 常量：`CURRENT_DB_SCHEMA_VERSION = 2`（从 `types.ts` 引入）。
   - 在 `initializeSchema()` 开头（建表前先读取 `PRAGMA user_version;` 及已存在的 `app_settings` 中 `meta.schema_version` / `meta.app_version`）：
     - 若检测到 `storedSchemaVersion > CURRENT_DB_SCHEMA_VERSION` 或（`storedAppVersion` 可解析且 `compareAppVersion(storedAppVersion, APP_VERSION) > 0` 且 `storedSchemaVersion >= CURRENT_DB_SCHEMA_VERSION`）：
       - 立即抛出带有明确中文信息的错误：`检测到本地数据由更高版本（${storedAppVersion ?? 'schema v' + storedSchemaVersion}）写入。旧版不兼容新版数据，请使用对应或更高版本的 DevMemo 打开。`
   - 完整保留 `v0.0.1-a` / `v0.0.1-b` / `v0.0.1-c` 的全部幂等前向迁移逻辑（新版 100% 兼容旧版！）。
   - 迁移完成后写入：
     - `PRAGMA user_version = 2;`
     - `app_settings`：`meta.schema_version = '2'`、`meta.app_version = APP_VERSION`（写操作使用 `INSERT OR REPLACE`，且不干扰 `getSettings()` 返回的用户偏好结构）。
3. **全量数据备份包守卫（`dev-memo/electron/storage/backupService.ts`）**：
   - `BACKUP_SCHEMA_VERSION = CURRENT_DB_SCHEMA_VERSION`（`2`）。
   - 导出时 `manifest.json` 写入 `schemaVersion: 2`, `appVersion: 'version_1.0.0-a'`。
   - 导入校验 `inspectBackupArchive()`：
     - 兼容所有旧版备份包（如 `v0.0.1-c` 的 `schemaVersion: 1`, `appVersion: 'version_0.0.1-c'`）；
     - 若 `manifest.schemaVersion > CURRENT_DB_SCHEMA_VERSION` 或 `compareAppVersion(manifest.appVersion, APP_VERSION) > 0`：
       - 拒绝导入并抛出清晰中文错误：`该备份包由更高版本（${manifest.appVersion}）导出。旧版不兼容新版，请先将 DevMemo 升级至对应或更高版本后再导入。`

---

## 5. 拖拽防误触 0.1s 与流畅跟手动画优化（R6）

### 5.1 触发参数调整
- `dev-memo/src/ui/sidebar/Sidebar.tsx`：
  - `const LONG_PRESS_DELAY_MS = 100;`（由 `200` 降为 `100`，即 `0.1s`）
  - 保持 `LONG_PRESS_MOVE_TOLERANCE_PX = 6`（防点击微抖误触发）
  - 更新卡片 `title` 提示：`点击切换项目 · 按住 0.1 秒可拖拽排序 · 右键管理与导出`

### 5.2 流畅跟手拖拽动画架构（纯 React + GPU Transform + rAF）
重构 `Sidebar.tsx` 与 `app.css` 的项目卡片拖拽渲染机制，彻底解决旧版“卡片原地不动 + 每次 pointermove 全量 getBoundingClientRect 与 React 重渲染”导致的生硬卡顿感：

1. **拖拽激活快照（避免拖拽期反复 Layout Thrashing）**：
   - 到达 `100ms` 进入拖拽态时，仅测量一次同组卡片的 `{ id, top, height }` 与列表容器 `.sidebar-list` 的 `scrollTop`、`rect`，同时计算被拖拽卡片的 `cardRect`（`width`, `height`, `left`, `top`）与偏移量 `pointerOffsetY = pointerY - cardRect.top`、`slotSpan = cardRect.height + 6`（6px 为 `.sidebar-list` 的 `gap`）。
2. **Portal 悬浮跟手幽灵卡片（`.project-card-drag-ghost`）**：
   - 通过 `createPortal(..., document.body)` 渲染当前被拖拽项目的高保真悬浮卡片副本：
     - 固定定位 `position: fixed; left: 0; top: 0; pointer-events: none; z-index: 1300; will-change: transform;`；
     - 宽度锁定为原始 `cardRect.width`；
     - 位置更新**完全不经过 React `setState`**，而是由 `pointermove` 记录最新 `clientY` 并在单一 `requestAnimationFrame` 循环中直接写入 `ghostRef.current.style.transform = \`translate3d(\${cardRect.left}px, \${ghostTop}px, 0) scale(1.02)\``；
     - 视觉样式：轻微放大（`scale(1.02)`）、清晰的高亮边框 `var(--accent)` 与柔和多层浮空阴影，右上角显示「拖动排序中」徽标，跟随指针顺滑如原生桌面应用。
3. **原位虚线占位槽 + 兄弟卡片实时平滑让位（GPU `translate3d`）**：
   - 被拖拽卡片在原列表中的节点渲染为 `.project-card.is-drag-placeholder`（保持原高度不塌陷、半透明虚线浅蓝占位框），确保整个列表总高度稳定无跳动。
   - 根据当前指针位置（结合列表滚动增量 `scrollDelta`）计算目标插入下标 `toIdx`（范围 `[0, groupItems.length - 1]`）：
     - **仅当 `toIdx` 实际发生变化时**，才调用一次 `setDragState` 更新 React 状态（通常整次拖拽只触发寥寥几次 state 更新，而非每秒 120 次！）。
   - 计算每张同组兄弟卡片的实时让位偏移量 `shiftY`：
     - 若从上往下拖（`fromIdx < toIdx`）：下标位于 `(fromIdx, toIdx]` 的卡片向上让位 `translate3d(0, -slotSpan, 0)`；
     - 若从下往上拖（`fromIdx > toIdx`）：下标位于 `[toIdx, fromIdx)` 的卡片向下让位 `translate3d(0, +slotSpan, 0)`；
     - 其他卡片 `translate3d(0, 0, 0)`。
   - 兄弟卡片在拖拽态下应用 `.project-card.is-drag-sibling`：
     ```css
     .project-card.is-drag-sibling {
       transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
       will-change: transform;
     }
     ```
     实现丝滑、无卡顿的实时让位动画。
4. **边缘自动滚动（Auto-Scroll）**：
   - 拖拽期间若指针接近 `.sidebar-list` 顶部或底部 `36px` 边缘区，在 `requestAnimationFrame` 循环内按距离边缘的深浅平滑调整 `listEl.scrollTop`（每帧 2~8px），同时基于新的 `scrollDelta` 刷新目标落点 `toIdx`。
5. **落位防闪烁提交与优雅取消**：
   - 指针抬起（`pointerup`）时：
     - 取消 rAF 循环，清理 `dragState` 并立即提交 `reorderProjects(nextFullIds)`；
     - 为防止列表数据更新瞬间与未完成的 CSS transform 过渡叠加导致闪烁，提交完成时兄弟卡片不再带 `.is-drag-sibling` 过渡类，一步到位零回弹闪烁；
   - 按 `Esc` / `pointercancel` / `window blur` 时取消拖拽，所有兄弟卡片平滑复位，不改动排序。

---

## 6. 设置页预留「检查版本更新」入口（R7）

### 6.1 跨平台领域模型与端口契约（保持 Web / Desktop / iOS 解耦）
1. **`dev-memo/src/domain/models/types.ts`** 新增：
   ```ts
   export type UpdateCheckStatus = 'reserved' | 'up_to_date' | 'available' | 'error';

   export interface UpdateCheckResult {
     status: UpdateCheckStatus;
     currentVersion: string;
     channel: 'github';
     repoUrl: string | null;
     latestVersion?: string;
     downloadUrl?: string;
     message: string;
     checkedAt: number;
   }
   ```
2. **`dev-memo/src/domain/ports/adapters.ts`** 新增 `IUpdateAdapter` 并挂入 `IPlatformAdapter`：
   ```ts
   export interface IUpdateAdapter {
     checkForUpdates(): Promise<UpdateCheckResult>;
   }
   ```
   `IPlatformAdapter` 增加 `readonly updater: IUpdateAdapter;`。
3. **Electron 桥接与主进程预留实现**：
   - `bridgeTypes.ts`：`checkForUpdates(): Promise<UpdateCheckResult>;`
   - `preload.ts`：`checkForUpdates: () => ipcRenderer.invoke('updater:checkForUpdates')`
   - `electronPlatformAdapter.ts`：`updater: { checkForUpdates: () => bridge.checkForUpdates() }`
   - `electron/main.ts` 注册 `ipcMain.handle('updater:checkForUpdates', ...)`:
     - 返回结构化预留结果：
       ```ts
       {
         status: 'reserved',
         currentVersion: APP_VERSION,
         channel: 'github',
         repoUrl: null,
         message: `当前已是 ${APP_VERSION}。从 GitHub 仓库自动检测与下载更新功能已预留，将于下个版本正式开放。`,
         checkedAt: Date.now(),
       }
       ```
     - 下个版本只需在此处接入 GitHub Releases API 拉取、语义化版本比对（直接复用 R5 的 `compareAppVersion`！）与安装包自动下载拉起，UI 与跨平台端口零破坏性改动。

### 6.2 设置弹窗 UI 设计（`SettingsModal.tsx` & `app.css`）
- 在 `SettingsModal.tsx` 的「本地数据」分区下方新增第四个分区：**「软件更新」**（带 `RefreshCw` 图标）。
- 卡片布局（`.update-panel-card`，与上方 `.backup-actions-card` 视觉统一）：
  - 顶部行：左侧为 `36×36` 圆角新品牌图标 + `DevMemo · 开发备忘录` 名称 + 版本徽标 `version_1.0.0-a`；右侧为操作按钮 **「检查版本更新」**（点击时进入短暂加载态并调用 `checkForUpdates()`）。
  - 说明行：`更新来源：GitHub 仓库（已预留）· 自下个版本起将支持自动检测并从 GitHub 下载更新。`
  - 状态反馈条（点击检查后展示）：展示 `result.message` 与本次检查时间，同时弹出轻提示 Toast 反馈。

---

## 7. 文件改动范围与职责边界

### 7.1 子智能体（Gemini Helium, High）编码范围
- 新增资源：`dev-memo/assets/icons/windows/**`、`dev-memo/public/icons/DevMemo_32x32.png`、`dev-memo/src/assets/icons/DevMemo_64x64.png`、`dev-memo/src/assets/icons/DevMemo_128x128.png`
- 新增源码：
  - `dev-memo/src/domain/services/versionUtils.ts`
  - `dev-memo/installer/DevMemoUninstaller.cs`
  - `dev-memo/tests/versionUtils.test.ts`
- 修改源码：
  - `dev-memo/package.json`
  - `dev-memo/index.html`
  - `dev-memo/src/domain/models/types.ts`
  - `dev-memo/src/domain/index.ts`
  - `dev-memo/src/domain/ports/adapters.ts`
  - `dev-memo/src/platform/electron/bridgeTypes.ts`
  - `dev-memo/src/platform/electron/electronPlatformAdapter.ts`
  - `dev-memo/src/ui/context/AppStateContext.tsx`
  - `dev-memo/src/ui/sidebar/Sidebar.tsx`
  - `dev-memo/src/ui/modals/SettingsModal.tsx`
  - `dev-memo/src/ui/styles/app.css`
  - `dev-memo/electron/preload.ts`
  - `dev-memo/electron/main.ts`
  - `dev-memo/electron/storage/sqliteStore.ts`
  - `dev-memo/electron/storage/backupService.ts`
  - `dev-memo/scripts/package.mjs`
  - `dev-memo/scripts/build-installer.mjs`
  - `dev-memo/installer/DevMemoInstaller.cs`
  - `dev-memo/tests/sqliteStore.test.ts`、`dev-memo/tests/backupService.test.ts`

### 7.2 主控（Lead）后续负责范围（子智能体勿修改）
- `D:\1_itboy\7_开发备忘录\highlevel.md`
- `D:\1_itboy\7_开发备忘录\TERMINOLOGY.md`
- `D:\1_itboy\7_开发备忘录\release\version_1.0.0-a\` 最终归档目录
- 实机视觉与交互审核验收及发现问题后的直接修复

---

## 8. 测试与验收标准

### 8.1 自动化测试与构建验收
1. `npm run typecheck`（前端 + Electron 主进程）0 错误；
2. `npm run test`（Vitest 全量套件）全部通过，包含新增用例：
   - `versionUtils.test.ts`：覆盖 `0.0.1-a/b/c`、`1.0.0-a/b`、`1.0.0`、`2.0.0` 解析比较、新版兼容旧版通过、旧版拒绝新版失败；
   - `sqliteStore.test.ts`：覆盖 `v0.0.1-c` 旧库无损迁移至 `schema_version = 2`、打开 `schema_version = 99`（未来更高版本）数据库被明确拒绝；
   - `backupService.test.ts`：覆盖导出 `manifest.appVersion === 'version_1.0.0-a'` & `schemaVersion === 2`、导入 `v0.0.1-c` 旧版备份包成功、导入未来更高版本（`version_2.0.0-a` / `schemaVersion: 99`）备份包被拒绝。
3. `npm run package:all`（`build` + `package` + `installer`）零报错完成，产出：
   - `dev-memo/release-build/DevMemo-win32-x64/DevMemo.exe`（已写入新 PE 图标 + RunAsNode fuse 禁用）；
   - `dev-memo/release-build/DevMemo-Setup-version_1.0.0-a.exe`（已写入新 PE 图标 + 内嵌 `Uninstall.exe`）。

### 8.2 安装器与卸载程序隔离实测验收
使用独立临时目录与 `/SHORTCUT_DIR=<tmp>` 进行安全无污染隔离验证：
1. **全新安装验证**：静默安装至 `<tmp>\DevMemo`，验证 `DevMemo.exe`、`Uninstall.exe`、`devmemo-version.json` 与快捷方式生成；
2. **旧版覆盖升级验证**：将 `devmemo-version.json` 改为 `version_0.0.1-c`（或删除并修改 `package.json` 为 `0.0.1-c`）且写入 `data/devmemo.db` 与 `data/attachments/test.png`，再执行覆盖升级，验证 `data/` 100% 保留、`devmemo-version.json` 升级为 `version_1.0.0-a`；
3. **高版本降级拦截验证**：将目标目录 `devmemo-version.json` 改为 `version_2.0.0-a`，执行安装器静默安装，验证返回退出码 `3` 且拒绝覆盖原文件；
4. **卸载保留数据验证**：运行 `Uninstall.exe /S /SHORTCUT_DIR=<tmp_shortcuts>`，验证程序文件、快捷方式及 `Uninstall.exe` 自身被清除，而 `data/` 目录完整保留；
5. **卸载连同删除数据验证**：重新安装并写入 `data/`，运行 `Uninstall.exe /S /PURGE_DATA /SHORTCUT_DIR=<tmp_shortcuts>`，验证整个目录含 `data/` 与 `Uninstall.exe` 被彻底清理；
6. **GUI 视觉与交互验收（主控 Computer Use 截图核查）**：
   - 安装向导窗口：新图标、默认路径 `C:\Program Files\DevMemo`、浏览选择目录自动追加 `\DevMemo`、覆盖升级提示与高版本禁止降级红色横幅；
   - 卸载向导窗口：新图标、保留数据默认未勾选、卸载界面清晰完整；
   - `DevMemo.exe` 实机窗口：新窗口图标 & 侧栏品牌图标、`version_1.0.0-a` 标题与版本胶囊、设置页「检查版本更新」预留入口与点击反馈、0.1s 拖拽跟手流畅动画实测。

---

## 9. 审核修复与实测验收记录

### 9.1 主控代码审核与直接修复项
1. **侧栏拖拽状态机与回收站切换修复（`dev-memo/src/ui/sidebar/Sidebar.tsx`）**：
   - 修复进入回收站模式时若存在未结束的长按/拖拽状态未立即取消的问题；
   - 优化悬浮幽灵卡片与兄弟卡片让位切换时机，避免预览跳动。
2. **安装器 / 卸载器 `asInvoker` 清单格式修正（`dev-memo/scripts/build-installer.mjs`）**：
   - 规范嵌入式 Win32 Application Manifest XML（`urn:schemas-microsoft-com:asm.v1` + `v3` `requestedExecutionLevel level="asInvoker"`），确保未命中受保护目录与静默安装场景不被 Windows 安装器启发式误弹 UAC。
3. **注册表写入 HKLM → HKCU 自动回退修复（`dev-memo/installer/DevMemoInstaller.cs`）**：
   - 当进程虽识别为管理员身份但在受限令牌/受限策略下无法写入 `HKLM\Software\DevMemo` 或 `HKLM\...\Uninstall\DevMemo` 时，自动捕获权限异常并回退写入 `HKCU` 对应键，确保卸载项与路径记忆稳定生效。

### 9.2 自动化与隔离实测验收结果
- **TypeScript 类型检查**：`npm run typecheck`（前端 + Electron 主进程）—— **0 错误**。
- **Vitest 单元测试套件**：`npm run test` —— **7 / 7 测试文件、47 / 47 用例全部通过**（含新增 `versionUtils.test.ts` 3 项、`sqliteStore.test.ts` 20 项、`backupService.test.ts` 5 项）。
- **打包构建与 PE 图标字节级校验**：
  - `DevMemo-win32-x64/DevMemo.exe`（Electron 34.5.8，已禁用 `RunAsNode` fuse，`FileVersion = 1.0.0`）
  - `Uninstall.exe`（0.19 MB，随安装包内嵌释放，`FileVersion = 1.0.0.0`）
  - `DevMemo-Setup-version_1.0.0-a.exe`（133.26 MB，`FileVersion = 1.0.0.0`）
  - 三个二进制文件的提取 Win32 图标 PNG SHA-256 完全一致（`224C7C41...`），经视觉核验均为新版 `DevMemo_Icons_AllPlatforms-v2` 图标。
- **安装/卸载器 5 场景隔离实测（全部通过）**：
  1. **S1 全新静默安装**：退出码 `0`，正确生成 `DevMemo.exe`、`Uninstall.exe`、`devmemo-version.json`（`version_1.0.0-a` / `schemaVersion: 2`）及快捷方式。
  2. **S2 旧版（`version_0.0.1-c`）覆盖升级**：退出码 `0`，升级后版本更新为 `version_1.0.0-a`，原有 `data/devmemo.db` 与 `data/attachments/test.png` 100% 完整保留。
  3. **S3 高版本（`version_2.0.0-a`）降级拦截**：退出码 `3`，拒绝覆盖且原版本清单完好无损。
  4. **S4 卸载默认保留数据 + 自删除**：退出码 `0`，程序文件、快捷方式及 `Uninstall.exe` 自身均彻底删除，`data/devmemo.db` 完好保留。
  5. **S5 卸载 `/PURGE_DATA` 彻底清理 + 自删除**：退出码 `0`，含 `data/` 与 `Uninstall.exe` 在内的整个安装目录被完整清除。
- **Computer Use 截图说明**：主控发起安装向导 Computer Use 访问申请时因桌面授权弹窗等待超时（`APP_ACCESS_TIMED_OUT`），遵循授权策略未自行绕过重试；其余所有构建、图标提取视觉复核、静态代码审计、单测及 5 场景隔离实测均已完成验收。
