import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { resolveZensicalPython, zensicalPythonHint } from "./pythonResolve";
import { logPreview } from "./output";
import { renderFallbackMarkdown } from "./fallbackMarkdown";
import { blankFrontMatter, parseMarkdownFrontMatter } from "./frontMatter";
import { preserveEmptyListItems } from "./previewMarkdown";
import { RenderWorkerError, renderViaWorker } from "./renderWorker";

export interface SourceBlockSpan {
  start: number;
  end: number;
}

export interface HeadingAnchor {
  line: number;
  level: number;
  id: string;
}

export interface OfflineRenderResult {
  html: string;
  blocks: SourceBlockSpan[];
  headings: HeadingAnchor[];
  pageTitle?: string;
  pageTags: string[];
  warnings: string[];
  sourceMap: SourceMapHealth;
  renderMode: "zensical" | "markdown";
}

export interface SourceMapHealth {
  anchorCount: number;
  uniqueLineCount: number;
  warningCount: number;
  lineCount: number;
  density: number;
  maxGap: number;
  trusted: boolean;
  denseScrollMapEligible: boolean;
}

export class OfflineRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineRenderError";
  }
}

function getPythonExecutable(): string {
  const configured = vscode.workspace
    .getConfiguration("knotisPreview")
    .get<string>("pythonPath", "")
    .trim();
  return resolveZensicalPython(configured);
}

function knotisPythonPaths(siteRoot: string): string[] {
  const roots: string[] = [];
  let dir = path.normalize(siteRoot);
  for (let depth = 0; depth < 8; depth += 1) {
    for (const candidate of [
      path.join(dir, "knotis", "src"),
      path.join(dir, "Knotis", "src"),
      path.join(dir, "ssric-reg", "knotis", "src"),
      path.join(dir, "ssric-reg", "Knotis", "src"),
      path.join(dir, "regression", "Knotis", "src"),
      path.join(dir, "regression", "knotis", "src"),
    ]) {
      const normalized = path.normalize(candidate);
      if (fs.existsSync(path.join(normalized, "knotis", "markdown")) && !roots.includes(normalized)) {
        roots.push(normalized);
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = path.dirname(dir);
  }
  return roots;
}

const KNOTIS_RENDER_DEPENDENCY_FILES = [
  path.join("knotis", "markdown", "knotis_slide_markers.py"),
  path.join("knotis", "builder", "zensical_config.py"),
];

function fileDependencyStamp(filePath: string): string | undefined {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) {
      return undefined;
    }
    return `${path.normalize(filePath)}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
  } catch {
    return undefined;
  }
}

function knotisRenderDependencyKey(siteRoot: string): string {
  const stamps: string[] = [];
  for (const root of knotisPythonPaths(siteRoot)) {
    for (const relPath of KNOTIS_RENDER_DEPENDENCY_FILES) {
      const stamp = fileDependencyStamp(path.join(root, relPath));
      if (stamp) {
        stamps.push(stamp);
      }
    }
  }
  const fallbackStamp = fileDependencyStamp(path.join(siteRoot, "knotis_slide_markers.py"));
  if (fallbackStamp) {
    stamps.push(fallbackStamp);
  }
  return stamps.join("|");
}

function renderScript(siteRoot: string, docsRelPath: string): string {
  const scriptsDir = path.join(siteRoot, "scripts");
  const packagePaths = knotisPythonPaths(siteRoot);
  return `
import json
import os
import re
import subprocess
import sys
from pathlib import Path

site_root = Path(${JSON.stringify(siteRoot)})
package_paths = [path for path in ${JSON.stringify(packagePaths)} if Path(path).is_dir()]
sys.path = package_paths + [${JSON.stringify(scriptsDir)}, str(site_root)] + [
    path for path in sys.path
    if path not in package_paths
    and path != ${JSON.stringify(scriptsDir)}
    and path != str(site_root)
]

class SourceBlock:
    def __init__(self, start_line, end_line):
        self.start_line = start_line
        self.end_line = end_line

def _scan_source_blocks(source_lines):
    blocks = []
    fence_start = None
    fence_marker = None

    def source_fence_text(line):
        stripped = line.lstrip(" ")
        indent = len(line) - len(stripped)
        bullet_match = re.match(r"(?:[-+*]|\\d+[.)])\\s+(.+)$", stripped)
        if bullet_match and (bullet_match.group(1).startswith(chr(96) * 3) or bullet_match.group(1).startswith("~~~")):
            return bullet_match.group(1)
        if indent <= 3:
            return stripped
        if fence_start is not None:
            return stripped
        return None

    for index, line in enumerate(source_lines):
        stripped = source_fence_text(line)
        if stripped is None:
            continue
        if stripped.startswith(chr(96) * 3) or stripped.startswith("~~~"):
            marker = stripped[0]
            if fence_start is None:
                fence_start = index
                fence_marker = marker
            elif marker == fence_marker:
                blocks.append(SourceBlock(fence_start, index))
                fence_start = None
                fence_marker = None
    if fence_start is not None:
        blocks.append(SourceBlock(fence_start, max(fence_start, len(source_lines) - 1)))
    return blocks

try:
    from build_site import zensical_env, _resolve_zensical_config
except (ImportError, ModuleNotFoundError):
    def zensical_env(site_root):
        return os.environ.copy()

    def _resolve_zensical_config(site_root):
        try:
            from knotis.builder.zensical_config import resolve_zensical_config_path

            return resolve_zensical_config_path(Path(site_root))
        except (ImportError, ModuleNotFoundError):
            return Path(site_root) / "zensical.toml"

try:
    from python_runtime import resolve_zensical_python
except (ImportError, ModuleNotFoundError):
    def resolve_zensical_python():
        return sys.executable

def normalize_docs_rel(docs_rel):
    rel = docs_rel.replace("\\\\", "/").lstrip("/")
    if not rel.lower().endswith(".md"):
        raise ValueError(f"docsPath must end with .md: {docs_rel!r}")
    return rel

def docs_rel_to_page_url(docs_rel):
    rel = normalize_docs_rel(docs_rel)
    page = rel[:-3]
    if page == "index":
        return ""
    if page.endswith("/index"):
        page = page[:-len("/index")]
    return (page + "/") if page else ""

def extract_heading_map(markdown, html):
    md_headings = []
    in_fence = False
    fence_marker = None
    for index, line in enumerate(markdown.splitlines()):
        stripped = line.lstrip(" ")
        fence_text = __import__("re").sub(r"^(?:[-+*]|\\d+[.)])\\s+", "", stripped, count=1)
        is_fence = fence_text.startswith(chr(96) * 3) or fence_text.startswith("~~~")
        if is_fence:
            marker = fence_text[0]
            if not in_fence:
                in_fence = True
                fence_marker = marker
            elif marker == fence_marker:
                in_fence = False
                fence_marker = None
            continue
        if in_fence:
            continue
        match = __import__("re").match(r"^\\s*(?:[-+*]|\\d+[.)])?\\s*(#{1,6})\\s+(.+)$", line)
        if match:
            md_headings.append({"line": index, "level": len(match.group(1))})

    html_headings = []
    for match in __import__("re").finditer(r'<h([1-6])[^>]*id="([^"]+)"', html):
        html_headings.append({"level": int(match.group(1)), "id": match.group(2)})

    paired = []
    for md_heading, html_heading in zip(md_headings, html_headings):
        if md_heading["level"] != html_heading["level"]:
            continue
        paired.append(
            {
                "line": md_heading["line"],
                "level": md_heading["level"],
                "id": html_heading["id"],
            }
        )
    return paired

def extract_preview_warnings(stderr):
    return []

def extract_source_map_health(html, markdown, warnings):
    starts = __import__("re").findall(r'data-source-start="(\\d+)"', html)
    anchor_count = len(starts)
    unique_line_count = len(set(starts))
    line_count = max(1, len(markdown.splitlines()))
    density = unique_line_count / line_count
    expected = max(1, min(24, line_count // 8))
    trusted = unique_line_count >= expected and (
        density >= 0.2
        or (line_count >= 300 and unique_line_count >= 80 and density >= 0.15)
        or unique_line_count >= 120
    )
    starts_int = sorted(int(value) for value in set(starts))
    max_gap = 0
    if len(starts_int) >= 2:
        max_gap = max(starts_int[index + 1] - starts_int[index] for index in range(len(starts_int) - 1))
    return {
        "anchorCount": anchor_count,
        "uniqueLineCount": unique_line_count,
        "warningCount": len(warnings),
        "lineCount": line_count,
        "density": density,
        "maxGap": max_gap,
        "trusted": trusted,
        "denseScrollMapEligible": unique_line_count >= 3,
    }

docs_rel = normalize_docs_rel(${JSON.stringify(docsRelPath)})
page_url = docs_rel_to_page_url(docs_rel)
markdown_path = f"docs/{docs_rel}"
markdown = sys.stdin.read()
source_lines = markdown.splitlines(keepends=True)
blocks = [
    {"start": block.start_line, "end": block.end_line}
    for block in _scan_source_blocks(source_lines if source_lines else [""])
]
zensical_config_path = _resolve_zensical_config(site_root)

render_script = f"""
from pathlib import Path
from zensical.config import parse_zensical_config
from zensical.markdown.render import render
import sys

repo_root = Path(${JSON.stringify(siteRoot)})
parse_zensical_config(\{str(zensical_config_path)!r\})
result = render(
    sys.stdin.read(),
    path=\{markdown_path!r\},
    url=\{page_url!r\},
)
sys.stdout.write(result["content"])
"""

env = zensical_env(site_root)
pythonpath_parts = [*${JSON.stringify(packagePaths)}, ${JSON.stringify(scriptsDir)}, str(site_root)]
existing_pythonpath = env.get("PYTHONPATH")
if existing_pythonpath:
    pythonpath_parts.append(existing_pythonpath)
env["PYTHONPATH"] = os.pathsep.join(part for part in pythonpath_parts if part)
proc = subprocess.run(
    [resolve_zensical_python(), "-c", render_script],
    input=markdown,
    capture_output=True,
    text=True,
    env=env,
    cwd=str(site_root),
    check=False,
)
if proc.returncode != 0:
    sys.stderr.write(proc.stderr or proc.stdout)
    sys.exit(proc.returncode)

html = proc.stdout
warnings = extract_preview_warnings(proc.stderr)
headings = extract_heading_map(markdown, html)
source_map = extract_source_map_health(html, markdown, warnings)
sys.stdout.write(json.dumps({"html": html, "blocks": blocks, "headings": headings, "warnings": warnings, "sourceMap": source_map, "renderMode": "zensical"}))
`;
}

export function renderMarkdownContent(
  siteRoot: string,
  docsRelPath: string,
  markdown: string,
  options: { preferZensical?: boolean } = {},
): Promise<OfflineRenderResult> {
  const frontMatter = parseMarkdownFrontMatter(markdown);
  const pageTitle = frontMatter.title;
  const pageTags = frontMatter.tags;
  if (options.preferZensical === false) {
    return Promise.resolve({ ...renderFallbackMarkdown(markdown), pageTitle, pageTags, renderMode: "markdown" as const });
  }
  return renderZensicalMarkdownContent(siteRoot, docsRelPath, markdown).catch((error) => {
    logPreview(`Zensical render unavailable for ${docsRelPath}; using bundled Markdown renderer. ${formatRenderFailure(error)}`);
    return { ...renderFallbackMarkdown(markdown), renderMode: "markdown" as const };
  }).then((rendered) => ({
    ...rendered,
    pageTitle: rendered.pageTitle ?? pageTitle,
    pageTags: rendered.pageTags.length ? rendered.pageTags : pageTags,
  }));
}

function formatRenderFailure(error: unknown): string {
  if (error instanceof Error) {
    return error.message.split("\n")[0];
  }
  return String(error).split("\n")[0];
}

async function renderZensicalMarkdownContent(
  siteRoot: string,
  docsRelPath: string,
  markdown: string,
): Promise<OfflineRenderResult> {
  const python = getPythonExecutable();
  const prepared = preserveEmptyListItems(blankFrontMatter(markdown));

  try {
    const payload = await renderViaWorker({
      python,
      siteRoot,
      dependencyKey: knotisRenderDependencyKey(siteRoot),
      pythonPathEnv: () =>
        [...knotisPythonPaths(siteRoot), path.join(siteRoot, "scripts"), siteRoot].join(path.delimiter),
      docsRelPath,
      markdown: prepared,
    });
    if (payload.ok === false) {
      const details = String(payload.error ?? "unknown error");
      const hint =
        /ModuleNotFoundError|No module named/i.test(details) ? `\n${zensicalPythonHint()}` : "";
      throw new OfflineRenderError(
        `Zensical render failed using ${python}.${hint}\n${details}`.trim(),
      );
    }
    const normalized = normalizeRenderPayload(payload);
    if (!normalized) {
      throw new OfflineRenderError("Zensical render worker returned an invalid payload.");
    }
    return normalized;
  } catch (error) {
    if (!(error instanceof RenderWorkerError)) {
      throw error;
    }
    // Worker infrastructure failure (spawn, crash, timeout) — fall back to
    // the original one-shot pipeline for this render; the pool applies a
    // cooldown before the next worker attempt.
    logPreview(`Render worker unavailable; using one-shot renderer. ${error.message.split("\n")[0]}`);
    return renderZensicalOneShot(siteRoot, docsRelPath, prepared, python);
  }
}

function normalizeRenderPayload(payload: Record<string, unknown>): OfflineRenderResult | null {
  if (typeof payload.html !== "string" || !Array.isArray(payload.blocks)) {
    return null;
  }
  const warnings = Array.isArray(payload.warnings) ? (payload.warnings as string[]) : [];
  return {
    html: payload.html,
    blocks: payload.blocks as SourceBlockSpan[],
    headings: Array.isArray(payload.headings) ? (payload.headings as HeadingAnchor[]) : [],
    pageTitle: typeof payload.pageTitle === "string" ? payload.pageTitle : undefined,
    pageTags: Array.isArray(payload.pageTags)
      ? (payload.pageTags as unknown[]).filter((tag): tag is string => typeof tag === "string")
      : [],
    warnings,
    sourceMap: (payload.sourceMap as SourceMapHealth | undefined) ?? {
      anchorCount: 0,
      uniqueLineCount: 0,
      warningCount: warnings.length,
      lineCount: 0,
      density: 0,
      maxGap: 0,
      trusted: false,
      denseScrollMapEligible: false,
    },
    renderMode: payload.renderMode === "markdown" ? "markdown" : "zensical",
  };
}

function renderZensicalOneShot(
  siteRoot: string,
  docsRelPath: string,
  preparedMarkdown: string,
  python: string,
): Promise<OfflineRenderResult> {
  return new Promise((resolve, reject) => {
    logPreview(`Render python (one-shot): ${python}`);
    const proc = spawn(python, ["-c", renderScript(siteRoot, docsRelPath)], {
      cwd: siteRoot,
      env: {
        ...process.env,
        PYTHONPATH: [...knotisPythonPaths(siteRoot), path.join(siteRoot, "scripts"), siteRoot].join(path.delimiter),
      },
    });

    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    proc.stderr.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    proc.on("error", (error) => {
      reject(
        new OfflineRenderError(
          `Failed to start Python (${python}): ${error.message}. Set knotisPreview.pythonPath if needed.`,
        ),
      );
    });
    proc.on("close", (code) => {
      if (code !== 0) {
        const details = (stderr || stdout).trim();
        const hint =
          /ModuleNotFoundError|No module named/i.test(details) ? `\n${zensicalPythonHint()}` : "";
        reject(
          new OfflineRenderError(
            `Zensical render failed (exit ${code}) using ${python}.${hint}${details ? `\n${details}` : ""}`.trim(),
          ),
        );
        return;
      }

      try {
        const normalized = normalizeRenderPayload(JSON.parse(stdout));
        if (!normalized) {
          reject(new OfflineRenderError("Zensical render returned invalid JSON payload."));
          return;
        }
        resolve(normalized);
      } catch (error) {
        reject(
          new OfflineRenderError(
            `Failed to parse render output: ${error instanceof Error ? error.message : String(error)}`,
          ),
        );
      }
    });

    proc.stdin.write(preparedMarkdown);
    proc.stdin.end();
  });
}
