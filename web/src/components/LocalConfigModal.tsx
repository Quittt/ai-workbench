import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Cpu,
  FileCode2,
  Plug,
  Puzzle,
  RefreshCw,
  Sparkles,
  X,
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

interface Props {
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

export const LocalConfigModal: React.FC<Props> = ({
  initialTab = "codex",
  executors,
  localConfigs,
  workdir,
  onClose,
  onRefreshed,
  onToast,
}) => {
  const [tab, setTab] = useState<ExecutorType>(initialTab);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const cfg: LocalExecutorConfig = tab === "claude" ? localConfigs.claude : localConfigs.codex;
  const bin = tab === "claude" ? executors.claude : executors.codex;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.refreshLocalConfigs(workdir);
      onRefreshed();
      onToast("success", "已重新读取本地 Claude Code 与 Codex 配置");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const enabledMcps = cfg.mcpServers.filter((m) => m.enabled);

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog" style={{ maxWidth: 740, maxHeight: "88vh" }}>
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Cpu size={16} style={{ color: "var(--accent)" }} />
            <h3>本地执行器配置 · 模型 / 思考等级 / MCP / Skills</h3>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button className="btn btn-sm" onClick={handleRefresh} disabled={refreshing}>
              <RefreshCw size={12} className={refreshing ? "spin" : ""} /> {refreshing ? "读取中..." : "重新读取"}
            </button>
            <button className="btn btn-ghost btn-icon-sm" onClick={onClose} aria-label="关闭">
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Switcher tabs */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${tab === "codex" ? "active" : ""}`}
              onClick={() => setTab("codex")}
            >
              Codex CLI ({localConfigs.codex.mcpServers.filter((m) => m.enabled).length} MCP ·{" "}
              {localConfigs.codex.skills.length} Skills)
            </button>
            <button
              type="button"
              className={`seg-btn ${tab === "claude" ? "active" : ""}`}
              onClick={() => setTab("claude")}
            >
              Claude Code ({localConfigs.claude.mcpServers.filter((m) => m.enabled).length} MCP ·{" "}
              {localConfigs.claude.skills.length} Skills)
            </button>
          </div>
          {localConfigs.workdir && (
            <span className="mono-chip" title={`当前扫描项目目录: ${localConfigs.workdir}`}>
              项目: {localConfigs.workdir}
            </span>
          )}
        </div>

        {/* Summary cards */}
        <div className="cfg-grid">
          <div className="cfg-card">
            <div className="cfg-card-label">CLI 可执行文件</div>
            <div className="cfg-card-value">
              <span className={`dot ${bin.available ? "dot-ok" : "dot-err"}`} />
              <strong>{bin.available ? shortVersion(bin.version) : "不可用"}</strong>
              <span className="mono-chip">{bin.source}</span>
            </div>
            <div className="cfg-card-sub" title={bin.path || bin.error || ""}>
              {bin.path || bin.error || "未检测到"}
            </div>
          </div>

          <div className="cfg-card">
            <div className="cfg-card-label">本地默认模型 & 思考等级</div>
            <div className="cfg-card-value">
              <Brain size={13} style={{ color: "var(--accent)" }} />
              <strong>{cfg.defaultModel || "CLI 内置默认"}</strong>
              {cfg.defaultReasoningEffort && (
                <span className="mono-chip">{formatEffortLabel(cfg.defaultReasoningEffort)}</span>
              )}
            </div>
            <div className="cfg-card-sub">
              {cfg.hasAuth ? "✓ 已检测鉴权配置" : "⚠ 未检测到鉴权凭据"}
              {cfg.baseUrl ? ` · ${cfg.baseUrl}` : ""}
            </div>
          </div>
        </div>

        {/* Guarantees banner */}
        <div className="cfg-guarantee-box">
          <CheckCircle2 size={14} style={{ color: "var(--success-fg)", flexShrink: 0, marginTop: 1 }} />
          <div>
            {tab === "claude" ? (
              <span>
                <strong>Claude Code 运行保障已开启：</strong>自动加载{" "}
                <code>--setting-sources user,project,local</code>，放行{" "}
                <code>Skill</code> 与所有 <code>mcp__*</code> 工具权限（含已配置服务器{" "}
                {enabledMcps.length > 0 ? enabledMcps.map((m) => m.name).join("、") : "自动发现"}
                ），并在 Git Worktree 隔离模式下透传项目级 MCP 配置。
              </span>
            ) : (
              <span>
                <strong>Codex CLI 运行保障已开启：</strong>执行与续跑自动附加{" "}
                <code>--trust</code> 信任当前工作区与 Git Worktree，完整继承本地{" "}
                <code>~/.codex/config.toml</code>、环境变量、MCP 服务与 Skills 目录。
              </span>
            )}
          </div>
        </div>

        {cfg.warnings.length > 0 && (
          <div className="cfg-warning-box">
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              {cfg.warnings.map((w, idx) => (
                <div key={idx}>{w}</div>
              ))}
            </div>
          </div>
        )}

        {/* Models & Thinking Levels */}
        <div className="cfg-section">
          <div className="cfg-section-title">
            <Brain size={13} /> 可选模型 ({cfg.models.length}) · 支持思考等级：
            {cfg.supportedReasoningEfforts.join(" / ")}
          </div>
          {cfg.models.length === 0 ? (
            <div className="cfg-empty">未读取到自定义模型列表，仍可在任务配置中手动输入模型名。</div>
          ) : (
            <div className="cfg-list">
              {cfg.models.map((m) => (
                <div key={m.id} className="cfg-item">
                  <div className="cfg-item-main">
                    <strong>{m.id}</strong>
                    <span className="mono-chip">{m.source}</span>
                    {m.defaultEffort && <span className="mono-chip">默认思考: {m.defaultEffort}</span>}
                  </div>
                  <div className="cfg-item-sub">
                    {m.label !== m.id ? `${m.label} · ` : ""}
                    {m.supportedEfforts && m.supportedEfforts.length > 0
                      ? `支持等级: ${m.supportedEfforts.join(", ")}`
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
            <Plug size={13} /> MCP 服务器 ({enabledMcps.length}/{cfg.mcpServers.length} 已启用)
          </div>
          {cfg.mcpServers.length === 0 ? (
            <div className="cfg-empty">
              未检测到本地 MCP 服务器配置（
              {tab === "claude" ? "~/.claude.json 或项目 .mcp.json" : "~/.codex/config.toml [mcp_servers]"}）。
            </div>
          ) : (
            <div className="cfg-list">
              {cfg.mcpServers.map((m) => (
                <div key={`${m.scope}:${m.name}`} className="cfg-item">
                  <div className="cfg-item-main">
                    <span className={`dot ${m.enabled ? "dot-ok" : "dot-err"}`} />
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
            <Sparkles size={13} /> 本地 Skills ({cfg.skills.length})
          </div>
          {cfg.skills.length === 0 ? (
            <div className="cfg-empty">
              未扫描到本地自定义 Skill（Claude Code 会同时加载其内置与插件 Skills）。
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
            <Puzzle size={13} /> 已配置插件 ({cfg.plugins.filter((p) => p.enabled).length}/{cfg.plugins.length}) &amp;{" "}
            <FileCode2 size={13} /> 配置文件 ({cfg.configFiles.length})
          </div>
          {cfg.plugins.length > 0 && (
            <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 6 }}>
              {cfg.plugins.map((p) => (
                <span key={p.name} className="mono-chip" style={{ opacity: p.enabled ? 1 : 0.5 }}>
                  {p.enabled ? "✓ " : "✕ "}
                  {p.name}
                </span>
              ))}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            {cfg.configFiles.map((f) => (
              <span key={f} className="cfg-item-sub" style={{ fontFamily: "var(--font-mono)" }}>
                • {f}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
