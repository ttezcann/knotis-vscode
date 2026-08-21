import * as fs from "fs";
import * as vscode from "vscode";
import { ResolvedAssets, rewriteContentUrls } from "./assetResolver";
import { HeadingAnchor, SourceBlockSpan, SourceMapHealth } from "./offlineRender";
import { SiteConfig } from "./siteConfig";

export interface ContentTagColorRule {
  text?: string;
  background?: string;
  hover_background?: string;
  mark_background?: string;
  mark_text?: string;
}

export interface OfflineHtmlOptions {
  syncScroll: boolean;
  previewKey?: string;
  initialScrollLine?: number;
  pageTitle?: string;
  pageTags?: string[];
  contentTagColors?: Record<string, ContentTagColorRule>;
  trustDataLine?: boolean;
  trustSourceSpans?: boolean;
  scrollDebug?: boolean;
  sourceBlocks?: SourceBlockSpan[];
  sourceLineCount?: number;
  sourceLines?: string[];
  sourceMap?: SourceMapHealth;
  enableCodeCopyShim?: boolean;
}

function linkTag(href: string | undefined): string {
  return href ? `<link rel="stylesheet" href="${href}" />\n  ` : "";
}

function scriptTag(src: string | undefined): string {
  return src ? `<script src="${src}"></script>\n  ` : "";
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pageTitleHtml(title: string | undefined): string {
  return title ? `<h1 id="__skip">${escapeHtml(title)}</h1>\n` : "";
}

function pageTagClass(tag: string): string {
  const slug = tag.trim().toLowerCase().replace(/^#+/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug ? ` md-tag--${escapeHtml(slug)}` : "";
}

function pageTagsHtml(tags: string[] | undefined, contentHtml: string): string {
  if (!tags?.length || /\bclass=(["'])md-tags\b/.test(contentHtml)) {
    return "";
  }

  const uniqueTags = Array.from(new Set(tags.map((tag) => tag.trim().replace(/^#+/, "").trim()).filter(Boolean)));
  if (!uniqueTags.length) {
    return "";
  }

  const tagHtml = uniqueTags
    .map((tag) => `        <span class="md-tag md-tag-icon${pageTagClass(tag)}">${escapeHtml(tag)}</span>`)
    .join("\n");
  return `\n\n  <nav class="md-tags" aria-label="Page tags">\n${tagHtml}\n  </nav>\n`;
}

function normalizeContentTag(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/^#+/, "");
  return normalized ? `#${normalized}` : "";
}

function cssAttributeString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function cssDeclaration(property: string, value: string | undefined): string {
  return value?.trim() ? `${property}: ${value.trim()};` : "";
}

function contentTagColorStyle(contentTagColors: Record<string, ContentTagColorRule> | undefined): string {
  if (!contentTagColors) {
    return "";
  }

  const blocks: string[] = [];
  for (const [rawTag, colors] of Object.entries(contentTagColors)) {
    if (!colors || typeof colors !== "object") {
      continue;
    }
    const tag = normalizeContentTag(rawTag);
    if (!tag) {
      continue;
    }
    const selector = `.content-tag[data-content-tag="${cssAttributeString(tag)}"]`;
    const hoverSelector = `${selector}:hover, ${selector}:focus-visible`;
    const markSelector = `.content-tag-mark[data-content-tag="${cssAttributeString(tag)}"]`;

    const declarations = [
      cssDeclaration("color", colors.text),
      cssDeclaration("background-color", colors.background),
    ].filter(Boolean);
    const hoverDeclarations = [
      cssDeclaration("background-color", colors.hover_background),
    ].filter(Boolean);
    const markDeclarations = [
      cssDeclaration("background", colors.mark_background),
      cssDeclaration("color", colors.mark_text),
    ].filter(Boolean);

    if (declarations.length) {
      blocks.push(`${selector} { ${declarations.join(" ")} }`);
    }
    if (hoverDeclarations.length) {
      blocks.push(`${hoverSelector} { ${hoverDeclarations.join(" ")} }`);
    }
    if (markDeclarations.length) {
      blocks.push(`${markSelector} { ${markDeclarations.join(" ")} }`);
    }
  }
  return blocks.length ? `\n${blocks.join("\n")}\n` : "";
}

function contentAttributes(siteConfig: SiteConfig): string {
  const content = siteConfig.content;
  return [
    `data-knotis-heading-numbering="${content.heading_numbering}"`,
    `data-knotis-heading-guides="${content.heading_guides}"`,
    `data-knotis-nested-numbering-lists="${content.nested_numbering_lists}"`,
  ].join(" ");
}

function bodyAttributes(siteConfig: SiteConfig, options: OfflineHtmlOptions): string {
  const theme = siteConfig.theme;
  const attrs = [
    'dir="ltr"',
    `data-md-color-scheme="${theme.colorScheme}"`,
    `data-md-color-primary="${theme.primary}"`,
    `data-md-color-accent="${theme.accent}"`,
    'data-knotis-offline-preview="true"',
  ];
  if (options.trustDataLine) {
    attrs.push('data-knotis-trust-data-line="true"');
  }
  if (options.trustSourceSpans) {
    attrs.push('data-knotis-trust-source-spans="true"');
  }
  if (options.scrollDebug) {
    attrs.push('data-knotis-scroll-debug="true"');
  }
  if (typeof options.initialScrollLine === "number") {
    attrs.push(`data-knotis-scroll-line="${options.initialScrollLine}"`);
  }
  if (options.enableCodeCopyShim) {
    attrs.push('data-knotis-code-copy-shim="true"');
  }
  if (options.previewKey) {
    attrs.push(`data-knotis-preview-key="${escapeHtml(options.previewKey)}"`);
  }
  return attrs.join(" ");
}

export function buildOfflinePreviewHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  siteConfig: SiteConfig,
  docsRelPath: string,
  contentHtml: string,
  headings: HeadingAnchor[],
  assets: ResolvedAssets,
  options: OfflineHtmlOptions,
): string {
  const toWebview = (uri: vscode.Uri | undefined): string | undefined => {
    if (!uri) {
      return undefined;
    }
    const base = webview.asWebviewUri(uri).toString();
    // The webview service worker caches resource responses per URL across
    // webview rebuilds, so rebuilt site assets (knotis-media.css/js etc.)
    // could keep serving stale copies until a full editor restart. Stamping
    // the file mtime into the query gives every on-disk change a fresh URL.
    try {
      const mtime = Math.trunc(fs.statSync(uri.fsPath).mtimeMs);
      return `${base}${base.includes("?") ? "&" : "?"}v=${mtime}`;
    } catch {
      return base;
    }
  };

  const toFileWebview = (filePath: string): string =>
    webview.asWebviewUri(vscode.Uri.file(filePath)).toString();

  const contentWithTags = `${contentHtml}${pageTagsHtml(options.pageTags, contentHtml)}`;
  const rewrittenContent = rewriteContentUrls(contentWithTags, siteConfig, docsRelPath, toFileWebview);

  const bootstrapJs = toWebview(vscode.Uri.joinPath(extensionUri, "media", "offline-bootstrap.js"));
  const offlineMermaidJs = toWebview(vscode.Uri.joinPath(extensionUri, "media", "offline-mermaid.js"));
  const previewBridgeJs = toWebview(vscode.Uri.joinPath(extensionUri, "media", "knotis-preview-bridge.js"));
  const bridgeJs = toWebview(vscode.Uri.joinPath(extensionUri, "media", "offline-bridge.js"));

  const cspSource = webview.cspSource;

  const headingMapJson = JSON.stringify(headings).replace(/</g, "\\u003c");
  const sourceBlocksJson = JSON.stringify(options.sourceBlocks ?? []).replace(/</g, "\\u003c");
  const sourceLineCountJson = JSON.stringify(options.sourceLineCount ?? 0);
  const sourceLinesJson = JSON.stringify(options.sourceLines ?? []).replace(/</g, "\\u003c");
  const sourceMapJson = JSON.stringify(options.sourceMap ?? {
    anchorCount: 0,
    uniqueLineCount: 0,
    warningCount: 0,
    lineCount: options.sourceLineCount ?? 0,
    density: 0,
    trusted: false,
    denseScrollMapEligible: false,
  }).replace(/</g, "\\u003c");

  return `<!DOCTYPE html>
<html lang="en" class="no-js" ${contentAttributes(siteConfig)}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="strict-origin-when-cross-origin" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${cspSource} data: blob: https:; media-src ${cspSource} blob: https:; frame-src https:; child-src https:; style-src ${cspSource} 'unsafe-inline'; script-src ${cspSource}; font-src ${cspSource}; connect-src ${cspSource} https:; worker-src blob:;" />
  ${linkTag(toWebview(assets.mainCss))}${linkTag(toWebview(assets.paletteCss))}${linkTag(toWebview(assets.knotisContentCss))}${linkTag(toWebview(assets.knotisPaletteCss ?? assets.contentTagsCss))}${linkTag(toWebview(assets.wikilinksCss))}${linkTag(toWebview(assets.paneCss))}${linkTag(toWebview(assets.graphCss))}${linkTag(toWebview(assets.knotisMediaCss))}${linkTag(toWebview(assets.themeCss))}
  <style>
    html { font-size: 105%; height: auto !important; overflow: auto !important; }
    html, body { margin: 0; padding: 0; background: var(--md-default-bg-color, #fff); color: var(--md-default-fg-color, #111); }
    body[data-knotis-offline-preview="true"] { position: static !important; height: auto !important; overflow: visible !important; }
    body[data-knotis-offline-preview="true"] .md-content { max-width: none; margin: 0; padding: 1rem 1.25rem 2rem; }
    body[data-knotis-offline-preview="true"] .md-content__inner { max-width: none; }
    .knotis-preview-empty-list-item { display: inline-block; min-height: 1em; }
    body[data-knotis-offline-preview="true"] .wikilink-pane,
    body[data-knotis-offline-preview="true"] .wikilink-pane-backdrop,
    body[data-knotis-offline-preview="true"] #graph-container { display: none !important; }
    body[data-knotis-offline-preview="true"] .wikilink,
    body[data-knotis-offline-preview="true"] .content-tag { cursor: default; }
    body[data-knotis-offline-preview="true"] .md-typeset .highlight,
    body[data-knotis-offline-preview="true"] .md-typeset pre { position: relative; }
    body[data-knotis-offline-preview="true"] .md-code__button[data-md-type="copy"] {
      position: absolute;
      top: 0.35rem;
      right: 0.35rem;
      z-index: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.65rem;
      height: 1.65rem;
      border: 0;
      border-radius: 0.2rem;
      color: var(--md-default-fg-color--light, #6b7280);
      background: var(--md-code-bg-color, #f5f5f5);
      cursor: pointer;
      opacity: 0.78;
    }
    body[data-knotis-offline-preview="true"] .md-code__button[data-md-type="copy"]:hover,
    body[data-knotis-offline-preview="true"] .md-code__button[data-md-type="copy"]:focus-visible {
      color: var(--md-accent-fg-color, #2563eb);
      opacity: 1;
    }
    body[data-knotis-offline-preview="true"] .md-code__button[data-md-type="copy"] svg {
      width: 1rem;
      height: 1rem;
      pointer-events: none;
    }
    body[data-knotis-scroll-debug="true"] [data-source-start] { outline: 1px dashed rgba(25, 118, 210, 0.35); outline-offset: 2px; }
    body[data-knotis-scroll-debug="true"] [data-source-start]::before {
      content: attr(data-source-start) "-" attr(data-source-end);
      display: inline-block;
      margin-right: 0.35rem;
      padding: 0.05rem 0.25rem;
      border-radius: 3px;
      background: rgba(25, 118, 210, 0.12);
      color: #1565c0;
      font-size: 0.68rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      vertical-align: middle;
    }
${contentTagColorStyle(options.contentTagColors)}
  </style>
</head>
<body ${bodyAttributes(siteConfig, options)}>
  <script type="application/json" id="knotis-heading-map">${headingMapJson}</script>
  <script type="application/json" id="knotis-source-blocks">${sourceBlocksJson}</script>
  <script type="application/json" id="knotis-source-line-count">${sourceLineCountJson}</script>
  <script type="application/json" id="knotis-source-lines">${sourceLinesJson}</script>
  <script type="application/json" id="knotis-source-map-health">${sourceMapJson}</script>
  <main class="md-content" data-md-component="content">
    <article class="md-content__inner md-typeset">
${pageTitleHtml(options.pageTitle)}
${rewrittenContent}
    </article>
  </main>
  ${scriptTag(bootstrapJs)}${scriptTag(toWebview(assets.mermaidJs))}${scriptTag(offlineMermaidJs)}${scriptTag(toWebview(assets.knotisCoreJs))}${scriptTag(toWebview(assets.knotisMediaJs))}${scriptTag(toWebview(assets.knotisIconMapJs))}${scriptTag(toWebview(assets.wikilinksJs))}${scriptTag(toWebview(assets.mathjaxConfigJs))}${scriptTag(toWebview(assets.mathjaxJs))}${scriptTag(previewBridgeJs)}${scriptTag(bridgeJs)}
</body>
</html>`;
}
