import React, { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  GitBranch,
  RefreshCw,
} from "lucide-react";
import type { TaskDiffResult } from "../api";

interface Props {
  diff: TaskDiffResult | null;
  loading: boolean;
  onRefresh: () => void;
  onToast?: (kind: "info" | "success" | "error", text: string) => void;
}

interface ParsedDiffRow {
  kind: "add" | "del" | "hunk" | "meta" | "ctx";
  oldLine: string;
  newLine: string;
  text: string;
}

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
      rows.push({ kind: "hunk", oldLine: "…", newLine: "…", text: line });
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
      rows.push({ kind: "meta", oldLine: "", newLine: "", text: line });
      continue;
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      rows.push({
        kind: "add",
        oldLine: "",
        newLine: inHunk ? String(newNum++) : "",
        text: line,
      });
      continue;
    }

    if (line.startsWith("-") && !line.startsWith("---")) {
      rows.push({
        kind: "del",
        oldLine: inHunk ? String(oldNum++) : "",
        newLine: "",
        text: line,
      });
      continue;
    }

    rows.push({
      kind: "ctx",
      oldLine: inHunk ? String(oldNum++) : "",
      newLine: inHunk ? String(newNum++) : "",
      text: line || " ",
    });
  }

  return rows;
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

export const DiffViewer: React.FC<Props> = ({ diff, loading, onRefresh, onToast }) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const parsedFiles = useMemo(() => {
    if (!diff) return [];
    return diff.files.map((f) => ({
      ...f,
      rows: parseUnifiedDiff(f.diff),
      blocks: buildStatBlocks(f.additions, f.deletions),
    }));
  }, [diff]);

  const allCollapsed =
    parsedFiles.length > 0 && parsedFiles.every((f) => Boolean(collapsed[f.path]));

  const toggleAll = () => {
    if (allCollapsed) {
      setCollapsed({});
    } else {
      const next: Record<string, boolean> = {};
      for (const f of parsedFiles) next[f.path] = true;
      setCollapsed(next);
    }
  };

  const handleCopyPath = async (e: React.MouseEvent, filePath: string) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(filePath);
      setCopiedPath(filePath);
      onToast?.("success", `已复制路径：${filePath}`);
      window.setTimeout(() => {
        setCopiedPath((cur) => (cur === filePath ? null : cur));
      }, 1500);
    } catch {
      onToast?.("error", "复制文件路径失败");
    }
  };

  if (loading && !diff) {
    return <div style={{ color: "var(--text-3)", padding: 12, fontSize: 12 }}>正在计算 Git Diff...</div>;
  }

  if (!diff) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 8 }}>
        <span style={{ color: "var(--text-3)", fontSize: 12 }}>暂无 Diff 数据</span>
        <button className="btn btn-xs" onClick={onRefresh}>
          <RefreshCw size={11} /> 获取 Diff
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
              <GitBranch size={10} /> {diff.branch}
            </span>
          )}
        </div>
        <div className="diff-toolbar-right">
          {parsedFiles.length > 1 && (
            <button type="button" className="btn btn-ghost btn-xs" onClick={toggleAll}>
              {allCollapsed ? <ChevronsUpDown size={11} /> : <ChevronsDownUp size={11} />}
              {allCollapsed ? "全部展开" : "全部折叠"}
            </button>
          )}
          <button type="button" className="btn btn-xs" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={11} className={loading ? "spin" : ""} />
            {loading ? "刷新中" : "刷新"}
          </button>
        </div>
      </div>

      {parsedFiles.length === 0 ? (
        <div style={{ color: "var(--text-3)", padding: "16px 4px", fontSize: 12 }}>
          {diff.isGitRepo ? "当前工作树没有未提交或未合并的代码变更。" : diff.summaryText}
        </div>
      ) : (
        parsedFiles.map((f) => {
          const isClosed = Boolean(collapsed[f.path]);
          return (
            <div key={f.path} className="diff-file-card">
              <div
                className="diff-file-head"
                onClick={() => setCollapsed((prev) => ({ ...prev, [f.path]: !prev[f.path] }))}
              >
                <span className="diff-file-path-wrap" title={f.path}>
                  {isClosed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <FileCode2 size={13} style={{ color: "var(--text-3)", flexShrink: 0 }} />
                  <span className="diff-file-path">{f.path}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-icon-sm"
                    onClick={(e) => void handleCopyPath(e, f.path)}
                    title="复制文件路径"
                    aria-label={`复制 ${f.path}`}
                  >
                    {copiedPath === f.path ? (
                      <Check size={11} style={{ color: "var(--success-fg)" }} />
                    ) : (
                      <Copy size={11} />
                    )}
                  </button>
                </span>

                <span className="diff-file-stats">
                  <span className="mono-chip">{f.status}</span>
                  <span style={{ color: "var(--diff-add-fg)" }}>+{f.additions}</span>
                  <span style={{ color: "var(--diff-del-fg)" }}>-{f.deletions}</span>
                  <span className="diff-stat-bar" aria-hidden="true">
                    {f.blocks.map((kind, i) => (
                      <span key={i} className={`diff-stat-block ${kind}`} />
                    ))}
                  </span>
                </span>
              </div>

              {!isClosed && (
                <div className="diff-table-wrap">
                  <table className="diff-table">
                    <tbody>
                      {f.rows.map((row, idx) => (
                        <tr key={idx} className={`diff-row ${row.kind}`}>
                          <td className="diff-ln">{row.oldLine}</td>
                          <td className="diff-ln">{row.newLine}</td>
                          <td className="diff-code-cell">{row.text}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
