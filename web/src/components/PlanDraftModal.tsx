import React, { useState } from "react";
import { Sparkles, X, Plus, Trash2 } from "lucide-react";
import { api, type ConcurrencyMode, type DraftedPlan, type ExecutorType, type SandboxMode } from "../api";

interface Props {
  defaultWorkdir: string;
  defaultProjectId?: string | null;
  defaultExecutor: ExecutorType;
  defaultSandbox: SandboxMode;
  onClose: () => void;
  onCreated: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

export const PlanDraftModal: React.FC<Props> = ({
  defaultWorkdir,
  defaultProjectId,
  defaultExecutor,
  defaultSandbox,
  onClose,
  onCreated,
  onToast,
}) => {
  const [mode, setMode] = useState<"ai" | "manual">("ai");
  const [workdir, setWorkdir] = useState(defaultWorkdir);
  const [goal, setGoal] = useState("");
  const [title, setTitle] = useState("");
  const [draftCli, setDraftCli] = useState<ExecutorType>("claude");
  const [exec, setExec] = useState<ExecutorType>(defaultExecutor);
  const [sandbox, setSandbox] = useState<SandboxMode>(defaultSandbox);
  const [concurrencyMode, setConcurrencyMode] = useState<ConcurrencyMode>("parallel");
  const [maxConcurrency, setMaxConcurrency] = useState(3);
  const [useWorktree, setUseWorktree] = useState(true);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<DraftedPlan | null>(null);

  const handleDraft = async () => {
    if (!workdir.trim() || !goal.trim()) {
      onToast("error", "请先填写目标项目目录与需求描述");
      return;
    }
    setDrafting(true);
    try {
      const res = await api.draftPlan({
        workdir: workdir.trim(),
        goal: goal.trim(),
        executor: draftCli,
        defaultExecutor: exec,
        defaultSandbox: sandbox,
      });
      setDraft(res.draft);
      setTitle(res.draft.title);
      onToast("success", `已由本机 ${draftCli === "claude" ? "Claude Code" : "Codex"} 起草 ${res.draft.tasks.length} 个子任务`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setDrafting(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createPlan({
        projectId: defaultProjectId || undefined,
        title: (title || draft?.title || goal.slice(0, 28)).trim(),
        goal: (draft?.goal || goal || title).trim(),
        workdir: workdir.trim(),
        defaultExecutor: exec,
        defaultSandbox: sandbox,
        concurrencyMode,
        maxConcurrency,
        useWorktree,
        tasks:
          mode === "ai" && draft
            ? draft.tasks
            : [],
      });
      onCreated();
      onClose();
      onToast("success", "已创建新编排计划");
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-dialog" style={{ maxWidth: 660 }}>
        <div className="modal-head">
          <h3>新建编排计划</h3>
          <button className="btn btn-ghost btn-xs" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="seg-group" style={{ alignSelf: "flex-start" }}>
          <button type="button" className={`seg-btn ${mode === "ai" ? "active" : ""}`} onClick={() => setMode("ai")}>
            <Sparkles size={12} /> 本地 CLI 辅助起草拆解
          </button>
          <button type="button" className={`seg-btn ${mode === "manual" ? "active" : ""}`} onClick={() => setMode("manual")}>
            <Plus size={12} /> 手动新建空白计划
          </button>
        </div>

        <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="form-field">
            <label>目标项目目录（绝对路径）</label>
            <input type="text" value={workdir} onChange={(e) => setWorkdir(e.target.value)} placeholder="C:\path\to\project" required />
          </div>

          {mode === "manual" && (
            <div className="form-field">
              <label>计划标题</label>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：优化登录与单测" required />
            </div>
          )}

          <div className="form-field">
            <label>{mode === "ai" ? "你想完成什么需求？（本地只读 CLI 将自动读目录并拆解）" : "总体目标"}</label>
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="例如：为后端 API 补充输入校验中间件，并同步更新前端错误提示和单元测试"
              required
            />
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label>默认执行器</label>
              <select value={exec} onChange={(e) => setExec(e.target.value as ExecutorType)}>
                <option value="codex">Codex CLI</option>
                <option value="claude">Claude Code</option>
              </select>
            </div>
            <div className="form-field">
              <label>默认沙箱</label>
              <select value={sandbox} onChange={(e) => setSandbox(e.target.value as SandboxMode)}>
                <option value="workspace-write">workspace-write（推荐）</option>
                <option value="read-only">read-only</option>
                <option value="danger-full-access">danger-full-access</option>
              </select>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="form-field">
              <label>并发模式</label>
              <select value={concurrencyMode} onChange={(e) => setConcurrencyMode(e.target.value as ConcurrencyMode)}>
                <option value="parallel">并行多实例</option>
                <option value="serial">串行执行</option>
              </select>
            </div>
            <div className="form-field">
              <label>最大并发实例</label>
              <select value={maxConcurrency} onChange={(e) => setMaxConcurrency(Number(e.target.value))}>
                <option value={2}>2 实例</option>
                <option value={3}>3 实例</option>
                <option value={4}>4 实例</option>
                <option value={6}>6 实例</option>
              </select>
            </div>
          </div>

          <label className="toggle-check">
            <input type="checkbox" checked={useWorktree} onChange={(e) => setUseWorktree(e.target.checked)} />
            <span>启用 Git Worktree 独立分支隔离（并发写代码推荐）</span>
          </label>

          {mode === "ai" && (
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                background: "var(--bg-panel)",
                border: "1px solid var(--border-1)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>起草拆解引擎（只读）：</span>
                  <select className="inline-select" value={draftCli} onChange={(e) => setDraftCli(e.target.value as ExecutorType)}>
                    <option value="claude">Claude Code（快）</option>
                    <option value="codex">Codex CLI</option>
                  </select>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleDraft} disabled={drafting}>
                  <Sparkles size={12} /> {drafting ? "正在分析目录并拆解..." : draft ? "重新起草" : "一键起草任务拆解"}
                </button>
              </div>

              {draft && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="form-field">
                    <label>草案计划标题</label>
                    <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
                  </div>
                  {draft.tasks.map((t, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: 8,
                        borderRadius: 6,
                        background: "var(--bg-card)",
                        border: "1px solid var(--border-2)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className="rail-task-num">{idx + 1}</span>
                        <input
                          type="text"
                          value={t.title}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = { ...t, title: e.target.value };
                            setDraft({ ...draft, tasks: next });
                          }}
                        />
                        <select
                          className="inline-select"
                          value={t.executor}
                          onChange={(e) => {
                            const next = [...draft.tasks];
                            next[idx] = { ...t, executor: e.target.value as ExecutorType };
                            setDraft({ ...draft, tasks: next });
                          }}
                        >
                          <option value="codex">Codex</option>
                          <option value="claude">Claude</option>
                        </select>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          onClick={() => {
                            const next = draft.tasks.filter((_, i) => i !== idx);
                            setDraft({ ...draft, tasks: next });
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={t.prompt}
                        onChange={(e) => {
                          const next = [...draft.tasks];
                          next[idx] = { ...t, prompt: e.target.value };
                          setDraft({ ...draft, tasks: next });
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={onClose}>
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={saving || (mode === "ai" && !draft)}
            >
              {saving ? "创建中..." : "创建并进入工作台"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
