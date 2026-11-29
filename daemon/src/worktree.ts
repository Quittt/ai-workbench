import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { DiffFileEntry, TaskDiffResult, TaskItem } from "./types.js";

function runGit(args: string[], cwd: string, timeout = 15000): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
}

export function getGitRepoRoot(dir: string): string | null {
  if (!dir || !fs.existsSync(dir)) return null;
  try {
    const root = runGit(["rev-parse", "--show-toplevel"], dir, 5000).trim();
    return root ? path.resolve(root) : null;
  } catch {
    return null;
  }
}

export function getGitBranch(dir: string): string | undefined {
  if (!dir || !fs.existsSync(dir)) return undefined;
  try {
    const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"], dir, 4000).trim();
    return branch || undefined;
  } catch {
    return undefined;
  }
}

export function ensureTaskWorktree(
  workdir: string,
  dataDir: string,
  planId: string,
  task: TaskItem
): { ok: true; worktreePath: string; branch: string; repoRoot: string; reused: boolean } | { ok: false; reason: string } {
  const repoRoot = getGitRepoRoot(workdir);
  if (!repoRoot) {
    return { ok: false, reason: "当前工作目录不是 Git 仓库，自动回退到原工作目录执行。" };
  }

  if (task.worktreePath && task.worktreeBranch && fs.existsSync(task.worktreePath)) {
    return {
      ok: true,
      worktreePath: task.worktreePath,
      branch: task.worktreeBranch,
      repoRoot,
      reused: true,
    };
  }

  try {
    runGit(["rev-parse", "--verify", "HEAD"], repoRoot, 5000);
  } catch {
    return { ok: false, reason: "Git 仓库尚无初始提交（HEAD 不存在），无法创建 Worktree，回退到原目录执行。" };
  }

  const planShort = planId.replace(/^plan_/, "").slice(0, 6);
  const taskShort = task.id.replace(/^task_/, "").slice(0, 6);
  const branch = `orch/${planShort}/t${task.order}-${taskShort}`;
  const worktreesRoot = path.join(dataDir, "worktrees", planId);
  fs.mkdirSync(worktreesRoot, { recursive: true });
  const worktreePath = path.join(worktreesRoot, `${task.order}-${taskShort}`);

  try {
    try {
      runGit(["worktree", "prune"], repoRoot, 5000);
    } catch {
      // ignore
    }

    let branchExists = false;
    try {
      runGit(["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], repoRoot, 5000);
      branchExists = true;
    } catch {
      branchExists = false;
    }

    if (branchExists) {
      runGit(["worktree", "add", worktreePath, branch], repoRoot, 15000);
    } else {
      runGit(["worktree", "add", "-b", branch, worktreePath, "HEAD"], repoRoot, 15000);
    }

    return { ok: true, worktreePath, branch, repoRoot, reused: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: `创建 Git Worktree 失败: ${msg}` };
  }
}

export function mergeTaskWorktree(
  workdir: string,
  task: TaskItem,
  options?: { cleanupAfterMerge?: boolean }
): { ok: boolean; message: string; committedInWorktree?: boolean; conflicts?: string[] } {
  const repoRoot = getGitRepoRoot(workdir);
  if (!repoRoot) {
    return { ok: false, message: "主工作目录不是 Git 仓库，无法合并。" };
  }
  if (!task.worktreeBranch) {
    return { ok: false, message: "该任务没有关联的 Git Worktree 分支。" };
  }

  let committedInWorktree = false;

  if (task.worktreePath && fs.existsSync(task.worktreePath)) {
    try {
      const wtStatus = runGit(["status", "--porcelain"], task.worktreePath, 5000).trim();
      if (wtStatus) {
        runGit(["add", "-A"], task.worktreePath, 10000);
        const safeTitle = task.title.replace(/[\r\n"]+/g, " ").slice(0, 72);
        runGit(
          [
            "-c",
            "user.name=AI Workbench",
            "-c",
            "user.email=workbench@local",
            "commit",
            "-m",
            `feat(task-${task.order}): ${safeTitle}`,
          ],
          task.worktreePath,
          10000
        );
        committedInWorktree = true;
      }
    } catch (err) {
      return {
        ok: false,
        message: `提交 Worktree 改动失败: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  let aheadCount = 0;
  try {
    const cnt = runGit(["rev-list", "--count", `HEAD..${task.worktreeBranch}`], repoRoot, 5000).trim();
    aheadCount = Number(cnt) || 0;
  } catch (err) {
    return {
      ok: false,
      message: `检查分支差异失败: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (aheadCount === 0) {
    if (options?.cleanupAfterMerge) {
      cleanupTaskWorktree(workdir, task, true);
    }
    return {
      ok: true,
      message: `分支 ${task.worktreeBranch} 没有领先于主分支的新提交（无需合并）。`,
      committedInWorktree,
    };
  }

  try {
    const safeTitle = task.title.replace(/[\r\n"]+/g, " ").slice(0, 72);
    runGit(
      [
        "-c",
        "user.name=AI Workbench",
        "-c",
        "user.email=workbench@local",
        "merge",
        "--no-ff",
        task.worktreeBranch,
        "-m",
        `Merge task #${task.order}: ${safeTitle}`,
      ],
      repoRoot,
      15000
    );
  } catch (err) {
    let conflicts: string[] = [];
    try {
      const unmerged = runGit(["diff", "--name-only", "--diff-filter=U"], repoRoot, 5000).trim();
      conflicts = unmerged.split(/\r?\n/).filter(Boolean);
    } catch {
      // ignore
    }
    try {
      runGit(["merge", "--abort"], repoRoot, 5000);
    } catch {
      // ignore
    }
    return {
      ok: false,
      conflicts,
      message:
        conflicts.length > 0
          ? `合并分支 ${task.worktreeBranch} 发生冲突（已自动回滚 merge，主分支未受污染）。冲突文件：${conflicts.join(", ")}`
          : `合并分支 ${task.worktreeBranch} 失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (options?.cleanupAfterMerge) {
    cleanupTaskWorktree(workdir, task, true);
  }

  return {
    ok: true,
    committedInWorktree,
    message: `已成功将分支 ${task.worktreeBranch}（${aheadCount} 个提交）合并到主仓库当前分支。`,
  };
}

export function cleanupTaskWorktree(
  workdir: string,
  task: TaskItem,
  deleteBranch = false
): { ok: boolean; message: string } {
  const repoRoot = getGitRepoRoot(workdir);
  const notes: string[] = [];

  if (task.worktreePath) {
    if (repoRoot) {
      try {
        runGit(["worktree", "remove", "--force", task.worktreePath], repoRoot, 10000);
        notes.push("已移除 Git Worktree");
      } catch {
        try {
          fs.rmSync(task.worktreePath, { recursive: true, force: true });
          runGit(["worktree", "prune"], repoRoot, 5000);
          notes.push("已强制清理 Worktree 目录");
        } catch (err) {
          return { ok: false, message: `清理 Worktree 目录失败: ${err instanceof Error ? err.message : String(err)}` };
        }
      }
    } else if (fs.existsSync(task.worktreePath)) {
      fs.rmSync(task.worktreePath, { recursive: true, force: true });
      notes.push("已删除 Worktree 目录");
    }
  }

  if (deleteBranch && repoRoot && task.worktreeBranch) {
    try {
      runGit(["branch", "-D", task.worktreeBranch], repoRoot, 5000);
      notes.push(`已删除临时分支 ${task.worktreeBranch}`);
    } catch {
      // ignore
    }
  }

  return { ok: true, message: notes.join("，") || "无 Worktree 需要清理" };
}

function parseUnifiedDiffByFile(rawDiff: string): Map<string, { diff: string; additions: number; deletions: number }> {
  const map = new Map<string, { diff: string; additions: number; deletions: number }>();
  if (!rawDiff.trim()) return map;
  const chunks = rawDiff.split(/^diff --git /m).filter(Boolean);
  for (const chunk of chunks) {
    const full = `diff --git ${chunk}`;
    const firstLine = full.split(/\r?\n/, 1)[0] ?? "";
    const match = firstLine.match(/^diff --git a\/(.+?) b\/(.+)$/);
    const filePath = match ? match[2] : "unknown";
    let additions = 0;
    let deletions = 0;
    for (const line of full.split(/\r?\n/)) {
      if (line.startsWith("+") && !line.startsWith("+++")) additions += 1;
      else if (line.startsWith("-") && !line.startsWith("---")) deletions += 1;
    }
    const truncated = full.length > 40000 ? `${full.slice(0, 40000)}\n... (Diff 超过 40KB，已截断)` : full;
    map.set(filePath, { diff: truncated, additions, deletions });
  }
  return map;
}

export function getTaskDiff(planWorkdir: string, task: TaskItem): TaskDiffResult {
  const targetDir =
    task.worktreePath && fs.existsSync(task.worktreePath)
      ? task.worktreePath
      : task.effectiveCwd && fs.existsSync(task.effectiveCwd)
        ? task.effectiveCwd
        : task.cwd && fs.existsSync(task.cwd)
          ? task.cwd
          : planWorkdir;

  const repoRoot = getGitRepoRoot(targetDir);
  if (!repoRoot) {
    return {
      taskId: task.id,
      workdir: targetDir,
      isGitRepo: false,
      files: [],
      summaryText: "当前任务目录不是 Git 仓库，无法计算 Diff。",
    };
  }

  const branch = getGitBranch(targetDir);
  const files: DiffFileEntry[] = [];

  try {
    // Determine diff base: if in a worktree branch, compare against merge-base with main repo HEAD if possible
    let baseRef = "HEAD";
    if (task.worktreeBranch && planWorkdir && getGitRepoRoot(planWorkdir)) {
      try {
        const mainHead = runGit(["rev-parse", "HEAD"], planWorkdir, 4000).trim();
        const mb = runGit(["merge-base", mainHead, "HEAD"], targetDir, 4000).trim();
        if (mb) baseRef = mb;
      } catch {
        baseRef = "HEAD";
      }
    }

    const rawDiff = runGit(["diff", baseRef], targetDir, 10000);
    const diffMap = parseUnifiedDiffByFile(rawDiff);

    const statusRaw = runGit(["status", "--porcelain"], targetDir, 5000);
    const statusMap = new Map<string, string>();
    for (const line of statusRaw.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      const fp = line.slice(3).trim().replace(/^"|"$/g, "");
      if (fp) statusMap.set(fp, code);
    }

    // Tracked changes (from baseRef to working tree)
    for (const [fp, info] of diffMap.entries()) {
      const code = statusMap.get(fp) ?? " M";
      let status: DiffFileEntry["status"] = "modified";
      if (code.includes("A")) status = "added";
      else if (code.includes("D")) status = "deleted";
      else if (code.includes("R")) status = "renamed";
      files.push({
        path: fp,
        status,
        additions: info.additions,
        deletions: info.deletions,
        diff: info.diff,
      });
    }

    // Untracked new files
    for (const [fp, code] of statusMap.entries()) {
      if (code !== "??" || diffMap.has(fp)) continue;
      const fullPath = path.join(repoRoot, fp);
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) continue;
      let content = "";
      let additions = 0;
      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 120000) {
          content = `+++ b/${fp}\n+ (新文件大小 ${(stat.size / 1024).toFixed(1)} KB，过大已省略预览)`;
        } else {
          const rawText = fs.readFileSync(fullPath, "utf8");
          const lines = rawText.split(/\r?\n/);
          additions = lines.length;
          content = [
            `diff --git a/${fp} b/${fp}`,
            `new file`,
            `--- /dev/null`,
            `+++ b/${fp}`,
            `@@ -0,0 +1,${lines.length} @@`,
            ...lines.slice(0, 500).map((l) => `+${l}`),
            ...(lines.length > 500 ? [`+... (共 ${lines.length} 行，已截断)`] : []),
          ].join("\n");
        }
      } catch {
        content = `+++ b/${fp}\n+ (二进制或不可读文件)`;
      }
      files.push({
        path: fp,
        status: "untracked",
        additions,
        deletions: 0,
        diff: content,
      });
    }

    const totalAdd = files.reduce((s, f) => s + f.additions, 0);
    const totalDel = files.reduce((s, f) => s + f.deletions, 0);
    return {
      taskId: task.id,
      workdir: targetDir,
      branch,
      isGitRepo: true,
      files,
      summaryText:
        files.length > 0
          ? `${files.length} 个文件变更 (+${totalAdd} / -${totalDel})`
          : "当前无未合并的代码改动。",
    };
  } catch (err) {
    return {
      taskId: task.id,
      workdir: targetDir,
      branch,
      isGitRepo: true,
      files: [],
      summaryText: `获取 Diff 失败: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
