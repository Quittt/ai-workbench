import { spawn } from "node:child_process";
import fs from "node:fs";
import type { ExecutorType, SandboxMode } from "./types.js";
import type { ExecutorRunner } from "./runner.js";

export interface DraftedPlanResult {
  title: string;
  goal: string;
  tasks: Array<{
    title: string;
    description: string;
    prompt: string;
    acceptanceCriteria: string;
    executor: ExecutorType;
    sandbox: SandboxMode;
    dependsOnIndices: number[];
  }>;
}

export async function draftPlanWithLocalCli(
  runner: ExecutorRunner,
  input: {
    workdir: string;
    goal: string;
    executor: ExecutorType;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
  }
): Promise<DraftedPlanResult> {
  if (!fs.existsSync(input.workdir)) {
    throw new Error(`目标项目目录不存在：${input.workdir}`);
  }

  const binInfo = input.executor === "claude" ? runner.discoverClaude() : runner.discoverCodex();
  if (!binInfo.available || !binInfo.path) {
    throw new Error(binInfo.error ?? `本机 ${input.executor} CLI 不可用`);
  }

  const defExec = input.defaultExecutor ?? input.executor;
  const defSandbox = input.defaultSandbox ?? "workspace-write";

  const systemInstruction = `你是资深软件架构师，只负责在只读模式下快速查看当前项目目录结构，并将用户需求拆解为 2~6 个清晰、可执行、边界独立的子任务。
绝对不要修改任何文件。
严格只输出一个 JSON 对象（不要输出多余解释文字），格式如下：
{
  "title": "简短计划标题",
  "goal": "总体目标概述",
  "tasks": [
    {
      "title": "子任务标题",
      "description": "一句话给人类看的说明",
      "prompt": "发给执行器的完整自包含指令，明确目标文件、约束和自检命令",
      "acceptanceCriteria": "验收标准",
      "executor": "${defExec}",
      "sandbox": "${defSandbox}",
      "dependsOnIndices": []
    }
  ]
}

用户需求：
${input.goal}`;

  const args =
    input.executor === "claude"
      ? ["-p", "--output-format", "text", "--permission-mode", "plan", "--permission-prompts", "none"]
      : ["exec", "--skip-git-repo-check", "-s", "read-only", "-C", input.workdir, "-"];

  const env = { ...process.env };
  if (input.executor === "claude") delete env.CLAUDECODE;

  const isCmdShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(binInfo.path);
  const spawnCmd = isCmdShim ? "cmd.exe" : binInfo.path;
  const spawnArgs = isCmdShim ? ["/c", binInfo.path, ...args] : args;

  const rawOut = await new Promise<string>((resolve, reject) => {
    const child = spawn(spawnCmd, spawnArgs, {
      cwd: input.workdir,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env,
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
      reject(new Error("AI 拆解起草超时（90s），请尝试精简需求描述。"));
    }, 90000);

    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !stdout.trim()) {
        reject(new Error(`起草失败 (exit ${code}): ${stderr.slice(0, 300)}`));
      } else {
        resolve(stdout);
      }
    });
    child.stdin.write(systemInstruction, "utf8");
    child.stdin.end();
  });

  // Extract JSON object from raw output
  const jsonStart = rawOut.indexOf("{");
  const jsonEnd = rawOut.lastIndexOf("}");
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
    throw new Error(`未能从 CLI 输出中解析出合法 JSON 草案。原始输出片段：${rawOut.slice(0, 300)}`);
  }

  const parsed = JSON.parse(rawOut.slice(jsonStart, jsonEnd + 1)) as Partial<DraftedPlanResult>;
  if (!parsed.tasks || !Array.isArray(parsed.tasks) || parsed.tasks.length === 0) {
    throw new Error("生成的计划草案缺少有效 tasks 数组。");
  }

  return {
    title: parsed.title || input.goal.slice(0, 32),
    goal: parsed.goal || input.goal,
    tasks: parsed.tasks.map((t, i) => ({
      title: String(t.title || `子任务 ${i + 1}`),
      description: String(t.description || ""),
      prompt: String(t.prompt || ""),
      acceptanceCriteria: String(t.acceptanceCriteria || ""),
      executor: t.executor === "claude" ? "claude" : t.executor === "codex" ? "codex" : defExec,
      sandbox:
        t.sandbox === "read-only" || t.sandbox === "danger-full-access"
          ? t.sandbox
          : defSandbox,
      dependsOnIndices: Array.isArray(t.dependsOnIndices)
        ? t.dependsOnIndices.filter((n): n is number => typeof n === "number" && Number.isInteger(n))
        : [],
    })),
  };
}
