import React, { useState } from "react";
import { RefreshCw, FileCode2, ChevronDown, ChevronRight } from "lucide-react";
import type { TaskDiffResult } from "../api";

interface Props {
  diff: TaskDiffResult | null;
  loading: boolean;
  onRefresh: () => void;
}

export const DiffViewer: React.FC<Props> = ({ diff, loading, onRefresh }) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  if (loading && !diff) {
    return <div style={{ color: "var(--text-3)", padding: 12 }}>正在计算 Git Diff...</div>;
  }

  if (!diff) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: 8 }}>
        <span style={{ color: "var(--text-3)" }}>暂无 Diff 数据</span>
        <button className="btn btn-xs" onClick={onRefresh}>
          <RefreshCw size={12} /> 获取 Diff
        </button>
      </div>
    );
  }

  return (
    <div className="diff-wrap">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span className="mono-chip">{diff.summaryText}</span>
          {diff.branch && <span className="mono-chip">分支: {diff.branch}</span>}
        </div>
        <button className="btn btn-xs" onClick={onRefresh} disabled={loading}>
          <RefreshCw size={12} /> {loading ? "刷新中..." : "刷新 Diff"}
        </button>
      </div>

      {diff.files.length === 0 ? (
        <div style={{ color: "var(--text-3)", padding: "14px 4px", fontSize: 12 }}>
          {diff.isGitRepo ? "当前工作树没有未提交/未合并的代码变更。" : diff.summaryText}
        </div>
      ) : (
        diff.files.map((f) => {
          const isClosed = Boolean(collapsed[f.path]);
          return (
            <div key={f.path} className="diff-file-card">
              <div
                className="diff-file-head"
                onClick={() => setCollapsed((prev) => ({ ...prev, [f.path]: !prev[f.path] }))}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  {isClosed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <FileCode2 size={13} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{f.path}</span>
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <span className="mono-chip">{f.status}</span>
                  <span style={{ color: "var(--diff-add-fg)" }}>+{f.additions}</span>
                  <span style={{ color: "var(--diff-del-fg)" }}>-{f.deletions}</span>
                </span>
              </div>
              {!isClosed && (
                <pre className="diff-code">
                  {f.diff.split(/\r?\n/).map((line, idx) => {
                    let cls = "diff-line";
                    if (line.startsWith("+") && !line.startsWith("+++")) cls += " add";
                    else if (line.startsWith("-") && !line.startsWith("---")) cls += " del";
                    else if (line.startsWith("@@")) cls += " hunk";
                    else if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("---") || line.startsWith("+++")) {
                      cls += " meta";
                    }
                    return (
                      <div key={idx} className={cls}>
                        {line || " "}
                      </div>
                    );
                  })}
                </pre>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
