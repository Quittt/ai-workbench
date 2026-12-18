import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = Number(process.env.AI_WORKBENCH_PORT) || 4318;
export const DAEMON_URL = process.env.AI_WORKBENCH_URL || `http://127.0.0.1:${DEFAULT_PORT}`;

const BUNDLED_DAEMON_SCRIPT = path.resolve(__dirname, "workbench", "daemon.mjs");

function resolveDaemonScript(): { scriptPath: string; tried: string[] } {
  const candidates = [
    process.env.AI_WORKBENCH_DAEMON?.trim() || "",
    BUNDLED_DAEMON_SCRIPT,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return { scriptPath: candidate, tried: candidates };
    }
  }
  return { scriptPath: candidates[0] || BUNDLED_DAEMON_SCRIPT, tried: candidates };
}

export class DaemonClient {
  private startingPromise: Promise<void> | null = null;

  constructor(private readonly dataDir: string) {}

  private async isHealthy(): Promise<boolean> {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(`${DAEMON_URL}/api/health`, { signal: ctrl.signal });
      clearTimeout(timer);
      return res.ok;
    } catch {
      return false;
    }
  }

  public async ensureRunning(): Promise<void> {
    if (await this.isHealthy()) return;

    if (!this.startingPromise) {
      this.startingPromise = (async () => {
        const { scriptPath, tried } = resolveDaemonScript();
        if (!fs.existsSync(scriptPath)) {
          throw new Error(
            `未找到 AI Workbench 守护服务脚本。已尝试路径：\n- ${tried.join("\n- ")}`
          );
        }
        const child = spawn(
          process.execPath,
          [scriptPath, `--port=${DEFAULT_PORT}`, `--data-dir=${this.dataDir}`],
          {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
            env: { ...process.env },
          }
        );
        child.unref();

        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 220));
          if (await this.isHealthy()) return;
        }
        throw new Error(`自动拉起 AI Workbench 守护服务超时（${DAEMON_URL}）`);
      })().finally(() => {
        this.startingPromise = null;
      });
    }

    await this.startingPromise;
  }

  public async request<T = Record<string, unknown>>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    apiPath: string,
    body?: Record<string, unknown>,
    timeoutMs = 65000
  ): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
    await this.ensureRunning();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${DAEMON_URL}${apiPath}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const data = (await res.json()) as T & { error?: string };
      return { ok: res.ok, status: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  }
}
