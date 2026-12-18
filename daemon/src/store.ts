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
  PlanKind,
  PlanStatus,
  PlanSummary,
  Project,
  ProjectSummary,
  SandboxMode,
  SpaceKind,
  StoreData,
  TaskItem,
  TaskStatus,
  WorkflowTemplate,
} from "./types.js";
import { getGitBranch, getGitRepoRoot } from "./worktree.js";
import { BUILTIN_TEMPLATES } from "./templates.js";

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
            if (!proj.kind) {
              proj.kind = proj.isGitRepo ? "dev" : "general";
            }
            projByPath.set(normalizePathKey(proj.path), proj);
          }

          for (const plan of parsed.plans) {
            if (!plan.defaultExecutor) plan.defaultExecutor = "codex";
            if (!plan.concurrencyMode) plan.concurrencyMode = "serial";
            if (!plan.maxConcurrency || plan.maxConcurrency < 1) plan.maxConcurrency = 3;
            if (typeof plan.useWorktree !== "boolean") plan.useWorktree = false;
            if (!plan.planKind) plan.planKind = "workflow";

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
                  kind: isGit ? "dev" : "general",
                  managedDir: false,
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
              if (task.injectUpstreamContext === undefined && (task.dependsOn?.length ?? 0) > 0) {
                task.injectUpstreamContext = true;
              }
            }
          }

          const activePlanId = parsed.activePlanId ?? parsed.plans[0]?.id ?? null;
          const activePlan = parsed.plans.find((p) => p.id === activePlanId) ?? parsed.plans[0] ?? null;
          const activeProjectId = parsed.activeProjectId ?? activePlan?.projectId ?? projects[0]?.id ?? null;

          return {
            version: 3,
            activeProjectId,
            activePlanId,
            projects,
            plans: parsed.plans,
            customTemplates: Array.isArray(parsed.customTemplates) ? parsed.customTemplates : [],
          };
        }
      }
    } catch (err) {
      console.error("[ai-workbench] Failed to load state.json:", err);
    }
    return {
      version: 3,
      activeProjectId: null,
      activePlanId: null,
      projects: [],
      plans: [],
      customTemplates: [],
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

  public findProjectByWorkdir(workdir: string): Project | null {
    const trimmed = workdir.trim();
    if (!trimmed) return null;
    const resolved = path.resolve(trimmed);
    const key = normalizePathKey(resolved);
    const exact = this.data.projects.find((p) => normalizePathKey(p.path) === key);
    if (exact) return exact;
    return null;
  }

  public ensureProjectForWorkdir(
    workdir: string,
    opts?: {
      name?: string;
      kind?: SpaceKind;
      managedDir?: boolean;
      description?: string;
      defaultExecutor?: ExecutorType;
      defaultSandbox?: SandboxMode;
      setActive?: boolean;
      persist?: boolean;
    }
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
      if (opts?.kind) existing.kind = opts.kind;
      if (opts?.description !== undefined) existing.description = opts.description;
      existing.updatedAt = now;
      if (opts?.setActive) this.data.activeProjectId = existing.id;
      return existing;
    }

    const inferredKind: SpaceKind = opts?.kind ?? (isGit ? "dev" : "general");
    const project: Project = {
      id: makeId("proj"),
      name: opts?.name?.trim() || path.basename(resolved) || resolved,
      path: resolved,
      kind: inferredKind,
      managedDir: Boolean(opts?.managedDir),
      description: opts?.description?.trim() || undefined,
      isGitRepo: isGit,
      gitBranch: branch,
      defaultExecutor: opts?.defaultExecutor ?? "codex",
      defaultSandbox: opts?.defaultSandbox ?? "workspace-write",
      createdAt: now,
      updatedAt: now,
    };
    this.data.projects.unshift(project);
    if (opts?.setActive !== false) {
      this.data.activeProjectId = project.id;
    }
    if (opts?.persist) {
      this.save();
    }
    return project;
  }

  public createManagedSpaceDir(nameHint?: string): string {
    const spacesRoot = path.join(this.dataDir, "spaces");
    fs.mkdirSync(spacesRoot, { recursive: true });
    const rawSlug = (nameHint || "space")
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, "-")
      .replace(/\s+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32);
    const suffix = crypto.randomBytes(3).toString("hex");
    const folderName = rawSlug ? `${rawSlug}-${suffix}` : `space-${suffix}`;
    const fullPath = path.join(spacesRoot, folderName);
    fs.mkdirSync(fullPath, { recursive: true });
    return fullPath;
  }

  public createProject(input: {
    name?: string;
    path?: string;
    kind?: SpaceKind;
    managedDir?: boolean;
    description?: string;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
  }): Project {
    const useManaged = Boolean(input.managedDir || !input.path?.trim());
    const targetPath = useManaged
      ? this.createManagedSpaceDir(input.name || input.kind || "workspace")
      : path.resolve(input.path!.trim());
    if (!fs.existsSync(targetPath)) {
      fs.mkdirSync(targetPath, { recursive: true });
    }
    const project = this.ensureProjectForWorkdir(targetPath, {
      ...input,
      managedDir: useManaged,
    });
    if (input.name?.trim()) project.name = input.name.trim();
    if (input.kind) project.kind = input.kind;
    if (input.description !== undefined) project.description = input.description.trim() || undefined;
    if (input.defaultExecutor) project.defaultExecutor = input.defaultExecutor;
    if (input.defaultSandbox) project.defaultSandbox = input.defaultSandbox;
    this.data.activeProjectId = project.id;
    this.save();
    return project;
  }

  public updateProject(
    projectId: string,
    patch: Partial<{
      name: string;
      kind: SpaceKind;
      description: string;
      defaultExecutor: ExecutorType;
      defaultSandbox: SandboxMode;
    }>
  ): Project | null {
    const proj = this.data.projects.find((p) => p.id === projectId);
    if (!proj) return null;
    if (patch.name !== undefined && patch.name.trim()) proj.name = patch.name.trim();
    if (patch.kind !== undefined) proj.kind = patch.kind;
    if (patch.description !== undefined) proj.description = patch.description.trim() || undefined;
    if (patch.defaultExecutor !== undefined) proj.defaultExecutor = patch.defaultExecutor;
    if (patch.defaultSandbox !== undefined) proj.defaultSandbox = patch.defaultSandbox;
    proj.updatedAt = new Date().toISOString();
    this.save();
    return proj;
  }

  public ensureDefaultSpace(): Project {
    if (this.data.activeProjectId) {
      const active = this.data.projects.find((p) => p.id === this.data.activeProjectId);
      if (active) return active;
    }
    if (this.data.projects.length > 0) {
      return this.data.projects[0];
    }
    return this.createProject({
      name: "通用工作空间",
      kind: "general",
      managedDir: true,
      description: "默认托管空间，随时发起即时任务、调研写作或创意制作",
    });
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
        planKind: p.planKind ?? "workflow",
        templateId: p.templateId,
        status: p.status,
        executionMode: p.executionMode,
        concurrencyMode: p.concurrencyMode ?? "serial",
        maxConcurrency: p.maxConcurrency ?? 3,
        useWorktree: Boolean(p.useWorktree),
        defaultExecutor: p.defaultExecutor ?? "codex",
        defaultSandbox: p.defaultSandbox,
        defaultModel: p.defaultModel,
        defaultReasoningEffort: p.defaultReasoningEffort,
        executorModels: p.executorModels,
        executorEfforts: p.executorEfforts,
        archived: p.archived,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        counts,
      };
    });
  }

  public getPlanExact(planId?: string | null): Plan | null {
    if (!planId) return null;
    return this.data.plans.find((p) => p.id === planId) ?? null;
  }

  public getPlansByProject(projectId: string): Plan[] {
    return this.data.plans.filter((p) => p.projectId === projectId);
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
    workdir?: string;
    planKind?: PlanKind;
    templateId?: string;
    executionMode?: ExecutionMode;
    concurrencyMode?: ConcurrencyMode;
    maxConcurrency?: number;
    useWorktree?: boolean;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
    defaultModel?: string;
    defaultReasoningEffort?: string;
    executorModels?: Partial<Record<ExecutorType, string>>;
    executorEfforts?: Partial<Record<ExecutorType, string>>;
    tasks?: Array<{
      title: string;
      role?: string;
      description?: string;
      prompt: string;
      acceptanceCriteria?: string;
      dependsOnIndices?: number[];
      injectUpstreamContext?: boolean;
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

    let project = input.projectId
      ? this.data.projects.find((p) => p.id === input.projectId)
      : undefined;
    if (!project) {
      if (input.workdir?.trim()) {
        project = this.ensureProjectForWorkdir(input.workdir.trim(), {
          defaultExecutor,
          defaultSandbox,
        });
      } else {
        project = this.ensureDefaultSpace();
      }
    }

    const resolvedWorkdir = path.resolve(input.workdir?.trim() || project.path);
    const isGit = fs.existsSync(resolvedWorkdir) && Boolean(getGitRepoRoot(resolvedWorkdir));
    const useWorktree = isGit ? Boolean(input.useWorktree ?? false) : false;

    const executorModels: Partial<Record<ExecutorType, string>> = {
      ...(input.executorModels ?? {}),
    };
    const executorEfforts: Partial<Record<ExecutorType, string>> = {
      ...(input.executorEfforts ?? {}),
    };
    if (input.defaultModel?.trim() && !executorModels[defaultExecutor]) {
      executorModels[defaultExecutor] = input.defaultModel.trim();
    }
    if (input.defaultReasoningEffort?.trim() && !executorEfforts[defaultExecutor]) {
      executorEfforts[defaultExecutor] = input.defaultReasoningEffort.trim();
    }

    const initialTasks = input.tasks ?? [];
    const generatedIds = initialTasks.map(() => makeId("task"));

    const tasks: TaskItem[] = initialTasks.map((t, index) => {
      const dependsOn = (t.dependsOnIndices ?? [])
        .filter((i) => Number.isInteger(i) && i >= 0 && i < generatedIds.length && i !== index)
        .map((i) => generatedIds[i]);
      const taskExec = t.executor ?? defaultExecutor;
      return {
        id: generatedIds[index],
        order: index + 1,
        title: t.title,
        role: t.role?.trim() || undefined,
        description: t.description ?? "",
        prompt: t.prompt,
        acceptanceCriteria: t.acceptanceCriteria ?? "",
        dependsOn,
        injectUpstreamContext:
          typeof t.injectUpstreamContext === "boolean"
            ? t.injectUpstreamContext
            : dependsOn.length > 0,
        executor: taskExec,
        sandbox: t.sandbox ?? defaultSandbox,
        model: t.model?.trim() || undefined,
        reasoningEffort: t.reasoningEffort?.trim() || undefined,
        cwd: t.cwd,
        status: "pending",
        runCount: 0,
        commandsRun: [],
        changedFiles: [],
        artifacts: [],
        logs: [],
      };
    });

    const plan: Plan = {
      id: makeId("plan"),
      projectId: project.id,
      title: input.title,
      goal: input.goal,
      workdir: resolvedWorkdir,
      planKind: input.planKind ?? "workflow",
      templateId: input.templateId,
      status: executionMode === "auto" ? "approved" : "pending_confirmation",
      executionMode,
      concurrencyMode,
      maxConcurrency,
      useWorktree,
      defaultExecutor,
      defaultSandbox,
      defaultModel: input.defaultModel?.trim() || executorModels[defaultExecutor] || undefined,
      defaultReasoningEffort:
        input.defaultReasoningEffort?.trim() || executorEfforts[defaultExecutor] || undefined,
      executorModels: Object.keys(executorModels).length > 0 ? executorModels : undefined,
      executorEfforts: Object.keys(executorEfforts).length > 0 ? executorEfforts : undefined,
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

  public addQuickTask(input: {
    projectId?: string;
    title?: string;
    role?: string;
    prompt: string;
    executor?: ExecutorType;
    sandbox?: SandboxMode;
    model?: string;
    reasoningEffort?: string;
  }): { project: Project; plan: Plan; task: TaskItem } {
    let project = input.projectId
      ? this.data.projects.find((p) => p.id === input.projectId)
      : undefined;
    if (!project) {
      project = this.ensureDefaultSpace();
    }

    let quickPlan = this.data.plans.find(
      (p) => p.projectId === project!.id && p.planKind === "quick"
    );
    if (!quickPlan) {
      quickPlan = this.createPlan({
        projectId: project.id,
        title: "即时任务流",
        goal: `${project.name} 的快速即时任务工作流`,
        workdir: project.path,
        planKind: "quick",
        executionMode: "auto",
        concurrencyMode: "parallel",
        maxConcurrency: 4,
        useWorktree: false,
        defaultExecutor: input.executor ?? project.defaultExecutor ?? "codex",
        defaultSandbox: input.sandbox ?? project.defaultSandbox ?? "workspace-write",
        tasks: [],
      });
    }

    const cleanPrompt = input.prompt.trim();
    const autoTitle =
      input.title?.trim() ||
      cleanPrompt
        .split(/\r?\n/)[0]
        .replace(/^[#*\-\s]+/, "")
        .slice(0, 30) ||
      `即时任务 #${quickPlan.tasks.length + 1}`;

    const added = this.addTask(quickPlan.id, {
      title: autoTitle,
      role: input.role,
      description: "",
      prompt: cleanPrompt,
      executor: input.executor ?? quickPlan.defaultExecutor,
      sandbox: input.sandbox ?? quickPlan.defaultSandbox,
      model: input.model,
      reasoningEffort: input.reasoningEffort,
    });
    if (!added) {
      throw new Error("创建即时任务失败");
    }

    this.data.activeProjectId = project.id;
    this.data.activePlanId = quickPlan.id;
    this.save();
    return { project, plan: added.plan, task: added.task };
  }

  // =====================
  // Workflow Templates
  // =====================

  public getTemplates(): WorkflowTemplate[] {
    const custom = Array.isArray(this.data.customTemplates) ? this.data.customTemplates : [];
    return [...custom, ...BUILTIN_TEMPLATES];
  }

  public getTemplateById(id: string): WorkflowTemplate | null {
    return this.getTemplates().find((t) => t.id === id) ?? null;
  }

  public saveCustomTemplate(input: Omit<WorkflowTemplate, "id" | "builtin" | "createdAt">): WorkflowTemplate {
    if (!Array.isArray(this.data.customTemplates)) {
      this.data.customTemplates = [];
    }
    const tpl: WorkflowTemplate = {
      ...input,
      id: makeId("tpl"),
      builtin: false,
      createdAt: new Date().toISOString(),
    };
    this.data.customTemplates.unshift(tpl);
    this.save();
    return tpl;
  }

  public deleteCustomTemplate(templateId: string): boolean {
    if (!Array.isArray(this.data.customTemplates)) return false;
    const idx = this.data.customTemplates.findIndex((t) => t.id === templateId);
    if (idx === -1) return false;
    this.data.customTemplates.splice(idx, 1);
    this.save();
    return true;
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
      defaultModel: string | null;
      defaultReasoningEffort: string | null;
      executorModels: Partial<Record<ExecutorType, string | null>>;
      executorEfforts: Partial<Record<ExecutorType, string | null>>;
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
    if ("defaultModel" in patch) {
      const val = typeof patch.defaultModel === "string" ? patch.defaultModel.trim() : "";
      plan.defaultModel = val || undefined;
      plan.executorModels = { ...(plan.executorModels ?? {}) };
      if (val) plan.executorModels[plan.defaultExecutor] = val;
      else delete plan.executorModels[plan.defaultExecutor];
    }
    if ("defaultReasoningEffort" in patch) {
      const val = typeof patch.defaultReasoningEffort === "string" ? patch.defaultReasoningEffort.trim() : "";
      plan.defaultReasoningEffort = val || undefined;
      plan.executorEfforts = { ...(plan.executorEfforts ?? {}) };
      if (val) plan.executorEfforts[plan.defaultExecutor] = val;
      else delete plan.executorEfforts[plan.defaultExecutor];
    }
    if (patch.executorModels && typeof patch.executorModels === "object") {
      const next = { ...(plan.executorModels ?? {}) };
      for (const exec of ["codex", "claude"] as ExecutorType[]) {
        if (exec in patch.executorModels) {
          const val = typeof patch.executorModels[exec] === "string" ? patch.executorModels[exec]!.trim() : "";
          if (val) next[exec] = val;
          else delete next[exec];
        }
      }
      plan.executorModels = Object.keys(next).length > 0 ? next : undefined;
      plan.defaultModel = next[plan.defaultExecutor];
    }
    if (patch.executorEfforts && typeof patch.executorEfforts === "object") {
      const next = { ...(plan.executorEfforts ?? {}) };
      for (const exec of ["codex", "claude"] as ExecutorType[]) {
        if (exec in patch.executorEfforts) {
          const val = typeof patch.executorEfforts[exec] === "string" ? patch.executorEfforts[exec]!.trim() : "";
          if (val) next[exec] = val;
          else delete next[exec];
        }
      }
      plan.executorEfforts = Object.keys(next).length > 0 ? next : undefined;
      plan.defaultReasoningEffort = next[plan.defaultExecutor];
    }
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
      role?: string;
      description?: string;
      prompt: string;
      acceptanceCriteria?: string;
      dependsOn?: string[];
      injectUpstreamContext?: boolean;
      executor?: ExecutorType;
      sandbox?: SandboxMode;
      model?: string;
      reasoningEffort?: string;
      cwd?: string;
    }
  ): { plan: Plan; task: TaskItem } | null {
    const plan = this.getPlan(planId);
    if (!plan) return null;
    const dependsOn = input.dependsOn ?? [];
    const task: TaskItem = {
      id: makeId("task"),
      order: plan.tasks.length + 1,
      title: input.title,
      role: input.role?.trim() || undefined,
      description: input.description ?? "",
      prompt: input.prompt,
      acceptanceCriteria: input.acceptanceCriteria ?? "",
      dependsOn,
      injectUpstreamContext:
        typeof input.injectUpstreamContext === "boolean"
          ? input.injectUpstreamContext
          : dependsOn.length > 0,
      executor: input.executor ?? plan.defaultExecutor ?? "codex",
      sandbox: input.sandbox ?? plan.defaultSandbox,
      model: input.model?.trim() || undefined,
      reasoningEffort: input.reasoningEffort?.trim() || undefined,
      cwd: input.cwd,
      status: "pending",
      runCount: 0,
      commandsRun: [],
      changedFiles: [],
      artifacts: [],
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
      role: string;
      description: string;
      prompt: string;
      acceptanceCriteria: string;
      dependsOn: string[];
      injectUpstreamContext: boolean;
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
    if (patch.role !== undefined) task.role = patch.role.trim() || undefined;
    if (patch.description !== undefined) task.description = patch.description;
    if (patch.prompt !== undefined) task.prompt = patch.prompt;
    if (patch.acceptanceCriteria !== undefined) task.acceptanceCriteria = patch.acceptanceCriteria;
    if (patch.dependsOn !== undefined) task.dependsOn = patch.dependsOn;
    if (patch.injectUpstreamContext !== undefined) {
      task.injectUpstreamContext = Boolean(patch.injectUpstreamContext);
    }
    if (patch.executor !== undefined) {
      if (task.executor !== patch.executor) {
        if (task.sessionExecutor && task.sessionExecutor !== patch.executor) {
          task.sessionId = undefined;
          task.sessionExecutor = undefined;
        }
        // Prevent a model/effort from another executor leaking across executors
        if (!("model" in patch)) {
          task.model = undefined;
        }
        if (!("reasoningEffort" in patch)) {
          task.reasoningEffort = undefined;
        }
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
