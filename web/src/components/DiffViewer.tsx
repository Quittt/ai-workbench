import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  Copy,
  FileCode2,
  GitBranch,
  RefreshCw,
  Rows3,
  Search,
  X,
} from "lucide-react";
import type { TaskDiffResult } from "../api";

export interface DiffViewerProps {
  diff: TaskDiffResult | null;
  loading: boolean;
  onRefresh: () => void;
  onToast?: (kind: "info" | "success" | "error", text: string) => void;
  /** Optional default view mode ("unified" | "split") */
  defaultViewMode?: "unified" | "split";
}

interface ParsedDiffRow {
  kind: "add" | "del" | "hunk" | "meta" | "ctx";
  oldLine: string;
  newLine: string;
  sign: string;
  text: string;
}

interface SplitDiffPair {
  fullRow?: ParsedDiffRow;
  left?: ParsedDiffRow;
  right?: ParsedDiffRow;
}

const LARGE_DIFF_ROW_THRESHOLD = 400;
const LOCKFILE_RE =
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb|Cargo\.lock|poetry\.lock|composer\.lock|Gemfile\.lock)$|\.(?:min\.js|min\.css|map)$/i;

function parseUnifiedDiff(raw: string): ParsedDiffRow[] {
  const lines = raw.split(/\r?\n/);
  const rows: ParsedDiffRow[] = [];
  let oldNum = 0;
  let newNum = 0;
  let inHunk = false;

  for (const line of lines) {
    if (line.startsWith("@@")) {
      const m = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(line);
      if (m) {
        oldNum = Number(m[1]);
        newNum = Number(m[2]);
        inHunk = true;
      }
      rows.push({ kind: "hunk", oldLine: "…", newLine: "…", sign: "", text: line });
      continue;
    }

    if (
      line.startsWith("diff --git") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode")
    ) {
      rows.push({ kind: "meta", oldLine: "", newLine: "", sign: "", text: line });
      continue;
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      rows.push({
        kind: "add",
        oldLine: "",
        newLine: inHunk ? String(newNum++) : "",
        sign: "+",
        text: line.slice(1),
      });
      continue;
    }

    if (line.startsWith("-") && !line.startsWith("---")) {
      rows.push({
        kind: "del",
        oldLine: inHunk ? String(oldNum++) : "",
        newLine: "",
        sign: "-",
        text: line.slice(1),
      });
      continue;
    }

    const stripped = line.startsWith(" ") ? line.slice(1) : line;
    rows.push({
      kind: "ctx",
      oldLine: inHunk ? String(oldNum++) : "",
      newLine: inHunk ? String(newNum++) : "",
      sign: " ",
      text: stripped,
    });
  }

  return rows;
}

function buildSplitRows(rows: ParsedDiffRow[]): SplitDiffPair[] {
  const pairs: SplitDiffPair[] = [];
  let i = 0;

  while (i < rows.length) {
    const cur = rows[i];
    if (cur.kind === "hunk" || cur.kind === "meta") {
      pairs.push({ fullRow: cur });
      i += 1;
      continue;
    }
    if (cur.kind === "ctx") {
      pairs.push({ left: cur, right: cur });
      i += 1;
      continue;
    }

    // Group contiguous del/add block and pair side-by-side
    const dels: ParsedDiffRow[] = [];
    const adds: ParsedDiffRow[] = [];
    while (i < rows.length && (rows[i].kind === "del" || rows[i].kind === "add")) {
      if (rows[i].kind === "del") dels.push(rows[i]);
      else adds.push(rows[i]);
      i += 1;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      pairs.push({ left: dels[k], right: adds[k] });
    }
  }

  return pairs;
}

function buildStatBlocks(additions: number, deletions: number): Array<"add" | "del" | "none"> {
  const total = additions + deletions;
  if (total === 0) return ["none", "none", "none", "none", "none"];
  const slots = 5;
  let addSlots = Math.round((additions / total) * slots);
  let delSlots = Math.round((deletions / total) * slots);
  if (additions > 0 && addSlots === 0) addSlots = 1;
  if (deletions > 0 && delSlots === 0) delSlots = 1;
  while (addSlots + delSlots > slots) {
    if (addSlots >= delSlots) addSlots--;
    else delSlots--;
  }
  const blocks: Array<"add" | "del" | "none"> = [];
  for (let i = 0; i < addSlots; i++) blocks.push("add");
  for (let i = 0; i < delSlots; i++) blocks.push("del");
  while (blocks.length < slots) blocks.push("none");
  return blocks;
}

function getBaseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  diff,
  loading,
  onRefresh,
  onToast,
  defaultViewMode = "unified",
}) => {
  const [collapsedOverrides, setCollapsedOverrides] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<"unified" | "split">(defaultViewMode);
  const [fileQuery, setFileQuery] = useState("");
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const fileCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const parsedFiles = useMemo(() => {
    if (!diff) return [];
    return diff.files.map((f) => {
      const rows = parseUnifiedDiff(f.diff);
      const isLargeOrLock = rows.length > LARGE_DIFF_ROW_THRESHOLD || LOCKFILE_RE.test(f.path);
      return {
        ...f,
        rows,
        isLargeOrLock,
        blocks: buildStatBlocks(f.additions, f.deletions),
      };
    });
  }, [diff]);

  const visibleFiles = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return parsedFiles;
    return parsedFiles.filter((f) => f.path.toLowerCase().includes(q));
  }, [parsedFiles, fileQuery]);

  const isFileCollapsed = (file: (typeof parsedFiles)[number]): boolean => {
    const override = collapsedOverrides[file.path];
    if (override !== undefined) return override;
    return file.isLargeOrLock;
  };

  const allCollapsed =
    visibleFiles.length > 0 && visibleFiles.every((f) => isFileCollapsed(f));

  const toggleFile = (file: (typeof parsedFiles)[number]) => {
    const nextClosed = !isFileCollapsed(file);
    setCollapsedOverrides((prev) => ({ ...prev, [file.path]: nextClosed }));
  };

  const toggleAll = () => {
    const next: Record<string, boolean> = { ...collapsedOverrides };
    const targetClosed = !allCollapsed;
    for (const f of visibleFiles) {
      next[f.path] = targetClosed;
    }
    setCollapsedOverrides(next);
  };

  const jumpToFile = (filePath: string) => {
    setCollapsedOverrides((prev) => ({ ...prev, [filePath]: false }));
    window.requestAnimationFrame(() => {
      fileCardRefs.current[filePath]?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const handleCopyPath = async (filePath: string) => {
    try {
      await navigator.clipboard.writeText(filePath);
      setCopiedPath(filePath);
      onToast?.("success", `已复制路径：${filePath}`);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPath((cur) => (cur === filePath ? null : cur));
      }, 1500);
    } catch {
      onToast?.("error", "复制文件路径失败");
    }
  };

  if (loading && !diff) {
    return (
      <div className="diff-skeleton" aria-busy="true" aria-label="正在加载 Git Diff">
        <div className="diff-skeleton-bar" style={{ width: "42%" }} />
        <div className="diff-skeleton-card">
          <div className="diff-skeleton-bar" style={{ width: "58%" }} />
          <div className="diff-skeleton-bar" style={{ width: "86%" }} />
          <div className="diff-skeleton-bar" style={{ width: "74%" }} />
        </div>
        <div className="diff-skeleton-card">
          <div className="diff-skeleton-bar" style={{ width: "48%" }} />
          <div className="diff-skeleton-bar" style={{ width: "80%" }} />
        </div>
      </div>
    );
  }

  if (!diff) {
    return (
      <div className="diff-empty">
        <span>暂无 Diff 数据</span>
        <button type="button" className="btn btn-xs" onClick={onRefresh}>
          <RefreshCw size={12} aria-hidden="true" /> 获取 Diff
        </button>
      </div>
    );
  }

  return (
    <div className="diff-wrap">
      <div className="diff-toolbar">
        <div className="diff-toolbar-left">
          <span className="mono-chip">{diff.summaryText}</span>
          {diff.branch && (
            <span className="mono-chip">
              <GitBranch size={11} aria-hidden="true" /> {diff.branch}
            </span>
          )}
        </div>

        <div className="diff-toolbar-right">
          {parsedFiles.length >= 6 && (
            <div className="log-search-wrap">
              <Search size={11} className="log-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="wb-input log-search-input"
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                placeholder="筛选文件…"
                aria-label="筛选变更文件"
                autoComplete="off"
                spellCheck={false}
              />
              {fileQuery && (
                <button
                  type="button"
                  className="log-search-clear"
                  onClick={() => setFileQuery("")}
                  aria-label="清除文件筛选"
                >
                  <X size={11} aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {parsedFiles.length > 0 && (
            <div className="seg-group" role="group" aria-label="Diff 展示模式">
              <button
                type="button"
                className={`seg-btn ${viewMode === "unified" ? "active" : ""}`}
                aria-pressed={viewMode === "unified"}
                onClick={() => setViewMode("unified")}
                title="行内统一视图"
              >
                <Rows3 size={11} aria-hidden="true" />
                <span>行内</span>
              </button>
              <button
                type="button"
                className={`seg-btn ${viewMode === "split" ? "active" : ""}`}
                aria-pressed={viewMode === "split"}
                onClick={() => setViewMode("split")}
                title="左右并排对比视图"
              >
                <Columns2 size={11} aria-hidden="true" />
                <span>并排</span>
              </button>
            </div>
          )}

          {visibleFiles.length > 1 && (
            <button type="button" className="btn btn-ghost btn-xs" onClick={toggleAll}>
              {allCollapsed ? (
                <ChevronsUpDown size={12} aria-hidden="true" />
              ) : (
                <ChevronsDownUp size={12} aria-hidden="true" />
              )}
              <span>{allCollapsed ? "全部展开" : "全部折叠"}</span>
            </button>
          )}

          <button type="button" className="btn btn-xs" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={12} className={loading ? "spin" : ""} aria-hidden="true" />
            <span>{loading ? "刷新中…" : "刷新"}</span>
          </button>
        </div>
      </div>

      {/* Multi-file quick jump strip */}
      {parsedFiles.length >= 4 && (
        <nav className="diff-file-nav" aria-label="变更文件快捷跳转">
          {visibleFiles.map((f) => (
            <button
              key={f.path}
              type="button"
              className="diff-file-nav-btn"
              onClick={() => jumpToFile(f.path)}
              title={f.path}
            >
              <span className="diff-file-nav-name">{getBaseName(f.path)}</span>
              <span className="diff-file-nav-delta">
                {f.additions > 0 && <span className="diff-delta-add">+{f.additions}</span>}
                {f.deletions > 0 && <span className="diff-delta-del">-{f.deletions}</span>}
              </span>
            </button>
          ))}
        </nav>
      )}

      {parsedFiles.length === 0 ? (
        <div className="diff-empty">
          <span>
            {diff.isGitRepo ? "当前工作树没有未提交或未合并的代码变更。" : diff.summaryText}
          </span>
        </div>
      ) : visibleFiles.length === 0 ? (
        <div className="diff-empty">
          <span>没有匹配 “{fileQuery}” 的变更文件。</span>
        </div>
      ) : (
        visibleFiles.map((f) => {
          const isClosed = isFileCollapsed(f);
          const isAutoGuarded = isClosed && f.isLargeOrLock && collapsedOverrides[f.path] === undefined;
          const splitPairs = !isClosed && viewMode === "split" ? buildSplitRows(f.rows) : null;

          return (
            <div
              key={f.path}
              ref={(el) => {
                fileCardRefs.current[f.path] = el;
              }}
              className="diff-file-card"
            >
              <div className="diff-file-head">
                <button
                  type="button"
                  className="diff-file-toggle"
                  onClick={() => toggleFile(f)}
                  aria-expanded={!isClosed}
                  title={f.path}
                >
                  {isClosed ? (
                    <ChevronRight size={13} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={13} aria-hidden="true" />
                  )}
                  <FileCode2 size={13} style={{ color: "var(--text-3)", flexShrink: 0 }} aria-hidden="true" />
                  <span className="diff-file-path">{f.path}</span>
                </button>

                <div className="diff-file-head-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon-sm"
                    onClick={() => void handleCopyPath(f.path)}
                    title="复制文件路径"
                    aria-label={`复制路径 ${f.path}`}
                  >
                    {copiedPath === f.path ? (
                      <Check size={12} aria-hidden="true" style={{ color: "var(--success-fg)" }} />
                    ) : (
                      <Copy size={12} aria-hidden="true" />
                    )}
                  </button>

                  <span className="diff-file-stats">
                    <span className="mono-chip">{f.status}</span>
                    <span className="sr-only">
                      新增 {f.additions} 行，删除 {f.deletions} 行
                    </span>
                    <span style={{ color: "var(--diff-add-fg)" }} aria-hidden="true">
                      +{f.additions}
                    </span>
                    <span style={{ color: "var(--diff-del-fg)" }} aria-hidden="true">
                      -{f.deletions}
                    </span>
                    <span className="diff-stat-bar" aria-hidden="true">
                      {f.blocks.map((kind, i) => (
                        <span key={i} className={`diff-stat-block ${kind}`} />
                      ))}
                    </span>
                  </span>
                </div>
              </div>

              {isAutoGuarded && (
                <div className="diff-large-guard">
                  <span>大文件或锁文件已默认折叠（共 {f.rows.length} 行）</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onClick={() => toggleFile(f)}
                  >
                    展开查看
                  </button>
                </div>
              )}

              {!isClosed && (
                <div className="diff-table-wrap" tabIndex={0} role="region" aria-label={`${f.path} 代码变更`}>
                  {viewMode === "unified" ? (
                    <table className="diff-table">
                      <caption className="sr-only">{f.path} 变更详情</caption>
                      <tbody>
                        {f.rows.map((row, idx) => (
                          <tr key={idx} className={`diff-row ${row.kind}`}>
                            <td className="diff-ln">{row.oldLine}</td>
                            <td className="diff-ln">{row.newLine}</td>
                            <td className="diff-sign" aria-hidden="true">
                              {row.sign}
                            </td>
                            <td className="diff-code-cell">{row.text || " "}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="diff-table diff-table-split">
                      <caption className="sr-only">{f.path} 并排对比详情</caption>
                      <tbody>
                        {splitPairs?.map((pair, idx) =>
                          pair.fullRow ? (
                            <tr key={idx} className={`diff-row ${pair.fullRow.kind}`}>
                              <td className="diff-ln">{pair.fullRow.oldLine}</td>
                              <td className="diff-code-cell" colSpan={5}>
                                {pair.fullRow.text}
                              </td>
                            </tr>
                          ) : (
                            <tr key={idx} className="diff-row diff-row-split">
                              <td className={`diff-ln ${pair.left ? `is-${pair.left.kind}` : "is-empty"}`}>
                                {pair.left?.oldLine ?? ""}
                              </td>
                              <td
                                className={`diff-sign ${pair.left ? `is-${pair.left.kind}` : "is-empty"}`}
                                aria-hidden="true"
                              >
                                {pair.left?.sign ?? ""}
                              </td>
                              <td className={`diff-code-cell ${pair.left ? `is-${pair.left.kind}` : "is-empty"}`}>
                                {pair.left ? pair.left.text || " " : " "}
                              </td>
                              <td className={`diff-ln ${pair.right ? `is-${pair.right.kind}` : "is-empty"}`}>
                                {pair.right?.newLine ?? ""}
                              </td>
                              <td
                                className={`diff-sign ${pair.right ? `is-${pair.right.kind}` : "is-empty"}`}
                                aria-hidden="true"
                              >
                                {pair.right?.sign ?? ""}
                              </td>
                              <td className={`diff-code-cell ${pair.right ? `is-${pair.right.kind}` : "is-empty"}`}>
                                {pair.right ? pair.right.text || " " : " "}
                              </td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
