# ai-workbench

全能型本地 AI 协同编排工作台与 **Antigravity** 原生插件：由 Antigravity 担任规划与验收官（Planner & Reviewer），调度本机多实例 **Codex CLI** 与 **Claude Code CLI** 并发落地执行，内置全屏 Web 工作台（`http://127.0.0.1:4318`）与 Antigravity 侧边栏可视化面板。

## 核心特性

- **双执行器混搭调度**：自动探测本机 Codex CLI 与 Claude Code CLI（兼容 Windows `.cmd` / `.exe` 与 macOS / Linux），支持按计划或按子任务自由指定执行器、模型与思考等级，并保留各自本地 Skills 与 MCP 配置。
- **串行 / 并行多实例**：支持 2–6 个并发执行实例实时监控，任务依赖（`dependsOn`）自动注入上游产出摘要与文件上下文。
- **Git Worktree 独立分支隔离**：Git 仓库并发任务自动隔离在独立 Worktree 分支，验收通过后一键合并回主分支并清理。
- **多场景空间 & 成果优先视图**：支持通用、研发、调研写作、创意媒体、知识库 5 类空间（免填路径自动托管），内置轻量即时任务与 Markdown / 媒体产物预览。
- **多窗口防串台**：后台守护进程按项目与计划严格隔离状态，Antigravity 多窗口并行互不干扰。

## 环境要求

- **Node.js 20+**
- 至少安装并登录一个本机执行器 CLI（且在系统 `PATH` 中）：
  - [Codex CLI](https://github.com/openai/codex) (`codex`)
  - [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) (`claude`)
- **Antigravity**（如需使用侧边栏插件与 MCP 协同）

## 一键拉取安装（Windows / macOS / Linux）

在任意终端克隆本仓库并执行安装脚本，即可自动完成依赖安装、全屏工作台与插件构建，并安装到 Antigravity 全局插件目录（`~/.gemini/config/plugins/codex-orchestrator`）：

```bash
git clone https://github.com/Quittt/ai-workbench.git
cd ai-workbench
node scripts/sync-plugin.mjs
```

> 如果只想安装插件、不立即拉起后台守护进程，可附加 `--no-restart`：
> ```bash
> node scripts/sync-plugin.mjs --no-restart
> ```

安装完成后：
1. 重启 Antigravity（或刷新插件列表）。
2. 在 **Plugins / Customizations** 中确认 **ai-workbench** 已启用。
3. 在对话中提及 `ai-workbench` 或从右侧边栏打开 **ai-workbench** 面板，即可联动全屏工作台 `http://127.0.0.1:4318`。

## 更新到最新版本

```bash
cd ai-workbench
git pull
node scripts/sync-plugin.mjs
```

## 常用开发命令

| 命令 | 说明 |
| :--- | :--- |
| `npm run install:plugin` / `npm run sync:plugin` | 安装依赖、构建工作台与插件、同步到 Antigravity 插件目录并重启守护进程 |
| `npm run build` | 仅构建守护进程（`dist/daemon.mjs`）与全屏前端（`dist/web/`） |
| `npm run restart:daemon` | 仅重启本地守护进程 |
| `npm run typecheck` | 同时校验工作台与插件的 TypeScript 类型 |
| `npm start` | 在前台直接运行守护进程 |

## 目录结构

```text
ai-workbench/
├── daemon/     # 本地守护进程 (HTTP API / SSE / 多执行器调度 / Worktree / 产物收集)
├── web/        # React 19 + Vite 6 全屏可视化工作台
├── plugin/     # Antigravity 原生插件 (MCP Server / 侧边栏 UI / ai-workbench Skill)
└── scripts/    # 跨平台构建、安装与插件同步脚本
```

## 环境变量（可选）

- `AI_WORKBENCH_PORT`：守护进程监听端口（默认 `4318`）
- `AI_WORKBENCH_DATA_DIR`：状态与日志数据目录（默认 `~/.gemini/antigravity/plugin_data/codex-orchestrator`）
- `AI_WORKBENCH_PLUGIN_DIR`：自定义 Antigravity 插件安装目录
- `AI_WORKBENCH_DAEMON`：覆盖插件拉起的守护进程脚本路径
- `CODEX_BIN` / `CLAUDE_BIN`：手动指定 `codex` / `claude` 可执行文件路径
