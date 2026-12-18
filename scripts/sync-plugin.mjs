import { execSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKBENCH_ROOT = path.resolve(__dirname, "..");
const PLUGIN_SRC_DIR = path.join(WORKBENCH_ROOT, "plugin");
const PLUGIN_DEST_DIR =
  process.env.AI_WORKBENCH_PLUGIN_DIR?.trim() ||
  path.join(os.homedir(), ".gemini", "config", "plugins", "codex-orchestrator");
const PORT = Number(process.env.AI_WORKBENCH_PORT) || 4318;
const DAEMON_URL = `http://127.0.0.1:${PORT}`;
const DATA_DIR =
  process.env.AI_WORKBENCH_DATA_DIR?.trim() ||
  path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "codex-orchestrator");

const args = new Set(process.argv.slice(2));
const restartOnly = args.has("--restart-only");
const forceRestart = args.has("--force");
const noRestart = args.has("--no-restart");
const forceDeps = args.has("--force-deps");

function run(cmd, cwd) {
  console.log(`\n> [${cwd}] ${cmd}`);
  execSync(cmd, { cwd, stdio: "inherit" });
}

function fileHash(filePath) {
  if (!fs.existsSync(filePath)) return "";
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function replaceDir(src, dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  copyDirRecursive(src, dest);
}

function ensureDependencies(dir, { omitDev = false } = {}) {
  const nodeModules = path.join(dir, "node_modules");
  const lockFile = path.join(dir, "package-lock.json");
  const stampFile = path.join(nodeModules, ".ai-workbench-lock.sha256");
  const targetHash = fileHash(lockFile) || fileHash(path.join(dir, "package.json"));
  const currentHash = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, "utf8").trim() : "";

  if (!forceDeps && fs.existsSync(nodeModules) && currentHash === targetHash) {
    return;
  }

  const hasLock = fs.existsSync(lockFile);
  const installCmd = hasLock
    ? omitDev
      ? "npm ci --omit=dev"
      : "npm ci"
    : omitDev
      ? "npm install --omit=dev"
      : "npm install";
  run(installCmd, dir);

  if (fs.existsSync(nodeModules)) {
    fs.writeFileSync(stampFile, targetHash, "utf8");
  }
}

async function getHealth() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`${DAEMON_URL}/api/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function killPid(pid) {
  if (!pid || pid === process.pid) return;
  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${pid} /F`, { stdio: "ignore" });
    } else {
      process.kill(pid, "SIGTERM");
    }
  } catch {
    // process may have already exited
  }
}

async function restartDaemon() {
  const health = await getHealth();
  if (health) {
    if (health.runningCount > 0 && !forceRestart) {
      console.log(
        `\n[skip restart] 守护进程 (PID ${health.pid}) 当前有 ${health.runningCount} 个正在运行的任务，已跳过重启以避免中断。可待任务结束后运行 npm run restart:daemon（或附加 --force）。`
      );
      return;
    }
    console.log(`\nStopping existing daemon (PID ${health.pid})...`);
    killPid(health.pid);
    const stopDeadline = Date.now() + 4000;
    while (Date.now() < stopDeadline) {
      await new Promise((r) => setTimeout(r, 200));
      if (!(await getHealth())) break;
    }
  }

  const installedDaemon = path.join(PLUGIN_DEST_DIR, "dist", "workbench", "daemon.mjs");
  const localDaemon = path.join(WORKBENCH_ROOT, "dist", "daemon.mjs");
  const daemonScript = fs.existsSync(installedDaemon) ? installedDaemon : localDaemon;

  if (!fs.existsSync(daemonScript)) {
    throw new Error(`未找到构建后的守护进程脚本：${daemonScript}`);
  }

  console.log(`\nStarting updated daemon: ${daemonScript}`);
  const child = spawn(
    process.execPath,
    [daemonScript, `--port=${PORT}`, `--data-dir=${DATA_DIR}`],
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
    await new Promise((r) => setTimeout(r, 250));
    const next = await getHealth();
    if (next) {
      console.log(
        `\n✓ AI Workbench daemon online: ${next.workbenchUrl} (PID ${next.pid}, v${next.version}, script: ${next.scriptPath || daemonScript})`
      );
      return;
    }
  }
  throw new Error(`重启守护进程超时（${DAEMON_URL} 未响应）`);
}

async function main() {
  if (!restartOnly) {
    if (!fs.existsSync(PLUGIN_SRC_DIR)) {
      throw new Error(`未找到插件源码目录：${PLUGIN_SRC_DIR}`);
    }

    // 1. Ensure root dependencies & build ai-workbench (daemon + full-screen web)
    ensureDependencies(WORKBENCH_ROOT);
    run("npm run build", WORKBENCH_ROOT);

    // 2. Ensure plugin build dependencies & build plugin (MCP server + sidebar UI)
    ensureDependencies(PLUGIN_SRC_DIR);
    run("npm run build", PLUGIN_SRC_DIR);

    // 3. Install / sync runtime bundle into Antigravity global plugins directory
    fs.mkdirSync(PLUGIN_DEST_DIR, { recursive: true });

    const rootFiles = ["plugin.json", "mcp_config.json", "package.json", "package-lock.json", "README.md"];
    for (const file of rootFiles) {
      const srcFile = path.join(PLUGIN_SRC_DIR, file);
      if (fs.existsSync(srcFile)) {
        fs.copyFileSync(srcFile, path.join(PLUGIN_DEST_DIR, file));
      }
    }

    replaceDir(path.join(PLUGIN_SRC_DIR, "assets"), path.join(PLUGIN_DEST_DIR, "assets"));
    replaceDir(path.join(PLUGIN_SRC_DIR, "skills"), path.join(PLUGIN_DEST_DIR, "skills"));

    const destDist = path.join(PLUGIN_DEST_DIR, "dist");
    fs.rmSync(destDist, { recursive: true, force: true });
    fs.mkdirSync(destDist, { recursive: true });

    fs.copyFileSync(
      path.join(PLUGIN_SRC_DIR, "dist", "server.mjs"),
      path.join(destDist, "server.mjs")
    );
    fs.copyFileSync(
      path.join(PLUGIN_SRC_DIR, "dist", "app.html"),
      path.join(destDist, "app.html")
    );

    const destWorkbench = path.join(destDist, "workbench");
    fs.mkdirSync(destWorkbench, { recursive: true });
    fs.copyFileSync(
      path.join(WORKBENCH_ROOT, "dist", "daemon.mjs"),
      path.join(destWorkbench, "daemon.mjs")
    );
    copyDirRecursive(
      path.join(WORKBENCH_ROOT, "dist", "web"),
      path.join(destWorkbench, "web")
    );

    // 4. Ensure runtime production dependencies in installed plugin directory
    ensureDependencies(PLUGIN_DEST_DIR, { omitDev: true });

    console.log(`\n✓ Installed ai-workbench plugin to ${PLUGIN_DEST_DIR}`);
  }

  if (!noRestart) {
    await restartDaemon();
  }

  if (!restartOnly) {
    console.log(
      "\n完成！首次安装请重启 Antigravity（或在 Plugins / Customizations 中确认已启用 ai-workbench）。"
    );
  }
}

main().catch((err) => {
  console.error("\n[install-plugin] Failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
