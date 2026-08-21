#!/usr/bin/env python3
"""Persistent Zensical render worker for the Knotis VS Code preview.

Reads one JSON request per line on stdin and writes one JSON response per
line on stdout. Importing zensical once per session (instead of twice per
debounced keystroke, as the previous one-shot pipeline did) is the entire
point of this process.

Usage: render_worker.py <site_root>

Protocol (newline-delimited JSON):
  -> {"id": 1, "docsRelPath": "modules/lesson.md", "markdown": "..."}
  <- {"ready": true, "python": "/path/to/python"}        (once, at startup)
  <- {"id": 1, "ok": true, "html": "...", "blocks": [...], "headings": [...],
      "warnings": [...], "sourceMap": {...}, "renderMode": "zensical"}
  <- {"id": 1, "ok": false, "error": "..."}
"""

import json
import os
import re
import sys
from pathlib import Path

SITE_ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path.cwd()

# Frames must be the only thing on real stdout: zensical and site scripts are
# free to print, so hand them stderr and keep the original stream private.
_FRAME_OUT = sys.stdout
sys.stdout = sys.stderr


def _emit(payload):
    _FRAME_OUT.write(json.dumps(payload) + "\n")
    _FRAME_OUT.flush()


def _maybe_reexec():
    """Re-exec into the site's preferred Zensical interpreter.

    The one-shot pipeline let the site's scripts/python_runtime.py pick the
    interpreter for the inner render process. Mirror that here, once, before
    importing zensical. POSIX only: os.exec* on Windows gives the replacement
    a new pid, which the extension would treat as a worker crash.
    """
    if os.name != "posix" or os.environ.get("KNOTIS_WORKER_REEXEC") == "1":
        return
    try:
        from python_runtime import resolve_zensical_python
    except (ImportError, ModuleNotFoundError):
        return
    try:
        target = resolve_zensical_python()
    except Exception:
        return
    if not target:
        return
    try:
        if Path(target).resolve() == Path(sys.executable).resolve():
            return
    except OSError:
        return

    env = dict(os.environ)
    try:
        from build_site import zensical_env

        site_env = zensical_env(SITE_ROOT)
        our_pythonpath = env.get("PYTHONPATH", "")
        env.update(site_env)
        # Keep the extension's PYTHONPATH (knotis packages, scripts/, site
        # root) ahead of whatever the site env sets, matching the one-shot
        # pipeline's ordering.
        parts = [p for p in our_pythonpath.split(os.pathsep) if p]
        for extra in (site_env.get("PYTHONPATH") or "").split(os.pathsep):
            if extra and extra not in parts:
                parts.append(extra)
        if parts:
            env["PYTHONPATH"] = os.pathsep.join(parts)
    except (ImportError, ModuleNotFoundError):
        pass
    env["KNOTIS_WORKER_REEXEC"] = "1"
    os.execve(target, [target, os.path.abspath(__file__), *sys.argv[1:]], env)


def _resolve_config_path():
    try:
        from build_site import _resolve_zensical_config

        return Path(_resolve_zensical_config(SITE_ROOT))
    except (ImportError, ModuleNotFoundError):
        pass
    try:
        from knotis.builder.zensical_config import resolve_zensical_config_path

        return Path(resolve_zensical_config_path(SITE_ROOT))
    except (ImportError, ModuleNotFoundError):
        return SITE_ROOT / "zensical.toml"


def normalize_docs_rel(docs_rel):
    rel = docs_rel.replace("\\", "/").lstrip("/")
    if not rel.lower().endswith(".md"):
        raise ValueError(f"docsPath must end with .md: {docs_rel!r}")
    return rel


def docs_rel_to_page_url(docs_rel):
    rel = normalize_docs_rel(docs_rel)
    page = rel[:-3]
    if page == "index":
        return ""
    if page.endswith("/index"):
        page = page[: -len("/index")]
    return (page + "/") if page else ""


def scan_source_blocks(source_lines):
    blocks = []
    fence_start = None
    fence_marker = None

    def source_fence_text(line):
        stripped = line.lstrip(" ")
        indent = len(line) - len(stripped)
        bullet_match = re.match(r"(?:[-+*]|\d+[.)])\s+(.+)$", stripped)
        if bullet_match and (
            bullet_match.group(1).startswith("```") or bullet_match.group(1).startswith("~~~")
        ):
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
        if stripped.startswith("```") or stripped.startswith("~~~"):
            marker = stripped[0]
            if fence_start is None:
                fence_start = index
                fence_marker = marker
            elif marker == fence_marker:
                blocks.append({"start": fence_start, "end": index})
                fence_start = None
                fence_marker = None
    if fence_start is not None:
        blocks.append({"start": fence_start, "end": max(fence_start, len(source_lines) - 1)})
    return blocks


def extract_heading_map(markdown, html):
    md_headings = []
    in_fence = False
    fence_marker = None
    for index, line in enumerate(markdown.splitlines()):
        stripped = line.lstrip(" ")
        fence_text = re.sub(r"^(?:[-+*]|\d+[.)])\s+", "", stripped, count=1)
        is_fence = fence_text.startswith("```") or fence_text.startswith("~~~")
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
        match = re.match(r"^\s*(?:[-+*]|\d+[.)])?\s*(#{1,6})\s+(.+)$", line)
        if match:
            md_headings.append({"line": index, "level": len(match.group(1))})

    html_headings = []
    for match in re.finditer(r'<h([1-6])[^>]*id="([^"]+)"', html):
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


def extract_source_map_health(html, markdown, warnings):
    starts = re.findall(r'data-source-start="(\d+)"', html)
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
        max_gap = max(
            starts_int[index + 1] - starts_int[index] for index in range(len(starts_int) - 1)
        )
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


def main():
    _maybe_reexec()

    from zensical.config import parse_zensical_config
    from zensical.markdown.render import render

    config_path = _resolve_config_path()
    config_mtime = None

    def ensure_config():
        nonlocal config_mtime
        try:
            mtime = config_path.stat().st_mtime_ns
        except OSError:
            mtime = None
        if mtime != config_mtime or config_mtime is None:
            parse_zensical_config(str(config_path))
            config_mtime = mtime

    ensure_config()
    _emit({"ready": True, "python": sys.executable})

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except ValueError:
            continue
        req_id = request.get("id")
        try:
            docs_rel = normalize_docs_rel(request["docsRelPath"])
            markdown = request["markdown"]
            ensure_config()
            result = render(
                markdown,
                path=f"docs/{docs_rel}",
                url=docs_rel_to_page_url(docs_rel),
            )
            html = result["content"]
            warnings = []
            _emit(
                {
                    "id": req_id,
                    "ok": True,
                    "html": html,
                    "blocks": scan_source_blocks(markdown.splitlines(keepends=True) or [""]),
                    "headings": extract_heading_map(markdown, html),
                    "warnings": warnings,
                    "sourceMap": extract_source_map_health(html, markdown, warnings),
                    "renderMode": "zensical",
                }
            )
        except Exception as error:  # noqa: BLE001 - report and keep serving
            _emit({"id": req_id, "ok": False, "error": f"{type(error).__name__}: {error}"})


if __name__ == "__main__":
    main()
