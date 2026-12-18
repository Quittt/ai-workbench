import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ArtifactKind, TaskArtifact } from "./types.js";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  "dist",
  "build",
  "__pycache__",
  ".venv",
  "venv",
  ".cache",
  ".turbo",
  "coverage",
]);

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp", ".avif"]);
const VIDEO_EXTS = new Set([".mp4", ".webm", ".mov", ".mkv", ".m4v", ".ogv"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac", ".opus"]);
const MARKDOWN_EXTS = new Set([".md", ".mdx", ".markdown", ".txt"]);
const CODE_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".cs",
  ".css",
  ".scss",
  ".html",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".sql",
  ".sh",
  ".ps1",
  ".bat",
  ".xml",
  ".csv",
]);

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".m4v": "video/mp4",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".aac": "audio/aac",
  ".opus": "audio/opus",
  ".md": "text/markdown; charset=utf-8",
  ".mdx": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".pdf": "application/pdf",
};

export function classifyArtifactKind(filePath: string): ArtifactKind {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return "image";
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (CODE_EXTS.has(ext)) return "code";
  return "file";
}

export function getFileMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

export function isTextPreviewable(filePath: string): boolean {
  const kind = classifyArtifactKind(filePath);
  return kind === "markdown" || kind === "code";
}

export interface FileStamp {
  mtimeMs: number;
  size: number;
}

export function snapshotWorkdirFiles(
  workdir: string,
  maxFiles = 1500,
  maxDepth = 5
): Map<string, FileStamp> {
  const result = new Map<string, FileStamp>();
  if (!workdir || !fs.existsSync(workdir)) return result;

  const root = path.resolve(workdir);

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth || result.size >= maxFiles) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (result.size >= maxFiles) break;
      if (entry.name.startsWith(".") && entry.name !== ".env.example") {
        if (IGNORED_DIRS.has(entry.name)) continue;
      }
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          const stat = fs.statSync(full);
          const rel = path.relative(root, full).replace(/\\/g, "/");
          result.set(rel, { mtimeMs: stat.mtimeMs, size: stat.size });
        } catch {
          // ignore unreadable
        }
      }
    }
  };

  walk(root, 0);
  return result;
}

function makeArtifactId(relPath: string): string {
  return `art_${crypto.createHash("sha1").update(relPath.toLowerCase()).digest("hex").slice(0, 8)}`;
}

export function collectTaskArtifacts(
  workdir: string,
  beforeSnapshot: Map<string, FileStamp> | null,
  changedFiles: string[],
  startTimeMs: number,
  existingArtifacts: TaskArtifact[] = []
): TaskArtifact[] {
  if (!workdir || !fs.existsSync(workdir)) return existingArtifacts;
  const root = path.resolve(workdir);
  const candidateRelPaths = new Set<string>();

  // 1. Preserve existing artifacts that still exist
  for (const prev of existingArtifacts) {
    if (prev.absPath && fs.existsSync(prev.absPath)) {
      const rel = path.relative(root, prev.absPath).replace(/\\/g, "/");
      if (rel && !rel.startsWith("..")) candidateRelPaths.add(rel);
    }
  }

  // 2. Include files reported by executor / git
  for (const f of changedFiles) {
    if (!f) continue;
    const resolved = path.isAbsolute(f) ? path.resolve(f) : path.resolve(root, f);
    if (!fs.existsSync(resolved)) continue;
    try {
      if (!fs.statSync(resolved).isFile()) continue;
    } catch {
      continue;
    }
    const rel = path.relative(root, resolved).replace(/\\/g, "/");
    if (rel && !rel.startsWith("..")) {
      candidateRelPaths.add(rel);
    }
  }

  // 3. Diff current workdir snapshot against pre-run snapshot
  const afterSnapshot = snapshotWorkdirFiles(root);
  for (const [rel, stamp] of afterSnapshot.entries()) {
    const prev = beforeSnapshot?.get(rel);
    if (!prev) {
      candidateRelPaths.add(rel);
    } else if (
      Math.abs(stamp.mtimeMs - prev.mtimeMs) > 50 ||
      stamp.size !== prev.size ||
      stamp.mtimeMs >= startTimeMs - 500
    ) {
      candidateRelPaths.add(rel);
    }
  }

  const artifacts: TaskArtifact[] = [];
  for (const rel of candidateRelPaths) {
    const abs = path.resolve(root, rel);
    if (!abs.startsWith(root) || !fs.existsSync(abs)) continue;
    try {
      const stat = fs.statSync(abs);
      if (!stat.isFile()) continue;
      artifacts.push({
        id: makeArtifactId(rel),
        kind: classifyArtifactKind(abs),
        name: path.basename(abs),
        relPath: rel,
        absPath: abs,
        mimeType: getFileMimeType(abs),
        sizeBytes: stat.size,
        createdAt: new Date(stat.mtimeMs).toISOString(),
      });
    } catch {
      // ignore
    }
  }

  // Priority sort: images, videos, audio, markdown docs first, then files & code
  const priority: Record<ArtifactKind, number> = {
    image: 0,
    video: 1,
    audio: 2,
    markdown: 3,
    file: 4,
    code: 5,
  };
  artifacts.sort((a, b) => {
    const pDiff = (priority[a.kind] ?? 9) - (priority[b.kind] ?? 9);
    if (pDiff !== 0) return pDiff;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });

  return artifacts.slice(0, 60);
}

export function resolveSafeFilePath(baseDir: string, relOrAbsPath: string): string | null {
  if (!baseDir || !relOrAbsPath) return null;
  const root = path.resolve(baseDir);
  const candidate = path.isAbsolute(relOrAbsPath)
    ? path.resolve(relOrAbsPath)
    : path.resolve(root, relOrAbsPath);
  const rootLower = root.toLowerCase();
  const candLower = candidate.toLowerCase();
  const boundary = rootLower.endsWith(path.sep) ? rootLower : `${rootLower}${path.sep}`;
  if (candLower !== rootLower && !candLower.startsWith(boundary)) {
    return null;
  }
  if (!fs.existsSync(candidate)) return null;
  try {
    if (!fs.statSync(candidate).isFile()) return null;
  } catch {
    return null;
  }
  return candidate;
}
