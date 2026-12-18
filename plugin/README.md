# Codex & Claude 编排器（Codex Orchestrator）

这是一个 Antigravity 原生插件，用于实现 **Antigravity 规划与验收 + 本机多实例 Codex CLI / Claude Code 执行** 的协同开发模式，并提供嵌入式可视化面板。

## 功能亮点
- **双执行器自由混搭**：同时自动发现并调度本机 **Codex CLI** 与 **Claude Code CLI**，支持按任务随时切换执行器。
- **多实例并发执行**：支持在面板一键切换「串行 / 并行多实例」模式（可设上限 2–6 个并发实例），同时启动多个 Codex / Claude Code 进程并实时监控各自日志，支持一键全部中止。
- **Git Worktree 独立分支隔离**：并发写代码时自动为每个子任务创建独立的 Git Worktree 与临时分支，彻底杜绝多实例互相覆盖文件；验收通过后可在面板或由规划者一键合并回主分支并自动清理（冲突时自动安全回滚）。
- **原生可视化面板（MCP App）**：嵌入 Antigravity 右侧边栏 `+` 菜单（`Codex & Claude 编排`）与左侧全屏页，自适应深浅色主题，支持实时日志、点击变更文件直接打开、在线改 Prompt、同会话续跑与一键回传规划者对话。
