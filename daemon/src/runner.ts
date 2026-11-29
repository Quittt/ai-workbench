import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type {
  ExecutorBinaryInfo,
  ExecutorsInfo,
  ExecutorType,
  LogEntry,
  Plan,
  RunningTaskRef,
  TaskItem,
} from "./types.js";
import type { WorkbenchStore } from "./store.js";
import { ensureTaskWorktree } from "./worktree.js";

interface RunningJob {
  taskId: string;
  planId: string;
  executor: ExecutorType;
  child: ChildProcess;
  promise: Promise<void>;
  stoppedByUser: boolean;
}

export class ExecutorRunner extends EventEmitter {
  private cachedCodex: ExecutorBinaryInfo | null = null;
  private cachedClaude: ExecutorBinaryInfo | null = null;
  private runningJobs = new Map<string, RunningJob>();

  constructor(private readonly store: WorkbenchStore) {
    super();
  }

  private emitLog(planId: string, task: TaskItem, entry: Omit<LogEntry, "ts">): void {
    const full = this.store.appendLog(task, entry);
    this.emit("task_log", { planId, taskId: task.id, entry: full });
  }

  public discoverExecutors(forceRefresh = false): ExecutorsInfo {
    return {
      codex: this.discoverCodex(forceRefresh),
      claude: this.discoverClaude(forceRefresh),
    };
  }

  public discoverCodex(forceRefresh = false): ExecutorBinaryInfo {
    if (this.cachedCodex && !forceRefresh) return this.cachedCodex;

    const envBin = process.env.CODEX_BIN?.trim();
    if (envBin && fs.existsSync(envBin)) {
      this.cachedCodex = this.probeBinary(envBin, "env");
      return this.cachedCodex;
    }

    const pathHit = this.findInPath("codex");
    if (pathHit) {
      this.cachedCodex = this.probeBinary(pathHit, "path");
      return this.cachedCodex;
    }

    if (process.platform === "win32") {
      try {
        const installDir = execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-AppxPackage OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation",
          ],
          {
            encoding: "utf8",
            timeout: 8000,
            windowsHide: true,
            stdio: ["ignore", "pipe", "ignore"],
          }
        ).trim();
        if (installDir) {
          const candidate = path.join(installDir, "app", "resources", "codex.exe");
          if (fs.existsSync(candidate)) {
            this.cachedCodex = this.probeBinary(candidate, "windowsapps");
            return this.cachedCodex;
          }
        }
      } catch (err) {
        console.error("[ai-workbench] Appx lookup failed:", err);
      }
    }

    this.cachedCodex = {
      available: false,
      path: null,
      version: null,
      source: "none",
      error: "未在本机找到 codex 可执行文件（检查了 CODEX_BIN、PATH 和 WindowsApps/OpenAI.Codex）。",
    };
    return this.cachedCodex;
  }

  public discoverClaude(forceRefresh = false): ExecutorBinaryInfo {
    if (this.cachedClaude && !forceRefresh) return this.cachedClaude;

    const envBin = process.env.CLAUDE_BIN?.trim();
    if (envBin && fs.existsSync(envBin)) {
      this.cachedClaude = this.probeBinary(envBin, "env");
      return this.cachedClaude;
    }

    const pathHit = this.findInPath("claude");
    if (pathHit) {
      this.cachedClaude = this.probeBinary(pathHit, "path");
      return this.cachedClaude;
    }

    if (process.platform === "win32") {
      const userProfile = process.env.USERPROFILE || "";
      const localAppData = process.env.LOCALAPPDATA || "";
      const appData = process.env.APPDATA || "";
      const staticCandidates = [
        path.join(userProfile, ".local", "bin", "claude.exe"),
        path.join(localAppData, "Programs", "claude", "claude.exe"),
        path.join(appData, "npm", "claude.cmd"),
      ];
      for (const candidate of staticCandidates) {
        if (candidate && fs.existsSync(candidate)) {
          this.cachedClaude = this.probeBinary(candidate, "local");
          return this.cachedClaude;
        }
      }

      const wingetRoot = path.join(localAppData, "Microsoft", "WinGet", "Packages");
      try {
        if (fs.existsSync(wingetRoot)) {
          const dirs = fs.readdirSync(wingetRoot).filter((d) => d.startsWith("Anthropic.ClaudeCode"));
          for (const d of dirs) {
            const candidate = path.join(wingetRoot, d, "claude.exe");
            if (fs.existsSync(candidate)) {
              this.cachedClaude = this.probeBinary(candidate, "winget");
              return this.cachedClaude;
            }
          }
        }
      } catch {
        // ignore
      }
    }

    this.cachedClaude = {
      available: false,
      path: null,
      version: null,
      source: "none",
      error: "未在本机找到 claude 可执行文件（检查了 CLAUDE_BIN、PATH、WinGet 与常用目录）。",
    };
    return this.cachedClaude;
  }

  private findInPath(binName: string): string | null {
    try {
      const cmd = process.platform === "win32" ? "where.exe" : "which";
      const out = execFileSync(cmd, [binName], {
        encoding: "utf8",
        timeout: 4000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const lines = out
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const exeHit = lines.find((l) => l.toLowerCase().endsWith(".exe") && fs.existsSync(l));
      if (exeHit) return exeHit;
      return lines.find((l) => fs.existsSync(l)) ?? null;
    } catch {
      return null;
    }
  }

  private probeBinary(binPath: string, source: ExecutorBinaryInfo["source"]): ExecutorBinaryInfo {
    try {
      const isCmdShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath);
      const version = isCmdShim
        ? execFileSync("cmd.exe", ["/c", binPath, "--version"], {
            encoding: "utf8",
            timeout: 8000,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          }).trim()
        : execFileSync(binPath, ["--version"], {
            encoding: "utf8",
            timeout: 8000,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          }).trim();
      return { available: true, path: binPath, version: version || "unknown", source };
    } catch (err) {
      return {
        available: false,
        path: binPath,
        version: null,
        source,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public getRunningTaskIds(planId?: string): string[] {
    if (!planId) return Array.from(this.runningJobs.keys());
    const ids: string[] = [];
    for (const job of this.runningJobs.values()) {
      if (job.planId === planId) ids.push(job.taskId);
    }
    return ids;
  }

  public getGlobalActiveTasks(): RunningTaskRef[] {
    const data = this.store.getData();
    const projectMap = new Map(data.projects.map((p) => [p.id, p]));
    const refs: RunningTaskRef[] = [];
    for (const plan of data.plans) {
      const proj = projectMap.get(plan.projectId);
      for (const task of plan.tasks) {
        if (task.status === "running" || task.status === "awaiting_review" || task.status === "failed") {
          refs.push({
            planId: plan.id,
            planTitle: plan.title,
            projectId: plan.projectId,
            projectName: proj?.name ?? path.basename(plan.workdir),
            task: { ...task, logs: task.logs.slice(-150) },
          });
        }
      }
    }
    // Sort running first, then awaiting_review, then failed, newest first
    const rank = { running: 0, awaiting_review: 1, failed: 2, pending: 3, done: 4, skipped: 5 };
    refs.sort((a, b) => {
      const rDiff = (rank[a.task.status] ?? 9) - (rank[b.task.status] ?? 9);
      if (rDiff !== 0) return rDiff;
      const tA = Date.parse(a.task.startedAt || a.task.finishedAt || "0");
      const tB = Date.parse(b.task.startedAt || b.task.finishedAt || "0");
      return tB - tA;
    });
    return refs.slice(0, 24);
  }

  public startTask(
    plan: Plan,
    task: TaskItem,
    options?: {
      executor?: ExecutorType;
      resumeSession?: boolean;
      followUpPrompt?: string;
      allowParallel?: boolean;
      useWorktree?: boolean;
    }
  ): { started: boolean; error?: string } {
    if (this.runningJobs.has(task.id)) {
      return { started: false, error: `任务「${task.title}」已在运行中。` };
    }

    const runningInPlan = this.getRunningTaskIds(plan.id);
    const isParallel = Boolean(options?.allowParallel || plan.concurrencyMode === "parallel");
    const limit = isParallel ? Math.min(Math.max(plan.maxConcurrency || 3, 1), 6) : 1;

    if (runningInPlan.length >= limit) {
      if (!isParallel) {
        const busyTask = plan.tasks.find((t) => t.id === runningInPlan[0]);
        return {
          started: false,
          error: `当前计划处于串行模式，已有任务在运行（${busyTask?.title ?? runningInPlan[0]}）。可在工作台切换为「并行多实例」模式。`,
        };
      }
      return {
        started: false,
        error: `当前计划已有 ${runningInPlan.length}/${limit} 个并发实例在运行，请等待空闲槽位或调高并发上限。`,
      };
    }

    const executor: ExecutorType = options?.executor ?? task.executor ?? plan.defaultExecutor ?? "codex";
    if (task.executor !== executor) {
      task.executor = executor;
    }

    const binInfo = executor === "claude" ? this.discoverClaude() : this.discoverCodex();
    if (!binInfo.available || !binInfo.path) {
      return {
        started: false,
        error: binInfo.error ?? `未找到本机 ${executor === "claude" ? "Claude Code" : "Codex"} CLI。`,
      };
    }

    const baseWorkdir = task.cwd || plan.workdir || process.cwd();
    if (!fs.existsSync(baseWorkdir)) {
      return { started: false, error: `工作目录不存在：${baseWorkdir}` };
    }

    const wantWorktree = options?.useWorktree ?? plan.useWorktree;
    let workdir = baseWorkdir;
    let worktreeNote: string | null = null;

    if (wantWorktree) {
      const wt = ensureTaskWorktree(baseWorkdir, this.store.dataDir, plan.id, task);
      if (wt.ok) {
        workdir = wt.worktreePath;
        task.worktreePath = wt.worktreePath;
        task.worktreeBranch = wt.branch;
        task.worktreeMerged = false;
        worktreeNote = wt.reused
          ? `复用隔离 Git Worktree: ${wt.branch} (${wt.worktreePath})`
          : `已创建隔离 Git Worktree: ${wt.branch} (${wt.worktreePath})`;
      } else {
        worktreeNote = wt.reason;
      }
    }
    task.effectiveCwd = workdir;

    const canResume = Boolean(
      options?.resumeSession &&
        task.sessionId &&
        (!task.sessionExecutor || task.sessionExecutor === executor)
    );
    const promptToSend = (options?.followUpPrompt?.trim() || task.prompt).trim();
    if (!promptToSend) {
      return { started: false, error: "任务指令（prompt）不能为空。" };
    }

    const args =
      executor === "claude"
        ? this.buildClaudeArgs(task, canResume)
        : this.buildCodexArgs(task, workdir, canResume);

    const startTime = Date.now();
    task.status = "running";
    task.runCount += 1;
    task.startedAt = new Date(startTime).toISOString();
    task.finishedAt = undefined;
    task.durationMs = undefined;
    task.exitCode = undefined;
    task.errorMessage = undefined;
    task.commandsRun = [];
    task.changedFiles = [];
    if (!canResume) {
      task.logs = [];
      task.lastMessage = undefined;
      task.sessionId = undefined;
      task.sessionExecutor = executor;
    } else {
      this.emitLog(plan.id, task, {
        level: "info",
        text: `--- 续跑 ${executor === "claude" ? "Claude Code" : "Codex"} 会话 ${task.sessionId} ---`,
      });
    }

    if (worktreeNote) {
      this.emitLog(plan.id, task, { level: "info", text: worktreeNote });
    }

    const execLabel = executor === "claude" ? "Claude Code" : "Codex";
    this.emitLog(plan.id, task, {
      level: "info",
      text: `启动 ${execLabel} (${canResume ? "resume" : "run"}, sandbox=${task.sandbox}, cwd=${workdir})`,
    });

    if (plan.status === "pending_confirmation" || plan.status === "approved" || plan.status === "paused") {
      plan.status = "in_progress";
    }
    plan.updatedAt = new Date().toISOString();
    this.store.save();

    const childEnv: NodeJS.ProcessEnv = { ...process.env };
    if (executor === "claude") {
      delete childEnv.CLAUDECODE;
    }

    const isCmdShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(binInfo.path);
    const spawnCmd = isCmdShim ? "cmd.exe" : binInfo.path;
    const spawnArgs = isCmdShim ? ["/c", binInfo.path, ...args] : args;

    const child = spawn(spawnCmd, spawnArgs, {
      cwd: workdir,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: childEnv,
    });

    let resolveDone!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const job: RunningJob = {
      taskId: task.id,
      planId: plan.id,
      executor,
      child,
      promise,
      stoppedByUser: false,
    };
    this.runningJobs.set(task.id, job);

    try {
      child.stdin.write(promptToSend, "utf8");
      child.stdin.end();
    } catch (err) {
      this.emitLog(plan.id, task, {
        level: "error",
        text: `写入 stdin 失败: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    let stdoutBuf = "";
    let stderrBuf = "";
    let lastSave = Date.now();

    const maybeSave = (force = false) => {
      const now = Date.now();
      if (force || now - lastSave >= 900) {
        lastSave = now;
        plan.updatedAt = new Date().toISOString();
        this.store.save(force);
      }
    };

    const handleLine = (line: string) => {
      if (executor === "claude") {
        this.handleClaudeJsonLine(plan.id, task, line);
      } else {
        this.handleCodexJsonLine(plan.id, task, line);
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        handleLine(line);
      }
      maybeSave();
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        this.emitLog(plan.id, task, { level: "stderr", text: line });
      }
      maybeSave();
    });

    child.on("error", (err) => {
      this.runningJobs.delete(task.id);
      task.status = "failed";
      task.errorMessage = `启动 ${execLabel} 失败: ${err.message}`;
      task.finishedAt = new Date().toISOString();
      task.durationMs = Date.now() - startTime;
      this.emitLog(plan.id, task, { level: "error", text: task.errorMessage });
      this.store.recomputePlanStatus(plan);
      maybeSave(true);
      this.emit("task_finished", {
        planId: plan.id,
        taskId: task.id,
        title: task.title,
        executor,
        status: task.status,
        durationMs: task.durationMs,
        errorMessage: task.errorMessage,
      });
      resolveDone();
    });

    child.on("close", (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf.trim());
      if (stderrBuf.trim()) {
        this.emitLog(plan.id, task, { level: "stderr", text: stderrBuf.trim() });
      }

      this.runningJobs.delete(task.id);
      task.exitCode = code;
      task.finishedAt = new Date().toISOString();
      task.durationMs = Date.now() - startTime;

      const gitSummary = this.collectGitSummary(workdir);
      if (gitSummary) {
        task.gitStatusSummary = gitSummary.statusText;
        for (const f of gitSummary.files) {
          if (!task.changedFiles.includes(f)) {
            task.changedFiles.push(f);
          }
        }
      }

      if (job.stoppedByUser) {
        task.status = "failed";
        task.errorMessage = "已手动中止执行。";
        this.emitLog(plan.id, task, { level: "error", text: task.errorMessage });
      } else if (code === 0 && !task.errorMessage) {
        task.status = "awaiting_review";
        this.emitLog(plan.id, task, {
          level: "info",
          text: `${execLabel} 执行完成（耗时 ${(task.durationMs / 1000).toFixed(1)}s），等待验收。`,
        });
      } else {
        task.status = "failed";
        if (!task.errorMessage) {
          task.errorMessage = `${execLabel} 异常退出（exit code ${code ?? "null"}）。`;
        }
        this.emitLog(plan.id, task, { level: "error", text: task.errorMessage });
      }

      this.store.recomputePlanStatus(plan);
      maybeSave(true);
      this.emit("task_finished", {
        planId: plan.id,
        taskId: task.id,
        title: task.title,
        executor,
        status: task.status,
        durationMs: task.durationMs,
        errorMessage: task.errorMessage,
      });
      resolveDone();
    });

    return { started: true };
  }

  private buildCodexArgs(task: TaskItem, workdir: string, canResume: boolean): string[] {
    const args: string[] = [];
    if (canResume && task.sessionId) {
      args.push("exec", "resume", "--json", "--skip-git-repo-check");
      if (task.model) args.push("-m", task.model);
      if (task.reasoningEffort) args.push("-c", `model_reasoning_effort="${task.reasoningEffort}"`);
      if (task.sandbox) args.push("-c", `sandbox_mode="${task.sandbox}"`);
      args.push(task.sessionId, "-");
    } else {
      args.push("exec", "--json", "--skip-git-repo-check", "-s", task.sandbox, "-C", workdir);
      if (task.model) args.push("-m", task.model);
      if (task.reasoningEffort) args.push("-c", `model_reasoning_effort="${task.reasoningEffort}"`);
      args.push("-");
    }
    return args;
  }

  private buildClaudeArgs(task: TaskItem, canResume: boolean): string[] {
    const args: string[] = ["-p", "--verbose", "--output-format", "stream-json"];
    if (canResume && task.sessionId) args.push("--resume", task.sessionId);
    if (task.model) args.push("--model", task.model);
    if (task.reasoningEffort) args.push("--effort", task.reasoningEffort);
    if (task.sandbox === "read-only") {
      args.push("--permission-mode", "plan", "--permission-prompts", "none");
    } else if (task.sandbox === "danger-full-access") {
      args.push("--permission-mode", "bypassPermissions");
    } else {
      args.push(
        "--permission-mode",
        "acceptEdits",
        "--permission-prompts",
        "none",
        "--allowedTools",
        "Read,Edit,Write,MultiEdit,NotebookEdit,Glob,Grep,Bash,PowerShell"
      );
    }
    return args;
  }

  public async waitForTask(taskId: string, waitSeconds: number): Promise<{ finished: boolean }> {
    const job = this.runningJobs.get(taskId);
    if (!job) return { finished: true };
    if (waitSeconds <= 0) return { finished: false };

    const clampedMs = Math.min(Math.max(waitSeconds, 1), 55) * 1000;
    let timer: NodeJS.Timeout | undefined;
    const finished = await Promise.race([
      job.promise.then(() => true),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), clampedMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    return { finished };
  }

  public async waitForTasks(
    taskIds: string[],
    waitSeconds: number,
    mode: "all" | "any" = "all"
  ): Promise<{ finishedIds: string[]; stillRunningIds: string[] }> {
    const activeJobs = taskIds
      .map((id) => this.runningJobs.get(id))
      .filter((j): j is RunningJob => Boolean(j));

    if (activeJobs.length > 0 && waitSeconds > 0) {
      const clampedMs = Math.min(Math.max(waitSeconds, 1), 55) * 1000;
      let timer: NodeJS.Timeout | undefined;
      const waiter =
        mode === "any"
          ? Promise.race(activeJobs.map((j) => j.promise))
          : Promise.all(activeJobs.map((j) => j.promise)).then(() => undefined);
      await Promise.race([
        waiter,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, clampedMs);
        }),
      ]);
      if (timer) clearTimeout(timer);
    }

    const stillRunningIds = taskIds.filter((id) => this.runningJobs.has(id));
    const finishedIds = taskIds.filter((id) => !this.runningJobs.has(id));
    return { finishedIds, stillRunningIds };
  }

  public stopAllInPlan(planId: string): string[] {
    const ids = this.getRunningTaskIds(planId);
    for (const id of ids) this.stopTask(id);
    return ids;
  }

  public stopTask(taskId: string): { stopped: boolean; error?: string } {
    const job = this.runningJobs.get(taskId);
    if (!job) return { stopped: false, error: "该任务当前未在运行。" };
    job.stoppedByUser = true;
    const pid = job.child.pid;
    try {
      if (process.platform === "win32" && pid) {
        execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
          timeout: 5000,
        });
      } else {
        job.child.kill("SIGTERM");
      }
      return { stopped: true };
    } catch {
      try {
        job.child.kill("SIGKILL");
      } catch {
        // ignore
      }
      return { stopped: true };
    }
  }

  private handleCodexJsonLine(planId: string, task: TaskItem, line: string): void {
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(line) as Record<string, unknown>;
    } catch {
      this.emitLog(planId, task, { level: "event", text: line });
      return;
    }

    const type = typeof evt.type === "string" ? evt.type : "";
    if (type === "thread.started" && typeof evt.thread_id === "string") {
      task.sessionId = evt.thread_id;
      task.sessionExecutor = "codex";
      this.emitLog(planId, task, { level: "info", text: `Session ID: ${evt.thread_id}` });
      return;
    }
    if (type === "turn.started") {
      this.emitLog(planId, task, { level: "event", text: "Codex 开始思考与执行..." });
      return;
    }
    if (type === "turn.completed" && evt.usage && typeof evt.usage === "object") {
      const u = evt.usage as Record<string, unknown>;
      task.usage = {
        inputTokens: Number(u.input_tokens ?? 0),
        cachedInputTokens: Number(u.cached_input_tokens ?? 0),
        outputTokens: Number(u.output_tokens ?? 0),
        reasoningOutputTokens: Number(u.reasoning_output_tokens ?? 0),
      };
      this.emitLog(planId, task, {
        level: "info",
        text: `Token 用量: input=${task.usage.inputTokens}, cached=${task.usage.cachedInputTokens}, output=${task.usage.outputTokens}`,
      });
      return;
    }
    if (type === "turn.failed" || type === "error") {
      const errMsg =
        typeof evt.message === "string"
          ? evt.message
          : typeof (evt.error as Record<string, unknown> | undefined)?.message === "string"
            ? String((evt.error as Record<string, unknown>).message)
            : JSON.stringify(evt);
      task.errorMessage = errMsg;
      this.emitLog(planId, task, { level: "error", text: `错误: ${errMsg}` });
      return;
    }
    if (type === "item.started" || type === "item.updated" || type === "item.completed") {
      const item = evt.item as Record<string, unknown> | undefined;
      if (!item || typeof item !== "object") return;
      const itemType = typeof item.type === "string" ? item.type : "";
      if (itemType === "agent_message" && typeof item.text === "string") {
        task.lastMessage = item.text;
        if (type === "item.completed") this.emitLog(planId, task, { level: "assistant", text: item.text });
        return;
      }
      if (itemType === "reasoning" && typeof item.text === "string" && type === "item.completed") {
        this.emitLog(planId, task, { level: "event", text: `[思考] ${item.text}` });
        return;
      }
      if (itemType === "command_execution") {
        const cmd = typeof item.command === "string" ? item.command : "";
        if (type === "item.started" && cmd) {
          this.emitLog(planId, task, { level: "command", text: `$ ${cmd}` });
        } else if (type === "item.completed") {
          const exitCode = item.exit_code;
          if (cmd && !task.commandsRun.includes(cmd)) task.commandsRun.push(cmd);
          const out = typeof item.aggregated_output === "string" ? item.aggregated_output.trim() : "";
          const snippet = out.length > 400 ? `${out.slice(0, 400)}...(截断)` : out;
          this.emitLog(planId, task, {
            level: "command",
            text: `命令结束 (exit=${exitCode ?? "?"}): ${cmd}${snippet ? `\n${snippet}` : ""}`,
          });
        }
        return;
      }
      if (itemType === "file_change") {
        const changes = Array.isArray(item.changes) ? item.changes : [];
        for (const c of changes) {
          if (c && typeof c === "object") {
            const p = typeof (c as Record<string, unknown>).path === "string" ? String((c as Record<string, unknown>).path) : "";
            const kind = typeof (c as Record<string, unknown>).kind === "string" ? String((c as Record<string, unknown>).kind) : "edit";
            if (p && !task.changedFiles.includes(p)) task.changedFiles.push(p);
            if (type === "item.completed" && p) this.emitLog(planId, task, { level: "file", text: `[${kind}] ${p}` });
          }
        }
        return;
      }
    }
  }

  private handleClaudeJsonLine(planId: string, task: TaskItem, line: string): void {
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(line) as Record<string, unknown>;
    } catch {
      this.emitLog(planId, task, { level: "event", text: line });
      return;
    }

    const type = typeof evt.type === "string" ? evt.type : "";
    if (typeof evt.session_id === "string" && evt.session_id) {
      task.sessionId = evt.session_id;
      task.sessionExecutor = "claude";
    }

    if (type === "system" && evt.subtype === "init") {
      const model = typeof evt.model === "string" ? evt.model : "";
      const sid = typeof evt.session_id === "string" ? evt.session_id : "";
      this.emitLog(planId, task, {
        level: "info",
        text: `Claude Code 会话就绪${model ? ` (model=${model})` : ""}${sid ? ` | Session ID: ${sid}` : ""}`,
      });
      return;
    }

    if (type === "system" && evt.subtype === "thinking_tokens") {
      const est = Number(evt.estimated_tokens ?? 0);
      const delta = Number(evt.estimated_tokens_delta ?? 0);
      if (est > 0 && (est <= delta || Math.floor(est / 150) > Math.floor((est - delta) / 150))) {
        this.emitLog(planId, task, {
          level: "event",
          text: `[思考中] 已生成约 ${est} thinking tokens...`,
        });
      }
      return;
    }

    if (type === "assistant") {
      const msg = evt.message as Record<string, unknown> | undefined;
      const content = Array.isArray(msg?.content) ? msg.content : [];
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        const bType = typeof b.type === "string" ? b.type : "";
        if (bType === "text" && typeof b.text === "string" && b.text.trim()) {
          task.lastMessage = b.text;
          this.emitLog(planId, task, { level: "assistant", text: b.text });
        } else if (bType === "thinking" && typeof b.thinking === "string" && b.thinking.trim()) {
          const t = b.thinking.trim();
          this.emitLog(planId, task, {
            level: "event",
            text: `[思考] ${t.length > 400 ? `${t.slice(0, 400)}...` : t}`,
          });
        } else if (bType === "tool_use") {
          const toolName = typeof b.name === "string" ? b.name : "tool";
          const input = (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>;
          if (toolName === "Bash" || toolName === "PowerShell") {
            const cmd = typeof input.command === "string" ? input.command : JSON.stringify(input);
            if (cmd && !task.commandsRun.includes(cmd)) task.commandsRun.push(cmd);
            this.emitLog(planId, task, { level: "command", text: `$ ${cmd}` });
          } else if (["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(toolName)) {
            const fp =
              typeof input.file_path === "string"
                ? input.file_path
                : typeof input.notebook_path === "string"
                  ? input.notebook_path
                  : "";
            if (fp && !task.changedFiles.includes(fp)) task.changedFiles.push(fp);
            this.emitLog(planId, task, {
              level: "file",
              text: `[${toolName.toLowerCase()}] ${fp || JSON.stringify(input).slice(0, 200)}`,
            });
          } else {
            this.emitLog(planId, task, {
              level: "event",
              text: `[tool:${toolName}] ${JSON.stringify(input).slice(0, 220)}`,
            });
          }
        }
      }
      return;
    }

    if (type === "user") {
      const msg = evt.message as Record<string, unknown> | undefined;
      const content = Array.isArray(msg?.content) ? msg.content : [];
      for (const block of content) {
        if (!block || typeof block !== "object") continue;
        const b = block as Record<string, unknown>;
        if (b.type === "tool_result") {
          const isErr = Boolean(b.is_error);
          const text =
            typeof b.content === "string"
              ? b.content
              : Array.isArray(b.content)
                ? b.content
                    .map((c) => (typeof (c as Record<string, unknown>)?.text === "string" ? (c as Record<string, unknown>).text : ""))
                    .filter(Boolean)
                    .join("\n")
                : "";
          if (text.trim()) {
            const trimmed = text.trim();
            const snippet = trimmed.length > 350 ? `${trimmed.slice(0, 350)}...(截断)` : trimmed;
            this.emitLog(planId, task, {
              level: isErr ? "error" : "event",
              text: `${isErr ? "[工具错误]" : "[工具结果]"} ${snippet}`,
            });
          }
        }
      }
      return;
    }

    if (type === "result") {
      if (typeof evt.result === "string" && evt.result.trim()) {
        task.lastMessage = evt.result;
      }
      if (evt.usage && typeof evt.usage === "object") {
        const u = evt.usage as Record<string, unknown>;
        const details = (u.output_tokens_details && typeof u.output_tokens_details === "object"
          ? u.output_tokens_details
          : {}) as Record<string, unknown>;
        const costUsd = typeof evt.total_cost_usd === "number" ? evt.total_cost_usd : undefined;
        task.usage = {
          inputTokens: Number(u.input_tokens ?? 0),
          cachedInputTokens: Number(u.cache_read_input_tokens ?? 0),
          outputTokens: Number(u.output_tokens ?? 0),
          reasoningOutputTokens: Number(details.thinking_tokens ?? 0),
          costUsd,
        };
        const costPart = costUsd !== undefined ? `, cost=$${costUsd.toFixed(4)}` : "";
        this.emitLog(planId, task, {
          level: "info",
          text: `Token 用量: input=${task.usage.inputTokens}, cached=${task.usage.cachedInputTokens}, output=${task.usage.outputTokens}${costPart}`,
        });
      }
      if (evt.is_error) {
        const msg =
          typeof evt.result === "string" && evt.result.trim()
            ? evt.result.trim()
            : `Claude Code 执行返回错误 (${String(evt.subtype ?? "error")})`;
        task.errorMessage = msg;
        this.emitLog(planId, task, { level: "error", text: msg });
      }
    }
  }

  private collectGitSummary(workdir: string): { statusText: string; files: string[] } | null {
    try {
      const status = execFileSync("git", ["status", "--short"], {
        cwd: workdir,
        encoding: "utf8",
        timeout: 4000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      const diffStat = execFileSync("git", ["diff", "--stat"], {
        cwd: workdir,
        encoding: "utf8",
        timeout: 4000,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();

      const files: string[] = [];
      for (const line of status.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const filePart = trimmed.replace(/^[A-Z?]{1,2}\s+/, "").trim();
        if (filePart) files.push(filePart);
      }

      const combined = [status, diffStat].filter(Boolean).join("\n---\n");
      return { statusText: combined, files };
    } catch {
      return null;
    }
  }
}
