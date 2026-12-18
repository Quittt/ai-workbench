import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  ImageOff,
  Music,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Terminal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api, type SpaceKind, type TaskArtifact, type TaskItem } from "../api";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { ModalShell } from "./ui/ModalShell";

export interface DeliverablesViewProps {
  task: TaskItem;
  spaceKind?: SpaceKind;
  mode?: "tile" | "stage";
  onToast: (kind: "info" | "success" | "error", text: string) => void;
  onJumpToLogs?: () => void;
  onRefresh?: () => void;
}

interface LightboxImageItem {
  id: string;
  name: string;
  src: string;
  downloadUrl?: string;
  sizeBytes?: number;
}

const MAX_INLINE_DOC_PILLS = 5;
const INITIAL_VISIBLE_CHIPS = 6;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.25;

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DeliverablesView: React.FC<DeliverablesViewProps> = ({
  task,
  spaceKind,
  mode = "tile",
  onToast,
  onJumpToLogs,
  onRefresh,
}) => {
  const [selectedDocRelPath, setSelectedDocRelPath] = useState<string | null>(null);
  const [docContent, setDocContent] = useState<string | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [docTruncated, setDocTruncated] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [reviewCollapsed, setReviewCollapsed] = useState(mode === "tile");
  const [brokenGalleryIds, setBrokenGalleryIds] = useState<Record<string, boolean>>({});

  // Lightbox state (supports both artifact gallery and inline markdown images)
  const [lightboxState, setLightboxState] = useState<{
    items: LightboxImageItem[];
    index: number;
  } | null>(null);
  const [lightboxZoom, setLightboxZoom] = useState(1);
  const [lightboxImgError, setLightboxImgError] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const abortCtrlRef = useRef<AbortController | null>(null);
  const docReqSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const artifacts = task.artifacts ?? [];
  const imageArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "image"), [artifacts]);
  const videoArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "video"), [artifacts]);
  const audioArtifacts = useMemo(() => artifacts.filter((a) => a.kind === "audio"), [artifacts]);
  const docArtifacts = useMemo(
    () => artifacts.filter((a) => a.kind === "markdown" || a.kind === "code"),
    [artifacts]
  );

  const galleryLightboxItems = useMemo<LightboxImageItem[]>(
    () =>
      imageArtifacts.map((img) => ({
        id: img.id,
        name: img.name,
        src: api.taskFileRawUrl(task.id, img.relPath),
        downloadUrl: api.taskFileRawUrl(task.id, img.relPath, true),
        sizeBytes: img.sizeBytes,
      })),
    [imageArtifacts, task.id]
  );

  // Reset per-task view state when task changes
  useEffect(() => {
    abortCtrlRef.current?.abort();
    abortCtrlRef.current = null;
    docReqSeqRef.current += 1;
    setSelectedDocRelPath(null);
    setDocContent(null);
    setDocLoading(false);
    setDocTruncated(false);
    setFilesExpanded(false);
    setBrokenGalleryIds({});
    setLightboxState(null);
    setReviewCollapsed(mode === "tile");
  }, [task.id, mode]);

  useEffect(() => {
    return () => {
      abortCtrlRef.current?.abort();
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Lightbox keyboard shortcuts (ArrowLeft / ArrowRight / + / - / 0)
  useEffect(() => {
    if (!lightboxState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const total = lightboxState.items.length;
      if (e.key === "ArrowLeft" && total > 1) {
        e.preventDefault();
        setLightboxZoom(1);
        setLightboxImgError(false);
        setLightboxState((prev) =>
          prev ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length } : null
        );
      } else if (e.key === "ArrowRight" && total > 1) {
        e.preventDefault();
        setLightboxZoom(1);
        setLightboxImgError(false);
        setLightboxState((prev) =>
          prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null
        );
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setLightboxZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))));
      } else if (e.key === "-") {
        e.preventDefault();
        setLightboxZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))));
      } else if (e.key === "0") {
        e.preventDefault();
        setLightboxZoom(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxState]);

  const resetScrollTop = () => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  };

  const selectSummary = () => {
    abortCtrlRef.current?.abort();
    abortCtrlRef.current = null;
    docReqSeqRef.current += 1;
    setSelectedDocRelPath(null);
    setDocLoading(false);
    setDocTruncated(false);
    resetScrollTop();
  };

  const loadDoc = useCallback(
    async (relPath: string) => {
      abortCtrlRef.current?.abort();
      const ctrl = new AbortController();
      abortCtrlRef.current = ctrl;
      const reqSeq = ++docReqSeqRef.current;

      setSelectedDocRelPath(relPath);
      setDocLoading(true);
      setDocTruncated(false);
      resetScrollTop();

      try {
        const res = await fetch(
          `/api/files/text?taskId=${encodeURIComponent(task.id)}&relPath=${encodeURIComponent(relPath)}`,
          { signal: ctrl.signal }
        );
        const data = (await res.json()) as {
          content?: string;
          truncated?: boolean;
          error?: string;
        };
        if (reqSeq !== docReqSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setDocContent(data.content ?? "");
        setDocTruncated(Boolean(data.truncated));
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        if (reqSeq !== docReqSeqRef.current) return;
        onToast("error", err instanceof Error ? err.message : String(err));
        setSelectedDocRelPath(null);
        setDocContent(null);
      } finally {
        if (reqSeq === docReqSeqRef.current) {
          setDocLoading(false);
        }
      }
    },
    [task.id, onToast]
  );

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await api.scanTaskArtifacts(task.id);
      onRefresh?.();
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
      onToast("success", docTruncated ? "已复制当前预览片段（完整文件请点击导出）" : "已复制当前成果内容");
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onToast("error", "复制失败");
    }
  };

  // CRITICAL FIX: Disk artifacts always download raw full file via taskFileRawUrl (never truncated docContent!)
  const handleExport = () => {
    if (selectedDocRelPath) {
      const a = document.createElement("a");
      a.href = api.taskFileRawUrl(task.id, selectedDocRelPath, true);
      a.download = selectedDocRelPath.split(/[\\/]/).pop() || "deliverable";
      a.click();
      return;
    }
    if (!activeText.trim()) return;
    const blob = new Blob([activeText], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${task.title.replace(/[<>:"/\\|?*]+/g, "_") || "result"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openGalleryLightbox = (img: TaskArtifact) => {
    const idx = galleryLightboxItems.findIndex((item) => item.id === img.id);
    setLightboxZoom(1);
    setLightboxImgError(false);
    setLightboxState({
      items: galleryLightboxItems,
      index: idx >= 0 ? idx : 0,
    });
  };

  const openInlineImageLightbox = useCallback(
    (src: string, alt: string) => {
      const matchIdx = galleryLightboxItems.findIndex((item) => item.src === src);
      setLightboxZoom(1);
      setLightboxImgError(false);
      if (matchIdx >= 0) {
        setLightboxState({ items: galleryLightboxItems, index: matchIdx });
      } else {
        setLightboxState({
          items: [{ id: src, name: alt || "图片预览", src, downloadUrl: src }],
          index: 0,
        });
      }
    },
    [galleryLightboxItems]
  );

  const hasMedia = imageArtifacts.length > 0 || videoArtifacts.length > 0 || audioArtifacts.length > 0;
  const hasAnyContent = Boolean(task.lastMessage?.trim()) || artifacts.length > 0;
  const mediaFirst = spaceKind === "creative" || !task.lastMessage?.trim();

  if (!hasAnyContent) {
    return (
      <div className="deliv-wrap">
        <div className="deliv-empty">
          <div className="deliv-empty-icon" aria-hidden="true">
            <FileText size={18} strokeWidth={1.6} />
          </div>
          <div className="deliv-empty-title">
            {task.status === "running" ? "正在生成任务成果…" : "尚无交付成果"}
          </div>
          <p className="deliv-empty-desc">
            {task.status === "running"
              ? "完成后这里会自动呈现排版好的报告、媒体素材与产出文件，你也可以先查看实时执行日志。"
              : "启动执行后，这里会自动呈现 Markdown 报告、图片/音视频与产出文件。"}
          </p>
          {task.status === "running" && onJumpToLogs && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={onJumpToLogs}
              style={{ marginTop: 4 }}
            >
              <Terminal size={13} strokeWidth={1.6} aria-hidden="true" />
              <span>查看实时日志</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const inlineDocPills =
    docArtifacts.length > MAX_INLINE_DOC_PILLS ? docArtifacts.slice(0, 3) : docArtifacts;

  const visibleFileChips = filesExpanded ? artifacts : artifacts.slice(0, INITIAL_VISIBLE_CHIPS);
  const hiddenFilesCount = Math.max(0, artifacts.length - INITIAL_VISIBLE_CHIPS);

  const mediaGalleryNode = hasMedia ? (
    <div className="deliv-media-section">
      {imageArtifacts.length > 0 && (
        <div className="deliv-img-grid">
          {imageArtifacts.map((img) => {
            const url = api.taskFileRawUrl(task.id, img.relPath);
            const isBroken = Boolean(brokenGalleryIds[img.id]);
            return (
              <div key={img.id} className="deliv-img-card">
                <button
                  type="button"
                  onClick={() => openGalleryLightbox(img)}
                  aria-label={`放大预览图片 ${img.name}`}
                  title={`点击放大预览 · ${img.relPath}`}
                  style={{
                    border: "none",
                    padding: 0,
                    background: "transparent",
                    cursor: "zoom-in",
                    display: "block",
                    width: "100%",
                  }}
                >
                  {isBroken ? (
                    <div
                      style={{
                        height: 132,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                        color: "var(--text-3)",
                        fontSize: 11,
                        background: "var(--surface-panel)",
                      }}
                    >
                      <ImageOff size={16} strokeWidth={1.6} aria-hidden="true" />
                      <span>图片加载失败</span>
                    </div>
                  ) : (
                    <img
                      src={url}
                      alt={img.name}
                      loading="lazy"
                      decoding="async"
                      onError={() => setBrokenGalleryIds((prev) => ({ ...prev, [img.id]: true }))}
                    />
                  )}
                </button>
                <div className="deliv-img-caption">
                  <span title={img.relPath}>
                    <ImageIcon size={11} strokeWidth={1.6} aria-hidden="true" />
                    {img.name}
                  </span>
                  <a
                    href={api.taskFileRawUrl(task.id, img.relPath, true)}
                    download={img.name}
                    className="deliv-dl-icon"
                    title="下载原图"
                    aria-label={`下载图片 ${img.name}`}
                  >
                    <Download size={12} strokeWidth={1.6} aria-hidden="true" />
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
                <span className="deliv-media-name" title={vid.relPath}>
                  <Film size={13} strokeWidth={1.6} aria-hidden="true" />
                  <span>{vid.name}</span>
                  {vid.sizeBytes ? <small>{formatBytes(vid.sizeBytes)}</small> : null}
                </span>
                <a
                  href={api.taskFileRawUrl(task.id, vid.relPath, true)}
                  download={vid.name}
                  className="btn btn-ghost btn-xs"
                  aria-label={`下载视频 ${vid.name}`}
                >
                  <Download size={12} strokeWidth={1.6} aria-hidden="true" />
                  <span>下载</span>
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
                <span className="deliv-media-name" title={aud.relPath}>
                  <Music size={13} strokeWidth={1.6} aria-hidden="true" />
                  <span>{aud.name}</span>
                  {aud.sizeBytes ? <small>{formatBytes(aud.sizeBytes)}</small> : null}
                </span>
                <a
                  href={api.taskFileRawUrl(task.id, aud.relPath, true)}
                  download={aud.name}
                  className="btn btn-ghost btn-xs"
                  aria-label={`下载音频 ${aud.name}`}
                >
                  <Download size={12} strokeWidth={1.6} aria-hidden="true" />
                  <span>下载</span>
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
  ) : null;

  const contentCardNode = (
    <div className="deliv-content-card">
      {docLoading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }} aria-busy="true" aria-label="正在读取文档内容">
          <div className="skeleton skeleton-line" style={{ width: "44%" }} />
          <div className="skeleton skeleton-line-sm" style={{ width: "92%" }} />
          <div className="skeleton skeleton-line-sm" style={{ width: "80%" }} />
          <div className="skeleton skeleton-line-sm" style={{ width: "68%" }} />
        </div>
      ) : activeText.trim() ? (
        <>
          {docTruncated && (
            <div className="log-banner log-banner-info" style={{ marginBottom: 10 }}>
              文件较大，当前仅预览前 256 KB，点击右上角「导出」可下载完整原文件。
            </div>
          )}
          {activeIsMarkdown ? (
            <MarkdownRenderer
              content={activeText}
              resolveMediaUrl={(src) => api.taskFileRawUrl(task.id, src)}
              resolveFileHref={(href) => api.taskFileRawUrl(task.id, href)}
              onImageClick={openInlineImageLightbox}
              onCopyToast={onToast}
            />
          ) : (
            <pre className="deliv-raw-code">
              <code>{activeText}</code>
            </pre>
          )}
        </>
      ) : (
        <div style={{ padding: "8px 0", fontSize: 12, color: "var(--text-3)" }}>
          任务未返回正文答复，请从上方切换产出文档或浏览媒体内容。
        </div>
      )}
    </div>
  );

  const currentLightboxItem = lightboxState ? lightboxState.items[lightboxState.index] : null;
  const lightboxTotal = lightboxState?.items.length ?? 0;

  return (
    <div className="deliv-wrap">
      {/* Pinned Toolbar */}
      <div className="deliv-toolbar">
        <div className="deliv-sources" role="group" aria-label="切换预览内容">
          <button
            type="button"
            className={`filter-pill ${selectedDocRelPath === null ? "active" : ""}`}
            aria-pressed={selectedDocRelPath === null}
            onClick={selectSummary}
          >
            <FileText size={12} strokeWidth={1.6} aria-hidden="true" />
            <span>最终答复</span>
          </button>

          {inlineDocPills.map((art) => (
            <button
              key={art.id}
              type="button"
              className={`filter-pill ${selectedDocRelPath === art.relPath ? "active" : ""}`}
              aria-pressed={selectedDocRelPath === art.relPath}
              onClick={() => void loadDoc(art.relPath)}
              title={art.relPath}
            >
              {art.kind === "markdown" ? (
                <FileText size={12} strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <FileCode2 size={12} strokeWidth={1.6} aria-hidden="true" />
              )}
              <span>{art.name}</span>
            </button>
          ))}

          {docArtifacts.length > MAX_INLINE_DOC_PILLS && (
            <select
              className="wb-select deliv-doc-select"
              value={selectedDocRelPath ?? ""}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) selectSummary();
                else void loadDoc(val);
              }}
              aria-label="选择全部产出文档进行预览"
            >
              <option value="">全部文档 ({docArtifacts.length})…</option>
              {docArtifacts.map((art) => (
                <option key={art.id} value={art.relPath}>
                  {art.relPath}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="deliv-actions">
          {(activeText.trim() || selectedDocRelPath) && (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => void handleCopyText()}
                disabled={!activeText.trim()}
                title="复制当前内容"
              >
                {copied ? (
                  <Check size={12} strokeWidth={1.6} aria-hidden="true" style={{ color: "var(--success-fg)" }} />
                ) : (
                  <Copy size={12} strokeWidth={1.6} aria-hidden="true" />
                )}
                <span>{copied ? "已复制" : "复制"}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={handleExport}
                title={selectedDocRelPath ? "下载完整原文件" : "导出为 Markdown 文件"}
              >
                <Download size={12} strokeWidth={1.6} aria-hidden="true" />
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
            aria-label="重新扫描工作目录产出文件"
          >
            <RefreshCw size={12} strokeWidth={1.6} className={scanning ? "spin" : ""} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Single Inner Scroll Container */}
      <div ref={scrollRef} className="deliv-scroll">
        {task.errorMessage && (
          <div className="log-banner log-banner-error" role="alert">
            {task.errorMessage}
          </div>
        )}

        {mode !== "stage" && task.reviewNotes && (
          <div className={`review-note-bar ${reviewCollapsed ? "is-collapsed" : ""}`}>
            <div className="review-note-text" title={reviewCollapsed ? task.reviewNotes : undefined}>
              <strong>验收备注：</strong>
              {task.reviewNotes}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setReviewCollapsed((v) => !v)}
              aria-expanded={!reviewCollapsed}
              aria-label={reviewCollapsed ? "展开验收备注" : "收起验收备注"}
            >
              {reviewCollapsed ? (
                <ChevronDown size={12} strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <ChevronUp size={12} strokeWidth={1.6} aria-hidden="true" />
              )}
              <span>{reviewCollapsed ? "展开" : "收起"}</span>
            </button>
          </div>
        )}

        {mediaFirst ? (
          <>
            {mediaGalleryNode}
            {contentCardNode}
          </>
        ) : (
          <>
            {contentCardNode}
            {mediaGalleryNode}
          </>
        )}

        {/* Collapsible Downloadable Files Strip */}
        {artifacts.length > 0 && (
          <div className="deliv-files-strip">
            <div className="deliv-files-head">
              <span className="deliv-files-label">
                <Paperclip size={12} strokeWidth={1.6} aria-hidden="true" />
                <span>产出文件 ({artifacts.length})</span>
              </span>
              {hiddenFilesCount > 0 && (
                <button
                  type="button"
                  className="deliv-files-toggle"
                  onClick={() => setFilesExpanded((v) => !v)}
                  aria-expanded={filesExpanded}
                >
                  {filesExpanded ? "收起" : `展开全部 (${artifacts.length})`}
                </button>
              )}
            </div>
            <div className="deliv-file-chips">
              {visibleFileChips.map((art) => (
                <a
                  key={art.id}
                  href={api.taskFileRawUrl(task.id, art.relPath, true)}
                  download={art.name}
                  className="deliv-file-chip"
                  title={`${art.relPath}${art.sizeBytes ? ` (${formatBytes(art.sizeBytes)})` : ""}`}
                >
                  <span className="deliv-file-chip-name">{art.name}</span>
                  {art.sizeBytes ? (
                    <span className="deliv-file-chip-size">{formatBytes(art.sizeBytes)}</span>
                  ) : null}
                  <Download size={11} strokeWidth={1.6} aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Portal Image Lightbox (ModalShell layer="lightbox") */}
      {currentLightboxItem && lightboxState && (
        <ModalShell
          open={true}
          onClose={() => setLightboxState(null)}
          layer="lightbox"
          variant="raw"
          ariaLabel={`图片预览：${currentLightboxItem.name}`}
          backdropClassName="lightbox-backdrop"
          dialogClassName="lightbox-box"
        >
          <div className="lightbox-head">
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {currentLightboxItem.name}
              {lightboxTotal > 1 ? ` · ${lightboxState.index + 1} / ${lightboxTotal}` : ""}
              {currentLightboxItem.sizeBytes ? ` · ${formatBytes(currentLightboxItem.sizeBytes)}` : ""}
            </span>

            <div className="lightbox-controls">
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setLightboxZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
                disabled={lightboxZoom <= MIN_ZOOM}
                title="缩小 (-)"
                aria-label="缩小图片"
              >
                <ZoomOut size={14} strokeWidth={1.6} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                onClick={() => setLightboxZoom(1)}
                title="重置缩放 (0)"
                aria-label="重置缩放比例"
              >
                <RotateCcw size={11} strokeWidth={1.6} aria-hidden="true" />
                <span>{Math.round(lightboxZoom * 100)}%</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setLightboxZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
                disabled={lightboxZoom >= MAX_ZOOM}
                title="放大 (+)"
                aria-label="放大图片"
              >
                <ZoomIn size={14} strokeWidth={1.6} aria-hidden="true" />
              </button>
              {currentLightboxItem.downloadUrl && (
                <a
                  href={currentLightboxItem.downloadUrl}
                  download={currentLightboxItem.name}
                  className="btn btn-sm"
                >
                  <Download size={13} strokeWidth={1.6} aria-hidden="true" />
                  <span>下载原图</span>
                </a>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-icon-sm"
                onClick={() => setLightboxState(null)}
                aria-label="关闭预览"
                title="关闭预览 (Esc)"
              >
                <X size={15} strokeWidth={1.6} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="lightbox-body">
            {lightboxTotal > 1 && (
              <button
                type="button"
                className="lightbox-nav-btn is-prev"
                aria-label="上一张图片"
                title="上一张 (←)"
                onClick={() => {
                  setLightboxZoom(1);
                  setLightboxImgError(false);
                  setLightboxState((prev) =>
                    prev
                      ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length }
                      : null
                  );
                }}
              >
                <ChevronLeft size={16} strokeWidth={1.6} aria-hidden="true" />
              </button>
            )}

            <div className="lightbox-stage">
              {lightboxImgError ? (
                <div className="lightbox-error">
                  <ImageOff size={24} strokeWidth={1.6} aria-hidden="true" />
                  <p>无法加载图片：{currentLightboxItem.name}</p>
                </div>
              ) : (
                <img
                  src={currentLightboxItem.src}
                  alt={currentLightboxItem.name}
                  style={{ transform: `scale(${lightboxZoom})` }}
                  onError={() => setLightboxImgError(true)}
                />
              )}
            </div>

            {lightboxTotal > 1 && (
              <button
                type="button"
                className="lightbox-nav-btn is-next"
                aria-label="下一张图片"
                title="下一张 (→)"
                onClick={() => {
                  setLightboxZoom(1);
                  setLightboxImgError(false);
                  setLightboxState((prev) =>
                    prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null
                  );
                }}
              >
                <ChevronRight size={16} strokeWidth={1.6} aria-hidden="true" />
              </button>
            )}
          </div>

          {lightboxTotal > 1 && (
            <div className="lightbox-thumbs" role="tablist" aria-label="图片缩略图列表">
              {lightboxState.items.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === lightboxState.index}
                  aria-label={`切换到 ${item.name}`}
                  className={`lightbox-thumb ${idx === lightboxState.index ? "active" : ""}`}
                  onClick={() => {
                    setLightboxZoom(1);
                    setLightboxImgError(false);
                    setLightboxState((prev) => (prev ? { ...prev, index: idx } : null));
                  }}
                >
                  <img src={item.src} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </ModalShell>
      )}
    </div>
  );
};
