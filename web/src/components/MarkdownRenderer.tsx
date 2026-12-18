import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, CheckSquare, Copy, ImageOff, Square, WrapText } from "lucide-react";

export interface MarkdownRendererProps {
  content: string;
  resolveMediaUrl?: (src: string) => string;
  /** Optional resolver for relative file hrefs (e.g., [report](docs/report.md)) */
  resolveFileHref?: (href: string) => string;
  /** When provided, inline markdown images become keyboard-accessible buttons opening Lightbox */
  onImageClick?: (src: string, alt: string) => void;
  /** Optional toast callback for clipboard feedback */
  onCopyToast?: (kind: "success" | "error", text: string) => void;
  /**
   * Shifts markdown heading levels down so embedded content never produces duplicate <h1>s.
   * Default 1 maps `#` -> <h2> (styled as .md-h1), `##` -> <h3>, ..., clamped at <h6>.
   */
  headingOffset?: number;
  className?: string;
}

/* =========================================================
   Lightweight Zero-Dependency Syntax Highlighter
   (Pure React spans, zero dangerouslySetInnerHTML, fast guard > 14KB)
   ========================================================= */

const HIGHLIGHT_SIZE_LIMIT = 14_000;

const LANG_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "do",
  "switch", "case", "break", "continue", "default", "try", "catch", "finally", "throw",
  "new", "class", "extends", "implements", "interface", "type", "enum", "import", "export",
  "from", "as", "async", "await", "yield", "typeof", "instanceof", "in", "of", "void",
  "null", "undefined", "true", "false", "this", "super", "static", "public", "private",
  "protected", "readonly", "def", "elif", "lambda", "pass", "with", "None", "True", "False",
  "and", "or", "not", "fn", "pub", "mut", "match", "struct", "impl", "trait", "use", "mod",
  "func", "package", "defer", "go", "chan", "select", "SELECT", "FROM", "WHERE", "JOIN",
  "INSERT", "UPDATE", "DELETE", "CREATE", "TABLE", "INDEX", "AND", "OR", "NOT", "LIMIT",
]);

function highlightCode(code: string, lang: string): React.ReactNode {
  const norm = lang.trim().toLowerCase();
  if (!norm || norm === "text" || norm === "txt" || norm === "plain" || code.length > HIGHLIGHT_SIZE_LIMIT) {
    return code;
  }

  const isHashCommentLang = /^(py|python|sh|bash|zsh|shell|yaml|yml|toml|rb|ruby|r)$/.test(norm);
  const pattern = isHashCommentLang
    ? /(#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g
    : /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)\b/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let seq = 0;

  while ((match = pattern.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }
    const key = seq++;
    if (match[1]) {
      nodes.push(
        <span key={key} className="md-tok-cmt">
          {match[1]}
        </span>
      );
    } else if (match[2]) {
      nodes.push(
        <span key={key} className="md-tok-str">
          {match[2]}
        </span>
      );
    } else if (match[3]) {
      nodes.push(
        <span key={key} className="md-tok-num">
          {match[3]}
        </span>
      );
    } else if (match[4]) {
      const word = match[4];
      if (LANG_KEYWORDS.has(word)) {
        nodes.push(
          <span key={key} className="md-tok-kw">
            {word}
          </span>
        );
      } else if (/^[A-Z][A-Za-z0-9_]+$/.test(word)) {
        nodes.push(
          <span key={key} className="md-tok-type">
            {word}
          </span>
        );
      } else {
        nodes.push(word);
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }
  return nodes;
}

/* =========================================================
   CodeBlock & InlineImage Subcomponents
   ========================================================= */

const CodeBlock: React.FC<{
  lang: string;
  code: string;
  onCopyToast?: (kind: "success" | "error", text: string) => void;
}> = ({ lang, code, onCopyToast }) => {
  const [copied, setCopied] = useState(false);
  const [wrapped, setWrapped] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const highlighted = useMemo(() => highlightCode(code, lang), [code, lang]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onCopyToast?.("success", "已复制代码块");
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onCopyToast?.("error", "复制代码失败");
    }
  };

  return (
    <div className="md-code-block">
      <div className="md-code-head">
        <span className="md-code-lang" translate="no">
          {lang || "code"}
        </span>
        <div className="md-code-actions">
          <button
            type="button"
            className={`md-code-btn md-code-copy ${wrapped ? "is-active" : ""}`}
            onClick={() => setWrapped((v) => !v)}
            aria-pressed={wrapped}
            aria-label={wrapped ? "取消自动折行" : "开启自动折行"}
            title={wrapped ? "取消自动折行" : "开启自动折行"}
          >
            <WrapText size={11} aria-hidden="true" />
            <span>{wrapped ? "已折行" : "折行"}</span>
          </button>
          <button
            type="button"
            className="md-code-btn md-code-copy"
            onClick={() => void handleCopy()}
            aria-label="复制代码块"
          >
            {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
        </div>
      </div>
      <pre className={`md-code-pre ${wrapped ? "is-wrapped" : ""}`}>
        <code>{highlighted}</code>
      </pre>
    </div>
  );
};

const InlineImage: React.FC<{
  src: string;
  alt: string;
  onImageClick?: (src: string, alt: string) => void;
}> = ({ src, alt, onImageClick }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return (
      <span className="md-img-fallback" role="img" aria-label={alt || "图片加载失败"}>
        <ImageOff size={13} aria-hidden="true" />
        <span>图片无法加载：{alt || src}</span>
      </span>
    );
  }

  const imgEl = (
    <img
      src={src}
      alt={alt}
      className="md-inline-img"
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );

  if (onImageClick) {
    return (
      <button
        type="button"
        className="md-inline-img-btn"
        onClick={() => onImageClick(src, alt)}
        aria-label={alt ? `放大预览图片：${alt}` : "放大预览图片"}
        title="点击放大预览"
      >
        {imgEl}
      </button>
    );
  }

  return imgEl;
};

/* =========================================================
   Inline Parser (Balanced URL Parens + Recursive Nesting)
   ========================================================= */

interface InlineOptions {
  resolveMediaUrl?: (src: string) => string;
  resolveFileHref?: (href: string) => string;
  onImageClick?: (src: string, alt: string) => void;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function renderInline(
  text: string,
  keyPrefix: string,
  opts: InlineOptions,
  depth = 0
): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const nodes: React.ReactNode[] = [];
  let i = 0;
  let seq = 0;
  let buffer = "";

  const flush = () => {
    if (buffer) {
      nodes.push(buffer);
      buffer = "";
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // 1. Inline code `...`
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1 && !text.slice(i + 1, end).includes("\n")) {
        flush();
        nodes.push(
          <code key={`${keyPrefix}-${seq++}`} className="md-inline-code">
            {text.slice(i + 1, end)}
          </code>
        );
        i = end + 1;
        continue;
      }
    }

    // 2. Image ![alt](url) or Link [label](url) with balanced parentheses
    if ((ch === "!" && text[i + 1] === "[") || ch === "[") {
      const isImg = ch === "!";
      const bracketStart = isImg ? i + 1 : i;
      const bracketEnd = text.indexOf("]", bracketStart + 1);
      if (bracketEnd > bracketStart && text[bracketEnd + 1] === "(") {
        const parenEnd = findMatchingParen(text, bracketEnd + 1);
        if (parenEnd > bracketEnd + 1) {
          const label = text.slice(bracketStart + 1, bracketEnd);
          const rawUrl = text.slice(bracketEnd + 2, parenEnd).trim().split(/\s+/)[0] || "";
          flush();
          const k = `${keyPrefix}-${seq++}`;

          if (isImg) {
            const safeSrc =
              /^https?:\/\//i.test(rawUrl) || rawUrl.startsWith("/") || rawUrl.startsWith("data:image/")
                ? rawUrl
                : opts.resolveMediaUrl
                  ? opts.resolveMediaUrl(rawUrl)
                  : rawUrl;
            nodes.push(
              <InlineImage key={k} src={safeSrc} alt={label} onImageClick={opts.onImageClick} />
            );
          } else {
            const isExternalOrRoot = /^(https?:\/\/|mailto:|\/)/i.test(rawUrl);
            const isAnchor = rawUrl.startsWith("#");
            if (isExternalOrRoot) {
              nodes.push(
                <a
                  key={k}
                  href={rawUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="md-link"
                >
                  {renderInline(label, `${k}-l`, opts, depth + 1)}
                </a>
              );
            } else if (isAnchor) {
              nodes.push(
                <a key={k} href={rawUrl} className="md-link">
                  {renderInline(label, `${k}-l`, opts, depth + 1)}
                </a>
              );
            } else if (opts.resolveFileHref && rawUrl && !/^javascript:/i.test(rawUrl)) {
              nodes.push(
                <a
                  key={k}
                  href={opts.resolveFileHref(rawUrl)}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="md-link"
                  title={rawUrl}
                >
                  {renderInline(label, `${k}-l`, opts, depth + 1)}
                </a>
              );
            } else {
              nodes.push(
                <code key={k} className="md-inline-code" title={rawUrl}>
                  {label}
                </code>
              );
            }
          }
          i = parenEnd + 1;
          continue;
        }
      }
    }

    // 3. Bold **...**
    if (ch === "*" && text[i + 1] === "*") {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        flush();
        const k = `${keyPrefix}-${seq++}`;
        nodes.push(
          <strong key={k}>
            {renderInline(text.slice(i + 2, end), `${k}-b`, opts, depth + 1)}
          </strong>
        );
        i = end + 2;
        continue;
      }
    }

    // 4. Strikethrough ~~...~~
    if (ch === "~" && text[i + 1] === "~") {
      const end = text.indexOf("~~", i + 2);
      if (end > i + 2) {
        flush();
        const k = `${keyPrefix}-${seq++}`;
        nodes.push(
          <del key={k}>
            {renderInline(text.slice(i + 2, end), `${k}-d`, opts, depth + 1)}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // 5. Italic *...*
    if (ch === "*" && text[i + 1] !== "*" && text[i + 1] !== " ") {
      const end = text.indexOf("*", i + 1);
      if (end > i + 1 && !text.slice(i + 1, end).includes("\n")) {
        flush();
        const k = `${keyPrefix}-${seq++}`;
        nodes.push(
          <em key={k}>
            {renderInline(text.slice(i + 1, end), `${k}-i`, opts, depth + 1)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    buffer += ch;
    i++;
  }

  flush();
  return nodes;
}

/* =========================================================
   Block AST Parser (Memoized, Nested Lists & Table Align)
   ========================================================= */

type TableAlign = "left" | "center" | "right" | undefined;

interface ListItemNode {
  text: string;
  checked?: boolean;
  children?: ListBlockNode;
}

interface ListBlockNode {
  kind: "list";
  ordered: boolean;
  items: ListItemNode[];
}

type BlockNode =
  | { kind: "code"; lang: string; code: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "hr" }
  | { kind: "table"; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { kind: "blockquote"; lines: string[] }
  | ListBlockNode
  | { kind: "paragraph"; text: string };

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

function parseTableAlignments(line: string): TableAlign[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => {
      const t = c.trim();
      const left = t.startsWith(":");
      const right = t.endsWith(":");
      if (left && right) return "center";
      if (right) return "right";
      if (left) return "left";
      return undefined;
    });
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function measureIndent(line: string): number {
  const m = line.match(/^(\s*)/);
  if (!m) return 0;
  return m[1].replace(/\t/g, "  ").length;
}

function parseListLine(line: string): {
  indent: number;
  ordered: boolean;
  text: string;
  checked?: boolean;
} | null {
  const indent = measureIndent(line);
  const rest = line.slice(line.length - line.trimStart().length);
  const ulMatch = rest.match(/^[-*+]\s+(.+)$/);
  if (ulMatch) {
    const raw = ulMatch[1];
    const checkMatch = raw.match(/^\[([ xX])\]\s+(.+)$/);
    if (checkMatch) {
      return {
        indent,
        ordered: false,
        text: checkMatch[2],
        checked: checkMatch[1].toLowerCase() === "x",
      };
    }
    return { indent, ordered: false, text: raw };
  }
  const olMatch = rest.match(/^\d+\.\s+(.+)$/);
  if (olMatch) {
    return { indent, ordered: true, text: olMatch[1] };
  }
  return null;
}

function parseListBlock(lines: string[], startIndex: number): { node: ListBlockNode; nextIndex: number } {
  const first = parseListLine(lines[startIndex])!;
  const baseIndent = first.indent;
  const root: ListBlockNode = { kind: "list", ordered: first.ordered, items: [] };
  let i = startIndex;

  while (i < lines.length) {
    const parsed = parseListLine(lines[i]);
    if (!parsed) break;
    if (parsed.indent < baseIndent) break;

    if (parsed.indent > baseIndent && root.items.length > 0) {
      const sub = parseListBlock(lines, i);
      root.items[root.items.length - 1].children = sub.node;
      i = sub.nextIndex;
      continue;
    }

    // Same level, stop if list type switches at base level
    if (parsed.indent === baseIndent && parsed.ordered !== root.ordered) {
      break;
    }

    root.items.push({ text: parsed.text, checked: parsed.checked });
    i += 1;
  }

  return { node: root, nextIndex: i };
}

function parseMarkdownBlocks(content: string): BlockNode[] {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: BlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = trimmed.match(/^```([\w.+-]*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ kind: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    // Heading
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({ kind: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ kind: "table", headers, alignments, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ kind: "blockquote", lines: qLines });
      continue;
    }

    // Ordered / Unordered / Nested List
    if (parseListLine(line)) {
      const { node, nextIndex } = parseListBlock(lines, i);
      blocks.push(node);
      i = nextIndex;
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,6}\s+/.test(lines[i].trim()) &&
      !parseListLine(lines[i]) &&
      !lines[i].trim().startsWith(">") &&
      !/^(-{3,}|\*{3,}|_{3,})$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes("|") && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ kind: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

function renderListNode(
  node: ListBlockNode,
  keyPrefix: string,
  opts: InlineOptions
): React.ReactNode {
  const Tag = node.ordered ? "ol" : "ul";
  return (
    <Tag key={keyPrefix} className="md-list">
      {node.items.map((item, idx) => (
        <li key={idx} className={item.checked !== undefined ? "md-task-item" : undefined}>
          {item.checked !== undefined && (
            <>
              <span className={`md-task-check ${item.checked ? "is-checked" : ""}`} aria-hidden="true">
                {item.checked ? <CheckSquare size={14} /> : <Square size={14} />}
              </span>
              <span className="sr-only">{item.checked ? "已完成：" : "未完成："}</span>
            </>
          )}
          <div className="md-list-item-body">
            <span>{renderInline(item.text, `${keyPrefix}-${idx}`, opts)}</span>
            {item.children && renderListNode(item.children, `${keyPrefix}-${idx}-sub`, opts)}
          </div>
        </li>
      ))}
    </Tag>
  );
}

/* =========================================================
   MarkdownRenderer Component
   ========================================================= */

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  resolveMediaUrl,
  resolveFileHref,
  onImageClick,
  onCopyToast,
  headingOffset = 1,
  className,
}) => {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  const inlineOpts = useMemo<InlineOptions>(
    () => ({ resolveMediaUrl, resolveFileHref, onImageClick }),
    [resolveMediaUrl, resolveFileHref, onImageClick]
  );

  return (
    <div className={["md-prose", className].filter(Boolean).join(" ")}>
      {blocks.map((block, idx) => {
        if (block.kind === "code") {
          return (
            <CodeBlock
              key={`code-${idx}`}
              lang={block.lang}
              code={block.code}
              onCopyToast={onCopyToast}
            />
          );
        }

        if (block.kind === "heading") {
          const clampedTagLevel = Math.min(6, Math.max(1, block.level + headingOffset));
          const visualLevel = Math.min(5, Math.max(1, block.level));
          const body = renderInline(block.text, `h-${idx}`, inlineOpts);
          const hClass = `md-h${visualLevel}`;
          if (clampedTagLevel === 1) return <h1 key={`h-${idx}`} className={hClass}>{body}</h1>;
          if (clampedTagLevel === 2) return <h2 key={`h-${idx}`} className={hClass}>{body}</h2>;
          if (clampedTagLevel === 3) return <h3 key={`h-${idx}`} className={hClass}>{body}</h3>;
          if (clampedTagLevel === 4) return <h4 key={`h-${idx}`} className={hClass}>{body}</h4>;
          if (clampedTagLevel === 5) return <h5 key={`h-${idx}`} className={hClass}>{body}</h5>;
          return <h6 key={`h-${idx}`} className={hClass}>{body}</h6>;
        }

        if (block.kind === "hr") {
          return <hr key={`hr-${idx}`} />;
        }

        if (block.kind === "table") {
          return (
            <div key={`tbl-${idx}`} className="md-table-wrap" tabIndex={0} role="region" aria-label="数据表格">
              <table>
                <thead>
                  <tr>
                    {block.headers.map((h, ci) => (
                      <th key={ci} style={block.alignments[ci] ? { textAlign: block.alignments[ci] } : undefined}>
                        {renderInline(h, `th-${idx}-${ci}`, inlineOpts)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {block.headers.map((_, ci) => (
                        <td
                          key={ci}
                          style={block.alignments[ci] ? { textAlign: block.alignments[ci] } : undefined}
                        >
                          {renderInline(row[ci] ?? "", `td-${idx}-${ri}-${ci}`, inlineOpts)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.kind === "blockquote") {
          return (
            <blockquote key={`bq-${idx}`}>
              {block.lines.map((ql, qi) => (
                <p key={qi}>{renderInline(ql, `bq-${idx}-${qi}`, inlineOpts)}</p>
              ))}
            </blockquote>
          );
        }

        if (block.kind === "list") {
          return renderListNode(block, `list-${idx}`, inlineOpts);
        }

        return (
          <p key={`p-${idx}`}>{renderInline(block.text, `p-${idx}`, inlineOpts)}</p>
        );
      })}
    </div>
  );
};
