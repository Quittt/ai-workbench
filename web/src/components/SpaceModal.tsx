import React, { useId, useMemo, useState } from "react";
import {
  BookOpen,
  Code2,
  Compass,
  FolderCheck,
  FolderOpen,
  Library,
  Palette,
} from "lucide-react";
import {
  api,
  type ExecutorType,
  type ProjectSummary,
  type SandboxMode,
  type SpaceKind,
  type WorkbenchSnapshot,
} from "../api";
import { ModalShell } from "./ui/ModalShell";

export interface SpaceModalProps {
  /** When provided, modal opens in edit mode for this space */
  editingProject?: ProjectSummary | null;
  onClose: () => void;
  onSaved: (snapshot: WorkbenchSnapshot, project: ProjectSummary) => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const SPACE_OPTIONS: Array<{
  kind: SpaceKind;
  label: string;
  desc: string;
  placeholder: string;
  recommendedExecutor: ExecutorType;
  icon: React.ReactNode;
}> = [
  {
    kind: "general",
    label: "通用全能",
    desc: "脑暴、调研、自动化或混合任务",
    placeholder: "例如：个人全能工作台",
    recommendedExecutor: "claude",
    icon: <Compass size={14} strokeWidth={1.6} aria-hidden="true" />,
  },
  {
    kind: "research",
    label: "调研写作",
    desc: "行业研究、对比报告、PRD 与长文",
    placeholder: "例如：行业调研与内容创作",
    recommendedExecutor: "claude",
    icon: <BookOpen size={14} strokeWidth={1.6} aria-hidden="true" />,
  },
  {
    kind: "creative",
    label: "创意媒体",
    desc: "AI 视觉、短片分镜、配乐与素材制作",
    placeholder: "例如：AI 视觉与音视频工坊",
    recommendedExecutor: "claude",
    icon: <Palette size={14} strokeWidth={1.6} aria-hidden="true" />,
  },
  {
    kind: "knowledge",
    label: "知识库",
    desc: "资料提炼、Obsidian 归档与周期复盘",
    placeholder: "例如：个人知识库与复盘",
    recommendedExecutor: "claude",
    icon: <Library size={14} strokeWidth={1.6} aria-hidden="true" />,
  },
  {
    kind: "dev",
    label: "软件研发",
    desc: "代码实现、测试验证与 Git 分支隔离",
    placeholder: "例如：my-app",
    recommendedExecutor: "codex",
    icon: <Code2 size={14} strokeWidth={1.6} aria-hidden="true" />,
  },
];

export const SpaceModal: React.FC<SpaceModalProps> = ({
  editingProject = null,
  onClose,
  onSaved,
  onToast,
}) => {
  const isEdit = Boolean(editingProject);
  const initialKind: SpaceKind =
    editingProject?.kind ?? (editingProject?.isGitRepo ? "dev" : "general");

  const [kind, setKind] = useState<SpaceKind>(initialKind);
  const [name, setName] = useState(editingProject?.name ?? "");
  const [description, setDescription] = useState(editingProject?.description ?? "");
  const [dirMode, setDirMode] = useState<"managed" | "bind">(
    editingProject ? (editingProject.managedDir ? "managed" : "bind") : "managed"
  );
  const [path, setPath] = useState(editingProject?.path ?? "");
  const [defaultExecutor, setDefaultExecutor] = useState<ExecutorType>(
    editingProject?.defaultExecutor ?? "claude"
  );
  const [defaultSandbox, setDefaultSandbox] = useState<SandboxMode>(
    editingProject?.defaultSandbox ?? "workspace-write"
  );
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const formId = useId();
  const nameId = useId();
  const pathId = useId();
  const descId = useId();
  const execId = useId();
  const sandboxId = useId();

  const activeOpt = useMemo(
    () => SPACE_OPTIONS.find((o) => o.kind === kind) ?? SPACE_OPTIONS[0],
    [kind]
  );

  const handleSelectKind = (nextKind: SpaceKind) => {
    setKind(nextKind);
    setFormError(null);
    if (!isEdit) {
      const opt = SPACE_OPTIONS.find((o) => o.kind === nextKind);
      if (opt) setDefaultExecutor(opt.recommendedExecutor);
      if (nextKind === "dev") {
        setDirMode("bind");
      } else if (!path.trim()) {
        setDirMode("managed");
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setFormError(null);

    if (isEdit && editingProject) {
      if (!name.trim()) {
        setFormError("请填写工作空间名称");
        return;
      }
      setBusy(true);
      try {
        const res = await api.updateProject(editingProject.id, {
          name: name.trim(),
          kind,
          description: description.trim(),
          defaultExecutor,
          defaultSandbox,
        });
        onSaved(res.snapshot, res.project);
        onClose();
        onToast("success", `已更新工作空间「${res.project.name}」`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setFormError(msg);
        onToast("error", msg);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (dirMode === "managed" && !name.trim()) {
      setFormError("请填写工作空间名称");
      return;
    }
    if (dirMode === "bind" && !path.trim()) {
      setFormError("请填写要绑定的本地目录路径");
      return;
    }

    setBusy(true);
    try {
      const res = await api.createProject({
        name: name.trim() || undefined,
        kind,
        description: description.trim() || undefined,
        managedDir: dirMode === "managed",
        path: dirMode === "bind" ? path.trim() : undefined,
        defaultExecutor,
        defaultSandbox,
      });
      onSaved(res.snapshot, res.project);
      onClose();
      onToast("success", `已创建工作空间「${res.project.name}」`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFormError(msg);
      onToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell
      open
      onClose={onClose}
      title={isEdit ? "编辑工作空间" : "新建工作空间"}
      titleIcon={activeOpt.icon}
      size="md"
      busy={busy}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            form={formId}
            className="btn btn-primary btn-sm"
            disabled={busy}
          >
            {busy ? (isEdit ? "保存中…" : "创建中…") : isEdit ? "保存更改" : "创建工作空间"}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => void handleSubmit(e)}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
        noValidate
      >
        {formError && (
          <div className="field-error" role="alert">
            {formError}
          </div>
        )}

        <div className="form-field">
          <span className="field-label">
            空间场景类型（决定默认视图重心、快捷角色与推荐模板）
          </span>
          <div className="space-kind-grid" role="radiogroup" aria-label="空间场景类型">
            {SPACE_OPTIONS.map((opt) => {
              const selected = kind === opt.kind;
              return (
                <button
                  key={opt.kind}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`space-kind-card ${selected ? "active" : ""}`}
                  onClick={() => handleSelectKind(opt.kind)}
                  disabled={busy}
                >
                  <div className="space-kind-card-head">
                    <span className="space-kind-icon">{opt.icon}</span>
                    <span className="space-kind-name">{opt.label}</span>
                  </div>
                  <span className="space-kind-desc">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-field">
          <label htmlFor={nameId} className="field-label">
            空间名称{!isEdit && dirMode === "bind" ? "（可选，默认取目录名）" : ""}
          </label>
          <input
            id={nameId}
            type="text"
            className="wb-input"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder={activeOpt.placeholder}
            required={isEdit || dirMode === "managed"}
            disabled={busy}
            data-autofocus
          />
        </div>

        {!isEdit ? (
          <>
            <div className="form-field">
              <span className="field-label">产出目录方式</span>
              <div className="seg-group" role="group" aria-label="产出目录方式">
                <button
                  type="button"
                  className={`seg-btn ${dirMode === "managed" ? "active" : ""}`}
                  aria-pressed={dirMode === "managed"}
                  onClick={() => setDirMode("managed")}
                  disabled={busy}
                >
                  <FolderCheck size={14} strokeWidth={1.6} aria-hidden="true" />
                  <span>自动托管目录（推荐）</span>
                </button>
                <button
                  type="button"
                  className={`seg-btn ${dirMode === "bind" ? "active" : ""}`}
                  aria-pressed={dirMode === "bind"}
                  onClick={() => setDirMode("bind")}
                  disabled={busy}
                >
                  <FolderOpen size={14} strokeWidth={1.6} aria-hidden="true" />
                  <span>绑定本地已有目录</span>
                </button>
              </div>
            </div>

            {dirMode === "bind" && (
              <div className="form-field">
                <label htmlFor={pathId} className="field-label">
                  本地目录绝对路径（代码库、资料目录或 Obsidian 库）
                </label>
                <input
                  id={pathId}
                  type="text"
                  className="wb-input wb-input-mono"
                  value={path}
                  onChange={(e) => {
                    setPath(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={kind === "dev" ? "D:\\Projects\\my-app" : "D:\\Documents\\my-vault"}
                  required
                  disabled={busy}
                />
              </div>
            )}
          </>
        ) : (
          editingProject && (
            <div className="form-field">
              <span className="field-label">
                当前目录（{editingProject.managedDir ? "自动托管目录" : "已绑定本地目录"}）
              </span>
              <div className="popover-workdir" title={editingProject.path}>
                <span className="popover-workdir-text">{editingProject.path}</span>
              </div>
            </div>
          )
        )}

        <div className="form-grid-2">
          <div className="form-field">
            <label htmlFor={execId} className="field-label">
              空间默认执行引擎
            </label>
            <select
              id={execId}
              className="wb-select"
              value={defaultExecutor}
              onChange={(e) => setDefaultExecutor(e.target.value as ExecutorType)}
              disabled={busy}
            >
              <option value="claude">Claude Code</option>
              <option value="codex">Codex CLI</option>
            </select>
          </div>
          <div className="form-field">
            <label htmlFor={sandboxId} className="field-label">
              默认文件写入权限
            </label>
            <select
              id={sandboxId}
              className="wb-select"
              value={defaultSandbox}
              onChange={(e) => setDefaultSandbox(e.target.value as SandboxMode)}
              disabled={busy}
            >
              <option value="workspace-write">允许读写当前空间（推荐）</option>
              <option value="read-only">仅只读分析</option>
              <option value="danger-full-access">完全访问权限</option>
            </select>
          </div>
        </div>

        <div className="form-field">
          <label htmlFor={descId} className="field-label">
            空间备注（可选）
          </label>
          <input
            id={descId}
            type="text"
            className="wb-input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="简要记录这个空间的用途或目标…"
            disabled={busy}
          />
        </div>
      </form>
    </ModalShell>
  );
};
