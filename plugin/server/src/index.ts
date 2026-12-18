import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { DaemonClient, DAEMON_URL } from "./daemon-client.js";
import type { Plan, TaskItem } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = "ui://codex-orchestrator/app.html";
const APP_MIME = "text/html;profile=mcp-app";

const PANE_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "ai-workbench" },
      { type: "global", title: "ai-workbench" },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

const EXECUTOR_SCHEMA = z.enum(["codex", "claude"]);
const SANDBOX_SCHEMA = z.enum(["read-only", "workspace-write", "danger-full-access"]);
const CONCURRENCY_SCHEMA = z.enum(["serial", "parallel"]);
const EXECUTOR_STRING_MAP_SCHEMA = z
  .object({
    codex: z.string().nullable().optional(),
    claude: z.string().nullable().optional(),
  })
  .optional();

function parseDataDir(): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("--data-dir=")) return arg.slice("--data-dir=".length);
    if (arg === "--data-dir" && args[i + 1]) return args[i + 1];
  }
  return (
    process.env.AI_WORKBENCH_DATA_DIR ||
    process.env.CODEX_ORCHESTRATOR_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "config", "plugins", "codex-orchestrator", "data")
  );
}

function resolveAppHtmlPath(): string {
  if (process.env.CODEX_ORCHESTRATOR_APP_HTML) return process.env.CODEX_ORCHESTRATOR_APP_HTML;
  return path.resolve(__dirname, "app.html");
}

function readAppHtml(): string {
  const htmlPath = resolveAppHtmlPath();
  if (fs.existsSync(htmlPath)) return fs.readFileSync(htmlPath, "utf8");
  return `<!doctype html><html><body style="font-family:system-ui;padding:24px;"><h3>ai-workbench 面板尚未构建</h3><p>缺少文件：${htmlPath}</p></body></html>`;
}

const dataDir = parseDataDir();
const daemon = new DaemonClient(dataDir);

// Session-local view scope so multiple Antigravity windows/conversations never hijack each other
interface SessionScope {
  boundWorkdir: string | null;
  projectId: string | null;
  planId: string | null;
  rootsChecked: boolean;
}

const sessionScope: SessionScope = {
  boundWorkdir: null,
  projectId: null,
  planId: null,
  rootsChecked: false,
};

function normalizeDir(dir?: string | null): string | null {
  const trimmed = dir?.trim();
  if (!trimmed) return null;
  try {
    return path.resolve(trimmed);
  } catch {
    return trimmed;
  }
}

function executorLabel(exec: string | undefined): string {
  return exec === "claude" ? "Claude Code" : "Codex";
}

function buildWorkbenchDeepLink(projectId?: string | null, planId?: string | null, workdir?: string | null): string {
  const q = new URLSearchParams();
  if (projectId) q.set("project", projectId);
  if (planId) q.set("plan", planId);
  else if (!projectId && workdir) q.set("workdir", workdir);
  const qs = q.toString();
  return qs ? `${DAEMON_URL}/?${qs}` : DAEMON_URL;
}

function summarizePlanText(
  plan: Plan | null,
  opts?: { projectName?: string | null; workdir?: string | null; projectId?: string | null }
): string {
  if (!plan) {
    const scopeHint = opts?.workdir
      ? `当前工作区（${opts.workdir}）尚无编排计划。`
      : "当前尚无编排计划。";
    const link = buildWorkbenchDeepLink(opts?.projectId, null, opts?.workdir);
    return `${scopeHint}你可以使用 create_plan 创建计划，或在全屏工作台 ${link} 中查看与管理。`;
  }
  const concText =
    plan.concurrencyMode === "parallel"
      ? `并行（上限 ${plan.maxConcurrency} 实例）`
      : "串行";
  const deepLink = buildWorkbenchDeepLink(plan.projectId, plan.id, plan.workdir);
  const lines: string[] = [
    `计划：${plan.title} (${plan.id})`,
    `状态：${plan.status} | 并发：${concText} | Worktree隔离：${plan.useWorktree ? "开启" : "关闭"} | 默认执行器：${executorLabel(plan.defaultExecutor)} | 沙箱：${plan.defaultSandbox}`,
    `工作目录：${plan.workdir} | 全屏工作台：${deepLink}`,
    `目标：${plan.goal}`,
    `任务列表 (${plan.tasks.length}):`,
  ];
  for (const t of plan.tasks) {
    const depStr = t.dependsOn.length > 0 ? ` [依赖: ${t.dependsOn.join(", ")}]` : "";
    const wtStr = t.worktreeBranch
      ? ` [worktree: ${t.worktreeBranch}${t.worktreeMerged ? " ✓已合并" : ""}]`
      : "";
    const sessStr = t.sessionId ? ` [session: ${t.sessionId.slice(0, 8)}]` : "";
    const modelStr = t.model ? `, model=${t.model}` : "";
    const effortStr = t.reasoningEffort ? `, effort=${t.reasoningEffort}` : "";
    lines.push(
      `  ${t.order}. [${t.status}] ${t.title} (${t.id}, executor=${executorLabel(t.executor)}, sandbox=${t.sandbox}${modelStr}${effortStr})${depStr}${wtStr}${sessStr}`
    );
  }
  return lines.join("\n");
}

function summarizeTaskResultText(task: TaskItem, stillRunning: boolean): string {
  const execName = executorLabel(task.executor);
  const lines = [
    `任务：${task.title} (${task.id}) | 执行器：${execName}`,
    `状态：${task.status}${stillRunning ? "（仍在运行中，可调用 get_task_result 继续等待）" : ""}`,
    `运行次数：${task.runCount} | 退出码：${task.exitCode ?? "-"} | 耗时：${task.durationMs ? `${(task.durationMs / 1000).toFixed(1)}s` : "-"}`,
  ];
  if (task.worktreeBranch) {
    lines.push(
      `Worktree：分支 ${task.worktreeBranch} (${task.worktreePath ?? "-"})${task.worktreeMerged ? " [已合并]" : " [待合并]"}`
    );
  }
  if (task.sessionId) lines.push(`Session ID：${task.sessionId}`);
  if (task.usage) {
    const costStr = task.usage.costUsd !== undefined ? `, cost=$${task.usage.costUsd.toFixed(4)}` : "";
    lines.push(
      `Tokens：input=${task.usage.inputTokens}, cached=${task.usage.cachedInputTokens}, output=${task.usage.outputTokens}${costStr}`
    );
  }
  if (task.errorMessage) lines.push(`错误：${task.errorMessage}`);
  if (task.commandsRun?.length > 0) {
    lines.push(`执行的命令 (${task.commandsRun.length})：\n  - ${task.commandsRun.join("\n  - ")}`);
  }
  if (task.changedFiles?.length > 0) {
    lines.push(`涉及变更文件 (${task.changedFiles.length})：\n  - ${task.changedFiles.join("\n  - ")}`);
  }
  if (task.lastMessage) lines.push(`${execName} 回复：\n${task.lastMessage}`);
  if (task.gitStatusSummary) lines.push(`Git 状态摘要：\n${task.gitStatusSummary}`);
  if (stillRunning && task.logs?.length > 0) {
    const tail = task.logs.slice(-10).map((l) => `[${l.level}] ${l.text}`).join("\n");
    lines.push(`最新日志：\n${tail}`);
  }
  return lines.join("\n");
}

const server = new McpServer({
  name: "codex-orchestrator",
  version: "2.1.0",
});

async function detectWorkspaceRootOnce(): Promise<void> {
  if (sessionScope.rootsChecked || sessionScope.boundWorkdir) return;
  sessionScope.rootsChecked = true;
  try {
    const caps = server.server.getClientCapabilities();
    if (!caps?.roots) return;
    const result = await Promise.race([
      server.server.listRoots(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);
    const firstRoot = result?.roots?.[0]?.uri;
    if (firstRoot && firstRoot.startsWith("file://")) {
      const localPath = normalizeDir(fileURLToPath(firstRoot));
      if (localPath && fs.existsSync(localPath)) {
        sessionScope.boundWorkdir = localPath;
      }
    }
  } catch {
    // Host may not support roots/list; fallback to explicit workdir / UI selector
  }
}

interface SnapshotRequestOpts {
  planId?: string | null;
  projectId?: string | null;
  workdir?: string | null;
  ensureProject?: boolean;
  updateSession?: boolean;
}

async function getSnapshot(opts?: SnapshotRequestOpts): Promise<Record<string, unknown>> {
  const hasExplicitTarget = Boolean(opts?.planId || opts?.projectId || opts?.workdir);
  if (!hasExplicitTarget && !sessionScope.projectId && !sessionScope.planId && !sessionScope.boundWorkdir) {
    await detectWorkspaceRootOnce();
  }

  const effectiveWorkdir = normalizeDir(opts?.workdir);
  if (effectiveWorkdir && opts?.updateSession !== false) {
    sessionScope.boundWorkdir = effectiveWorkdir;
  }

  const q = new URLSearchParams();
  if (opts?.planId) {
    q.set("planId", opts.planId);
  } else if (effectiveWorkdir) {
    q.set("workdir", effectiveWorkdir);
    if (opts?.ensureProject !== false) q.set("ensureProject", "1");
  } else if (opts?.projectId) {
    q.set("projectId", opts.projectId);
  } else if (sessionScope.planId) {
    q.set("planId", sessionScope.planId);
  } else if (sessionScope.projectId) {
    q.set("projectId", sessionScope.projectId);
  } else if (sessionScope.boundWorkdir) {
    q.set("workdir", sessionScope.boundWorkdir);
    q.set("ensureProject", "1");
  }

  const qs = q.toString();
  const res = await daemon.request<Record<string, unknown>>("GET", `/api/state${qs ? `?${qs}` : ""}`);
  const data = res.data;

  // Keep session scope synchronized with resolved project/plan without touching daemon global state
  if (opts?.updateSession !== false && res.ok) {
    if (typeof data.activeProjectId === "string" || data.activeProjectId === null) {
      sessionScope.projectId = (data.activeProjectId as string | null) ?? sessionScope.projectId;
    }
    if (typeof data.activePlanId === "string" || data.activePlanId === null) {
      sessionScope.planId = (data.activePlanId as string | null) ?? null;
    }
    const activeProj = data.activeProject as { path?: string } | null | undefined;
    if (!sessionScope.boundWorkdir && activeProj?.path) {
      sessionScope.boundWorkdir = activeProj.path;
    }
  }

  return {
    ...data,
    sessionWorkdir: sessionScope.boundWorkdir,
  };
}

function enrichSnapshot(raw: Record<string, unknown> | undefined): Record<string, unknown> {
  return {
    ...(raw ?? {}),
    sessionWorkdir: sessionScope.boundWorkdir,
  };
}

async function resolveTargetPlanId(explicitPlanId?: string, explicitWorkdir?: string): Promise<string | null> {
  if (explicitPlanId) return explicitPlanId;
  if (!explicitWorkdir && sessionScope.planId) return sessionScope.planId;
  const snap = await getSnapshot({ workdir: explicitWorkdir });
  return (snap.activePlanId as string | null) ?? null;
}

server.registerResource(
  "codex-orchestrator-app",
  APP_URI,
  {
    title: "ai-workbench",
    description: "连接本地 ai-workbench 守护服务的实时编排看板",
    mimeType: APP_MIME,
    _meta: { ui: { prefersBorder: false } },
  },
  async () => ({
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: readAppHtml(),
        _meta: { ui: { prefersBorder: false } },
      },
    ],
  })
);

// =====================
// Planner & Shared Tools
// =====================

server.registerTool(
  "open_board",
  {
    title: "ai-workbench",
    description:
      "打开或刷新右侧边栏中的 ai-workbench 多实例编排面板，并自动绑定到当前工作区项目（多窗口互不串台），同时确保本地全屏工作台守护服务（http://127.0.0.1:4318）在线。",
    inputSchema: {
      workdir: z.string().optional().describe("强烈建议传入当前工作区根目录的绝对路径，用于自动定位当前项目、防止多窗口串台"),
      projectId: z.string().optional().describe("可选，要展示的项目 ID"),
      planId: z.string().optional().describe("可选，要展示的计划 ID"),
    },
    _meta: PANE_META,
  },
  async ({ workdir, projectId, planId }) => {
    if (workdir) {
      sessionScope.boundWorkdir = normalizeDir(workdir);
      sessionScope.projectId = null;
      sessionScope.planId = planId ?? null;
    } else if (projectId) {
      sessionScope.projectId = projectId;
      sessionScope.planId = planId ?? null;
    } else if (planId) {
      sessionScope.planId = planId;
    }

    const snapshot = await getSnapshot({
      workdir,
      projectId,
      planId,
      ensureProject: Boolean(workdir),
    });
    const activeProj = snapshot.activeProject as { id?: string; name?: string; path?: string } | null | undefined;
    return {
      content: [
        {
          type: "text",
          text: summarizePlanText((snapshot.activePlan as Plan | null) ?? null, {
            projectName: activeProj?.name,
            projectId: activeProj?.id ?? (snapshot.activeProjectId as string | null),
            workdir: activeProj?.path ?? sessionScope.boundWorkdir,
          }),
        },
      ],
      structuredContent: snapshot,
    };
  }
);

server.registerTool(
  "create_plan",
  {
    title: "创建编排计划",
    description:
      "创建新的编排计划并实时同步到侧边栏与全屏 Web 工作台（http://127.0.0.1:4318）。支持配置执行器（codex/claude）、模型与思考等级、并发模式、最大并发数与 Git Worktree 隔离。",
    inputSchema: {
      title: z.string(),
      goal: z.string(),
      workdir: z.string(),
      executionMode: z.enum(["confirm_then_auto", "auto", "manual"]).optional(),
      concurrencyMode: CONCURRENCY_SCHEMA.optional(),
      maxConcurrency: z.number().int().min(1).max(6).optional(),
      useWorktree: z.boolean().optional(),
      defaultExecutor: EXECUTOR_SCHEMA.optional(),
      defaultSandbox: SANDBOX_SCHEMA.optional(),
      defaultModel: z.string().optional(),
      defaultReasoningEffort: z.string().optional(),
      executorModels: EXECUTOR_STRING_MAP_SCHEMA,
      executorEfforts: EXECUTOR_STRING_MAP_SCHEMA,
      tasks: z
        .array(
          z.object({
            title: z.string(),
            description: z.string().optional(),
            prompt: z.string(),
            acceptanceCriteria: z.string().optional(),
            dependsOnIndices: z.array(z.number().int().nonnegative()).optional(),
            executor: EXECUTOR_SCHEMA.optional(),
            sandbox: SANDBOX_SCHEMA.optional(),
            model: z.string().optional(),
            reasoningEffort: z.string().optional(),
            cwd: z.string().optional(),
          })
        )
        .min(1),
    },
  },
  async (input) => {
    const res = await daemon.request<{ plan: Plan; snapshot: Record<string, unknown> }>("POST", "/api/plans", input);
    if (!res.ok) return { isError: true, content: [{ type: "text", text: res.data.error || "创建计划失败" }] };

    sessionScope.boundWorkdir = normalizeDir(res.data.plan.workdir);
    sessionScope.projectId = res.data.plan.projectId ?? (res.data.snapshot.activeProjectId as string | null) ?? null;
    sessionScope.planId = res.data.plan.id;

    return {
      content: [{ type: "text", text: `已创建计划并同步到全屏工作台：\n\n${summarizePlanText(res.data.plan)}` }],
      structuredContent: enrichSnapshot(res.data.snapshot),
    };
  }
);

server.registerTool(
  "manage_tasks",
  {
    title: "管理计划与子任务",
    description: "对现有计划添加、修改、删除子任务，或更新计划状态、并发、模型/思考等级与 Worktree 配置。",
    inputSchema: {
      planId: z.string().optional(),
      workdir: z.string().optional(),
      action: z.enum(["add", "update", "delete", "set_plan_status", "set_plan_config"]),
      taskId: z.string().optional(),
      planStatus: z.enum(["pending_confirmation", "approved", "in_progress", "completed", "paused"]).optional(),
      concurrencyMode: CONCURRENCY_SCHEMA.optional(),
      maxConcurrency: z.number().int().min(1).max(6).optional(),
      useWorktree: z.boolean().optional(),
      defaultExecutor: EXECUTOR_SCHEMA.optional(),
      defaultSandbox: SANDBOX_SCHEMA.optional(),
      defaultModel: z.string().nullable().optional(),
      defaultReasoningEffort: z.string().nullable().optional(),
      executorModels: EXECUTOR_STRING_MAP_SCHEMA,
      executorEfforts: EXECUTOR_STRING_MAP_SCHEMA,
      title: z.string().optional(),
      description: z.string().optional(),
      prompt: z.string().optional(),
      acceptanceCriteria: z.string().optional(),
      dependsOn: z.array(z.string()).optional(),
      executor: EXECUTOR_SCHEMA.optional(),
      sandbox: SANDBOX_SCHEMA.optional(),
      model: z.string().optional(),
      reasoningEffort: z.string().optional(),
      cwd: z.string().optional(),
      status: z.enum(["pending", "awaiting_review", "done", "failed", "skipped"]).optional(),
    },
  },
  async (input) => {
    const planId = await resolveTargetPlanId(input.planId, input.workdir);
    if (!planId) return { isError: true, content: [{ type: "text", text: "未找到目标计划。" }] };

    if (input.action === "set_plan_status") {
      if (!input.planStatus) return { isError: true, content: [{ type: "text", text: "缺少 planStatus 参数。" }] };
      const res = await daemon.request<Record<string, unknown>>("POST", `/api/plans/${encodeURIComponent(planId)}/status`, {
        status: input.planStatus,
      });
      return {
        isError: !res.ok,
        content: [{ type: "text", text: res.ok ? summarizePlanText(res.data.activePlan as Plan | null) : res.data.error || "更新失败" }],
        structuredContent: enrichSnapshot(res.data),
      };
    }

    if (input.action === "set_plan_config") {
      const res = await daemon.request<Record<string, unknown>>("PATCH", `/api/plans/${encodeURIComponent(planId)}/config`, {
        concurrencyMode: input.concurrencyMode,
        maxConcurrency: input.maxConcurrency,
        useWorktree: input.useWorktree,
        defaultExecutor: input.defaultExecutor,
        defaultSandbox: input.defaultSandbox,
        defaultModel: input.defaultModel,
        defaultReasoningEffort: input.defaultReasoningEffort,
        executorModels: input.executorModels,
        executorEfforts: input.executorEfforts,
      });
      return {
        isError: !res.ok,
        content: [{ type: "text", text: res.ok ? summarizePlanText(res.data.activePlan as Plan | null) : res.data.error || "更新失败" }],
        structuredContent: enrichSnapshot(res.data),
      };
    }

    if (input.action === "add") {
      const res = await daemon.request<{ createdTaskId: string; snapshot: Record<string, unknown> }>(
        "POST",
        `/api/plans/${encodeURIComponent(planId)}/tasks`,
        input as Record<string, unknown>
      );
      return {
        isError: !res.ok,
        content: [{ type: "text", text: res.ok ? `已新增子任务 ${res.data.createdTaskId}` : res.data.error || "添加失败" }],
        structuredContent: enrichSnapshot(res.data.snapshot),
      };
    }

    if (input.action === "update") {
      if (!input.taskId) return { isError: true, content: [{ type: "text", text: "缺少 taskId。" }] };
      const res = await daemon.request<{ snapshot: Record<string, unknown> }>(
        "PATCH",
        `/api/tasks/${encodeURIComponent(input.taskId)}`,
        { ...(input as Record<string, unknown>), planId }
      );
      return {
        isError: !res.ok,
        content: [{ type: "text", text: res.ok ? `已更新任务 ${input.taskId}` : res.data.error || "更新失败" }],
        structuredContent: enrichSnapshot(res.data.snapshot),
      };
    }

    if (input.action === "delete") {
      if (!input.taskId) return { isError: true, content: [{ type: "text", text: "缺少 taskId。" }] };
      const res = await daemon.request<Record<string, unknown>>(
        "DELETE",
        `/api/tasks/${encodeURIComponent(input.taskId)}?planId=${encodeURIComponent(planId)}`
      );
      return {
        isError: !res.ok,
        content: [{ type: "text", text: res.ok ? `已删除任务 ${input.taskId}` : res.data.error || "删除失败" }],
        structuredContent: enrichSnapshot(res.data),
      };
    }

    return { isError: true, content: [{ type: "text", text: "不支持的操作。" }] };
  }
);

server.registerTool(
  "dispatch_task",
  {
    title: "派发单个任务给本地执行器",
    description:
      "将指定子任务（或下一个依赖已满足的待执行子任务）派发给本地守护进程中的 Codex / Claude Code 执行，并在全屏工作台监控墙实时推流。",
    inputSchema: {
      planId: z.string().optional(),
      workdir: z.string().optional(),
      taskId: z.string().optional(),
      executor: EXECUTOR_SCHEMA.optional(),
      useWorktree: z.boolean().optional(),
      resumeSession: z.boolean().optional(),
      followUpPrompt: z.string().optional(),
      waitSeconds: z.number().min(0).max(55).optional(),
      allowParallel: z.boolean().optional(),
    },
  },
  async ({ planId, workdir, taskId, executor, useWorktree, resumeSession, followUpPrompt, waitSeconds, allowParallel }) => {
    const resolvedPlanId = await resolveTargetPlanId(planId, workdir);
    let targetTaskId = taskId;
    if (!targetTaskId) {
      const snap = await getSnapshot({ planId: resolvedPlanId, workdir });
      const plan = snap.activePlan as Plan | null;
      if (!plan) return { isError: true, content: [{ type: "text", text: "当前没有可执行的计划。" }] };
      const doneSet = new Set(plan.tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => t.id));
      const ready = plan.tasks.find((t) => t.status === "pending" && t.dependsOn.every((d) => doneSet.has(d)));
      if (!ready) return { isError: true, content: [{ type: "text", text: "没有满足前置依赖的待执行子任务。" }] };
      targetTaskId = ready.id;
    }

    const res = await daemon.request<{ task: TaskItem; finished: boolean; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(targetTaskId)}/run`,
      {
        planId: resolvedPlanId ?? undefined,
        executor,
        useWorktree,
        resumeSession,
        followUpPrompt,
        waitSeconds: waitSeconds ?? 30,
        allowParallel,
      },
      70000
    );
    if (!res.ok) {
      return { isError: true, content: [{ type: "text", text: res.data.error || "派发失败" }] };
    }
    return {
      content: [{ type: "text", text: summarizeTaskResultText(res.data.task, !res.data.finished) }],
      structuredContent: {
        task: res.data.task,
        finished: res.data.finished,
        board: enrichSnapshot(res.data.snapshot),
      },
    };
  }
);

server.registerTool(
  "dispatch_batch",
  {
    title: "并发派发多个任务实例",
    description:
      "在共享守护进程中同时启动多个独立的 Codex / Claude Code 实例并行执行，并实时呈现在全屏监控墙中。",
    inputSchema: {
      planId: z.string().optional(),
      workdir: z.string().optional(),
      taskIds: z.array(z.string()).optional(),
      useWorktree: z.boolean().optional(),
      waitSeconds: z.number().min(0).max(55).optional(),
      waitMode: z.enum(["all", "any"]).optional(),
    },
  },
  async (input) => {
    const resolvedPlanId = await resolveTargetPlanId(input.planId, input.workdir);
    const res = await daemon.request<{
      startedIds: string[];
      finishedIds: string[];
      stillRunningIds: string[];
      errors: string[];
      snapshot: Record<string, unknown>;
    }>(
      "POST",
      "/api/batch/dispatch",
      { ...input, planId: resolvedPlanId ?? undefined, waitSeconds: input.waitSeconds ?? 35 },
      70000
    );
    if (!res.ok) return { isError: true, content: [{ type: "text", text: res.data.error || "并发派发失败" }] };

    const plan = res.data.snapshot.activePlan as Plan | null;
    const summaries = res.data.startedIds.map((id) => {
      const t = plan?.tasks.find((item) => item.id === id);
      return t ? summarizeTaskResultText(t, res.data.stillRunningIds.includes(id)) : `- ${id}`;
    });
    return {
      content: [
        {
          type: "text",
          text: `并发派发完成：已启动 ${res.data.startedIds.length} 个实例（完成 ${res.data.finishedIds.length}，运行中 ${res.data.stillRunningIds.length}）\n\n${summaries.join("\n\n---\n\n")}`,
        },
      ],
      structuredContent: {
        startedIds: res.data.startedIds,
        finishedIds: res.data.finishedIds,
        stillRunningIds: res.data.stillRunningIds,
        errors: res.data.errors,
        board: enrichSnapshot(res.data.snapshot),
      },
    };
  }
);

server.registerTool(
  "merge_worktree",
  {
    title: "合并任务的 Git Worktree 分支",
    description: "将已完成任务在独立 Git Worktree 分支上的代码改动自动提交并合并回主仓库当前分支。",
    inputSchema: {
      planId: z.string().optional(),
      taskId: z.string(),
      cleanupAfterMerge: z.boolean().optional(),
    },
  },
  async ({ planId, taskId, cleanupAfterMerge }) => {
    const resolvedPlanId = planId || sessionScope.planId || undefined;
    const res = await daemon.request<{ ok: boolean; message: string; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/merge-worktree`,
      { planId: resolvedPlanId, cleanupAfterMerge }
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.data.message || res.data.error || "合并失败" }],
      structuredContent: { ...res.data, board: enrichSnapshot(res.data.snapshot) },
    };
  }
);

server.registerTool(
  "get_task_result",
  {
    title: "查询/等待执行器任务结果",
    description: "查询指定子任务的最新执行状态、输出、变更文件与日志；若任务仍在运行，可等待最多 50 秒。",
    inputSchema: {
      planId: z.string().optional(),
      taskId: z.string(),
      waitSeconds: z.number().min(0).max(55).optional(),
    },
  },
  async ({ planId, taskId, waitSeconds }) => {
    const resolvedPlanId = planId || sessionScope.planId || undefined;
    const res = await daemon.request<{ task: TaskItem; finished: boolean }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/wait`,
      { planId: resolvedPlanId, waitSeconds: waitSeconds ?? 35 },
      70000
    );
    if (!res.ok) return { isError: true, content: [{ type: "text", text: res.data.error || "查询失败" }] };
    return {
      content: [{ type: "text", text: summarizeTaskResultText(res.data.task, !res.data.finished) }],
      structuredContent: res.data,
    };
  }
);

server.registerTool(
  "stop_task",
  {
    title: "中止运行中的执行器任务",
    description: "终止当前正在运行的本机 Codex 或 Claude Code 子进程（可设 stopAll=true 一键中止全部）。",
    inputSchema: {
      planId: z.string().optional(),
      workdir: z.string().optional(),
      taskId: z.string().optional(),
      stopAll: z.boolean().optional(),
    },
  },
  async ({ planId, workdir, taskId, stopAll }) => {
    if (stopAll) {
      const id = await resolveTargetPlanId(planId, workdir);
      if (!id) return { isError: true, content: [{ type: "text", text: "未找到目标计划。" }] };
      const res = await daemon.request<{ stoppedIds: string[]; snapshot: Record<string, unknown> }>(
        "POST",
        `/api/plans/${encodeURIComponent(id)}/stop-all`
      );
      return {
        content: [{ type: "text", text: `已中止 ${res.data.stoppedIds.length} 个实例` }],
        structuredContent: enrichSnapshot(res.data.snapshot),
      };
    }
    if (!taskId) return { isError: true, content: [{ type: "text", text: "请提供 taskId 或 stopAll=true。" }] };
    const res = await daemon.request<{ snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/stop`
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.ok ? `已中止任务 ${taskId}` : res.data.error || "中止失败" }],
      structuredContent: enrichSnapshot(res.data.snapshot),
    };
  }
);

server.registerTool(
  "review_task",
  {
    title: "记录规划者验收结果",
    description: "记录规划者验收结论：approve（标记完成）、request_changes（打回待修复）或 skip（跳过）。",
    inputSchema: {
      planId: z.string().optional(),
      taskId: z.string(),
      decision: z.enum(["approve", "request_changes", "skip"]),
      notes: z.string(),
      updatedPrompt: z.string().optional(),
    },
  },
  async ({ planId, taskId, decision, notes, updatedPrompt }) => {
    const resolvedPlanId = planId || sessionScope.planId || undefined;
    const res = await daemon.request<{ task: TaskItem; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/review`,
      { planId: resolvedPlanId, decision, notes, updatedPrompt }
    );
    if (!res.ok) return { isError: true, content: [{ type: "text", text: res.data.error || "验收失败" }] };
    return {
      content: [
        {
          type: "text",
          text: `已记录验收 (${decision})：${notes}\n\n${summarizePlanText(res.data.snapshot.activePlan as Plan | null)}`,
        },
      ],
      structuredContent: enrichSnapshot(res.data.snapshot),
    };
  }
);

server.registerTool(
  "get_plan_status",
  {
    title: "获取编排计划状态",
    description: "读取当前工作区或指定计划的编排状态、并发实例数、Worktree 状态、本机执行器状态与全屏工作台地址。",
    inputSchema: {
      workdir: z.string().optional().describe("建议传入当前工作区根目录的绝对路径，用于按项目精准查询"),
      projectId: z.string().optional(),
      planId: z.string().optional(),
    },
  },
  async ({ workdir, projectId, planId }) => {
    const snap = await getSnapshot({
      workdir,
      projectId,
      planId,
      ensureProject: Boolean(workdir),
    });
    const execs = snap.executors as { codex: { available: boolean; version?: string }; claude: { available: boolean; version?: string } };
    const running = (snap.runningTaskIds as string[]) || [];
    const activeProj = snap.activeProject as { id?: string; name?: string; path?: string } | null | undefined;
    const activePlan = (snap.activePlan as Plan | null) ?? null;
    const link = buildWorkbenchDeepLink(
      activeProj?.id ?? (snap.activeProjectId as string | null),
      activePlan?.id ?? null,
      activeProj?.path ?? sessionScope.boundWorkdir
    );
    const summary = `全屏工作台：${link}\n执行器：Codex=${execs?.codex?.available ? execs.codex.version : "不可用"} | Claude=${execs?.claude?.available ? execs.claude.version : "不可用"} | 全局运行中实例：${running.length}`;
    return {
      content: [
        {
          type: "text",
          text: `${summary}\n\n${summarizePlanText(activePlan, {
            projectName: activeProj?.name,
            projectId: activeProj?.id ?? (snap.activeProjectId as string | null),
            workdir: activeProj?.path ?? sessionScope.boundWorkdir,
          })}`,
        },
      ],
      structuredContent: snap,
    };
  }
);

// =====================
// App-Only UI Tools
// =====================

server.registerTool(
  "app_get_state",
  {
    title: "UI 获取看板状态",
    inputSchema: {
      planId: z.string().optional(),
      projectId: z.string().optional(),
      workdir: z.string().optional(),
      ensureProject: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ planId, projectId, workdir, ensureProject }) => ({
    content: [{ type: "text", text: "ok" }],
    structuredContent: await getSnapshot({ planId, projectId, workdir, ensureProject }),
  })
);

server.registerTool(
  "app_select_project",
  {
    title: "UI 仅在当前面板切换项目（不串台）",
    inputSchema: { projectId: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ projectId }) => {
    sessionScope.projectId = projectId;
    sessionScope.planId = null;
    const snap = await getSnapshot({ projectId, updateSession: true });
    return { content: [{ type: "text", text: "ok" }], structuredContent: snap };
  }
);

server.registerTool(
  "app_bind_workdir",
  {
    title: "UI 绑定当前工作区目录并注册项目",
    inputSchema: { workdir: z.string() },
    _meta: APP_ONLY_META,
  },
  async ({ workdir }) => {
    const resolved = normalizeDir(workdir);
    if (!resolved || !fs.existsSync(resolved)) {
      return {
        isError: true,
        content: [{ type: "text", text: `目录不存在：${workdir}` }],
      };
    }
    sessionScope.boundWorkdir = resolved;
    sessionScope.projectId = null;
    sessionScope.planId = null;
    const snap = await getSnapshot({ workdir: resolved, ensureProject: true, updateSession: true });
    return { content: [{ type: "text", text: "ok" }], structuredContent: snap };
  }
);

server.registerTool(
  "app_get_task_logs",
  { title: "UI 获取任务完整日志", inputSchema: { planId: z.string().optional(), taskId: z.string() }, _meta: APP_ONLY_META },
  async ({ taskId }) => {
    const res = await daemon.request<Record<string, unknown>>("GET", `/api/tasks/${encodeURIComponent(taskId)}/logs`);
    return { isError: !res.ok, content: [{ type: "text", text: res.ok ? "ok" : res.data.error || "err" }], structuredContent: res.data };
  }
);

server.registerTool(
  "app_select_plan",
  {
    title: "UI 仅在当前面板切换计划（不串台）",
    inputSchema: { planId: z.string(), projectId: z.string().optional() },
    _meta: APP_ONLY_META,
  },
  async ({ planId, projectId }) => {
    sessionScope.planId = planId;
    if (projectId) sessionScope.projectId = projectId;
    const snap = await getSnapshot({ planId, updateSession: true });
    return { content: [{ type: "text", text: "ok" }], structuredContent: snap };
  }
);

server.registerTool(
  "app_delete_plan",
  { title: "UI 删除计划", inputSchema: { planId: z.string() }, _meta: APP_ONLY_META },
  async ({ planId }) => {
    await daemon.request<Record<string, unknown>>("DELETE", `/api/plans/${encodeURIComponent(planId)}`);
    if (sessionScope.planId === planId) sessionScope.planId = null;
    const snap = await getSnapshot({ projectId: sessionScope.projectId, updateSession: true });
    return { content: [{ type: "text", text: "ok" }], structuredContent: snap };
  }
);

server.registerTool(
  "app_approve_plan",
  {
    title: "UI 更新计划状态",
    inputSchema: { planId: z.string(), status: z.enum(["pending_confirmation", "approved", "in_progress", "paused", "completed"]) },
    _meta: APP_ONLY_META,
  },
  async ({ planId, status }) => {
    const res = await daemon.request<Record<string, unknown>>("POST", `/api/plans/${encodeURIComponent(planId)}/status`, { status });
    return { content: [{ type: "text", text: "ok" }], structuredContent: enrichSnapshot(res.data) };
  }
);

server.registerTool(
  "app_update_plan_config",
  {
    title: "UI 更新计划并发、模型、思考等级与 Worktree 配置",
    inputSchema: {
      planId: z.string(),
      concurrencyMode: CONCURRENCY_SCHEMA.optional(),
      maxConcurrency: z.number().int().min(1).max(6).optional(),
      useWorktree: z.boolean().optional(),
      defaultExecutor: EXECUTOR_SCHEMA.optional(),
      defaultSandbox: SANDBOX_SCHEMA.optional(),
      defaultModel: z.string().nullable().optional(),
      defaultReasoningEffort: z.string().nullable().optional(),
      executorModels: EXECUTOR_STRING_MAP_SCHEMA,
      executorEfforts: EXECUTOR_STRING_MAP_SCHEMA,
    },
    _meta: APP_ONLY_META,
  },
  async ({ planId, ...patch }) => {
    const res = await daemon.request<Record<string, unknown>>("PATCH", `/api/plans/${encodeURIComponent(planId)}/config`, patch);
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.ok ? "updated" : res.data.error || "err" }],
      structuredContent: enrichSnapshot(res.data),
    };
  }
);

server.registerTool(
  "app_run_task",
  {
    title: "UI 启动执行器运行单个任务",
    inputSchema: {
      planId: z.string().optional(),
      taskId: z.string(),
      executor: EXECUTOR_SCHEMA.optional(),
      resumeSession: z.boolean().optional(),
      followUpPrompt: z.string().optional(),
      allowParallel: z.boolean().optional(),
      useWorktree: z.boolean().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ taskId, ...opts }) => {
    const res = await daemon.request<{ snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/run`,
      { ...opts, waitSeconds: 0 }
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.ok ? "started" : res.data.error || "启动失败" }],
      structuredContent: enrichSnapshot(res.data.snapshot ?? res.data),
    };
  }
);

server.registerTool(
  "app_run_all_ready",
  { title: "UI 批量并行启动所有就绪任务", inputSchema: { planId: z.string() }, _meta: APP_ONLY_META },
  async ({ planId }) => {
    const res = await daemon.request<{ startedIds?: string[]; startedTitles?: string[]; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/plans/${encodeURIComponent(planId)}/run-ready`
    );
    return {
      isError: !res.ok,
      content: [
        {
          type: "text",
          text: res.ok
            ? `已并发启动 ${res.data.startedIds?.length ?? 0} 个实例：${(res.data.startedTitles ?? []).join("、")}`
            : res.data.error || "未能启动",
        },
      ],
      structuredContent: { board: enrichSnapshot(res.data.snapshot) },
    };
  }
);

server.registerTool(
  "app_stop_task",
  { title: "UI 中止运行中的任务", inputSchema: { planId: z.string().optional(), taskId: z.string() }, _meta: APP_ONLY_META },
  async ({ taskId }) => {
    const res = await daemon.request<{ snapshot: Record<string, unknown> }>("POST", `/api/tasks/${encodeURIComponent(taskId)}/stop`);
    return { content: [{ type: "text", text: "stopped" }], structuredContent: enrichSnapshot(res.data.snapshot) };
  }
);

server.registerTool(
  "app_stop_all",
  { title: "UI 中止当前计划全部运行实例", inputSchema: { planId: z.string() }, _meta: APP_ONLY_META },
  async ({ planId }) => {
    const res = await daemon.request<{ snapshot: Record<string, unknown> }>("POST", `/api/plans/${encodeURIComponent(planId)}/stop-all`);
    return { content: [{ type: "text", text: "stopped" }], structuredContent: { board: enrichSnapshot(res.data.snapshot) } };
  }
);

server.registerTool(
  "app_merge_worktree",
  {
    title: "UI 合并任务 Worktree 到主分支",
    inputSchema: { planId: z.string().optional(), taskId: z.string(), cleanupAfterMerge: z.boolean().optional() },
    _meta: APP_ONLY_META,
  },
  async ({ planId, taskId, cleanupAfterMerge }) => {
    const res = await daemon.request<{ message?: string; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/merge-worktree`,
      { planId, cleanupAfterMerge }
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.data.message || res.data.error || "合并失败" }],
      structuredContent: { board: enrichSnapshot(res.data.snapshot) },
    };
  }
);

server.registerTool(
  "app_cleanup_worktree",
  {
    title: "UI 清理任务 Worktree 目录与分支",
    inputSchema: { planId: z.string().optional(), taskId: z.string(), deleteBranch: z.boolean().optional() },
    _meta: APP_ONLY_META,
  },
  async ({ planId, taskId, deleteBranch }) => {
    const res = await daemon.request<{ message?: string; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/tasks/${encodeURIComponent(taskId)}/cleanup-worktree`,
      { planId, deleteBranch }
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.data.message || res.data.error || "清理失败" }],
      structuredContent: { board: enrichSnapshot(res.data.snapshot) },
    };
  }
);

server.registerTool(
  "app_edit_task",
  {
    title: "UI 保存任务修改",
    inputSchema: {
      planId: z.string().optional(),
      taskId: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      prompt: z.string().optional(),
      acceptanceCriteria: z.string().optional(),
      executor: EXECUTOR_SCHEMA.optional(),
      sandbox: SANDBOX_SCHEMA.optional(),
      model: z.string().optional(),
      reasoningEffort: z.string().optional(),
      status: z.enum(["pending", "awaiting_review", "done", "failed", "skipped"]).optional(),
      reviewNotes: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ taskId, ...patch }) => {
    const res = await daemon.request<{ snapshot: Record<string, unknown> }>(
      "PATCH",
      `/api/tasks/${encodeURIComponent(taskId)}`,
      patch
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.ok ? "saved" : res.data.error || "err" }],
      structuredContent: enrichSnapshot(res.data.snapshot),
    };
  }
);

server.registerTool(
  "app_add_task",
  {
    title: "UI 新增子任务",
    inputSchema: {
      planId: z.string(),
      title: z.string(),
      prompt: z.string(),
      description: z.string().optional(),
      acceptanceCriteria: z.string().optional(),
      executor: EXECUTOR_SCHEMA.optional(),
      sandbox: SANDBOX_SCHEMA.optional(),
      model: z.string().optional(),
      reasoningEffort: z.string().optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ planId, ...body }) => {
    const res = await daemon.request<{ createdTaskId: string; snapshot: Record<string, unknown> }>(
      "POST",
      `/api/plans/${encodeURIComponent(planId)}/tasks`,
      body
    );
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.ok ? "added" : res.data.error || "err" }],
      structuredContent: { createdTaskId: res.data.createdTaskId, board: enrichSnapshot(res.data.snapshot) },
    };
  }
);

server.registerTool(
  "app_delete_task",
  { title: "UI 删除子任务", inputSchema: { planId: z.string(), taskId: z.string() }, _meta: APP_ONLY_META },
  async ({ planId, taskId }) => {
    const res = await daemon.request<Record<string, unknown>>(
      "DELETE",
      `/api/tasks/${encodeURIComponent(taskId)}?planId=${encodeURIComponent(planId)}`
    );
    return { content: [{ type: "text", text: "deleted" }], structuredContent: enrichSnapshot(res.data) };
  }
);

server.registerTool(
  "app_create_plan",
  {
    title: "UI 快速新建计划",
    inputSchema: {
      projectId: z.string().optional(),
      title: z.string(),
      goal: z.string(),
      workdir: z.string(),
      concurrencyMode: CONCURRENCY_SCHEMA.optional(),
      maxConcurrency: z.number().int().min(1).max(6).optional(),
      useWorktree: z.boolean().optional(),
      defaultExecutor: EXECUTOR_SCHEMA.optional(),
      defaultSandbox: SANDBOX_SCHEMA.optional(),
      defaultModel: z.string().optional(),
      defaultReasoningEffort: z.string().optional(),
      executorModels: EXECUTOR_STRING_MAP_SCHEMA,
      executorEfforts: EXECUTOR_STRING_MAP_SCHEMA,
    },
    _meta: APP_ONLY_META,
  },
  async (input) => {
    const res = await daemon.request<{ plan?: Plan; snapshot: Record<string, unknown> }>("POST", "/api/plans", {
      ...input,
      tasks: [],
    });
    if (res.ok && res.data.plan) {
      sessionScope.boundWorkdir = normalizeDir(res.data.plan.workdir);
      sessionScope.projectId = res.data.plan.projectId ?? sessionScope.projectId;
      sessionScope.planId = res.data.plan.id;
    }
    return {
      isError: !res.ok,
      content: [{ type: "text", text: res.ok ? "created" : res.data.error || "err" }],
      structuredContent: enrichSnapshot(res.data.snapshot),
    };
  }
);

server.registerTool(
  "app_test_codex",
  { title: "UI 重新检测本机 Codex 与 Claude Code CLI 及本地配置", inputSchema: { workdir: z.string().optional() }, _meta: APP_ONLY_META },
  async ({ workdir }) => {
    const res = await daemon.request<{ executors: Record<string, unknown>; localConfigs: Record<string, unknown> }>(
      "POST",
      "/api/local-configs/refresh",
      { workdir: workdir || sessionScope.boundWorkdir || undefined }
    );
    return { content: [{ type: "text", text: "ok" }], structuredContent: res.data };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Warm up / auto-launch shared daemon in background without blocking MCP handshake
  void daemon.ensureRunning().catch((err) => {
    console.error("[codex-orchestrator] Warmup daemon failed:", err);
  });
}

main().catch((err) => {
  console.error("[codex-orchestrator] Fatal server error:", err);
  process.exit(1);
});
