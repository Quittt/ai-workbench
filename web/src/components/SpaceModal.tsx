import React, { useEffect, useState } from "react";
import { BookOpen, Code2, FolderOpen, Library, Palette, Sparkles, X } from "lucide-react";
import { api, type SpaceKind, type WorkbenchSnapshot } from "../api";

interface Props {
  onClose: () => void;
  onCreated: (snapshot: WorkbenchSnapshot) => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

const SPACE_OPTIONS: Array<{
  kind: SpaceKind;
  label: string;
  desc: string;
  placeholder: string;
  icon: React.ReactNode;
}> = [
  {
    kind: "general",
    label: "通用全能",
    desc: "脑暴、调研、自动化或混合任务",
    placeholder: "例如：个人全能工作台",
    icon: <Sparkles size={14} />,
  },
  {
    kind: "research",
    label: "调研写作",
    desc: "行业研究、报告、PRD 与文章",
    placeholder: "例如：行业调研与内容创作",
    icon: <BookOpen size={14} />,
  },
  {
    kind: "creative",
    label: "创意媒体",
    desc: "AI 图片、视频、音乐与分镜设计",
    placeholder: "例如：AI 视觉与音视频工坊",
    icon: <Palette size={14} />,
  },
  {
    kind: "knowledge",
    label: "知识库",
    desc: "笔记归档、Obsidian 库与总结",
    placeholder: "例如：个人知识库与复盘",
    icon: <Library size={14} />,
  },
  {
    kind: "dev",
    label: "软件研发",
    desc: "代码开发、测试与 Git 分支隔离",
    placeholder: "例如：my-app",
    icon: <Code2 size={14} />,
  },
];

export const SpaceModal: React.FC<Props> = ({ onClose, onCreated, onToast }) => {
  const [kind, setKind] = useState<SpaceKind>("general");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [dirMode, setDirMode] = useState<"managed" | "bind">("managed");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [busy, onClose]);

  const activeOpt = SPACE_OPTIONS.find((o) => o.kind === kind) ?? SPACE_OPTIONS[0];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (dirMode === "managed" && !name.trim()) {
      onToast("error", "请填写工作空间名称");
      return;
    }
    if (dirMode === "bind" && !path.trim()) {
      onToast("error", "请填写要绑定的本地目录路径");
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
      });
      onCreated(res.snapshot);
      onClose();
      onToast("success", `已创建工作空间「${res.project.name}」`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal-dialog" style={{ maxWidth: 540 }}>
        <div className="modal-head">
          <h3>新建工作空间</h3>
          <button
            type="button"
            className="btn btn-ghost btn-icon-sm"
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="form-field">
            <label>选择空间场景（将自动匹配 AI 规划视角与推荐模板）</label>
            <div className="space-kind-grid">
              {SPACE_OPTIONS.map((opt) => (
                <button
                  key={opt.kind}
                  type="button"
                  className={`space-kind-card ${kind === opt.kind ? "active" : ""}`}
                  onClick={() => {
                    setKind(opt.kind);
                    if (opt.kind === "dev") setDirMode("bind");
                  }}
                >
                  <div className="space-kind-card-head">
                    <span className="space-kind-icon">{opt.icon}</span>
                    <span className="space-kind-name">{opt.label}</span>
                  </div>
                  <span className="space-kind-desc">{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="form-field">
            <label>空间名称{dirMode === "bind" ? "（可选，默认取目录名）" : ""}</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={activeOpt.placeholder}
              required={dirMode === "managed"}
              autoFocus
            />
          </div>

          <div className="form-field">
            <label>产出目录方式</label>
            <div className="seg-group" style={{ alignSelf: "flex-start" }}>
              <button
                type="button"
                className={`seg-btn ${dirMode === "managed" ? "active" : ""}`}
                onClick={() => setDirMode("managed")}
              >
                <Sparkles size={11} /> 自动托管目录（推荐，免填路径）
              </button>
              <button
                type="button"
                className={`seg-btn ${dirMode === "bind" ? "active" : ""}`}
                onClick={() => setDirMode("bind")}
              >
                <FolderOpen size={11} /> 绑定已有本地目录
              </button>
            </div>
          </div>

          {dirMode === "bind" && (
            <div className="form-field">
              <label>本地目录绝对路径（支持代码库、资料文件夹或 Obsidian 库）</label>
              <input
                type="text"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder={kind === "dev" ? "D:\\Projects\\my-app" : "D:\\Documents\\my-vault"}
                required
              />
            </div>
          )}

          <div className="form-field">
            <label>空间备注（可选）</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简要记录这个空间的用途..."
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              {busy ? "创建中..." : "创建工作空间"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
