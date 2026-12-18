import { spawn } from "node:child_process";
import fs from "node:fs";
import type { ExecutorType, SandboxMode, SpaceKind } from "./types.js";
import { buildSpawnInvocation, type ExecutorRunner } from "./runner.js";
import { getClaudeEnabledMcpNames } from "./local-config.js";
import { SPACE_KIND_META } from "./templates.js";

export interface DraftedPlanResult {
  title: string;
  goal: string;
  tasks: Array<{
    title: string;
    role?: string;
    description: string;
    prompt: string;
    acceptanceCriteria: string;
    executor: ExecutorType;
    sandbox: SandboxMode;
    dependsOnIndices: number[];
    injectUpstreamContext?: boolean;
  }>;
}

export async function draftPlanWithLocalCli(
  runner: ExecutorRunner,
  input: {
    workdir: string;
    goal: string;
    spaceKind?: SpaceKind;
    executor: ExecutorType;
    defaultExecutor?: ExecutorType;
    defaultSandbox?: SandboxMode;
    model?: string;
    reasoningEffort?: string;
  }
): Promise<DraftedPlanResult> {
  if (!fs.existsSync(input.workdir)) {
    throw new Error(`目标工作空间目录不存在：${input.workdir}`);
  }

  const binInfo = input.executor === "claude" ? runner.discoverClaude() : runner.discoverCodex();
  if (!binInfo.available || !binInfo.path) {
    throw new Error(binInfo.error ?? `本机 ${input.executor} CLI 不可用`);
  }

  const defExec = input.defaultExecutor ?? input.executor;
  const defSandbox = input.defaultSandbox ?? "workspace-write";
  const spaceKind: SpaceKind = input.spaceKind ?? "general";
  const spaceMeta = SPACE_KIND_META[spaceKind] ?? SPACE_KIND_META.general;

  const systemInstruction = `${spaceMeta.plannerPersona}
你可以在只读模式下快速查看当前工作空间目录里的参考文件（如果有），绝对不要修改任何文件。
严格只输出一个 JSON 对象（不要输出多余解释文字），格式如下：
{
  "title": "简短计划标题",
  "goal": "总体目标概述",
  "tasks": [
    {
      "title": "子任务标题",
      "role": "该子任务扮演的专家角色名称（如：行业研究员、魔鬼代言人、视觉分镜师、架构师等）",
      "description": "一句话给人类看的说明",
      "prompt": "发给执行器的完整自包含指令；若有产出文档/素材，明确保存到当前目录的文件名",
      "acceptanceCriteria": "验收标准",
      "executor": "${defExec}",
      "sandbox": "${defSandbox}",
      "dependsOnIndices": [],
      "injectUpstreamContext": true
    }
  ]
}

注意：
- 可以并行的子任务（如多角度调研、多角色脑暴、视觉分镜与配乐设计）不要互相依赖，可由最后一个综合/汇总子任务依赖它们并设置 "injectUpstreamContext": true 以自动接收上游成果。
- 若为非代码类任务（调研、写作、脑暴、创意、整理），不要生硬编造单元测试或代码构建命令。

用户需求：
${input.goal}`;

  const args: string[] = [];
  if (input.executor === "claude") {
    const mcpPatterns = [
      "mcp__*",
      ...getClaudeEnabledMcpNames(input.workdir).map((name) => `mcp__${name}__*`),
    ];
    const readTools = Array.from(
      new Set([
        "Read",
        "Glob",
        "Grep",
        "Skill",
        "ToolSearch",
        "ListMcpResourcesTool",
        "ReadMcpResourceTool",
        "ReadMcpResourceDirTool",
        ...mcpPatterns,
      ])
    );
    args.push(
      "-p",
      "--output-format",
      "text",
      "--setting-sources",
      "user,project,local",
      "--permission-mode",
      "plan",
      "--permission-prompts",
      "none",
      "--allowedTools",
      readTools.join(",")
    );
    if (input.model?.trim()) args.push("--model", input.model.trim());
    if (input.reasoningEffort?.trim()) args.push("--effort", input.reasoningEffort.trim());
  } else {
    args.push("exec", "--trust", "--skip-git-repo-check", "-s", "read-only", "-C", input.workdir);
    if (input.model?.trim()) args.push("-m", input.model.trim());
    if (input.reasoningEffort?.trim()) args.push("-c", `model_reasoning_effort="${input.reasoningEffort.trim()}"`);
    args.push("-");
  }

  const env = { ...process.env };
  if (input.executor === "claude") {
    delete env.CLAUDECODE;
    delete env.CLAUDE_CODE_SIMPLE;
    delete env.CLAUDE_CODE_SAFE_MODE;
  }

  const invocation = buildSpawnInvocation(binInfo.path, args);

  const rawOut = await new Promise<string>((resolve, reject) => {
    const child = spawn(invocation.command, invocation.args, {
      cwd: input.workdir,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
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
    tasks: parsed.tasks.map((t, i) => {
      const deps = Array.isArray(t.dependsOnIndices)
        ? t.dependsOnIndices.filter((n): n is number => typeof n === "number" && Number.isInteger(n))
        : [];
      return {
        title: String(t.title || `子任务 ${i + 1}`),
        role: typeof t.role === "string" && t.role.trim() ? t.role.trim() : undefined,
        description: String(t.description || ""),
        prompt: String(t.prompt || ""),
        acceptanceCriteria: String(t.acceptanceCriteria || ""),
        executor: t.executor === "claude" ? "claude" : t.executor === "codex" ? "codex" : defExec,
        sandbox:
          t.sandbox === "read-only" || t.sandbox === "danger-full-access"
            ? t.sandbox
            : defSandbox,
        dependsOnIndices: deps,
        injectUpstreamContext:
          typeof t.injectUpstreamContext === "boolean" ? t.injectUpstreamContext : deps.length > 0,
      };
    }),
  };
}
