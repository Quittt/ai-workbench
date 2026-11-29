import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  AggregatedStats,
  ConcurrencyMode,
  ExecutionMode,
  ExecutorType,
  ExecutorUsageTotals,
  LogEntry,
  Plan,
  PlanStatus,
  PlanSummary,
  Project,
  ProjectSummary,
  SandboxMode,
  StoreData,
  TaskItem,
  TaskStatus,
} from "./types.js";
import { getGitBranch, getGitRepoRoot } from "./worktree.js";

const MAX_LOGS_PER_TASK = 600;

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

function normalizePathKey(p: string): string {
  return path.resolve(p).toLowerCase().replace(/[\\/]+$/, "");
}

function emptyUsageTotals(): ExecutorUsageTotals {
  return {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    durationMs: 0,
    taskCount: 0,
  };
}

function addTaskUsage(target: ExecutorUsageTotals, task: TaskItem): void {
  target.taskCount += 1;
  target.durationMs += task.durationMs ?? 0;
  if (task.usage) {
    target.inputTokens += task.usage.inputTokens ?? 0;
    target.cachedInputTokens += task.usage.cachedInputTokens ?? 0;
    target.outputTokens += task.usage.outputTokens ?? 0;
    target.costUsd += task.usage.costUsd ?? 0;
  }
}

export class WorkbenchStore {
  public readonly dataDir: string;
  private readonly filePath: string;
  private data: StoreData;
  private onChange?: () => void;

  constructor(dataDir: string, onChange?: () => void) {
    this.dataDir = dataDir;
    this.onChange = onChange;
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, "state.json");
    this.data = this.load();
    this.recoverStaleRuns();
  }

  public setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  private load(): StoreData {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<StoreData> & { version?: number };
        if (parsed && Array.isArray(parsed.plans)) {
          const projects: Project[] = Array.isArray(parsed.projects) ? parsed.projects : [];
          const projByPath = new Map<string, Project>();
          for (const proj of projects) {
            projByPath.set(normalizePathKey(proj.path), proj);
          }

          for (const plan of parsed.plans) {
            if (!plan.defaultExecutor) plan.defaultExecutor = "codex";
            if (!plan.concurrencyMode) plan.concurrencyMode = "serial";
            if (!plan.maxConcurrency || plan.maxConcurrency < 1) plan.maxConcurrency = 3;
            if (typeof plan.useWorktree !== "boolean") plan.useWorktree = false;

            // Ensure every plan belongs to a Project (auto-migrate v1 state.json)
            if (!plan.projectId || !projects.some((p) => p.id === plan.projectId)) {
              const key = normalizePathKey(plan.workdir || process.cwd());
              let proj = projByPath.get(key);
              if (!proj) {
                const resolved = path.resolve(plan.workdir || process.cwd());
                const isGit = Boolean(getGitRepoRoot(resolved));
                proj = {
                  id: makeId("proj"),
                  name: path.basename(resolved) || resolved,
                  path: resolved,
                  isGitRepo: isGit,
                  gitBranch: isGit ? getGitBranch(resolved) : undefined,
                  defaultExecutor: plan.defaultExecutor,
                  defaultSandbox: plan.defaultSandbox,
                  createdAt: plan.createdAt || new Date().toISOString(),
                  updatedAt: plan.updatedAt || new Date().toISOString(),
                };
                projects.push(proj);
                projByPath.set(key, proj);
              }
              plan.projectId = proj.id;
            }

            for (const task of plan.tasks ?? []) {
              if (!task.executor) task.executor = plan.defaultExecutor;
            }
          }

          const activePlanId = parsed.activePlanId ?? parsed.plans[0]?.id ?? null;
          const activePlan = parsed.plans.find((p) => p.id === activePlanId) ?? parsed.plans[0] ?? null;
          const activeProjectId = parsed.activeProjectId ?? activePlan?.projectId ?? projects[0]?.id ?? null;

          return {
            version: 2,
            activeProjectId,
            activePlanId,
            projects,
            plans: parsed.plans,
          };
        }
      }
    } catch (err) {
      console.error("[ai-workbench] Failed to load state.json:", err);
    }
    return {
      version: 2,
      activeProjectId: null,
      activePlanId: null,
      projects: [],
      plans: [],
    };
  }

  private recoverStaleRuns(): void {
    let dirty = false;
    for (const plan of this.data.plans) {
      for (const task of plan.tasks) {
        if (task.status === "running") {
          task.status = "failed";
          task.errorMessage = "后台守护服务重启，上一次执行已中断。可点击重试继续。";
          task.finishedAt = new Date().toISOString();
          dirty = true;
        }
      }
      if (dirty) {
        this.recomputePlanStatus(plan);
      }
    }
    if (dirty) this.save(false);
  }

  public save(notify = true): void {
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    try {
      fs.renameSync(tmp, this.filePath);
    } catch {
      fs.copyFileSync(tmp, this.filePath);
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
    }
    if (notify) {
      this.onChange?.();
    }
  }

  public getData(): StoreData {
    return this.data;
  }

  // =====================
  // Projects
  // =====================

  public ensureProjectForWorkdir(
    workdir: string,
    opts?: { name?: string; defaultExecutor?: ExecutorType; defaultSandbox?: SandboxMode }
  ): Project {
    const resolved = path.resolve(workdir);
    const key = normalizePathKey(resolved);
    const existing = this.data.projects.find((p) => normalizePathKey(p.path) === key);
    const isGit = Boolean(getGitRepoRoot(resolved));
    const branch = isGit ? getGitBranch(resolved) : undefined;
    const now = new Date().toISOString();

    if (existing) {
      existing.isGitRepo = isGit;
      existing.gitBranch = branch;
      existing.updatedAt = now;
      return existing;
    }

    const project: Project = {
      id: makeId("proj"),
      name: opts?.name?.trim() || path.basename(resolved) || resolved,
      path: resolved,
      isGitRepo: isGit,
      gitBranch: branch,
      defaultExecutor: opts?.defaultExecutor ?? "codex",
      defaultSandbox: opts?.defaultSandbox ?? "workspace-write",
      createdAt: now,
      updatedAt: now,
    };
    this.data.projects.unshift(project);
    this.data.activeProjectId = project.id;
    return project;
  }

  public createProject(input: {
    name?: string;
    path: string;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
  }): Project {
    const project = this.ensureProjectForWorkdir(input.path, input);
    if (input.name?.trim()) project.name = input.name.trim();
    if (input.defaultExecutor) project.defaultExecutor = input.defaultExecutor;
    if (input.defaultSandbox) project.defaultSandbox = input.defaultSandbox;
    this.data.activeProjectId = project.id;
    this.save();
    return project;
  }

  public deleteProject(projectId: string): boolean {
    const idx = this.data.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return false;
    this.data.projects.splice(idx, 1);
    this.data.plans = this.data.plans.filter((pl) => pl.projectId !== projectId);
    if (this.data.activeProjectId === projectId) {
      this.data.activeProjectId = this.data.projects[0]?.id ?? null;
    }
    if (!this.data.plans.some((pl) => pl.id === this.data.activePlanId)) {
      this.data.activePlanId = this.data.plans[0]?.id ?? null;
    }
    this.save();
    return true;
  }

  public setActiveProject(projectId: string | null): void {
    this.data.activeProjectId = projectId;
    if (projectId) {
      const currentPlan = this.getPlan(this.data.activePlanId);
      if (!currentPlan || currentPlan.projectId !== projectId) {
        const firstPlan = this.data.plans.find((p) => p.projectId === projectId);
        this.data.activePlanId = firstPlan?.id ?? null;
      }
    }
    this.save();
  }

  public getProjectsSummary(): ProjectSummary[] {
    return this.data.projects.map((proj) => {
      const projPlans = this.data.plans.filter((p) => p.projectId === proj.id);
      let runningCount = 0;
      let awaitingReviewCount = 0;
      for (const pl of projPlans) {
        for (const t of pl.tasks) {
          if (t.status === "running") runningCount += 1;
          else if (t.status === "awaiting_review") awaitingReviewCount += 1;
        }
      }
      // Refresh lightweight git branch info
      const isGit = fs.existsSync(proj.path) ? Boolean(getGitRepoRoot(proj.path)) : proj.isGitRepo;
      const branch = isGit ? getGitBranch(proj.path) : undefined;
      proj.isGitRepo = isGit;
      proj.gitBranch = branch;

      return {
        ...proj,
        planCount: projPlans.length,
        runningCount,
        awaitingReviewCount,
      };
    });
  }

  // =====================
  // Plans
  // =====================

  public getPlansSummary(projectId?: string | null): PlanSummary[] {
    const filtered = projectId
      ? this.data.plans.filter((p) => p.projectId === projectId)
      : this.data.plans;
    return filtered.map((p) => {
      const counts = {
        total: p.tasks.length,
        pending: 0,
        running: 0,
        awaiting_review: 0,
        done: 0,
        failed: 0,
        skipped: 0,
      };
      for (const t of p.tasks) {
        counts[t.status] += 1;
      }
      return {
        id: p.id,
        projectId: p.projectId,
        title: p.title,
        goal: p.goal,
        workdir: p.workdir,
        status: p.status,
        executionMode: p.executionMode,
        concurrencyMode: p.concurrencyMode ?? "serial",
        maxConcurrency: p.maxConcurrency ?? 3,
        useWorktree: Boolean(p.useWorktree),
        defaultExecutor: p.defaultExecutor ?? "codex",
        defaultSandbox: p.defaultSandbox,
        archived: p.archived,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        counts,
      };
    });
  }

  public getPlan(planId?: string | null): Plan | null {
    const targetId = planId || this.data.activePlanId;
    if (targetId) {
      const found = this.data.plans.find((p) => p.id === targetId);
      if (found) return found;
    }
    return this.data.plans[0] ?? null;
  }

  public setActivePlan(planId: string): Plan | null {
    const found = this.data.plans.find((p) => p.id === planId);
    if (!found) return null;
    this.data.activePlanId = found.id;
    this.data.activeProjectId = found.projectId;
    this.save();
    return found;
  }

  public deletePlan(planId: string): boolean {
    const idx = this.data.plans.findIndex((p) => p.id === planId);
    if (idx === -1) return false;
    this.data.plans.splice(idx, 1);
    if (this.data.activePlanId === planId) {
      const sameProj = this.data.plans.find((p) => p.projectId === this.data.activeProjectId);
      this.data.activePlanId = sameProj?.id ?? this.data.plans[0]?.id ?? null;
    }
    this.save();
    return true;
  }

  public createPlan(input: {
    projectId?: string;
    title: string;
    goal: string;
    workdir: string;
    executionMode?: ExecutionMode;
    concurrencyMode?: ConcurrencyMode;
    maxConcurrency?: number;
    useWorktree?: boolean;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
    defaultModel?: string;
    defaultReasoningEffort?: string;
    tasks?: Array<{
      title: string;
      description?: string;
      prompt: string;
      acceptanceCriteria?: string;
      dependsOnIndices?: number[];
      executor?: ExecutorType;
      sandbox?: SandboxMode;
      model?: string;
      reasoningEffort?: string;
      cwd?: string;
    }>;
  }): Plan {
    const now = new Date().toISOString();
    const defaultExecutor: ExecutorType = input.defaultExecutor ?? "codex";
    const defaultSandbox: SandboxMode = input.defaultSandbox ?? "workspace-write";
    const executionMode: ExecutionMode = input.executionMode ?? "confirm_then_auto";
    const concurrencyMode: ConcurrencyMode = input.concurrencyMode ?? "serial";
    const maxConcurrency = Math.min(Math.max(Math.round(input.maxConcurrency ?? 3), 1), 6);
    const useWorktree = Boolean(input.useWorktree ?? false);

    let project = input.projectId
      ? this.data.projects.find((p) => p.id === input.projectId)
      : undefined;
    if (!project) {
      project = this.ensureProjectForWorkdir(input.workdir, {
        defaultExecutor,
        defaultSandbox,
      });
    }

    const initialTasks = input.tasks ?? [];
    const generatedIds = initialTasks.map(() => makeId("task"));

    const tasks: TaskItem[] = initialTasks.map((t, index) => {
      const dependsOn = (t.dependsOnIndices ?? [])
        .filter((i) => Number.isInteger(i) && i >= 0 && i < generatedIds.length && i !== index)
        .map((i) => generatedIds[i]);
      return {
        id: generatedIds[index],
        order: index + 1,
        title: t.title,
        description: t.description ?? "",
        prompt: t.prompt,
        acceptanceCriteria: t.acceptanceCriteria ?? "",
        dependsOn,
        executor: t.executor ?? defaultExecutor,
        sandbox: t.sandbox ?? defaultSandbox,
        model: t.model ?? input.defaultModel,
        reasoningEffort: t.reasoningEffort ?? input.defaultReasoningEffort,
        cwd: t.cwd,
        status: "pending",
        runCount: 0,
        commandsRun: [],
        changedFiles: [],
        logs: [],
      };
    });

    const plan: Plan = {
      id: makeId("plan"),
      projectId: project.id,
      title: input.title,
      goal: input.goal,
      workdir: path.resolve(input.workdir || project.path),
      status: executionMode === "auto" ? "approved" : "pending_confirmation",
      executionMode,
      concurrencyMode,
      maxConcurrency,
      useWorktree,
      defaultExecutor,
      defaultSandbox,
      defaultModel: input.defaultModel,
      defaultReasoningEffort: input.defaultReasoningEffort,
      createdAt: now,
      updatedAt: now,
      tasks,
    };

    this.data.plans.unshift(plan);
    this.data.activeProjectId = project.id;
    this.data.activePlanId = plan.id;
    this.save();
    return plan;
  }

  public updatePlanConfig(
    planId: string | undefined,
    patch: Partial<{
      title: string;
      goal: string;
      concurrencyMode: ConcurrencyMode;
      maxConcurrency: number;
      useWorktree: boolean;
      defaultExecutor: ExecutorType;
      defaultSandbox: SandboxMode;
      archived: boolean;
    }>
  ): Plan | null {
    const plan = this.getPlan(planId);
    if (!plan) return null;
    if (patch.title !== undefined) plan.title = patch.title;
    if (patch.goal !== undefined) plan.goal = patch.goal;
    if (patch.concurrencyMode !== undefined) plan.concurrencyMode = patch.concurrencyMode;
    if (patch.maxConcurrency !== undefined) {
      plan.maxConcurrency = Math.min(Math.max(Math.round(patch.maxConcurrency), 1), 6);
    }
    if (patch.useWorktree !== undefined) plan.useWorktree = Boolean(patch.useWorktree);
    if (patch.defaultExecutor !== undefined) plan.defaultExecutor = patch.defaultExecutor;
    if (patch.defaultSandbox !== undefined) plan.defaultSandbox = patch.defaultSandbox;
    if (patch.archived !== undefined) plan.archived = patch.archived;
    plan.updatedAt = new Date().toISOString();
    this.save();
    return plan;
  }

  public setPlanStatus(planId: string, status: PlanStatus): Plan | null {
    const plan = this.getPlan(planId);
    if (!plan) return null;
    plan.status = status;
    plan.updatedAt = new Date().toISOString();
    this.save();
    return plan;
  }

  // =====================
  // Tasks
  // =====================

  public addTask(
    planId: string | undefined,
    input: {
      title: string;
      description?: string;
      prompt: string;
      acceptanceCriteria?: string;
      dependsOn?: string[];
      executor?: ExecutorType;
      sandbox?: SandboxMode;
      model?: string;
      reasoningEffort?: string;
      cwd?: string;
    }
  ): { plan: Plan; task: TaskItem } | null {
    const plan = this.getPlan(planId);
    if (!plan) return null;
    const task: TaskItem = {
      id: makeId("task"),
      order: plan.tasks.length + 1,
      title: input.title,
      description: input.description ?? "",
      prompt: input.prompt,
      acceptanceCriteria: input.acceptanceCriteria ?? "",
      dependsOn: input.dependsOn ?? [],
      executor: input.executor ?? plan.defaultExecutor ?? "codex",
      sandbox: input.sandbox ?? plan.defaultSandbox,
      model: input.model ?? plan.defaultModel,
      reasoningEffort: input.reasoningEffort ?? plan.defaultReasoningEffort,
      cwd: input.cwd,
      status: "pending",
      runCount: 0,
      commandsRun: [],
      changedFiles: [],
      logs: [],
    };
    plan.tasks.push(task);
    plan.updatedAt = new Date().toISOString();
    this.recomputePlanStatus(plan);
    this.save();
    return { plan, task };
  }

  public updateTask(
    planId: string | undefined,
    taskId: string,
    patch: Partial<{
      title: string;
      description: string;
      prompt: string;
      acceptanceCriteria: string;
      dependsOn: string[];
      executor: ExecutorType;
      sandbox: SandboxMode;
      model: string | undefined;
      reasoningEffort: string | undefined;
      cwd: string | undefined;
      status: TaskStatus;
      reviewNotes: string;
    }>
  ): { plan: Plan; task: TaskItem } | null {
    const found = this.findTask(taskId, planId);
    if (!found) return null;
    const { plan, task } = found;
    if (patch.title !== undefined) task.title = patch.title;
    if (patch.description !== undefined) task.description = patch.description;
    if (patch.prompt !== undefined) task.prompt = patch.prompt;
    if (patch.acceptanceCriteria !== undefined) task.acceptanceCriteria = patch.acceptanceCriteria;
    if (patch.dependsOn !== undefined) task.dependsOn = patch.dependsOn;
    if (patch.executor !== undefined) {
      if (task.executor !== patch.executor && task.sessionExecutor && task.sessionExecutor !== patch.executor) {
        task.sessionId = undefined;
        task.sessionExecutor = undefined;
      }
      task.executor = patch.executor;
    }
    if (patch.sandbox !== undefined) task.sandbox = patch.sandbox;
    if ("model" in patch) task.model = patch.model || undefined;
    if ("reasoningEffort" in patch) task.reasoningEffort = patch.reasoningEffort || undefined;
    if ("cwd" in patch) task.cwd = patch.cwd || undefined;
    if (patch.status !== undefined) task.status = patch.status;
    if (patch.reviewNotes !== undefined) task.reviewNotes = patch.reviewNotes;
    plan.updatedAt = new Date().toISOString();
    this.recomputePlanStatus(plan);
    this.save();
    return { plan, task };
  }

  public deleteTask(planId: string | undefined, taskId: string): Plan | null {
    const found = this.findTask(taskId, planId);
    if (!found) return null;
    const { plan } = found;
    const idx = plan.tasks.findIndex((t) => t.id === taskId);
    if (idx === -1) return null;
    plan.tasks.splice(idx, 1);
    plan.tasks.forEach((t, i) => {
      t.order = i + 1;
      t.dependsOn = t.dependsOn.filter((dep) => dep !== taskId);
    });
    plan.updatedAt = new Date().toISOString();
    this.recomputePlanStatus(plan);
    this.save();
    return plan;
  }

  public findTask(taskId: string, planId?: string | null): { plan: Plan; task: TaskItem } | null {
    if (planId) {
      const plan = this.getPlan(planId);
      if (!plan) return null;
      const task = plan.tasks.find((t) => t.id === taskId);
      return task ? { plan, task } : null;
    }
    for (const plan of this.data.plans) {
      const task = plan.tasks.find((t) => t.id === taskId);
      if (task) return { plan, task };
    }
    return null;
  }

  public appendLog(task: TaskItem, entry: Omit<LogEntry, "ts">): LogEntry {
    const full: LogEntry = {
      ts: new Date().toISOString(),
      ...entry,
    };
    task.logs.push(full);
    if (task.logs.length > MAX_LOGS_PER_TASK) {
      task.logs.splice(0, task.logs.length - MAX_LOGS_PER_TASK);
    }
    return full;
  }

  public recomputePlanStatus(plan: Plan): void {
    if (plan.tasks.length === 0) return;
    const anyRunning = plan.tasks.some((t) => t.status === "running");
    const allDoneOrSkipped = plan.tasks.every((t) => t.status === "done" || t.status === "skipped");
    if (allDoneOrSkipped) {
      plan.status = "completed";
    } else if (anyRunning) {
      plan.status = "in_progress";
    } else if (plan.status === "completed") {
      plan.status = "in_progress";
    }
  }

  public getReadyTasks(plan: Plan): TaskItem[] {
    const doneSet = new Set(
      plan.tasks.filter((t) => t.status === "done" || t.status === "skipped").map((t) => t.id)
    );
    return plan.tasks.filter(
      (task) => task.status === "pending" && task.dependsOn.every((dep) => doneSet.has(dep))
    );
  }

  public getNextReadyTask(plan: Plan): TaskItem | null {
    return this.getReadyTasks(plan)[0] ?? null;
  }

  public computeStats(activePlan: Plan | null, runningInstances: number): AggregatedStats {
    const planStats = {
      total: emptyUsageTotals(),
      codex: emptyUsageTotals(),
      claude: emptyUsageTotals(),
    };
    if (activePlan) {
      for (const t of activePlan.tasks) {
        addTaskUsage(planStats.total, t);
        if (t.executor === "claude") addTaskUsage(planStats.claude, t);
        else addTaskUsage(planStats.codex, t);
      }
    }

    const globalStats = {
      total: emptyUsageTotals(),
      codex: emptyUsageTotals(),
      claude: emptyUsageTotals(),
      runningInstances,
    };
    for (const pl of this.data.plans) {
      for (const t of pl.tasks) {
        addTaskUsage(globalStats.total, t);
        if (t.executor === "claude") addTaskUsage(globalStats.claude, t);
        else addTaskUsage(globalStats.codex, t);
      }
    }

    return { plan: planStats, global: globalStats };
  }

  public serializePlanForBoard(plan: Plan | null, maxLogs = 120): Record<string, unknown> | null {
    if (!plan) return null;
    return {
      ...plan,
      tasks: plan.tasks.map((t) => ({
        ...t,
        logCount: t.logs.length,
        logs: t.logs.slice(-maxLogs),
      })),
    };
  }
}
