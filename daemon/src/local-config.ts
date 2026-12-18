import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type {
  LocalConfigsSnapshot,
  LocalExecutorConfig,
  LocalMcpServerInfo,
  LocalPluginInfo,
  LocalSkillInfo,
  ModelOption,
} from "./types.js";

const DEFAULT_CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const DEFAULT_CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

function normalizePathKey(p: string): string {
  return path.resolve(p).replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "");
}

function safeReadJson(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stripTomlComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
    } else if (ch === "'") {
      inSingle = true;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlKeySegments(raw: string): string[] {
  const segments: string[] = [];
  let i = 0;
  const s = raw.trim();
  while (i < s.length) {
    while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === ".")) i += 1;
    if (i >= s.length) break;

    if (s[i] === '"' || s[i] === "'") {
      const quote = s[i];
      i += 1;
      let buf = "";
      while (i < s.length && s[i] !== quote) {
        if (quote === '"' && s[i] === "\\" && i + 1 < s.length) {
          i += 1;
          buf += unescapeTomlChar(s[i]);
        } else {
          buf += s[i];
        }
        i += 1;
      }
      if (i < s.length && s[i] === quote) i += 1;
      segments.push(buf);
    } else {
      let buf = "";
      while (i < s.length && s[i] !== ".") {
        buf += s[i];
        i += 1;
      }
      const trimmed = buf.trim();
      if (trimmed) segments.push(trimmed);
    }
  }
  return segments;
}

function unescapeTomlChar(ch: string): string {
  switch (ch) {
    case "n":
      return "\n";
    case "r":
      return "\r";
    case "t":
      return "\t";
    case "\\":
      return "\\";
    case '"':
      return '"';
    default:
      return ch;
  }
}

function parseTomlValue(raw: string): unknown {
  const val = raw.trim();
  if (!val) return "";

  if (val.startsWith("'") && val.endsWith("'") && val.length >= 2) {
    return val.slice(1, -1);
  }

  if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
    let out = "";
    for (let i = 1; i < val.length - 1; i += 1) {
      if (val[i] === "\\" && i + 1 < val.length - 1) {
        i += 1;
        out += unescapeTomlChar(val[i]);
      } else {
        out += val[i];
      }
    }
    return out;
  }

  if (val === "true") return true;
  if (val === "false") return false;
  if (/^[+-]?\d+(\.\d+)?$/.test(val)) return Number(val);

  if (val.startsWith("[") && val.endsWith("]")) {
    const inner = val.slice(1, -1).trim();
    if (!inner) return [];
    const items: unknown[] = [];
    let cur = "";
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    let depth = 0;

    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (inDouble) {
        cur += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inDouble = false;
        continue;
      }
      if (inSingle) {
        cur += ch;
        if (ch === "'") inSingle = false;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        cur += ch;
      } else if (ch === "'") {
        inSingle = true;
        cur += ch;
      } else if (ch === "[" || ch === "{") {
        depth += 1;
        cur += ch;
      } else if (ch === "]" || ch === "}") {
        depth -= 1;
        cur += ch;
      } else if (ch === "," && depth === 0) {
        if (cur.trim()) items.push(parseTomlValue(cur));
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) items.push(parseTomlValue(cur));
    return items;
  }

  if (val.startsWith("{") && val.endsWith("}")) {
    const inner = val.slice(1, -1).trim();
    const obj: Record<string, unknown> = {};
    if (!inner) return obj;
    // Simple comma split at top-level
    let cur = "";
    let inSingle = false;
    let inDouble = false;
    let escaped = false;
    let depth = 0;
    const parts: string[] = [];
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (inDouble) {
        cur += ch;
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inDouble = false;
        continue;
      }
      if (inSingle) {
        cur += ch;
        if (ch === "'") inSingle = false;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        cur += ch;
      } else if (ch === "'") {
        inSingle = true;
        cur += ch;
      } else if (ch === "[" || ch === "{") {
        depth += 1;
        cur += ch;
      } else if (ch === "]" || ch === "}") {
        depth -= 1;
        cur += ch;
      } else if (ch === "," && depth === 0) {
        if (cur.trim()) parts.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) parts.push(cur);
    for (const part of parts) {
      const eq = findUnquotedChar(part, "=");
      if (eq === -1) continue;
      const ks = parseTomlKeySegments(part.slice(0, eq));
      if (ks.length > 0) {
        setNested(obj, ks, parseTomlValue(part.slice(eq + 1)));
      }
    }
    return obj;
  }

  return val;
}

function findUnquotedChar(line: string, target: string): number {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === target) return i;
  }
  return -1;
}

function setNested(root: Record<string, unknown>, pathSegments: string[], value: unknown): void {
  let cur: Record<string, unknown> = root;
  for (let i = 0; i < pathSegments.length - 1; i += 1) {
    const seg = pathSegments[i];
    const next = cur[seg];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      cur[seg] = {};
    }
    cur = cur[seg] as Record<string, unknown>;
  }
  const last = pathSegments[pathSegments.length - 1];
  if (last !== undefined) {
    cur[last] = value;
  }
}

function ensureTable(root: Record<string, unknown>, pathSegments: string[]): Record<string, unknown> {
  let cur: Record<string, unknown> = root;
  for (const seg of pathSegments) {
    const next = cur[seg];
    if (!next || typeof next !== "object" || Array.isArray(next)) {
      cur[seg] = {};
    }
    cur = cur[seg] as Record<string, unknown>;
  }
  return cur;
}

export function parseSimpleToml(raw: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  let currentTable: Record<string, unknown> = root;
  const lines = raw.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const stripped = stripTomlComment(lines[i]).trim();
    if (!stripped) continue;

    // Section header [a.b."c"]
    if (stripped.startsWith("[") && stripped.endsWith("]") && !stripped.startsWith("[[")) {
      const header = stripped.slice(1, -1).trim();
      const segs = parseTomlKeySegments(header);
      if (segs.length > 0) {
        currentTable = ensureTable(root, segs);
      }
      continue;
    }

    const eqIdx = findUnquotedChar(stripped, "=");
    if (eqIdx === -1) continue;

    const keyPart = stripped.slice(0, eqIdx).trim();
    let valPart = stripped.slice(eqIdx + 1).trim();

    // Handle multi-line arrays
    if (valPart.startsWith("[") && !valPart.endsWith("]")) {
      while (i + 1 < lines.length && !valPart.trimEnd().endsWith("]")) {
        i += 1;
        const nextChunk = stripTomlComment(lines[i]).trim();
        if (nextChunk) valPart += ` ${nextChunk}`;
      }
    }

    const keySegs = parseTomlKeySegments(keyPart);
    if (keySegs.length === 0) continue;
    setNested(currentTable, keySegs, parseTomlValue(valPart));
  }

  return root;
}

function parseSkillFrontmatter(filePath: string): { name?: string; description?: string } {
  try {
    const raw = fs.readFileSync(filePath, "utf8").slice(0, 4096);
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!match) return {};
    const body = match[1];
    let name: string | undefined;
    let description: string | undefined;
    for (const line of body.split(/\r?\n/)) {
      const nMatch = line.match(/^name:\s*(.+)$/i);
      if (nMatch && !name) {
        name = nMatch[1].trim().replace(/^["']|["']$/g, "");
      }
      const dMatch = line.match(/^description:\s*(.+)$/i);
      if (dMatch && !description) {
        description = dMatch[1].trim().replace(/^["']|["']$/g, "");
      }
    }
    return { name, description };
  } catch {
    return {};
  }
}

function scanSkillsDirectory(
  dirPath: string,
  scope: LocalSkillInfo["scope"],
  skipDotEntries = true
): LocalSkillInfo[] {
  const results: LocalSkillInfo[] = [];
  if (!dirPath || !fs.existsSync(dirPath)) return results;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (skipDotEntries && entry.name.startsWith(".")) continue;
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const skillMd = path.join(fullPath, "SKILL.md");
        if (fs.existsSync(skillMd)) {
          const fm = parseSkillFrontmatter(skillMd);
          results.push({
            name: fm.name || entry.name,
            description: fm.description,
            scope,
            path: skillMd,
          });
        }
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        const fm = parseSkillFrontmatter(fullPath);
        results.push({
          name: fm.name || entry.name.replace(/\.md$/i, ""),
          description: fm.description,
          scope,
          path: fullPath,
        });
      }
    }
  } catch {
    // ignore unreadable dirs
  }
  return results;
}

function sortEfforts(efforts: Iterable<string>): string[] {
  const uniq = Array.from(new Set(Array.from(efforts).map((e) => e.trim()).filter(Boolean)));
  uniq.sort((a, b) => {
    const ia = EFFORT_ORDER.indexOf(a.toLowerCase());
    const ib = EFFORT_ORDER.indexOf(b.toLowerCase());
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
  return uniq;
}

function dedupeModels(models: ModelOption[]): ModelOption[] {
  const map = new Map<string, ModelOption>();
  for (const m of models) {
    const key = m.id.trim();
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...m, id: key });
    } else {
      // Merge richer info (prefer catalog/local-config over alias, keep efforts)
      map.set(key, {
        ...existing,
        label: existing.label.length >= m.label.length ? existing.label : m.label,
        description: existing.description || m.description,
        defaultEffort: existing.defaultEffort || m.defaultEffort,
        supportedEfforts:
          existing.supportedEfforts && existing.supportedEfforts.length > 0
            ? existing.supportedEfforts
            : m.supportedEfforts,
      });
    }
  }
  return Array.from(map.values());
}

function dedupeSkills(skills: LocalSkillInfo[]): LocalSkillInfo[] {
  const seen = new Set<string>();
  const out: LocalSkillInfo[] = [];
  for (const s of skills) {
    const key = `${s.scope}:${s.name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function extractMcpServerInfo(
  name: string,
  raw: Record<string, unknown>,
  scope: "user" | "project",
  disabledSet?: Set<string>
): LocalMcpServerInfo {
  const url = typeof raw.url === "string" ? raw.url : "";
  const command = typeof raw.command === "string" ? raw.command : "";
  const rawType = typeof raw.type === "string" ? raw.type.toLowerCase() : "";
  let transport: LocalMcpServerInfo["transport"] = "unknown";
  if (rawType === "stdio" || (!rawType && command)) transport = "stdio";
  else if (rawType === "http" || rawType === "streamable-http" || rawType === "streamable_http") transport = "http";
  else if (rawType === "sse") transport = "sse";
  else if (url) transport = "http";

  const enabled =
    raw.enabled !== false &&
    raw.disabled !== true &&
    !(disabledSet && disabledSet.has(name));

  return {
    name,
    transport,
    target: command || url || "(configured)",
    scope,
    enabled,
  };
}

export function getCodexHomeDir(): string {
  const envHome = process.env.CODEX_HOME?.trim();
  if (envHome) return envHome;
  return path.join(os.homedir(), ".codex");
}

export function readLocalCodexConfig(workdir?: string | null): LocalExecutorConfig {
  const home = os.homedir();
  const codexHome = getCodexHomeDir();
  const userConfigPath = path.join(codexHome, "config.toml");
  const projectConfigPath = workdir ? path.join(workdir, ".codex", "config.toml") : null;

  const configFiles: string[] = [];
  const warnings: string[] = [];
  let userCfg: Record<string, unknown> = {};
  let projectCfg: Record<string, unknown> = {};

  if (fs.existsSync(userConfigPath)) {
    configFiles.push(userConfigPath);
    try {
      userCfg = parseSimpleToml(fs.readFileSync(userConfigPath, "utf8"));
    } catch (err) {
      warnings.push(`解析 ~/.codex/config.toml 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    warnings.push(`未找到本地 Codex 配置文件：${userConfigPath}`);
  }

  if (projectConfigPath && fs.existsSync(projectConfigPath)) {
    configFiles.push(projectConfigPath);
    try {
      projectCfg = parseSimpleToml(fs.readFileSync(projectConfigPath, "utf8"));
    } catch (err) {
      warnings.push(`解析项目 .codex/config.toml 失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const defaultModel =
    (typeof projectCfg.model === "string" && projectCfg.model.trim()) ||
    (typeof userCfg.model === "string" && userCfg.model.trim()) ||
    null;

  const defaultReasoningEffort =
    (typeof projectCfg.model_reasoning_effort === "string" && projectCfg.model_reasoning_effort.trim()) ||
    (typeof userCfg.model_reasoning_effort === "string" && userCfg.model_reasoning_effort.trim()) ||
    null;

  const provider =
    (typeof projectCfg.model_provider === "string" && projectCfg.model_provider.trim()) ||
    (typeof userCfg.model_provider === "string" && userCfg.model_provider.trim()) ||
    null;

  let baseUrl: string | null = null;
  let hasAuth = Boolean(process.env.OPENAI_API_KEY || fs.existsSync(path.join(codexHome, "auth.json")));

  const providersObj =
    (userCfg.model_providers && typeof userCfg.model_providers === "object"
      ? (userCfg.model_providers as Record<string, unknown>)
      : {}) as Record<string, unknown>;
  if (provider && providersObj[provider] && typeof providersObj[provider] === "object") {
    const pObj = providersObj[provider] as Record<string, unknown>;
    if (typeof pObj.base_url === "string") baseUrl = pObj.base_url;
    if (
      typeof pObj.experimental_bearer_token === "string" && pObj.experimental_bearer_token.trim() ||
      typeof pObj.api_key === "string" && pObj.api_key.trim() ||
      pObj.requires_openai_auth === false
    ) {
      hasAuth = true;
    }
  }

  // Models from catalog + config.toml
  const models: ModelOption[] = [];
  const effortPool = new Set<string>(DEFAULT_CODEX_EFFORTS);

  const configuredCatalogPath =
    typeof userCfg.model_catalog_json === "string" && userCfg.model_catalog_json.trim()
      ? userCfg.model_catalog_json.trim()
      : path.join(codexHome, "cc-switch-model-catalog.json");

  if (configuredCatalogPath && fs.existsSync(configuredCatalogPath)) {
    configFiles.push(configuredCatalogPath);
    const catalog = safeReadJson(configuredCatalogPath);
    const catModels = Array.isArray(catalog?.models) ? catalog.models : [];
    for (const entry of catModels) {
      if (!entry || typeof entry !== "object") continue;
      const m = entry as Record<string, unknown>;
      const slug = typeof m.slug === "string" ? m.slug.trim() : "";
      if (!slug) continue;
      const displayName = typeof m.display_name === "string" && m.display_name.trim() ? m.display_name.trim() : slug;
      const defEffort =
        typeof m.default_reasoning_level === "string" && m.default_reasoning_level.trim()
          ? m.default_reasoning_level.trim()
          : undefined;
      const supported: string[] = [];
      if (Array.isArray(m.supported_reasoning_levels)) {
        for (const r of m.supported_reasoning_levels) {
          if (r && typeof r === "object" && typeof (r as Record<string, unknown>).effort === "string") {
            const eff = String((r as Record<string, unknown>).effort).trim();
            if (eff) {
              supported.push(eff);
              effortPool.add(eff);
            }
          }
        }
      }
      models.push({
        id: slug,
        label: displayName === slug ? slug : `${displayName} (${slug})`,
        description: typeof m.description === "string" ? m.description : undefined,
        source: "catalog",
        defaultEffort: defEffort,
        supportedEfforts: supported.length > 0 ? sortEfforts(supported) : undefined,
      });
    }
  }

  if (defaultModel) {
    models.unshift({
      id: defaultModel,
      label: `${defaultModel} (本地默认)`,
      source: "local-config",
      defaultEffort: defaultReasoningEffort || undefined,
    });
  }
  if (defaultReasoningEffort) effortPool.add(defaultReasoningEffort);

  // Profiles models if defined
  if (userCfg.profiles && typeof userCfg.profiles === "object") {
    for (const [profName, profVal] of Object.entries(userCfg.profiles as Record<string, unknown>)) {
      if (!profVal || typeof profVal !== "object") continue;
      const p = profVal as Record<string, unknown>;
      if (typeof p.model === "string" && p.model.trim()) {
        models.push({
          id: p.model.trim(),
          label: `${p.model.trim()} (profile: ${profName})`,
          source: "local-config",
          defaultEffort: typeof p.model_reasoning_effort === "string" ? p.model_reasoning_effort : undefined,
        });
      }
    }
  }

  // MCP servers
  const mcpMap = new Map<string, LocalMcpServerInfo>();
  const addCodexMcp = (cfg: Record<string, unknown>, scope: "user" | "project") => {
    const servers = cfg.mcp_servers;
    if (!servers || typeof servers !== "object") return;
    for (const [name, raw] of Object.entries(servers as Record<string, unknown>)) {
      if (!raw || typeof raw !== "object") continue;
      mcpMap.set(name, extractMcpServerInfo(name, raw as Record<string, unknown>, scope));
    }
  };
  addCodexMcp(userCfg, "user");
  addCodexMcp(projectCfg, "project");

  // Skills: project -> user -> shared (~/.agents/skills) -> system
  const skills: LocalSkillInfo[] = [];
  if (workdir) {
    skills.push(...scanSkillsDirectory(path.join(workdir, ".codex", "skills"), "project"));
    skills.push(...scanSkillsDirectory(path.join(workdir, ".agents", "skills"), "project"));
  }
  skills.push(...scanSkillsDirectory(path.join(codexHome, "skills"), "user", true));
  skills.push(...scanSkillsDirectory(path.join(home, ".agents", "skills"), "shared", true));
  skills.push(...scanSkillsDirectory(path.join(codexHome, "skills", ".system"), "system", true));

  // Plugins
  const plugins: LocalPluginInfo[] = [];
  if (userCfg.plugins && typeof userCfg.plugins === "object") {
    for (const [name, raw] of Object.entries(userCfg.plugins as Record<string, unknown>)) {
      if (!raw || typeof raw !== "object") continue;
      const p = raw as Record<string, unknown>;
      plugins.push({
        name,
        enabled: p.enabled !== false,
        source: name.includes("@") ? name.split("@")[1] : undefined,
      });
    }
  }

  return {
    executor: "codex",
    configFiles,
    defaultModel,
    defaultReasoningEffort,
    provider,
    baseUrl,
    hasAuth,
    models: dedupeModels(models),
    supportedReasoningEfforts: sortEfforts(effortPool),
    mcpServers: Array.from(mcpMap.values()),
    skills: dedupeSkills(skills),
    plugins,
    warnings,
    loadedAt: new Date().toISOString(),
  };
}

export function readLocalClaudeConfig(workdir?: string | null): LocalExecutorConfig {
  const home = os.homedir();
  const claudeDir = path.join(home, ".claude");
  const userSettingsPath = path.join(claudeDir, "settings.json");
  const userLocalSettingsPath = path.join(claudeDir, "settings.local.json");
  const claudeJsonPath = path.join(home, ".claude.json");
  const projectSettingsPath = workdir ? path.join(workdir, ".claude", "settings.json") : null;
  const projectLocalSettingsPath = workdir ? path.join(workdir, ".claude", "settings.local.json") : null;
  const projectMcpJsonPath = workdir ? path.join(workdir, ".mcp.json") : null;

  const configFiles: string[] = [];
  const warnings: string[] = [];

  const settingsLayers: Array<Record<string, unknown>> = [];
  for (const fp of [userSettingsPath, userLocalSettingsPath, projectSettingsPath, projectLocalSettingsPath]) {
    if (!fp || !fs.existsSync(fp)) continue;
    configFiles.push(fp);
    const parsed = safeReadJson(fp);
    if (parsed) settingsLayers.push(parsed);
    else warnings.push(`无法解析 JSON 配置文件：${fp}`);
  }

  if (!fs.existsSync(userSettingsPath)) {
    warnings.push(`未找到本地 Claude Code 配置文件：${userSettingsPath}`);
  }

  // Merge non-secret settings across user -> user.local -> project -> project.local
  const mergedEnv: Record<string, string> = {};
  let settingsModel: string | null = null;
  let settingsEffort: string | null = null;
  const modelSettings: Record<string, { effortLevel?: string }> = {};
  const enabledPlugins: Record<string, boolean> = {};
  let hasEnvAuth = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

  for (const layer of settingsLayers) {
    if (typeof layer.model === "string" && layer.model.trim()) {
      settingsModel = layer.model.trim();
    }
    if (typeof layer.effortLevel === "string" && layer.effortLevel.trim()) {
      settingsEffort = layer.effortLevel.trim();
    }
    if (layer.env && typeof layer.env === "object" && !Array.isArray(layer.env)) {
      for (const [k, v] of Object.entries(layer.env as Record<string, unknown>)) {
        if (typeof v !== "string") continue;
        if (/token|key|secret|password/i.test(k)) {
          if (v.trim()) hasEnvAuth = true;
          continue; // Never keep secret values in memory/snapshots
        }
        mergedEnv[k] = v;
      }
    }
    if (layer.modelSettings && typeof layer.modelSettings === "object") {
      for (const [mName, mCfg] of Object.entries(layer.modelSettings as Record<string, unknown>)) {
        if (!mCfg || typeof mCfg !== "object") continue;
        const eff = (mCfg as Record<string, unknown>).effortLevel;
        modelSettings[mName] = {
          effortLevel: typeof eff === "string" && eff.trim() ? eff.trim() : undefined,
        };
      }
    }
    if (layer.enabledPlugins && typeof layer.enabledPlugins === "object") {
      for (const [pName, val] of Object.entries(layer.enabledPlugins as Record<string, unknown>)) {
        enabledPlugins[pName] = Boolean(val);
      }
    }
  }

  const baseUrl = mergedEnv.ANTHROPIC_BASE_URL || process.env.ANTHROPIC_BASE_URL || null;
  const hasAuth = hasEnvAuth || fs.existsSync(path.join(claudeDir, ".credentials.json"));

  const defaultModel =
    settingsModel ||
    mergedEnv.ANTHROPIC_MODEL ||
    mergedEnv.ANTHROPIC_DEFAULT_SONNET_MODEL ||
    mergedEnv.ANTHROPIC_DEFAULT_OPUS_MODEL ||
    null;

  const defaultReasoningEffort =
    settingsEffort ||
    mergedEnv.CLAUDE_CODE_EFFORT_LEVEL ||
    (defaultModel && modelSettings[defaultModel]?.effortLevel) ||
    null;

  const models: ModelOption[] = [];
  if (defaultModel) {
    models.push({
      id: defaultModel,
      label: `${defaultModel} (本地默认)`,
      source: "local-config",
      defaultEffort: defaultReasoningEffort || undefined,
      supportedEfforts: DEFAULT_CLAUDE_EFFORTS,
    });
  }

  const envModelPairs: Array<[string, string]> = [
    ["ANTHROPIC_MODEL", "主模型"],
    ["ANTHROPIC_DEFAULT_OPUS_MODEL", "Opus 默认"],
    ["ANTHROPIC_DEFAULT_SONNET_MODEL", "Sonnet 默认"],
    ["ANTHROPIC_DEFAULT_HAIKU_MODEL", "Haiku 默认"],
    ["ANTHROPIC_DEFAULT_FABLE_MODEL", "Fable 默认"],
  ];
  for (const [envKey, roleLabel] of envModelPairs) {
    const val = mergedEnv[envKey]?.trim();
    if (val) {
      models.push({
        id: val,
        label: `${val} (${roleLabel})`,
        source: "local-config",
        supportedEfforts: DEFAULT_CLAUDE_EFFORTS,
      });
    }
  }

  for (const [mName, mCfg] of Object.entries(modelSettings)) {
    models.push({
      id: mName,
      label: mCfg.effortLevel ? `${mName} (effort=${mCfg.effortLevel})` : mName,
      source: "local-config",
      defaultEffort: mCfg.effortLevel,
      supportedEfforts: DEFAULT_CLAUDE_EFFORTS,
    });
  }

  // Built-in Claude CLI aliases annotated with local mappings
  const aliasPairs: Array<[string, string | undefined]> = [
    ["sonnet", mergedEnv.ANTHROPIC_DEFAULT_SONNET_MODEL],
    ["opus", mergedEnv.ANTHROPIC_DEFAULT_OPUS_MODEL],
    ["haiku", mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL],
    ["fable", mergedEnv.ANTHROPIC_DEFAULT_FABLE_MODEL],
  ];
  for (const [alias, mapped] of aliasPairs) {
    models.push({
      id: alias,
      label: mapped ? `${alias} → ${mapped}` : `${alias} (别名)`,
      source: "alias",
      supportedEfforts: DEFAULT_CLAUDE_EFFORTS,
    });
  }

  // MCP servers: ~/.claude.json (user + matching project), settings.json mcpServers, <workdir>/.mcp.json
  const mcpMap = new Map<string, LocalMcpServerInfo>();
  const disabledMcpNames = new Set<string>();

  if (fs.existsSync(claudeJsonPath)) {
    configFiles.push(claudeJsonPath);
    const claudeJson = safeReadJson(claudeJsonPath);
    if (claudeJson) {
      if (claudeJson.mcpServers && typeof claudeJson.mcpServers === "object") {
        for (const [name, raw] of Object.entries(claudeJson.mcpServers as Record<string, unknown>)) {
          if (!raw || typeof raw !== "object") continue;
          mcpMap.set(name, extractMcpServerInfo(name, raw as Record<string, unknown>, "user"));
        }
      }
      if (workdir && claudeJson.projects && typeof claudeJson.projects === "object") {
        const targetKey = normalizePathKey(workdir);
        for (const [projPath, projRaw] of Object.entries(claudeJson.projects as Record<string, unknown>)) {
          if (!projRaw || typeof projRaw !== "object") continue;
          if (normalizePathKey(projPath) !== targetKey) continue;
          const p = projRaw as Record<string, unknown>;
          if (Array.isArray(p.disabledMcpjsonServers)) {
            for (const d of p.disabledMcpjsonServers) {
              if (typeof d === "string") disabledMcpNames.add(d);
            }
          }
          if (p.mcpServers && typeof p.mcpServers === "object") {
            for (const [name, raw] of Object.entries(p.mcpServers as Record<string, unknown>)) {
              if (!raw || typeof raw !== "object") continue;
              mcpMap.set(name, extractMcpServerInfo(name, raw as Record<string, unknown>, "project", disabledMcpNames));
            }
          }
        }
      }
    }
  }

  for (const layer of settingsLayers) {
    if (layer.mcpServers && typeof layer.mcpServers === "object") {
      for (const [name, raw] of Object.entries(layer.mcpServers as Record<string, unknown>)) {
        if (!raw || typeof raw !== "object") continue;
        mcpMap.set(name, extractMcpServerInfo(name, raw as Record<string, unknown>, "user", disabledMcpNames));
      }
    }
  }

  if (projectMcpJsonPath && fs.existsSync(projectMcpJsonPath)) {
    configFiles.push(projectMcpJsonPath);
    const projMcp = safeReadJson(projectMcpJsonPath);
    if (projMcp?.mcpServers && typeof projMcp.mcpServers === "object") {
      for (const [name, raw] of Object.entries(projMcp.mcpServers as Record<string, unknown>)) {
        if (!raw || typeof raw !== "object") continue;
        mcpMap.set(name, extractMcpServerInfo(name, raw as Record<string, unknown>, "project", disabledMcpNames));
      }
    }
  }

  // Skills & Commands
  const skills: LocalSkillInfo[] = [];
  if (workdir) {
    skills.push(...scanSkillsDirectory(path.join(workdir, ".claude", "skills"), "project"));
    skills.push(...scanSkillsDirectory(path.join(workdir, ".claude", "commands"), "project"));
  }
  skills.push(...scanSkillsDirectory(path.join(claudeDir, "skills"), "user"));
  skills.push(...scanSkillsDirectory(path.join(claudeDir, "commands"), "user"));

  // Also check shared ~/.agents/skills so user has full visibility
  const sharedSkills = scanSkillsDirectory(path.join(home, ".agents", "skills"), "shared");
  const claudeOwnSkillNames = new Set(skills.map((s) => s.name.toLowerCase()));
  const missingInClaude = sharedSkills.filter((s) => !claudeOwnSkillNames.has(s.name.toLowerCase()));
  if (missingInClaude.length > 0) {
    warnings.push(
      `检测到 ~/.agents/skills 下有 ${missingInClaude.length} 个共享技能（${missingInClaude.map((s) => s.name).join("、")}）；Claude Code 默认读取 ~/.claude/skills 与项目 .claude/skills（同时自动加载内置与插件 Skills）。`
    );
  }
  skills.push(...sharedSkills);

  // Plugins
  const plugins: LocalPluginInfo[] = [];
  const installedPluginsPath = path.join(claudeDir, "plugins", "installed_plugins.json");
  if (fs.existsSync(installedPluginsPath)) {
    const inst = safeReadJson(installedPluginsPath);
    if (inst?.plugins && typeof inst.plugins === "object") {
      for (const pName of Object.keys(inst.plugins as Record<string, unknown>)) {
        plugins.push({
          name: pName,
          enabled: enabledPlugins[pName] !== false,
          source: pName.includes("@") ? pName.split("@")[1] : undefined,
        });
      }
    }
  }
  for (const [pName, isEnabled] of Object.entries(enabledPlugins)) {
    if (!plugins.some((p) => p.name === pName)) {
      plugins.push({ name: pName, enabled: isEnabled });
    }
  }

  const effortPool = new Set<string>(DEFAULT_CLAUDE_EFFORTS);
  if (defaultReasoningEffort) effortPool.add(defaultReasoningEffort);

  return {
    executor: "claude",
    configFiles,
    defaultModel,
    defaultReasoningEffort,
    provider: baseUrl ? "custom-anthropic" : "anthropic",
    baseUrl,
    hasAuth,
    models: dedupeModels(models),
    supportedReasoningEfforts: sortEfforts(effortPool),
    mcpServers: Array.from(mcpMap.values()),
    skills: dedupeSkills(skills),
    plugins,
    warnings,
    loadedAt: new Date().toISOString(),
  };
}

export function readLocalConfigs(workdir?: string | null): LocalConfigsSnapshot {
  return {
    workdir: workdir || null,
    codex: readLocalCodexConfig(workdir),
    claude: readLocalClaudeConfig(workdir),
  };
}

/**
 * Returns all enabled Claude MCP server names for the given workdir so we can
 * pre-authorize `mcp__<server>__*` in `--allowedTools` when running in non-interactive mode.
 */
export function getClaudeEnabledMcpNames(workdir?: string | null): string[] {
  const cfg = readLocalClaudeConfig(workdir);
  return cfg.mcpServers.filter((s) => s.enabled).map((s) => s.name);
}

/**
 * When Claude Code runs inside a Git worktree whose path differs from `baseWorkdir`,
 * project-scoped MCP configs (untracked `<baseWorkdir>/.mcp.json` or `~/.claude.json`
 * entries keyed under `projects[baseWorkdir].mcpServers`) would otherwise not match
 * the worktree CWD. This helper returns `--mcp-config` file paths to pass alongside
 * normal user/project settings (WITHOUT `--strict-mcp-config`, so user MCP servers remain active).
 */
export function getClaudeWorktreeMcpConfigFiles(
  baseWorkdir: string,
  effectiveWorkdir: string,
  dataDir: string
): string[] {
  if (!baseWorkdir || !effectiveWorkdir) return [];
  if (normalizePathKey(baseWorkdir) === normalizePathKey(effectiveWorkdir)) return [];

  const extraConfigs: string[] = [];

  // 1. Untracked <baseWorkdir>/.mcp.json missing in worktree
  const baseMcpJson = path.join(baseWorkdir, ".mcp.json");
  const wtMcpJson = path.join(effectiveWorkdir, ".mcp.json");
  if (fs.existsSync(baseMcpJson) && !fs.existsSync(wtMcpJson)) {
    extraConfigs.push(baseMcpJson);
  }

  // 2. Project-scoped mcpServers stored in ~/.claude.json under baseWorkdir
  const claudeJsonPath = path.join(os.homedir(), ".claude.json");
  const claudeJson = safeReadJson(claudeJsonPath);
  if (claudeJson?.projects && typeof claudeJson.projects === "object") {
    const targetKey = normalizePathKey(baseWorkdir);
    const mergedProjectServers: Record<string, unknown> = {};
    for (const [projPath, projRaw] of Object.entries(claudeJson.projects as Record<string, unknown>)) {
      if (!projRaw || typeof projRaw !== "object") continue;
      if (normalizePathKey(projPath) !== targetKey) continue;
      const p = projRaw as Record<string, unknown>;
      if (p.mcpServers && typeof p.mcpServers === "object") {
        Object.assign(mergedProjectServers, p.mcpServers as Record<string, unknown>);
      }
    }
    if (Object.keys(mergedProjectServers).length > 0) {
      try {
        const runtimeDir = path.join(dataDir, "runtime-mcp");
        fs.mkdirSync(runtimeDir, { recursive: true });
        const hash = crypto.createHash("sha1").update(targetKey).digest("hex").slice(0, 10);
        const outFile = path.join(runtimeDir, `claude-proj-${hash}.json`);
        fs.writeFileSync(outFile, JSON.stringify({ mcpServers: mergedProjectServers }, null, 2), "utf8");
        extraConfigs.push(outFile);
      } catch {
        // ignore write failure
      }
    }
  }

  return extraConfigs;
}

/**
 * When running in a Git worktree, ensures untracked project-level `.claude/skills` or
 * `.claude/commands` or `.codex/skills` or `.agents/skills` can still be discovered by
 * returning readable extra skill directories (for Claude `--add-dir` or warnings).
 */
export function hasUntrackedClaudeProjectSkills(baseWorkdir: string, effectiveWorkdir: string): boolean {
  if (!baseWorkdir || !effectiveWorkdir) return false;
  if (normalizePathKey(baseWorkdir) === normalizePathKey(effectiveWorkdir)) return false;
  const candidates = [
    path.join(".claude", "skills"),
    path.join(".claude", "commands"),
  ];
  for (const rel of candidates) {
    if (fs.existsSync(path.join(baseWorkdir, rel)) && !fs.existsSync(path.join(effectiveWorkdir, rel))) {
      return true;
    }
  }
  return false;
}
