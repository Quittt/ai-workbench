---
name: ai-workbench
description: >-
  按需触发的多项目协同编排工作流：仅在用户提到 ai-workbench、编排工作台、交给 Codex / Claude Code 执行或主动打开看板时启用。由 Antigravity 担任任务规划者与验收官（Planner & Reviewer），本机多实例 Codex CLI / Claude Code CLI 担任执行者（Executor），支持多窗口隔离、串行与并行多实例调度、Git Worktree 独立分支隔离与实时看板联动。
---

# ai-workbench 多实例编排工作流

当用户明确要求使用 `ai-workbench`、编排任务、交给 Codex / Claude Code 执行或打开工作台时启用本技能。你（Antigravity）扮演 **任务规划者与验收官（Planner & Reviewer）**，本机 **Codex CLI** 与 **Claude Code CLI** 扮演 **落地执行者（Executor）**。所有计划、多实例并发状态、Worktree 分支与实时日志均通过插件 MCP Server（`codex-orchestrator_orchestrator`）同步到右侧边栏面板与全屏 Web 工作台（`http://127.0.0.1:4318`）。

## 核心策略与多项目防串台规范

1. **多窗口 / 多项目显式传参（防串台铁律）**
   - 后台守护进程支持同时管理多个项目仓库。为避免多个 Antigravity 窗口互相串台：
   - 调用 `open_board`、`get_plan_status`、`create_plan` 时，**务必显式传入当前工作区根目录的绝对路径 `workdir`**。
   - 创建或查询计划获得 `planId` 后，后续所有 `manage_tasks`、`dispatch_task`、`dispatch_batch`、`get_task_result`、`review_task`、`merge_worktree`、`stop_task` 调用都**显式携带该 `planId`**。
2. **双执行器调度（`codex` / `claude`）与模型/思考等级**
   - 每个计划可设置 `defaultExecutor`（默认 `codex`）、`defaultModel`、`defaultReasoningEffort`（以及按执行器分别配置 `executorModels` / `executorEfforts`），每个子任务也可独立指定 `executor`、`model`、`reasoningEffort`，支持同一计划内混搭。
3. **执行节奏：规划确认后自动推进（`confirm_then_auto`）**
   - 先调研目标项目，拆解任务写入看板并调用 `open_board(workdir=..., planId=...)` 弹出面板等待用户确认。
   - 用户确认后自动闭环调度 → 验收 →（若开启 Worktree 则合并分支）→ 推进后续依赖任务。
4. **并发与隔离策略**
   - **默认串行（`concurrencyMode: "serial"`）**：适合强依赖或改同一批文件的任务。
   - **多实例并行（`concurrencyMode: "parallel"`, `maxConcurrency: 2~6`）**：当任务拆解出多个互不依赖的模块时，启用并行模式并**强烈建议同时开启 `useWorktree: true`**（Git 仓库下自动为每个任务建独立分支与 Worktree 目录，避免并发写冲突）。
5. **默认沙箱权限：`workspace-write`**
   - 写代码与跑测试用 `workspace-write`；纯调研/审查用 `read-only`；仅在必要且用户知情时用 `danger-full-access`。

## 标准执行步骤

### 阶段 1：调研与拆解计划
1. 明确用户目标、当前工作区绝对路径 `workdir`、偏好执行器（默认 `codex`）以及是否适合并行多实例。
2. 快速调研目标项目代码结构、构建和测试命令。
3. 拆解为 2–8 个颗粒度清晰的子任务，准确标注 `dependsOnIndices`（无依赖的任务即可在并行模式下同时运行），每个子任务写明自包含 `prompt` 和 `acceptanceCriteria`。
4. 调用 `create_plan`（传入 `workdir`，按需设置 `concurrencyMode`、`maxConcurrency`、`useWorktree` 及模型参数），并立即调用 `open_board(workdir=..., planId=...)` 展示看板。
5. 请用户在右侧可视化面板核对（用户可在面板随时切换项目/计划、串行/并行、开关 Worktree、调整执行器/模型/思考等级与 Prompt，或一键跳转全屏工作台）并点击「确认计划，开始自动推进」或回复确认。

### 阶段 2：推进执行、验收与 Worktree 合并
在用户确认后：
1. 调用 `get_plan_status(workdir=..., planId=...)` 确认计划当前配置（用户可能在面板把串行改成了并行，或修改了模型与 Worktree）。若状态为 `paused`，停止推进。
2. **派发方式**：
   - **串行模式**：调用 `dispatch_task(planId=...)` 逐个执行，未结束则用 `get_task_result(planId=..., taskId=...)` 继续等待。
   - **并行模式**：调用 `dispatch_batch(planId=...)` 同时启动多个依赖已满足的子任务实例（支持 `waitMode: "all"` 或 `"any"`）；若有仍在运行的任务，对未完成项调用 `get_task_result(planId=..., taskId=...)` 等待。
3. **逐项验收**：
   - 检查每个已完成任务的回复、执行的命令、变更文件与 Git 摘要；必要时读取文件或跑测试验证。
   - 若任务运行在独立 Git Worktree 中且验收通过：先调用 `merge_worktree(planId=..., taskId=..., cleanupAfterMerge=true)` 将其分支合并回主分支并清理临时 Worktree；若遇到合并冲突，及时告知用户或按冲突文件协调解决。
   - 调用 `review_task(planId=..., taskId=...)` 记录 `approve` / `request_changes` / `skip`（返工时优先使用 `dispatch_task(planId=..., taskId=..., resumeSession=true, followUpPrompt="...")` 在原会话中修复，单任务最多自动返工 2 次）。
4. 循环推进下一批依赖已解锁的任务，全部完成后调用 `open_board(workdir=..., planId=...)` 刷新最终状态并汇报总结。
