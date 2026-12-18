import React, { useState } from "react";
import { Check, Copy } from "lucide-react";

interface Props {
  content: string;
  resolveMediaUrl?: (src: string) => string;
}

const CodeBlock: React.FC<{ lang: string; code: string }> = ({ lang, code }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore
    }
  };
  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span>{lang || "code"}</span>
        <button type="button" className="md-code-copy" onClick={() => void handleCopy()}>
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
};

function renderInline(
  text: string,
  keyPrefix: string,
  resolveMediaUrl?: (src: string) => string
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Match inline code, image, link, bold, strikethrough, italic
  const pattern =
    /(`[^`\n]+`)|(!\[([^\]]*)\]\(([^)\s]+)\))|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(\*([^*\n]+)\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const k = `${keyPrefix}-${seq++}`;
    if (match[1]) {
      nodes.push(
        <code key={k} className="md-inline-code">
          {match[1].slice(1, -1)}
        </code>
      );
    } else if (match[2]) {
      const alt = match[3] || "";
      const rawSrc = match[4] || "";
      const safeSrc =
        /^https?:\/\//i.test(rawSrc) || rawSrc.startsWith("/") || rawSrc.startsWith("data:image/")
          ? rawSrc
          : resolveMediaUrl
            ? resolveMediaUrl(rawSrc)
            : rawSrc;
      nodes.push(
        <img
          key={k}
          src={safeSrc}
          alt={alt}
          className="md-inline-img"
          loading="lazy"
        />
      );
    } else if (match[5]) {
      const label = match[6];
      const href = match[7];
      const safeHref = /^(https?:\/\/|mailto:|\/|#)/i.test(href) ? href : "#";
      nodes.push(
        <a key={k} href={safeHref} target="_blank" rel="noreferrer noopener" className="md-link">
          {label}
        </a>
      );
    } else if (match[8]) {
      nodes.push(<strong key={k}>{match[9]}</strong>);
    } else if (match[10]) {
      nodes.push(<del key={k}>{match[11]}</del>);
    } else if (match[12]) {
      nodes.push(<em key={k}>{match[13]}</em>);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isTableDivider(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

export const MarkdownRenderer: React.FC<Props> = ({ content, resolveMediaUrl }) => {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([\w-]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(<CodeBlock key={`code-${i}`} lang={lang} code={codeLines.join("\n")} />);
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInline(headingMatch[2], `h-${i}`, resolveMediaUrl);
      if (level === 1) blocks.push(<h1 key={`h-${i}`}>{body}</h1>);
      else if (level === 2) blocks.push(<h2 key={`h-${i}`}>{body}</h2>);
      else if (level === 3) blocks.push(<h3 key={`h-${i}`}>{body}</h3>);
      else if (level === 4) blocks.push(<h4 key={`h-${i}`}>{body}</h4>);
      else blocks.push(<h5 key={`h-${i}`}>{body}</h5>);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} />);
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="md-table-wrap">
          <table>
            <thead>
              <tr>
                {headers.map((h, ci) => (
                  <th key={ci}>{renderInline(h, `th-${i}-${ci}`, resolveMediaUrl)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{renderInline(row[ci] ?? "", `td-${i}-${ri}-${ci}`, resolveMediaUrl)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote key={`bq-${i}`}>
          {qLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `bq-${i}-${qi}`, resolveMediaUrl)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list / checklist
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const rawItem = lines[i].trim().replace(/^[-*+]\s+/, "");
        const checkMatch = rawItem.match(/^\[([ xX])\]\s+(.+)$/);
        if (checkMatch) {
          items.push({ text: checkMatch[2], checked: checkMatch[1].toLowerCase() === "x" });
        } else {
          items.push({ text: rawItem });
        }
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="md-list">
          {items.map((item, idx) => (
            <li key={idx} className={item.checked !== undefined ? "md-task-item" : undefined}>
              {item.checked !== undefined && (
                <input type="checkbox" checked={item.checked} readOnly />
              )}
              <span>{renderInline(item.text, `ul-${i}-${idx}`, resolveMediaUrl)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="md-list">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ol-${i}-${idx}`, resolveMediaUrl)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith(">") &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`}>{renderInline(paraLines.join(" "), `p-${i}`, resolveMediaUrl)}</p>
    );
  }

  return <div className="md-prose">{blocks}</div>;
};
