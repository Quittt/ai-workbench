import React, { useState } from "react";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Cpu,
  FileCode2,
  Layers,
  Plug,
  Puzzle,
  RefreshCw,
} from "lucide-react";
import {
  api,
  shortVersion,
  type ExecutorsInfo,
  type ExecutorType,
  type LocalConfigsSnapshot,
  type LocalExecutorConfig,
} from "../api";
import { formatEffortLabel } from "./ModelEffortPicker";
import { ModalShell } from "./ui/ModalShell";

export interface LocalConfigModalProps {
  initialTab?: ExecutorType;
  executors: ExecutorsInfo;
  localConfigs: LocalConfigsSnapshot;
  workdir?: string | null;
  onClose: () => void;
  onRefreshed: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const SCOPE_LABELS: Record<string, string> = {
  project: "项目",
  user: "用户",
  shared: "共享 ~/.agents",
  system: "内置",
};

export const LocalConfigModal: React.FC<LocalConfigModalProps> = ({
  initialTab = "claude",
  executors,
  localConfigs,
  workdir,
  onClose,
  onRefreshed,
  onToast,
}) => {
  const [tab, setTab] = useState<ExecutorType>(initialTab);
  const [refreshing, setRefreshing] = useState(false);

  const cfg: LocalExecutorConfig = tab === "claude" ? localConfigs.claude : localConfigs.codex;
  const bin = tab === "claude" ? executors.claude : executors.codex;

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await api.refreshLocalConfigs(workdir);
      onRefreshed();
      onToast("success", "已重新读取本机 Claude Code 与 Codex CLI 配置");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const enabledMcps = cfg.mcpServers.filter((m) => m.enabled);
  const codexEnabledMcps = localConfigs.codex.mcpServers.filter((m) => m.enabled).length;
  const claudeEnabledMcps = localConfigs.claude.mcpServers.filter((m) => m.enabled).length;

  return (
    <ModalShell
      open
      onClose={onClose}
      size="lg"
      busy={refreshing}
      title="本机执行引擎配置"
      titleIcon={<Cpu size={16} strokeWidth={1.6} aria-hidden="true" />}
      headerActions={
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
        >
          <RefreshCw
            size={14}
            strokeWidth={1.6}
            className={refreshing ? "spin" : undefined}
            aria-hidden="true"
          />
          <span>{refreshing ? "读取中…" : "重新扫描"}</span>
        </button>
      }
    >
      {/* Switcher tabs */}
      <div className="popover-row" style={{ flexWrap: "wrap" }}>
        <div className="seg-group" role="tablist" aria-label="选择本机执行引擎">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "claude"}
            className={`seg-btn ${tab === "claude" ? "active" : ""}`}
            onClick={() => setTab("claude")}
          >
            <span className="dot dot-claude" aria-hidden="true" />
            <span>
              Claude Code · {claudeEnabledMcps} 个 MCP · {localConfigs.claude.skills.length} 个技能
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "codex"}
            className={`seg-btn ${tab === "codex" ? "active" : ""}`}
            onClick={() => setTab("codex")}
          >
            <span className="dot dot-codex" aria-hidden="true" />
            <span>
              Codex CLI · {codexEnabledMcps} 个 MCP · {localConfigs.codex.skills.length} 个技能
            </span>
          </button>
        </div>

        {localConfigs.workdir && (
          <span className="mono-chip" title={`当前扫描目录：${localConfigs.workdir}`}>
            目录：{localConfigs.workdir}
          </span>
        )}
      </div>

      {/* Summary cards */}
      <div className="cfg-grid">
        <div className="cfg-card">
          <div className="cfg-card-label">CLI 可执行文件</div>
          <div className="cfg-card-value">
            <span
              className={`dot ${bin.available ? "dot-ok" : "dot-err"}`}
              aria-hidden="true"
            />
            <strong>{bin.available ? shortVersion(bin.version) : "不可用"}</strong>
            <span className="mono-chip">{bin.source}</span>
          </div>
          <div className="cfg-card-sub" title={bin.path || bin.error || ""}>
            {bin.path || bin.error || "未检测到可执行文件"}
          </div>
        </div>

        <div className="cfg-card">
          <div className="cfg-card-label">本机默认模型与思考等级</div>
          <div className="cfg-card-value">
            <Brain size={14} strokeWidth={1.6} aria-hidden="true" />
            <strong>{cfg.defaultModel || "CLI 内置默认"}</strong>
            {cfg.defaultReasoningEffort && (
              <span className="mono-chip">{formatEffortLabel(cfg.defaultReasoningEffort)}</span>
            )}
          </div>
          <div className="cfg-card-sub">
            {cfg.hasAuth ? "已检测鉴权凭据" : "未检测到鉴权凭据"}
            {cfg.baseUrl ? ` · ${cfg.baseUrl}` : ""}
          </div>
        </div>
      </div>

      {/* Guarantees banner */}
      <div className="cfg-guarantee-box">
        <CheckCircle2
          size={16}
          strokeWidth={1.6}
          aria-hidden="true"
          style={{ color: "var(--success-fg)", flexShrink: 0, marginTop: 1 }}
        />
        <div>
          {tab === "claude" ? (
            <span>
              <strong>Claude Code 本地生态已完整保留：</strong>自动加载{" "}
              <code>--setting-sources user,project,local</code>，放行 <code>Skill</code> 与{" "}
              <code>mcp__*</code> 工具权限（
              {enabledMcps.length > 0 ? enabledMcps.map((m) => m.name).join("、") : "自动发现"}
              ），并在 Git Worktree 模式下自动透传项目级 MCP 配置。
            </span>
          ) : (
            <span>
              <strong>Codex CLI 本地生态已完整保留：</strong>执行与续跑自动信任当前空间与 Git
              Worktree，完整继承本地 <code>~/.codex/config.toml</code>、环境变量、MCP
              服务与技能目录。
            </span>
          )}
        </div>
      </div>

      {cfg.warnings.length > 0 && (
        <div className="cfg-warning-box" role="alert">
          <AlertTriangle
            size={16}
            strokeWidth={1.6}
            aria-hidden="true"
            style={{ flexShrink: 0, marginTop: 1 }}
          />
          <div>
            {cfg.warnings.map((w, idx) => (
              <div key={idx}>{w}</div>
            ))}
          </div>
        </div>
      )}

      {/* Models */}
      <div className="cfg-section">
        <div className="cfg-section-title">
          <Brain size={14} strokeWidth={1.6} aria-hidden="true" />
          <span>
            可选模型（{cfg.models.length}）· 支持思考等级：
            {cfg.supportedReasoningEfforts.join(" / ")}
          </span>
        </div>
        {cfg.models.length === 0 ? (
          <div className="cfg-empty">
            未读取到自定义模型列表，仍可在工作流或步骤设置中手动指定模型 ID。
          </div>
        ) : (
          <div className="cfg-list">
            {cfg.models.map((m) => (
              <div key={m.id} className="cfg-item">
                <div className="cfg-item-main">
                  <strong>{m.id}</strong>
                  <span className="mono-chip">{m.source}</span>
                  {m.defaultEffort && (
                    <span className="mono-chip">默认思考：{m.defaultEffort}</span>
                  )}
                </div>
                <div className="cfg-item-sub">
                  {m.label !== m.id ? `${m.label} · ` : ""}
                  {m.supportedEfforts && m.supportedEfforts.length > 0
                    ? `支持等级：${m.supportedEfforts.join(", ")}`
                    : ""}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* MCP Servers */}
      <div className="cfg-section">
        <div className="cfg-section-title">
          <Plug size={14} strokeWidth={1.6} aria-hidden="true" />
          <span>
            MCP 服务器（{enabledMcps.length}/{cfg.mcpServers.length} 已启用）
          </span>
        </div>
        {cfg.mcpServers.length === 0 ? (
          <div className="cfg-empty">
            未检测到本地 MCP 服务器配置（
            {tab === "claude"
              ? "~/.claude.json 或项目 .mcp.json"
              : "~/.codex/config.toml [mcp_servers]"}
            ）。
          </div>
        ) : (
          <div className="cfg-list">
            {cfg.mcpServers.map((m) => (
              <div key={`${m.scope}:${m.name}`} className="cfg-item">
                <div className="cfg-item-main">
                  <span
                    className={`dot ${m.enabled ? "dot-ok" : "dot-err"}`}
                    aria-hidden="true"
                  />
                  <strong>{m.name}</strong>
                  <span className="mono-chip">{m.transport}</span>
                  <span className="mono-chip">{SCOPE_LABELS[m.scope] || m.scope}</span>
                  {!m.enabled && <span className="status-badge status-skipped">已禁用</span>}
                </div>
                <div className="cfg-item-sub" title={m.target}>
                  {m.target}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Skills */}
      <div className="cfg-section">
        <div className="cfg-section-title">
          <Layers size={14} strokeWidth={1.6} aria-hidden="true" />
          <span>本地技能 Skills（{cfg.skills.length}）</span>
        </div>
        {cfg.skills.length === 0 ? (
          <div className="cfg-empty">
            未扫描到本地自定义技能（Claude Code 会同时加载其内置与插件技能）。
          </div>
        ) : (
          <div className="cfg-list">
            {cfg.skills.map((s) => (
              <div key={`${s.scope}:${s.name}`} className="cfg-item">
                <div className="cfg-item-main">
                  <strong>{s.name}</strong>
                  <span className="mono-chip">{SCOPE_LABELS[s.scope] || s.scope}</span>
                </div>
                {s.description && <div className="cfg-item-sub">{s.description}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Plugins & Config Files */}
      <div className="cfg-section">
        <div className="cfg-section-title">
          <Puzzle size={14} strokeWidth={1.6} aria-hidden="true" />
          <span>
            已配置插件（{cfg.plugins.filter((p) => p.enabled).length}/{cfg.plugins.length}）与
          </span>
          <FileCode2 size={14} strokeWidth={1.6} aria-hidden="true" />
          <span>配置文件（{cfg.configFiles.length}）</span>
        </div>
        {cfg.plugins.length > 0 && (
          <div className="role-presets">
            {cfg.plugins.map((p) => (
              <span
                key={p.name}
                className="mono-chip"
                style={{ opacity: p.enabled ? 1 : 0.55 }}
              >
                {p.enabled ? "已启用 · " : "已禁用 · "}
                {p.name}
              </span>
            ))}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {cfg.configFiles.map((f) => (
            <span key={f} className="cfg-item-sub" style={{ fontFamily: "var(--font-mono)" }}>
              {f}
            </span>
          ))}
        </div>
      </div>
    </ModalShell>
  );
};
