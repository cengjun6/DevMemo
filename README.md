<div align="center">

<img src="./assets/banner/DevMemo_Banner_Character_2.35x1.png" alt="DevMemo · 开发备忘录" width="100%" />

# DevMemo · 开发备忘录

**本地优先（Local-First）的树形待办与一体化 Markdown 段落笔记桌面应用**

[![Version](https://img.shields.io/badge/version-1.0.0--a-2563EB.svg)](https://github.com/cengjun6/DevMemo/releases/tag/v1.0.0-a)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D6.svg)](https://github.com/cengjun6/DevMemo/releases)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

[下载安装包 (Releases)](https://github.com/cengjun6/DevMemo/releases) · [高层架构设计](./docs/highlevel.md) · [标准术语库](./docs/TERMINOLOGY.md) · [v1.0.0-a 变更说明](./docs/DESIGN_v1.0.0-a.md)

</div>

---

## ✨ 简介

**DevMemo（开发备忘录）** 是一款面向开发者与高频记录者的轻量级桌面备忘工具。每个项目同时承载「**三级树形待办**」与「**紧凑一体化 Markdown 段落笔记**」，全部数据与图片附件以 SQLite + 本地文件形式离线存储，无需联网即可快速启动和完整使用。

---

## 🚀 核心特性

- **统一项目双视图**：每个项目同时拥有「三级树形待办（支持图片备注、完成联动、动态分组）」与「一体化 Markdown 段落笔记（编辑/预览、归档管理、自动续行）」，工作区顶栏一键切换。
- **全场景图片粘贴**：支持 Windows 微信/QQ 截图及本地图片 `Ctrl+V` 直接粘贴至待办或笔记，图片附件本地副本托管，灯箱大图预览与右键复制。
- **全局检索与黑白回收站**：支持跨待办/笔记检索（自动涵盖已完成/已归档内容）；软删除项统一进入独立黑白风格回收站，支持按类型筛选、一键恢复与彻底清理。
- **流畅项目排序与独立小窗**：支持置顶、多维排序、0.1s 防误触 GPU 加速（`translate3d`）跟手拖拽排序，以及右键打开独立工作区小窗协同对照。
- **全量 `.zip` 数据迁移与单向版本守卫**：零外部依赖 PKZIP 全量打包/恢复（`devmemo.db` + `attachments/` + SHA-256 校验）；贯彻「新版兼容旧版，旧版不兼容新版」三层防降级守卫（安装器 / SQLite Schema / 备份导入）。
- **标准 Windows 安装与卸载体验**：
  - 默认安装路径 `C:\Program Files\DevMemo`，浏览目录自动智能拼接 `\DevMemo`，按需触发 UAC 提权。
  - 支持旧版平滑覆盖升级并**完整保留本地 `data/` 数据**，自动拦截降级覆盖。
  - 随包释放独立卸载程序 `Uninstall.exe` 并注册系统「应用和功能」，卸载默认保留数据、支持按需清空与自删除。
- **跨平台解耦与更新通道预留**：领域层（`src/domain/`）与界面层（`src/ui/`）完全平台无关，已预留 `IUpdateAdapter` / `IAuthProvider` / `ISyncProvider` 抽象端口，便于后续接入 GitHub Releases 自动更新与多端扩展。

---

## 📦 下载与安装（Windows x64）

前往 [GitHub Releases](https://github.com/cengjun6/DevMemo/releases) 下载最新安装包：

1. 下载 `DevMemo-Setup-version_1.0.0-a.exe` 并双击运行。
2. **全新安装**：默认安装到 `C:\Program Files\DevMemo`（也可自由选择其他目录）。
3. **旧版升级**：指向旧版安装目录即可自动识别并执行覆盖升级，**保留原有本地数据库与图片附件**。
4. **卸载**：可通过 Windows「设置 → 应用」或安装目录下的 `Uninstall.exe` 卸载，默认保留本地数据目录（如需彻底删除可手动勾选确认）。

---

## 🛠️ 本地开发与构建

### 环境要求
- Node.js 20+ 与 npm
- Windows 10 / 11 (x64)（构建一键安装器依赖系统自带 `.NET Framework 4.x` 的 `csc.exe`，无需额外第三方打包工具）

### 常用命令

```bash
# 安装依赖
npm ci

# 类型检查（前端 + Electron 主进程）
npm run typecheck

# 运行单元测试（Vitest）
npm run test

# 构建并启动桌面应用
npm run start

# 打包 Windows 便携版（输出至 release-build/DevMemo-win32-x64/）
npm run package

# 打包便携版 + 生成 Windows 图形化一键安装包（含 Uninstall.exe）
npm run package:all
```

---

## 🗂️ 项目结构

```text
dev-memo/
├── assets/          # 应用品牌图标资产（.ico / 多尺寸 .png）与 README 宣传横图
├── docs/            # 高层架构设计、标准术语库与各版本迭代设计文档
├── electron/        # Electron 主进程、预加载桥接、SQLite/附件/备份/窗口服务
├── installer/       # C# 零第三方依赖 Windows 图形安装器与独立卸载器源码
├── public/          # 静态资源
├── scripts/         # WASM 拷贝、应用打包与安装器编译脚本
├── src/
│   ├── domain/      # 平台无关的核心领域模型、树形引擎、检索、排序、版本守卫
│   ├── platform/    # 抽象平台适配端口（IPlatformAdapter / Electron 实现）
│   ├── sync/        # 预留同步接口定义
│   └── ui/          # React 19 前端界面层
└── tests/           # Vitest 单元测试套件
```

---

## 📄 文档索引

- [高层架构设计 (`docs/highlevel.md`)](./docs/highlevel.md)
- [标准术语库 (`docs/TERMINOLOGY.md`)](./docs/TERMINOLOGY.md)
- [v1.0.0-a 设计与验收记录 (`docs/DESIGN_v1.0.0-a.md`)](./docs/DESIGN_v1.0.0-a.md)
- 历史版本设计文档：[`v0.0.1-a`](./docs/DESIGN.md) · [`v0.0.1-b`](./docs/DESIGN_v0.0.1-b.md) · [`v0.0.1-c`](./docs/DESIGN_v0.0.1-c.md)

---

## 📜 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
