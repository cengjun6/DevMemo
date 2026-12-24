<div align="center">

<img src="./assets/banner/DevMemo_Banner_Character_2.35x1.png" alt="DevMemo · 开发备忘录" width="100%" />

# DevMemo · 开发备忘录

**本地优先（Local-First）的树形待办与一体化 Markdown 段落笔记桌面应用**

[![Version](https://img.shields.io/badge/version-1.1.0--b-2563EB.svg)](https://github.com/cengjun6/DevMemo/releases/tag/v1.1.0-b)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-0078D6.svg)](https://github.com/cengjun6/DevMemo/releases)
[![Engine](https://img.shields.io/badge/engine-Tauri%202%20%2B%20Rust-F59E0B.svg)](./docs/highlevel.md)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

[下载安装包 (Releases)](https://github.com/cengjun6/DevMemo/releases) · [高层架构设计](./docs/highlevel.md) · [标准术语库](./docs/TERMINOLOGY.md) · [v1.1.0-b 变更说明](./docs/DESIGN_v1.1.0-b.md)

</div>

---

## ✨ 简介

**DevMemo（开发备忘录）** 是一款面向开发者与高频记录者的轻量级桌面备忘工具。基于 **Tauri 2 + Headless Rust Core + 原生 SQLite WAL** 打造，Windows 安装包仅约 **4.06 MB**、极速冷启动。每个项目同时承载「**三级树形待办**」与「**紧凑一体化 Markdown 段落笔记**」，全部数据与图片附件离线存储在本地，无需联网即可完整使用。

---

## 🚀 核心特性

- **轻量原生底座（Tauri 2 + Rust + SQLite WAL）**：告别 Electron 与 WASM 内存库，核心业务逻辑与原生 `rusqlite` WAL 引擎全量下沉至无头 Rust 内核，安装包体积较 `v1.0.0-a` 缩减约 **97%**（`133.26 MB → 4.06 MB`），同时 **100% 兼容并无损承接 `v1.0.0-a` / `v1.1.0-a` 本地数据**。
- **统一项目双视图**：每个项目同时拥有「三级树形待办（图片备注、完成联动、动态排序）」与「一体化 Markdown 段落笔记（编辑/预览、单条一键复制、归档管理、自动续行）」，工作区顶栏一键切换。
- **原图优先粘贴与图片回收站**：支持 Windows 微信/QQ 截图及本地图片 `Ctrl+V` 直接粘贴，优先保留原图字节并启用体积守卫防止膨胀；自定义 `devmemo-media` 零拷贝协议渲染，删除待办图片默认进入回收站并支持缩略图预览、一键恢复与二次确认彻底删除。
- **精细化项目列表与独立小窗**：支持多维排序（含中文拼音自然排序）、`300ms` 长按防误触与卡片拖拽手柄即时拖拽；置顶后固定按置顶先后顺序排列且锁定防误拖；支持右键打开独立工作区小窗实时同步对照。
- **全局检索与黑白回收站**：支持跨待办/笔记检索（自动涵盖已完成/已归档内容）；软删除的项目、待办、笔记与图片附件统一进入独立黑白风格回收站，支持分类筛选、一键恢复（含祖先链修复）与彻底清理。
- **WAL 安全全量 `.zip` 数据迁移与单向版本守卫**：导出前自动执行 `VACUUM INTO` 一致性快照并附 SHA-256 校验，导入前自动创建回滚点并五重校验；贯彻「新版兼容旧版，旧版不兼容新版」三层防降级守卫（NSIS 安装器 / SQLite Schema / `.zip` 备份导入）。
- **内置 GitHub Releases 自动更新与日志收集模式**：支持启动静默检测、设置页手动检查更新、应用内带进度流式下载并拉起无损升级；新增「日志收集模式」，脱敏采集运行日志并支持一键跳转预填 GitHub Issue 或导出独立 `.log` 文件。
- **安全白名单安装与卸载**：官方 Tauri 2 NSIS 安装包支持覆盖升级自动清理旧版 Electron 残留并完整保留 `data/`；安装后即时刷新桌面快捷方式图标；卸载正向询问是否保留内容备份，并严格按白名单仅删除软件自身文件，绝不误删用户目录中的其他无关文件。

---

## 📦 下载与安装（Windows x64）

前往 [GitHub Releases](https://github.com/cengjun6/DevMemo/releases) 下载最新版本：

1. **推荐（一键安装 / 无损升级）**：下载 `DevMemo_1.1.0-b_x64-setup.exe` 并双击运行。
   - **全新安装**：按向导选择目录完成安装（需系统已具备 Microsoft Edge WebView2 Runtime，Windows 10/11 通常已内置，未安装时向导将自动引导）。
   - **旧版升级（兼容 `v1.0.0-a` 与 `v1.1.0-a`）**：直接运行安装包覆盖升级，自动清理旧版程序残留并**100% 保留本地数据库与图片附件**（涵盖便携目录与 `%APPDATA%\dev-memo\data\` 等路径）。
   - **安全卸载**：可通过 Windows「设置 → 应用」或安装目录卸载程序卸载，默认保留本地数据并完整保护安装目录内的无关文件。
2. **便携免安装**：下载独立可执行文件 `DevMemo.exe` 放入任意可写目录直接运行（数据默认保存在同目录 `data/` 下）。

---

## 🛠️ 本地开发与构建

### 环境要求
- Node.js 20+ 与 npm
- Rust 工具链（`rustc` / `cargo`）与 Windows MSVC 构建工具
- Windows 10 / 11 (x64)

### 常用命令

```bash
# 安装前端依赖
npm ci

# 前端类型检查
npm run typecheck

# 运行前端单元测试（Vitest）
npm run test

# 运行 Rust 后端单元测试（41 项，含 TS 绑定同步）
npm run test:rust

# 启动 Tauri 开发模式
npm run tauri:dev

# 构建生产版可执行程序与 NSIS 安装包
npm run tauri:build
```

---

## 🗂️ 项目结构

```text
dev-memo/
├── assets/              # 应用品牌图标资产（.ico / 多尺寸 .png）与 README 宣传横图
├── docs/                # 高层架构设计、标准术语库与各版本迭代设计文档
├── public/              # 静态资源
├── src/
│   ├── domain/          # 前端领域类型与统一平台抽象端口（IPlatformAdapter）
│   ├── platform/tauri/  # Tauri 2 适配实现与 tauri-specta 自动生成的 bindings.ts
│   ├── sync/            # 预留同步接口定义
│   ├── ui/              # React 19 纯表现层界面组件与样式
│   └── utils/           # Markdown 安全渲染、文本域排版与前端日志采集工具
├── src-tauri/
│   ├── capabilities/    # Tauri 2 权限声明
│   ├── icons/           # 应用与安装包图标
│   ├── installer/       # NSIS 自定义安装/升级/卸载与图标刷新 Hook（hooks.nsh）
│   └── src/
│       ├── commands/    # Tauri Commands 接口层
│       ├── core/        # 无头 Rust 业务内核（模型/版本守卫/排序/待办树/检索）
│       ├── platform/    # Win32 剪贴板/自定义媒体协议/双窗口/WinHTTP 更新器/诊断日志
│       └── storage/     # 原生 SQLite WAL 存储/附件存储/全量 ZIP 备份/路径迁移
└── tests/               # Vitest 前端单元测试套件
```

---

## 📄 文档索引

- [高层架构设计 (`docs/highlevel.md`)](./docs/highlevel.md)
- [标准术语库 (`docs/TERMINOLOGY.md`)](./docs/TERMINOLOGY.md)
- [v1.1.0-b 设计与验收记录 (`docs/DESIGN_v1.1.0-b.md`)](./docs/DESIGN_v1.1.0-b.md)
- [v1.1.0-a 架构升级设计 (`docs/DESIGN_v1.1.0-a.md`)](./docs/DESIGN_v1.1.0-a.md)
- 历史版本设计文档：[`v1.0.0-a`](./docs/DESIGN_v1.0.0-a.md) · [`v0.0.1-c`](./docs/DESIGN_v0.0.1-c.md) · [`v0.0.1-b`](./docs/DESIGN_v0.0.1-b.md) · [`v0.0.1-a`](./docs/DESIGN.md)

---

## 📜 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
