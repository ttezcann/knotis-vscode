import type { HeadingAnchor, OfflineRenderResult, SourceBlockSpan, SourceMapHealth } from "./offlineRender";
import { parseMarkdownFrontMatter } from "./frontMatter";

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugify(value: string): string {
  const slug = value
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, "$2 $1")
    .replace(/[#*_`=[\]()]/g, " ")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return slug || "section";
}

function uniqueSlug(base: string, used: Map<string, number>): string {
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count + 1}`;
}

function renderWikilink(raw: string): string {
  const parts = raw.replace(/\\\|/g, "|").split("|");
  const keyword = (parts[0] ?? "").trim();
  const label = (parts.slice(1).join("|") || keyword).trim();
  if (!keyword) {
    return escapeHtml(`[[${raw}]]`);
  }
  return `<span class="wikilink wikilink--inline" data-keyword="${escapeHtml(keyword)}" role="button" tabindex="0">${escapeHtml(label)}</span>`;
}

function renderInlineText(value: string, codeSpans: string[] = []): string {
  const protectedValue = value.replace(/`([^`\n]+)`/g, (_match, code) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(`<code>${escapeHtml(code)}</code>`);
    return token;
  });

  const pattern = /\[\[([^\]\n]+)\]\]|!\[([^\]\n]*)\]\(([^)\n]+)\)|\[([^\]\n]+)\]\(([^)\n]+)\)|==([^=\n](?:.*?[^=\n])?)==|(\*\*|__)(.+?)\7|(^|[\s(])(#[-\w]+)\b|\u0000CODE(\d+)\u0000/g;
  let html = "";
  let lastIndex = 0;
  for (const match of protectedValue.matchAll(pattern)) {
    html += escapeHtml(protectedValue.slice(lastIndex, match.index));
    if (match[1] !== undefined) {
      html += renderWikilink(match[1]);
    } else if (match[2] !== undefined) {
      html += `<img alt="${escapeHtml(match[2])}" src="${escapeHtml(match[3])}" />`;
    } else if (match[4] !== undefined) {
      html += `<a href="${escapeHtml(match[5])}">${renderInlineText(match[4])}</a>`;
    } else if (match[6] !== undefined) {
      html += `<mark>${escapeHtml(match[6])}</mark>`;
    } else if (match[8] !== undefined) {
      html += `<strong>${renderInlineText(match[8], codeSpans)}</strong>`;
    } else if (match[10] !== undefined) {
      html += escapeHtml(match[9]);
      html += `<span class="content-tag" data-content-tag="${escapeHtml(match[10])}" role="button" tabindex="0">${escapeHtml(match[10])}</span>`;
    } else if (match[11] !== undefined) {
      html += codeSpans[Number.parseInt(match[11], 10)] ?? "";
    }
    lastIndex = (match.index ?? 0) + match[0].length;
  }
  html += escapeHtml(protectedValue.slice(lastIndex));
  return html;
}

function sourceAttrs(start: number, end: number): string {
  return ` data-source-start="${start}" data-source-end="${end}"`;
}

function parseFence(line: string): { marker: string; length: number; language: string } | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
  if (!match) {
    return undefined;
  }
  return {
    marker: match[1][0],
    length: match[1].length,
    language: match[2] ?? "",
  };
}

function renderFenceHtml(codeLines: string[], language: string, start: number, end: number): string {
  const normalizedLanguage = language.trim().toLowerCase();
  const code = escapeHtml(codeLines.join("\n"));
  if (normalizedLanguage === "mermaid") {
    return `<div class="mermaid"${sourceAttrs(start, end)}>${code}</div>`;
  }

  const languageAttr = normalizedLanguage ? ` class="language-${escapeHtml(normalizedLanguage)}"` : "";
  const wrapperClass = normalizedLanguage
    ? ` class="language-${escapeHtml(normalizedLanguage)} highlight"`
    : ' class="highlight"';
  return `<div${wrapperClass}${sourceAttrs(start, end)}><pre><code${languageAttr}>${code}${codeLines.length ? "\n" : ""}</code></pre></div>`;
}

function parseAdmonition(line: string): { marker: string; type: string; title: string; collapsible: boolean; open: boolean } | undefined {
  const match = /^ {0,3}(!{3}|\?{3}\+?)\s+([A-Za-z][-\w]*)(?:\s+(?:"([^"]+)"|'([^']+)'|(.+)))?\s*$/.exec(line);
  if (!match) {
    return undefined;
  }
  const type = match[2].toLowerCase();
  const rawTitle = (match[3] ?? match[4] ?? match[5] ?? "").trim();
  const title = rawTitle || type.replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
  return {
    marker: match[1],
    type,
    title,
    collapsible: match[1].startsWith("???"),
    open: match[1] === "???+",
  };
}

function stripAdmonitionIndent(line: string): string {
  if (!line.trim()) {
    return "";
  }
  if (line.startsWith("    ")) {
    return line.slice(4);
  }
  if (line.startsWith("\t")) {
    return line.slice(1);
  }
  return line;
}

function renderAdmonitionHtml(
  admonition: { type: string; title: string; collapsible: boolean; open: boolean },
  contentLines: string[],
  start: number,
  end: number,
): string {
  const inner = renderBlocks(contentLines.join("\n"), start + 1).html;
  const type = escapeHtml(admonition.type);
  const title = renderInlineText(admonition.title);
  if (admonition.collapsible) {
    const open = admonition.open ? " open" : "";
    return `<details class="admonition ${type}"${open}${sourceAttrs(start, end)}><summary>${title}</summary>\n${inner}\n</details>`;
  }
  return `<div class="admonition ${type}"${sourceAttrs(start, end)}><p class="admonition-title">${title}</p>\n${inner}\n</div>`;
}

function stripListContinuation(line: string, markerIndent: number, contentIndent: number): string {
  if (!line.trim()) {
    return "";
  }
  const indent = markerIndent > 0 ? markerIndent : contentIndent;
  const prefix = " ".repeat(indent);
  return indent > 0 && line.startsWith(prefix) ? line.slice(indent) : line;
}

function renderListFence(
  lines: string[],
  index: number,
  lineOffset: number,
  listMatch: RegExpExecArray,
): { html: string; nextIndex: number } | undefined {
  const fence = parseFence(listMatch[3]);
  if (!fence) {
    return undefined;
  }

  const start = index;
  const markerIndent = listMatch[1].length;
  const contentIndent = listMatch[0].length - listMatch[3].length;
  const ordered = /\d/.test(listMatch[2][0]);
  const tag = ordered ? "ol" : "ul";
  const codeLines: string[] = [];
  index += 1;

  while (index < lines.length) {
    const stripped = stripListContinuation(lines[index], markerIndent, contentIndent);
    const close = parseFence(stripped);
    if (close && close.marker === fence.marker && close.length >= fence.length) {
      break;
    }
    codeLines.push(stripped);
    index += 1;
  }

  const end = index < lines.length ? index : Math.max(start, index - 1);
  const fenceHtml = renderFenceHtml(codeLines, fence.language, start + lineOffset, end + lineOffset);
  return {
    html: `<${tag}${sourceAttrs(start + lineOffset, end + lineOffset)}><li${sourceAttrs(start + lineOffset, end + lineOffset)}>${fenceHtml}</li></${tag}>`,
    nextIndex: end + 1,
  };
}

function isTableRowText(value: string): boolean {
  return /^\s*\|.*\|\s*$/.test(value);
}

function renderListTable(
  lines: string[],
  index: number,
  lineOffset: number,
  listMatch: RegExpExecArray,
): { html: string; nextIndex: number } | undefined {
  if (!isTableRowText(listMatch[3])) {
    return undefined;
  }

  const start = index;
  const markerIndent = listMatch[1].length;
  const contentIndent = listMatch[0].length - listMatch[3].length;
  const ordered = /\d/.test(listMatch[2][0]);
  const tag = ordered ? "ol" : "ul";
  const tableLines = [listMatch[3]];
  index += 1;

  while (index < lines.length) {
    const stripped = stripListContinuation(lines[index], markerIndent, contentIndent);
    if (!isTableRowText(stripped)) {
      break;
    }
    tableLines.push(stripped);
    index += 1;
  }

  const end = Math.max(start, index - 1);
  const tableHtml = renderTable(tableLines, start + lineOffset);
  return {
    html: `<${tag}${sourceAttrs(start + lineOffset, end + lineOffset)}><li${sourceAttrs(start + lineOffset, end + lineOffset)}>${tableHtml}</li></${tag}>`,
    nextIndex: index,
  };
}

function rawMediaTag(value: string): "iframe" | "video" | undefined {
  const match = /^\s*<(iframe|video)\b/i.exec(value);
  const tag = match?.[1]?.toLowerCase();
  return tag === "iframe" || tag === "video" ? tag : undefined;
}

function normalizeRemoteMediaSrc(value: string): string {
  let url: URL;
  try {
    url = new URL(value.replace(/&amp;/g, "&"));
  } catch {
    return value;
  }

  const host = url.hostname.toLowerCase();
  if (
    (host === "youtube.com" || host === "www.youtube.com" || host === "youtube-nocookie.com" || host === "www.youtube-nocookie.com")
    && /^\/embed\/[^/]+/.test(url.pathname)
  ) {
    if (host === "youtube.com" || host === "www.youtube.com") {
      url.hostname = "www.youtube-nocookie.com";
    }
    url.searchParams.delete("origin");
    url.searchParams.delete("autoplay");
    return url.href.replace(/&/g, "&amp;");
  }

  if (host === "drive.google.com" && /^\/file\/d\/[^/]+\/(?:view|preview)\/?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/view\/?$/, "/preview");
    return url.href.replace(/&/g, "&amp;");
  }

  return value;
}

function renderRawMediaHtml(lines: string[], start: number, end: number): string {
  const html = lines.join("\n").replace(/\bsrc=(["'])([\s\S]*?)\1/gi, (match, quote: string, src: string) => {
    const normalized = normalizeRemoteMediaSrc(src);
    return normalized === src ? match : `src=${quote}${normalized.replace(new RegExp(quote, "g"), quote === '"' ? "&quot;" : "&#39;")}${quote}`;
  });
  return `<div class="wl-sec-html-embed"${sourceAttrs(start, end)}>${html}</div>`;
}

function collectRawMediaLines(
  lines: string[],
  index: number,
  firstLine: string,
  continuation: (line: string) => string,
): { lines: string[]; nextIndex: number } {
  const tag = rawMediaTag(firstLine);
  const closePattern = tag ? new RegExp(`</${tag}\\s*>`, "i") : undefined;
  const blockLines = [firstLine];
  index += 1;

  while (index < lines.length) {
    if (closePattern?.test(blockLines[blockLines.length - 1])) {
      break;
    }
    const stripped = continuation(lines[index]);
    blockLines.push(stripped);
    index += 1;
    if (closePattern?.test(stripped)) {
      break;
    }
  }

  return { lines: blockLines, nextIndex: index };
}

function renderListRawMedia(
  lines: string[],
  index: number,
  lineOffset: number,
  listMatch: RegExpExecArray,
): { html: string; nextIndex: number } | undefined {
  const firstLine = listMatch[3] || "";
  if (!rawMediaTag(firstLine)) {
    return undefined;
  }

  const start = index;
  const markerIndent = listMatch[1].length;
  const contentIndent = listMatch[0].length - firstLine.length;
  const ordered = /\d/.test(listMatch[2][0]);
  const tag = ordered ? "ol" : "ul";
  const block = collectRawMediaLines(lines, index, firstLine, (line) =>
    stripListContinuation(line, markerIndent, contentIndent),
  );
  const end = Math.max(start, block.nextIndex - 1);
  const mediaHtml = renderRawMediaHtml(block.lines, start + lineOffset, end + lineOffset);
  return {
    html: `<${tag}${sourceAttrs(start + lineOffset, end + lineOffset)}><li${sourceAttrs(start + lineOffset, end + lineOffset)}>${mediaHtml}</li></${tag}>`,
    nextIndex: block.nextIndex,
  };
}

function isBlockStart(line: string): boolean {
  return /^ {0,3}(`{3,}|~{3,})/.test(line)
    || /^ {0,3}(!{3}|\?{3}\+?)\s+/.test(line)
    || /^(#{1,6})\s+/.test(line)
    || Boolean(rawMediaTag(line))
    || /^\s*(?:[-+*]|\d+[.)])\s+/.test(line)
    || /^\s*>/.test(line)
    || /^\s*\|.*\|\s*$/.test(line);
}

function sourceFenceLine(line: string, inFence: boolean): string | undefined {
  const stripped = line.replace(/^ +/, "");
  const indent = line.length - stripped.length;
  const listFence = /^\s*(?:[-+*]|\d+[.)])\s+(.+)$/.exec(line);
  if (listFence && parseFence(listFence[1])) {
    return listFence[1];
  }
  if (indent <= 3) {
    return stripped;
  }
  return inFence ? stripped : undefined;
}

function scanFenceBlocks(markdown: string, lineOffset = 0): SourceBlockSpan[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: SourceBlockSpan[] = [];
  let fenceStart: number | undefined;
  let fenceMarker: string | undefined;

  lines.forEach((line, index) => {
    const sourceLine = sourceFenceLine(line, fenceStart !== undefined);
    const fence = sourceLine ? parseFence(sourceLine) : undefined;
    if (!fence) {
      return;
    }
    const marker = fence.marker;
    if (fenceStart === undefined) {
      fenceStart = index;
      fenceMarker = marker;
      return;
    }
    if (marker === fenceMarker) {
      blocks.push({ start: fenceStart + lineOffset, end: index + lineOffset });
      fenceStart = undefined;
      fenceMarker = undefined;
    }
  });

  if (fenceStart !== undefined) {
    blocks.push({
      start: fenceStart + lineOffset,
      end: Math.max(fenceStart, lines.length - 1) + lineOffset,
    });
  }
  return blocks;
}

function splitTableCells(line: string): string[] {
  const row = line.trim().replace(/^\||\|$/g, "");
  const cells: string[] = [];
  let start = 0;
  for (const token of row.matchAll(/(`+).*?\1|\[\[[^\]]+\]\]|\\\||\|/g)) {
    if (token[0] !== "|") continue;
    cells.push(row.slice(start, token.index).trim());
    start = token.index + 1;
  }
  cells.push(row.slice(start).trim());
  return cells;
}

function renderTable(lines: string[], start: number): string {
  const rows = lines.map(splitTableCells);
  const hasSeparator = rows.length > 1 && rows[1].every((cell) => /^:?-{3,}:?$/.test(cell));
  const head = hasSeparator ? rows[0] : undefined;
  const body = hasSeparator ? rows.slice(2) : rows;
  const headerHtml = head
    ? `<thead><tr>${head.map((cell) => `<th>${renderInlineText(cell)}</th>`).join("")}</tr></thead>`
    : "";
  const bodyHtml = `<tbody>${body
    .map((row) => `<tr>${row.map((cell) => `<td>${renderInlineText(cell)}</td>`).join("")}</tr>`)
    .join("")}</tbody>`;
  return `<table${sourceAttrs(start, start + lines.length - 1)}>${headerHtml}${bodyHtml}</table>`;
}

function renderBlocks(markdown: string, lineOffset = 0): { html: string; headings: HeadingAnchor[] } {
  const lines = markdown.split(/\r?\n/);
  const headings: HeadingAnchor[] = [];
  const usedSlugs = new Map<string, number>();
  const html: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fence = parseFence(line);
    if (fence) {
      const start = index;
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length) {
        const close = parseFence(lines[index]);
        if (close && close.marker === fence.marker && close.length >= fence.length) {
          break;
        }
        codeLines.push(lines[index]);
        index += 1;
      }
      const end = index < lines.length ? index : Math.max(start, index - 1);
      html.push(renderFenceHtml(codeLines, fence.language, start + lineOffset, end + lineOffset));
      index = end + 1;
      continue;
    }

    const admonition = parseAdmonition(line);
    if (admonition) {
      const start = index;
      const contentLines: string[] = [];
      index += 1;
      while (index < lines.length && (!lines[index].trim() || /^ {4,}|\t/.test(lines[index]))) {
        contentLines.push(stripAdmonitionIndent(lines[index]));
        index += 1;
      }
      html.push(renderAdmonitionHtml(admonition, contentLines, start + lineOffset, Math.max(start, index - 1) + lineOffset));
      continue;
    }

    const rawMedia = rawMediaTag(line);
    if (rawMedia) {
      const start = index;
      const block = collectRawMediaLines(lines, index, line, (value) => value);
      const end = Math.max(start, block.nextIndex - 1);
      html.push(renderRawMediaHtml(block.lines, start + lineOffset, end + lineOffset));
      index = block.nextIndex;
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const id = uniqueSlug(slugify(heading[2]), usedSlugs);
      headings.push({ line: index + lineOffset, level, id });
      html.push(`<h${level}${sourceAttrs(index + lineOffset, index + lineOffset)} id="${id}">${renderInlineText(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    const listMatch = /^(\s*)([-+*]|\d+[.)])(?:\s+(.*))?$/.exec(line);
    if (listMatch) {
      const listFence = renderListFence(lines, index, lineOffset, listMatch);
      if (listFence) {
        html.push(listFence.html);
        index = listFence.nextIndex;
        continue;
      }

      const listTable = renderListTable(lines, index, lineOffset, listMatch);
      if (listTable) {
        html.push(listTable.html);
        index = listTable.nextIndex;
        continue;
      }

      const listRawMedia = renderListRawMedia(lines, index, lineOffset, listMatch);
      if (listRawMedia) {
        html.push(listRawMedia.html);
        index = listRawMedia.nextIndex;
        continue;
      }

      const start = index;
      const ordered = /\d/.test(listMatch[2][0]);
      const tag = ordered ? "ol" : "ul";
      const items: string[] = [];
      while (index < lines.length) {
        const item = /^(\s*)([-+*]|\d+[.)])(?:\s+(.*))?$/.exec(lines[index]);
        if (!item || /\d/.test(item[2][0]) !== ordered) {
          break;
        }
        items.push(`<li${sourceAttrs(index + lineOffset, index + lineOffset)}>${renderInlineText(item[3] || "")}</li>`);
        index += 1;
      }
      html.push(`<${tag}${sourceAttrs(start + lineOffset, index - 1 + lineOffset)}>${items.join("")}</${tag}>`);
      continue;
    }

    if (/^\s*>/.test(line)) {
      const start = index;
      const quoteLines: string[] = [];
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s*>\s?/, ""));
        index += 1;
      }
      html.push(`<blockquote${sourceAttrs(start + lineOffset, index - 1 + lineOffset)}><p>${renderInlineText(quoteLines.join(" "))}</p></blockquote>`);
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line)) {
      const start = index;
      const tableLines: string[] = [];
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
        tableLines.push(lines[index]);
        index += 1;
      }
      html.push(renderTable(tableLines, start + lineOffset));
      continue;
    }

    const start = index;
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && (index === start || !isBlockStart(lines[index]))) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    html.push(`<p${sourceAttrs(start + lineOffset, index - 1 + lineOffset)}>${renderInlineText(paragraph.join(" "))}</p>`);
  }

  return { html: html.join("\n"), headings };
}

function sourceMapHealth(html: string, markdown: string): SourceMapHealth {
  const starts = Array.from(html.matchAll(/data-source-start="(\d+)"/g), (match) => match[1]);
  const uniqueLineCount = new Set(starts).size;
  const lineCount = Math.max(1, markdown.split(/\r?\n/).length);
  const startsInt = Array.from(new Set(starts), (value) => Number.parseInt(value, 10)).sort((a, b) => a - b);
  const maxGap = startsInt.length >= 2
    ? Math.max(...startsInt.slice(1).map((value, index) => value - startsInt[index]))
    : 0;
  return {
    anchorCount: starts.length,
    uniqueLineCount,
    warningCount: 0,
    lineCount,
    density: uniqueLineCount / lineCount,
    maxGap,
    trusted: uniqueLineCount >= Math.max(1, Math.min(24, Math.floor(lineCount / 8))),
    denseScrollMapEligible: uniqueLineCount >= 3,
  };
}

export function renderFallbackMarkdown(markdown: string): OfflineRenderResult {
  const frontMatter = parseMarkdownFrontMatter(markdown);
  const rendered = renderBlocks(frontMatter.body, frontMatter.bodyStartLine);
  const html = rendered.html ? `${rendered.html}\n` : "";
  return {
    html,
    blocks: scanFenceBlocks(frontMatter.body, frontMatter.bodyStartLine),
    headings: rendered.headings,
    pageTitle: frontMatter.title,
    pageTags: frontMatter.tags,
    warnings: [],
    sourceMap: sourceMapHealth(html, frontMatter.body),
    renderMode: "markdown",
  };
}
