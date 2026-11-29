import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { WorkbenchStore } from "./store.js";
import { ExecutorRunner } from "./runner.js";
import { cleanupTaskWorktree, getGitRepoRoot, getTaskDiff, mergeTaskWorktree } from "./worktree.js";
import { draftPlanWithLocalCli } from "./planner-draft.js";
import type { TaskItem } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = 4318;
const HOST = "127.0.0.1";

function parseArgs(): { port: number; dataDir: string } {
  const args = process.argv.slice(2);
  let port = Number(process.env.AI_WORKBENCH_PORT) || DEFAULT_PORT;
  let dataDir =
    process.env.AI_WORKBENCH_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "codex-orchestrator");

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith("--port=")) port = Number(a.slice("--port=".length)) || port;
    else if (a === "--port" && args[i + 1]) port = Number(args[i + 1]) || port;
    else if (a.startsWith("--data-dir=")) dataDir = a.slice("--data-dir=".length);
    else if (a === "--data-dir" && args[i + 1]) dataDir = args[i + 1];
  }
  return { port, dataDir };
}

const { port, dataDir } = parseArgs();
const workbenchUrl = `http://${HOST}:${port}`;
const webDistDir = path.resolve(__dirname, "web");

const sseClients = new Set<http.ServerResponse>();

function broadcast(event: string, payload: unknown): void {
  const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch {
      sseClients.delete(res);
    }
  }
}

const store = new WorkbenchStore(dataDir, () => {
  broadcast("state_changed", { ts: new Date().toISOString() });
});
const runner = new ExecutorRunner(store);

runner.on("task_log", (evt) => {
  broadcast("task_log", evt);
});

runner.on("task_finished", (evt) => {
  broadcast("task_finished", evt);
});

function buildSnapshot(planId?: string | null, projectId?: string | null) {
  const activePlan = store.getPlan(planId);
  const resolvedProjectId = projectId ?? activePlan?.projectId ?? store.getData().activeProjectId;
  const executors = runner.discoverExecutors();
  const runningTaskIds = runner.getRunningTaskIds();
  const isGitRepo = activePlan ? Boolean(getGitRepoRoot(activePlan.workdir)) : false;

  return {
    workbenchUrl,
    dataDir,
    projects: store.getProjectsSummary(),
    plans: store.getPlansSummary(),
    activeProjectId: resolvedProjectId,
    activePlanId: activePlan?.id ?? null,
    activePlan: store.serializePlanForBoard(activePlan, 150),
    activePlanIsGitRepo: isGitRepo,
    executors,
    codexInfo: executors.codex,
    runningTaskIds,
    globalActiveTasks: runner.getGlobalActiveTasks(),
    stats: store.computeStats(activePlan, runningTaskIds.length),
    serverTime: new Date().toISOString(),
  };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(json);
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

const MIME_MAP: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
};

function serveStatic(reqUrl: URL, res: http.ServerResponse): boolean {
  if (!fs.existsSync(webDistDir)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><body style='font-family:system-ui;padding:24px;background:#0d1117;color:#e6edf3'><h2>AI Workbench 前端尚未构建</h2><p>请运行 npm run build:web</p></body></html>");
    return true;
  }

  let relPath = decodeURIComponent(reqUrl.pathname);
  if (relPath === "/") relPath = "/index.html";
  const candidate = path.resolve(webDistDir, `.${relPath}`);
  if (!candidate.startsWith(webDistDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return true;
  }

  const fileToServe =
    fs.existsSync(candidate) && fs.statSync(candidate).isFile()
      ? candidate
      : path.join(webDistDir, "index.html");

  if (!fs.existsSync(fileToServe)) return false;
  const ext = path.extname(fileToServe).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_MAP[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600",
  });
  fs.createReadStream(fileToServe).pipe(res);
  return true;
}

const httpServer = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const reqUrl = new URL(req.url || "/", workbenchUrl);
  const pathname = reqUrl.pathname;

  if (method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }

  try {
    // Health
    if (method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "ai-workbench-daemon",
        version: "1.0.0",
        pid: process.pid,
        port,
        dataDir,
        workbenchUrl,
        runningCount: runner.getRunningTaskIds().length,
      });
    }

    // SSE stream
    if (method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });
      res.write(`event: connected\ndata: ${JSON.stringify({ ts: new Date().toISOString() })}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(res);
        }
      }, 20000);
      req.on("close", () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // State snapshot
    if (method === "GET" && pathname === "/api/state") {
      const planId = reqUrl.searchParams.get("planId");
      const projectId = reqUrl.searchParams.get("projectId");
      return sendJson(res, 200, buildSnapshot(planId, projectId));
    }

    // Probe executors
    if (method === "POST" && pathname === "/api/executors/probe") {
      const executors = runner.discoverExecutors(true);
      broadcast("state_changed", { ts: new Date().toISOString() });
      return sendJson(res, 200, { executors, codexInfo: executors.codex });
    }

    // Projects CRUD
    if (method === "POST" && pathname === "/api/projects") {
      const body = await readJsonBody(req);
      const dir = String(body.path || "").trim();
      if (!dir) return sendJson(res, 400, { error: "请提供项目目录路径" });
      if (!fs.existsSync(dir)) return sendJson(res, 400, { error: `目录不存在：${dir}` });
      const project = store.createProject({
        name: typeof body.name === "string" ? body.name : undefined,
        path: dir,
        defaultExecutor: body.defaultExecutor === "claude" ? "claude" : "codex",
        defaultSandbox:
          body.defaultSandbox === "read-only" || body.defaultSandbox === "danger-full-access"
            ? body.defaultSandbox
            : "workspace-write",
      });
      return sendJson(res, 200, { project, snapshot: buildSnapshot(undefined, project.id) });
    }

    if (method === "POST" && pathname === "/api/projects/select") {
      const body = await readJsonBody(req);
      const projectId = typeof body.projectId === "string" ? body.projectId : null;
      store.setActiveProject(projectId);
      return sendJson(res, 200, buildSnapshot(undefined, projectId));
    }

    const delProjMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
    if (method === "DELETE" && delProjMatch) {
      const projectId = decodeURIComponent(delProjMatch[1]);
      for (const pl of store.getData().plans.filter((p) => p.projectId === projectId)) {
        runner.stopAllInPlan(pl.id);
        for (const t of pl.tasks) {
          if (t.worktreePath) cleanupTaskWorktree(pl.workdir, t, false);
        }
      }
      store.deleteProject(projectId);
      return sendJson(res, 200, buildSnapshot());
    }

    // Draft plan via local read-only CLI
    if (method === "POST" && pathname === "/api/plans/draft") {
      const body = await readJsonBody(req);
      const workdir = String(body.workdir || "").trim();
      const goal = String(body.goal || "").trim();
      const executor = body.executor === "claude" ? "claude" : "codex";
      if (!workdir || !goal) return sendJson(res, 400, { error: "workdir 和 goal 必填" });
      const draft = await draftPlanWithLocalCli(runner, {
        workdir,
        goal,
        executor,
        defaultExecutor: body.defaultExecutor === "claude" ? "claude" : body.defaultExecutor === "codex" ? "codex" : executor,
        defaultSandbox:
          body.defaultSandbox === "read-only" || body.defaultSandbox === "danger-full-access"
            ? body.defaultSandbox
            : "workspace-write",
      });
      return sendJson(res, 200, { draft });
    }

    // Create plan
    if (method === "POST" && pathname === "/api/plans") {
      const body = await readJsonBody(req);
      if (!body.title || !body.workdir) {
        return sendJson(res, 400, { error: "title 和 workdir 必填" });
      }
      const plan = store.createPlan(body as Parameters<typeof store.createPlan>[0]);
      return sendJson(res, 200, { plan, snapshot: buildSnapshot(plan.id) });
    }

    // Select active plan
    if (method === "POST" && pathname === "/api/plans/select") {
      const body = await readJsonBody(req);
      const planId = String(body.planId || "");
      const plan = store.setActivePlan(planId);
      if (!plan) return sendJson(res, 404, { error: "计划不存在" });
      return sendJson(res, 200, buildSnapshot(plan.id));
    }

    // Plan-specific actions
    const planMatch = pathname.match(/^\/api\/plans\/([^/]+)(?:\/([^/]+))?$/);
    if (planMatch) {
      const planId = decodeURIComponent(planMatch[1]);
      const action = planMatch[2];

      if (method === "DELETE" && !action) {
        const plan = store.getPlan(planId);
        if (plan) {
          runner.stopAllInPlan(plan.id);
          for (const t of plan.tasks) {
            if (t.worktreePath) cleanupTaskWorktree(plan.workdir, t, false);
          }
        }
        store.deletePlan(planId);
        return sendJson(res, 200, buildSnapshot());
      }

      if (method === "PATCH" && action === "config") {
        const body = await readJsonBody(req);
        const plan = store.updatePlanConfig(planId, body);
        if (!plan) return sendJson(res, 404, { error: "计划不存在" });
        return sendJson(res, 200, buildSnapshot(plan.id));
      }

      if (method === "POST" && action === "status") {
        const body = await readJsonBody(req);
        const plan = store.setPlanStatus(planId, body.status as Parameters<typeof store.setPlanStatus>[1]);
        if (!plan) return sendJson(res, 404, { error: "计划不存在" });
        return sendJson(res, 200, buildSnapshot(plan.id));
      }

      if (method === "POST" && action === "tasks") {
        const body = await readJsonBody(req);
        if (!body.title || !body.prompt) return sendJson(res, 400, { error: "title 和 prompt 必填" });
        const added = store.addTask(planId, body as Parameters<typeof store.addTask>[1]);
        if (!added) return sendJson(res, 404, { error: "计划不存在" });
        return sendJson(res, 200, { createdTaskId: added.task.id, task: added.task, snapshot: buildSnapshot(planId) });
      }

      if (method === "POST" && action === "run-ready") {
        const plan = store.getPlan(planId);
        if (!plan) return sendJson(res, 404, { error: "计划不存在" });
        const ready = store.getReadyTasks(plan);
        if (ready.length === 0) return sendJson(res, 400, { error: "没有依赖已满足的待执行任务" });

        const limit = plan.concurrencyMode === "parallel" ? plan.maxConcurrency || 3 : 1;
        const availableSlots = Math.max(0, limit - runner.getRunningTaskIds(plan.id).length);
        if (availableSlots === 0) return sendJson(res, 400, { error: "并发槽位已满" });

        const startedIds: string[] = [];
        const startedTitles: string[] = [];
        const errors: string[] = [];
        for (const t of ready.slice(0, availableSlots)) {
          const r = runner.startTask(plan, t, { allowParallel: plan.concurrencyMode === "parallel" });
          if (r.started) {
            startedIds.push(t.id);
            startedTitles.push(t.title);
          } else if (r.error) errors.push(r.error);
        }
        return sendJson(res, startedIds.length > 0 ? 200 : 400, {
          startedIds,
          startedTitles,
          errors,
          error: startedIds.length === 0 ? errors[0] : undefined,
          snapshot: buildSnapshot(plan.id),
        });
      }

      if (method === "POST" && action === "stop-all") {
        const stoppedIds = runner.stopAllInPlan(planId);
        return sendJson(res, 200, { stoppedIds, snapshot: buildSnapshot(planId) });
      }
    }

    // Batch dispatch (for MCP dispatch_batch & Web)
    if (method === "POST" && pathname === "/api/batch/dispatch") {
      const body = await readJsonBody(req);
      const plan = store.getPlan(typeof body.planId === "string" ? body.planId : undefined);
      if (!plan) return sendJson(res, 404, { error: "没有可执行的计划" });

      if (plan.concurrencyMode !== "parallel") {
        store.updatePlanConfig(plan.id, { concurrencyMode: "parallel" });
      }

      const taskIds = Array.isArray(body.taskIds) ? (body.taskIds as string[]) : undefined;
      const candidates =
        taskIds && taskIds.length > 0
          ? taskIds.map((id) => plan.tasks.find((t) => t.id === id)).filter((t): t is TaskItem => Boolean(t))
          : store.getReadyTasks(plan);

      if (candidates.length === 0) return sendJson(res, 400, { error: "没有可并发启动的就绪任务" });

      const availableSlots = Math.max(0, (plan.maxConcurrency || 3) - runner.getRunningTaskIds(plan.id).length);
      const startedIds: string[] = [];
      const errors: string[] = [];
      for (const t of candidates.slice(0, availableSlots)) {
        const r = runner.startTask(plan, t, {
          allowParallel: true,
          useWorktree: typeof body.useWorktree === "boolean" ? body.useWorktree : undefined,
        });
        if (r.started) startedIds.push(t.id);
        else if (r.error) errors.push(`${t.title}: ${r.error}`);
      }

      if (startedIds.length === 0) {
        return sendJson(res, 400, { error: errors.join("; ") || "并发槽位已满" });
      }

      const waitSeconds = typeof body.waitSeconds === "number" ? body.waitSeconds : 0;
      const waitMode = body.waitMode === "any" ? "any" : "all";
      const { finishedIds, stillRunningIds } = await runner.waitForTasks(startedIds, waitSeconds, waitMode);
      return sendJson(res, 200, {
        startedIds,
        finishedIds,
        stillRunningIds,
        errors,
        snapshot: buildSnapshot(plan.id),
      });
    }

    // Task-specific routes
    const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)(?:\/([^/]+))?$/);
    if (taskMatch) {
      const taskId = decodeURIComponent(taskMatch[1]);
      const action = taskMatch[2];
      const planIdParam = reqUrl.searchParams.get("planId");

      if (method === "GET" && action === "logs") {
        const found = store.findTask(taskId, planIdParam);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        return sendJson(res, 200, {
          task: found.task,
          isRunning: runner.getRunningTaskIds().includes(taskId),
        });
      }

      if (method === "GET" && action === "diff") {
        const found = store.findTask(taskId, planIdParam);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        const diff = getTaskDiff(found.plan.workdir, found.task);
        return sendJson(res, 200, diff);
      }

      if (method === "PATCH" && !action) {
        const body = await readJsonBody(req);
        const resUpd = store.updateTask(
          typeof body.planId === "string" ? body.planId : undefined,
          taskId,
          body
        );
        if (!resUpd) return sendJson(res, 404, { error: "任务不存在" });
        return sendJson(res, 200, { task: resUpd.task, snapshot: buildSnapshot(resUpd.plan.id) });
      }

      if (method === "DELETE" && !action) {
        const found = store.findTask(taskId, planIdParam);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        if (runner.getRunningTaskIds().includes(taskId)) runner.stopTask(taskId);
        if (found.task.worktreePath) cleanupTaskWorktree(found.plan.workdir, found.task, false);
        store.deleteTask(found.plan.id, taskId);
        return sendJson(res, 200, buildSnapshot(found.plan.id));
      }

      if (method === "POST" && action === "run") {
        const body = await readJsonBody(req);
        const found = store.findTask(taskId, typeof body.planId === "string" ? body.planId : undefined);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        const r = runner.startTask(found.plan, found.task, {
          executor: body.executor === "claude" || body.executor === "codex" ? body.executor : undefined,
          resumeSession: Boolean(body.resumeSession),
          followUpPrompt: typeof body.followUpPrompt === "string" ? body.followUpPrompt : undefined,
          allowParallel: typeof body.allowParallel === "boolean" ? body.allowParallel : undefined,
          useWorktree: typeof body.useWorktree === "boolean" ? body.useWorktree : undefined,
        });
        if (!r.started) {
          return sendJson(res, 400, { error: r.error || "启动失败", snapshot: buildSnapshot(found.plan.id) });
        }
        const waitSeconds = typeof body.waitSeconds === "number" ? body.waitSeconds : 0;
        const { finished } = await runner.waitForTask(taskId, waitSeconds);
        const fresh = store.findTask(taskId, found.plan.id)?.task ?? found.task;
        return sendJson(res, 200, { task: fresh, finished, snapshot: buildSnapshot(found.plan.id) });
      }

      if (method === "POST" && action === "wait") {
        const body = await readJsonBody(req);
        const found = store.findTask(taskId, typeof body.planId === "string" ? body.planId : undefined);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        const waitSeconds = typeof body.waitSeconds === "number" ? body.waitSeconds : 35;
        const { finished } = await runner.waitForTask(taskId, waitSeconds);
        const fresh = store.findTask(taskId, found.plan.id)?.task ?? found.task;
        return sendJson(res, 200, { task: fresh, finished });
      }

      if (method === "POST" && action === "stop") {
        const found = store.findTask(taskId, planIdParam);
        const r = runner.stopTask(taskId);
        return sendJson(res, r.stopped ? 200 : 400, {
          stopped: r.stopped,
          error: r.error,
          snapshot: buildSnapshot(found?.plan.id),
        });
      }

      if (method === "POST" && action === "review") {
        const body = await readJsonBody(req);
        const decision = body.decision as "approve" | "request_changes" | "skip";
        const notes = String(body.notes || "");
        const nextStatus = decision === "approve" ? "done" : decision === "skip" ? "skipped" : "pending";
        const resUpd = store.updateTask(
          typeof body.planId === "string" ? body.planId : undefined,
          taskId,
          {
            status: nextStatus,
            reviewNotes: notes,
            prompt: typeof body.updatedPrompt === "string" ? body.updatedPrompt : undefined,
          }
        );
        if (!resUpd) return sendJson(res, 404, { error: "任务不存在" });
        store.appendLog(resUpd.task, { level: "info", text: `[规划者验收: ${decision}] ${notes}` });
        store.save();
        return sendJson(res, 200, { task: resUpd.task, snapshot: buildSnapshot(resUpd.plan.id) });
      }

      if (method === "POST" && action === "merge-worktree") {
        const body = await readJsonBody(req);
        const found = store.findTask(taskId, typeof body.planId === "string" ? body.planId : undefined);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        if (runner.getRunningTaskIds().includes(taskId)) {
          return sendJson(res, 400, { error: "任务仍在运行中，请先等待完成或中止后再合并。" });
        }
        const cleanupAfterMerge = Boolean(body.cleanupAfterMerge);
        const result = mergeTaskWorktree(found.plan.workdir, found.task, { cleanupAfterMerge });
        if (result.ok) {
          found.task.worktreeMerged = true;
          if (cleanupAfterMerge) found.task.worktreePath = undefined;
          store.appendLog(found.task, { level: "info", text: `[Worktree 合并] ${result.message}` });
          store.save();
        } else {
          store.appendLog(found.task, { level: "error", text: `[Worktree 合并失败] ${result.message}` });
          store.save();
        }
        return sendJson(res, result.ok ? 200 : 400, {
          ...result,
          error: result.ok ? undefined : result.message,
          snapshot: buildSnapshot(found.plan.id),
        });
      }

      if (method === "POST" && action === "cleanup-worktree") {
        const body = await readJsonBody(req);
        const found = store.findTask(taskId, typeof body.planId === "string" ? body.planId : undefined);
        if (!found) return sendJson(res, 404, { error: "任务不存在" });
        if (runner.getRunningTaskIds().includes(taskId)) {
          return sendJson(res, 400, { error: "请先中止运行中的任务再清理 Worktree。" });
        }
        const deleteBranch = Boolean(body.deleteBranch);
        const result = cleanupTaskWorktree(found.plan.workdir, found.task, deleteBranch);
        if (result.ok) {
          found.task.worktreePath = undefined;
          if (deleteBranch) found.task.worktreeBranch = undefined;
          store.appendLog(found.task, { level: "info", text: `[Worktree 清理] ${result.message}` });
          store.save();
        }
        return sendJson(res, result.ok ? 200 : 400, {
          ...result,
          error: result.ok ? undefined : result.message,
          snapshot: buildSnapshot(found.plan.id),
        });
      }
    }

    // Serve static Web Workbench frontend
    if (method === "GET" && !pathname.startsWith("/api/")) {
      if (serveStatic(reqUrl, res)) return;
    }

    sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
  } catch (err) {
    console.error("[ai-workbench] Request error:", err);
    sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

httpServer.listen(port, HOST, () => {
  console.log(`[ai-workbench] Daemon listening on ${workbenchUrl} (data: ${dataDir})`);
});

// Graceful shutdown
function shutdown() {
  for (const id of runner.getRunningTaskIds()) {
    runner.stopTask(id);
  }
  httpServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
