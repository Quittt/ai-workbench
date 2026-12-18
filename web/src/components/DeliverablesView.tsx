import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Paperclip,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { api, type TaskArtifact, type TaskItem } from "../api";
import { MarkdownRenderer } from "./MarkdownRenderer";

interface Props {
  task: TaskItem;
  onRefreshState: () => void;
  onToast: (kind: "info" | "success" | "error", text: string) => void;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DeliverablesView: React.FC<Props> = ({ task, onRefreshState, onToast }) => {
  const [selectedDocRelPath, setSelectedDocRelPath] = useState<string | null>(null);
  const [docContent, setDocContent] = useState<string | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docTruncated, setDocTruncated] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [lightboxImg, setLightboxImg] = useState<TaskArtifact | null>(null);

  const artifacts = task.artifacts ?? [];
  const imageArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "image"), [artifacts]);
  const videoArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "video"), [artifacts]);
  const audioArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "audio"), [artifacts]);
  const docArtifacts = useMemo(
    () => artifacts.filter((a) => a.kind === "markdown" || a.kind === "code"),
    [artifacts]
  );
  const otherArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "file"), [artifacts]);

  useEffect(() => {
    setSelectedDocRelPath(null);
    setDocContent(null);
  }, [task.id]);

  useEffect(() => {
    if (!lightboxImg) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setLightboxImg(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [lightboxImg]);

  const loadDoc = async (relPath: string) => {
    setSelectedDocRelPath(relPath);
    setDocLoading(true);
    try {
      const res = await api.getTaskFileText(task.id, relPath);
      setDocContent(res.content);
      setDocTruncated(res.truncated);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
      setSelectedDocRelPath(null);
      setDocContent(null);
    } finally {
      setDocLoading(false);
    }
  };

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await api.scanTaskArtifacts(task.id);
      onRefreshState();
      onToast("info", `已扫描到 ${res.artifacts.length} 个产出文件`);
    } catch (err) {
      onToast("error", err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const activeText = selectedDocRelPath ? docContent ?? "" : task.lastMessage ?? "";
  const activeIsMarkdown =
    !selectedDocRelPath || /\.(md|mdx|markdown|txt)$/i.test(selectedDocRelPath);

  const handleCopyText = async () => {
    if (!activeText.trim()) return;
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      onToast("success", "已复制当前成果内容");
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onToast("error", "复制失败");
    }
  };

  const handleExportMd = () => {
    if (!activeText.trim()) return;
    const blob = new Blob([activeText], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = selectedDocRelPath
      ? selectedDocRelPath.split("/").pop() || "deliverable.md"
      : `${task.title.replace(/[<>:"/\\|?*]+/g, "_") || "result"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasAnyContent = Boolean(task.lastMessage?.trim()) || artifacts.length > 0;

  if (!hasAnyContent) {
    return (
      <div className="deliv-empty">
        <div className="deliv-empty-icon">
          <Sparkles size={18} />
        </div>
        <div className="deliv-empty-title">
          {task.status === "running" ? "正在生成任务成果..." : "尚无交付成果"}
        </div>
        <p className="deliv-empty-desc">
          {task.status === "running"
            ? "完成后这里会自动渲染 Markdown 报告、图片、视频、音频和产出文件；你也可以切到「过程日志」查看实时进度。"
            : "点击下方按钮开始执行，完成后这里会自动呈现排版好的报告、媒体素材与产出文件。"}
        </p>
      </div>
    );
  }

  return (
    <div className="deliv-wrap">
      {task.errorMessage && <div className="log-banner log-banner-error">{task.errorMessage}</div>}
      {task.reviewNotes && (
        <div className="log-banner log-banner-info">
          <strong>验收备注：</strong>
          {task.reviewNotes}
        </div>
      )}

      {/* Toolbar: switch between AI summary & generated docs + actions */}
      <div className="deliv-toolbar">
        <div className="deliv-sources">
          <button
            type="button"
            className={`filter-pill ${selectedDocRelPath === null ? "active" : ""}`}
            onClick={() => setSelectedDocRelPath(null)}
          >
            <Sparkles size={11} />
            <span>最终答复</span>
          </button>
          {docArtifacts.slice(0, 6).map((art) => (
            <button
              key={art.id}
              type="button"
              className={`filter-pill ${selectedDocRelPath === art.relPath ? "active" : ""}`}
              onClick={() => void loadDoc(art.relPath)}
              title={art.relPath}
            >
              {art.kind === "markdown" ? <FileText size={11} /> : <FileCode2 size={11} />}
              <span>{art.name}</span>
            </button>
          ))}
        </div>

        <div className="deliv-actions">
          {activeText.trim() && (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => void handleCopyText()}
                title="复制当前内容"
              >
                {copied ? <Check size={11} style={{ color: "var(--success-fg)" }} /> : <Copy size={11} />}
                <span>{copied ? "已复制" : "复制"}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={handleExportMd}
                title="导出到本地文件"
              >
                <Download size={11} />
                <span>导出</span>
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-icon-sm"
            onClick={() => void handleScan()}
            disabled={scanning}
            title="重新扫描工作目录产出文件"
          >
            <RefreshCw size={11} className={scanning ? "spin" : ""} />
          </button>
        </div>
      </div>

      {/* Media Gallery: Images / Videos / Audio */}
      {(imageArtifacts.length > 0 || videoArtifacts.length > 0 || audioArtifacts.length > 0) && (
        <div className="deliv-media-section">
          {imageArtifacts.length > 0 && (
            <div className="deliv-img-grid">
              {imageArtifacts.map((img) => {
                const url = api.taskFileRawUrl(task.id, img.relPath);
                return (
                  <div
                    key={img.id}
                    className="deliv-img-card"
                    onClick={() => setLightboxImg(img)}
                    title={`点击放大预览 · ${img.relPath}`}
                  >
                    <img src={url} alt={img.name} loading="lazy" />
                    <div className="deliv-img-caption">
                      <span>
                        <ImageIcon size={10} /> {img.name}
                      </span>
                      <a
                        href={api.taskFileRawUrl(task.id, img.relPath, true)}
                        className="deliv-dl-icon"
                        onClick={(e) => e.stopPropagation()}
                        title="下载图片"
                      >
                        <Download size={11} />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {videoArtifacts.length > 0 && (
            <div className="deliv-av-list">
              {videoArtifacts.map((vid) => (
                <div key={vid.id} className="deliv-media-card">
                  <div className="deliv-media-head">
                    <span className="deliv-media-name">
                      <Film size={12} /> {vid.name}
                      {vid.sizeBytes ? <small>{formatBytes(vid.sizeBytes)}</small> : null}
                    </span>
                    <a
                      href={api.taskFileRawUrl(task.id, vid.relPath, true)}
                      className="btn btn-ghost btn-xs"
                    >
                      <Download size={11} /> 下载
                    </a>
                  </div>
                  <video
                    className="deliv-video"
                    controls
                    preload="metadata"
                    src={api.taskFileRawUrl(task.id, vid.relPath)}
                  />
                </div>
              ))}
            </div>
          )}

          {audioArtifacts.length > 0 && (
            <div className="deliv-av-list">
              {audioArtifacts.map((aud) => (
                <div key={aud.id} className="deliv-media-card">
                  <div className="deliv-media-head">
                    <span className="deliv-media-name">
                      <Music size={12} /> {aud.name}
                      {aud.sizeBytes ? <small>{formatBytes(aud.sizeBytes)}</small> : null}
                    </span>
                    <a
                      href={api.taskFileRawUrl(task.id, aud.relPath, true)}
                      className="btn btn-ghost btn-xs"
                    >
                      <Download size={11} /> 下载
                    </a>
                  </div>
                  <audio
                    className="deliv-audio"
                    controls
                    preload="metadata"
                    src={api.taskFileRawUrl(task.id, aud.relPath)}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Primary Markdown / Document Content */}
      <div className="deliv-content-card">
        {docLoading ? (
          <div style={{ padding: 20, textAlign: "center", fontSize: 12, color: "var(--text-3)" }}>
            正在读取文档内容...
          </div>
        ) : activeText.trim() ? (
          <>
            {docTruncated && (
              <div className="log-banner log-banner-info" style={{ marginBottom: 8 }}>
                文件较大，当前仅预览前 256 KB，点击右上角可下载完整文件。
              </div>
            )}
            {activeIsMarkdown ? (
              <MarkdownRenderer
                content={activeText}
                resolveMediaUrl={(src) => api.taskFileRawUrl(task.id, src)}
              />
            ) : (
              <pre className="deliv-raw-code">
                <code>{activeText}</code>
              </pre>
            )}
          </>
        ) : (
          <div style={{ padding: 14, fontSize: 12, color: "var(--text-3)" }}>
            任务未返回正文答复，请点击上方文件标签查看产出内容。
          </div>
        )}
      </div>

      {/* Other downloadable files strip */}
      {(otherArtifacts.length > 0 || docArtifacts.length > 6) && (
        <div className="deliv-files-strip">
          <div className="deliv-files-label">
            <Paperclip size={11} /> 全部产出文件 ({artifacts.length})
          </div>
          <div className="deliv-file-chips">
            {artifacts.map((art) => (
              <a
                key={art.id}
                href={api.taskFileRawUrl(task.id, art.relPath, true)}
                className="deliv-file-chip"
                title={`${art.relPath} (${formatBytes(art.sizeBytes)})`}
              >
                <span className="deliv-file-chip-name">{art.name}</span>
                {art.sizeBytes ? (
                  <span className="deliv-file-chip-size">{formatBytes(art.sizeBytes)}</span>
                ) : null}
                <Download size={10} />
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImg && (
        <div
          className="modal-backdrop lightbox-backdrop"
          onClick={(e) => e.target === e.currentTarget && setLightboxImg(null)}
        >
          <div className="lightbox-box">
            <div className="lightbox-head">
              <span>
                {lightboxImg.name}
                {lightboxImg.sizeBytes ? ` · ${formatBytes(lightboxImg.sizeBytes)}` : ""}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <a
                  href={api.taskFileRawUrl(task.id, lightboxImg.relPath, true)}
                  className="btn btn-sm"
                >
                  <Download size={12} /> 下载原图
                </a>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon-sm"
                  onClick={() => setLightboxImg(null)}
                  aria-label="关闭预览"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="lightbox-body">
              <img
                src={api.taskFileRawUrl(task.id, lightboxImg.relPath)}
                alt={lightboxImg.name}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
