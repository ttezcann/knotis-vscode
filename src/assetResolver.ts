import * as fs from "fs";
import * as path from "path";
import type * as vscode from "vscode";
import { SiteConfig } from "./siteConfig";

export interface ResolvedAssets {
  mainCss?: vscode.Uri;
  paletteCss?: vscode.Uri;
  knotisContentCss?: vscode.Uri;
  wikilinksCss?: vscode.Uri;
  knotisPaletteCss?: vscode.Uri;
  paneCss?: vscode.Uri;
  graphCss?: vscode.Uri;
  graphJson?: vscode.Uri;
  /** @deprecated Use knotisPaletteCss */
  contentTagsCss?: vscode.Uri;
  themeCss?: vscode.Uri;
  knotisCoreJs?: vscode.Uri;
  knotisIconMapJs?: vscode.Uri;
  knotisMediaJs?: vscode.Uri;
  knotisMediaCss?: vscode.Uri;
  wikilinksJs?: vscode.Uri;
  mermaidJs?: vscode.Uri;
  mathjaxConfigJs?: vscode.Uri;
  mathjaxJs?: vscode.Uri;
  resourceRoots: vscode.Uri[];
  missing: string[];
}

function knotisAssetsRoots(siteRoot: string): string[] {
  const roots: string[] = [];
  let dir = path.normalize(siteRoot);
  for (let depth = 0; depth < 8; depth += 1) {
    roots.push(path.join(dir, "knotis", "src", "knotis", "assets"));
    roots.push(path.join(dir, "Knotis", "src", "knotis", "assets"));
    roots.push(path.join(dir, "ssric-reg", "knotis", "src", "knotis", "assets"));
    roots.push(path.join(dir, "ssric-reg", "Knotis", "src", "knotis", "assets"));
    roots.push(path.join(dir, "regression", "Knotis", "src", "knotis", "assets"));
    roots.push(path.join(dir, "regression", "knotis", "src", "knotis", "assets"));
    roots.push(path.join(dir, "knotis", "assets"));
    roots.push(path.join(dir, "Knotis", "assets"));
    roots.push(path.join(dir, "..", "knotis", "assets"));
    roots.push(path.join(dir, "..", "Knotis", "assets"));
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return [...new Set(roots.map((candidate) => path.normalize(candidate)))];
}

function firstExisting(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function fileUri(filePath: string): vscode.Uri {
  const vscodeApi = require("vscode") as typeof import("vscode");
  return vscodeApi.Uri.file(filePath);
}

function findStylesheet(siteRoot: string, prefix: string): string | undefined {
  const dir = path.join(siteRoot, "site", "assets", "stylesheets", "modern");
  if (!fs.existsSync(dir)) {
    return undefined;
  }
  const match = fs
    .readdirSync(dir)
    .find((name) => name.startsWith(prefix) && name.endsWith(".min.css"));
  return match ? path.join(dir, match) : undefined;
}

function resolveAsset(siteRoot: string, relativeName: string): string | undefined {
  const candidates = [
    path.join(siteRoot, "assets", relativeName),
    path.join(siteRoot, "site", "assets", "knotis", relativeName),
    path.join(siteRoot, ".knotis", "assets", relativeName),
    path.join(siteRoot, "site", "assets", relativeName),
    path.join(siteRoot, "docs", "assets", relativeName),
  ];
  for (const knotisRoot of knotisAssetsRoots(siteRoot)) {
    candidates.push(path.join(knotisRoot, relativeName));
  }
  return firstExisting(candidates);
}

function resolveAssetAliases(siteRoot: string, names: string[]): string | undefined {
  for (const name of names) {
    const resolved = resolveAsset(siteRoot, name);
    if (resolved) {
      return resolved;
    }
  }
  return undefined;
}

function resolveThemeCss(siteRoot: string): string | undefined {
  const bundled = resolveAssetAliases(siteRoot, ["knotis-theme.css", "theme.css"]);
  return firstExisting([
    path.join(siteRoot, "docs", "stylesheets", "knotis-theme.css"),
    path.join(siteRoot, "site", "stylesheets", "knotis-theme.css"),
    path.join(siteRoot, "stylesheets", "knotis-theme.css"),
    ...(bundled ? [bundled] : []),
  ]);
}

function siblingDirs(dir: string): string[] {
  const parent = path.dirname(dir);
  if (parent === dir) {
    return [];
  }
  try {
    return fs
      .readdirSync(parent, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith(".") && path.join(parent, e.name) !== dir)
      .map((e) => path.join(parent, e.name));
  } catch {
    return [];
  }
}

function nearbySiteRoots(siteRoot: string): string[] {
  const roots = new Set<string>([siteRoot]);
  const parent = path.dirname(siteRoot);
  for (const sibling of siblingDirs(siteRoot)) {
    roots.add(sibling);
    for (const nested of [
      path.join(sibling, "ssric-reg"),
      path.join(sibling, "regression"),
    ]) {
      roots.add(nested);
    }
  }
  for (const nested of [
    path.join(parent, "soc399"),
    path.join(parent, "ssric-reg"),
    path.join(parent, "knotis"),
    path.join(parent, "regression", "regression"),
  ]) {
    roots.add(nested);
  }
  return Array.from(roots).filter((root) => fs.existsSync(path.join(root, "zensical.toml")));
}

function resolveVendor(siteRoot: string, fileName: string): string | undefined {
  const vendorSubpath = path.join("assets", "vendor", fileName);
  const bundledVendorSubpath = path.join("assets", "knotis", "vendor", fileName);
  const direct = firstExisting([
    path.join(siteRoot, "docs", vendorSubpath),
    path.join(siteRoot, "site", bundledVendorSubpath),
    path.join(siteRoot, ".knotis", "assets", "vendor", fileName),
    path.join(siteRoot, "site", vendorSubpath),
    path.join(siteRoot, vendorSubpath),
  ]);
  if (direct) {
    return direct;
  }
  // Fall back to vendor files in nearby Knotis sites (e.g. shared ssric assets).
  for (const sibling of nearbySiteRoots(siteRoot)) {
    const found = firstExisting([
      path.join(sibling, "docs", vendorSubpath),
      path.join(sibling, "site", bundledVendorSubpath),
      path.join(sibling, ".knotis", "assets", "vendor", fileName),
      path.join(sibling, "site", vendorSubpath),
    ]);
    if (found) {
      return found;
    }
  }
  return undefined;
}

function resolveMathjaxConfig(siteRoot: string): string | undefined {
  const direct = firstExisting([
    path.join(siteRoot, "site", "javascripts", "mathjax.js"),
    path.join(siteRoot, "docs", "javascripts", "mathjax.js"),
    path.join(siteRoot, "javascripts", "mathjax.js"),
  ]);
  if (direct) {
    return direct;
  }
  for (const sibling of nearbySiteRoots(siteRoot)) {
    const found = firstExisting([
      path.join(sibling, "site", "javascripts", "mathjax.js"),
      path.join(sibling, "docs", "javascripts", "mathjax.js"),
    ]);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/** Published page directory under site/ (matches Zensical output URL paths). */
export function docsRelToPublishedDir(siteRoot: string, docsRelPath: string): string {
  let page = docsRelPath.replace(/\.md$/i, "").replace(/\\/g, "/");
  if (page === "index") {
    return path.join(siteRoot, "site");
  }
  if (page.endsWith("/index")) {
    page = page.slice(0, -"/index".length);
  }
  return path.join(siteRoot, "site", page);
}

/**
 * Asset discovery fans out into dozens of existsSync/readdirSync probes and
 * runs on every render, so results are memoized per site root. A short TTL
 * (shorter still while assets are missing, so a fresh site build is noticed
 * quickly) keeps the cache honest without file watchers over large asset
 * trees; the Refresh command clears it explicitly.
 */
const ASSET_CACHE_TTL_MS = 30_000;
const MISSING_ASSET_CACHE_TTL_MS = 5_000;
const assetCache = new Map<string, { assets: ResolvedAssets; expiresAt: number }>();

const PUBLISHED_PATH_CACHE_TTL_MS = 30_000;
const PUBLISHED_PATH_CACHE_MAX = 5_000;
const publishedPathCache = new Map<string, string | null>();
let publishedPathCacheResetAt = Date.now();

export function clearAssetCaches(): void {
  assetCache.clear();
  publishedPathCache.clear();
  publishedPathCacheResetAt = Date.now();
}

export function resolveLocalAssets(siteConfig: SiteConfig): ResolvedAssets {
  const key = path.normalize(siteConfig.siteRoot);
  const now = Date.now();
  const cached = assetCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.assets;
  }
  const assets = computeLocalAssets(siteConfig);
  const ttl = assets.missing.length > 0 ? MISSING_ASSET_CACHE_TTL_MS : ASSET_CACHE_TTL_MS;
  assetCache.set(key, { assets, expiresAt: now + ttl });
  return assets;
}

function computeLocalAssets(siteConfig: SiteConfig): ResolvedAssets {
  const { siteRoot } = siteConfig;
  const missing: string[] = [];

  const pick = (label: string, resolved: string | undefined): vscode.Uri | undefined => {
    if (!resolved) {
      missing.push(label);
      return undefined;
    }
    return fileUri(resolved);
  };

  const resourceRoots = new Set<string>([
    siteRoot,
    path.join(siteRoot, "docs"),
    path.join(siteRoot, "site"),
    path.join(siteRoot, "assets"),
    path.join(siteRoot, "site", "assets", "knotis"),
    path.join(siteRoot, ".knotis", "assets"),
    path.join(siteRoot, "site", "assets"),
    path.join(siteRoot, "docs", "assets"),
    path.join(siteRoot, "site", "stylesheets"),
    path.join(siteRoot, "docs", "stylesheets"),
    ...knotisAssetsRoots(siteRoot),
  ]);

  return {
    mainCss: pick("Material main CSS", findStylesheet(siteRoot, "main.")),
    paletteCss: pick("Material palette CSS", findStylesheet(siteRoot, "palette.")),
    knotisContentCss: pick("knotis-content.css", resolveAsset(siteRoot, "knotis-content.css")),
    wikilinksCss: pick(
      "wikilinks.css",
      resolveAssetAliases(siteRoot, ["knotis-wikilinks.css", "wikilinks.css"]),
    ),
    knotisPaletteCss: pick(
      "knotis-palette.css",
      resolveAssetAliases(siteRoot, ["knotis-palette.css", "knotis-content-tags.css", "content-tags.css"]),
    ),
    paneCss: pick("knotis-pane.css", resolveAsset(siteRoot, "knotis-pane.css")),
    graphCss: pick("knotis-graph.css", resolveAsset(siteRoot, "knotis-graph.css")),
    graphJson: pick("graph.json", resolveAsset(siteRoot, "graph.json")),
    contentTagsCss: pick(
      "knotis-content-tags.css",
      resolveAssetAliases(siteRoot, ["knotis-palette.css", "knotis-content-tags.css", "content-tags.css"]),
    ),
    themeCss: pick(
      "theme.css",
      resolveThemeCss(siteRoot),
    ),
    knotisCoreJs: pick(
      "knotis-core.js",
      resolveAsset(siteRoot, "knotis-core.js"),
    ),
    knotisIconMapJs: pick(
      "knotis-icon-map.js",
      resolveAsset(siteRoot, "knotis-icon-map.js"),
    ),
    knotisMediaJs: pick(
      "knotis-media.js",
      resolveAsset(siteRoot, "knotis-media.js"),
    ),
    knotisMediaCss: pick(
      "knotis-media.css",
      resolveAsset(siteRoot, "knotis-media.css"),
    ),
    wikilinksJs: pick(
      "wikilinks.js",
      resolveAssetAliases(siteRoot, ["knotis-wikilinks.js", "wikilinks.js"]),
    ),
    mermaidJs: pick("mermaid", resolveVendor(siteRoot, "mermaid-10.9.6.min.js")),
    mathjaxConfigJs: pick("mathjax.js", resolveMathjaxConfig(siteRoot)),
    mathjaxJs: pick("MathJax", resolveVendor(siteRoot, "mathjax-3.2.2-tex-mml-chtml.js")),
    resourceRoots: Array.from(resourceRoots).map((root) => fileUri(root)),
    missing,
  };
}

function assetFallbackCandidates(siteConfig: SiteConfig, resolved: string): string[] {
  const { siteRoot } = siteConfig;
  const candidates = [resolved];
  const assetsMarker = `${path.sep}assets${path.sep}`;
  const assetsIndex = resolved.indexOf(assetsMarker);
  if (assetsIndex >= 0) {
    const assetsRel = resolved.slice(assetsIndex + 1);
    candidates.push(path.join(siteRoot, "docs", assetsRel));
    candidates.push(path.join(siteRoot, "site", assetsRel));
    candidates.push(path.join(siteRoot, assetsRel));
  }
  return [...new Set(candidates)];
}

export function resolvePublishedAssetPath(
  siteConfig: SiteConfig,
  docsRelPath: string,
  href: string,
): string | undefined {
  if (
    !href ||
    href.startsWith("#") ||
    href.startsWith("data:") ||
    href.startsWith("http://") ||
    href.startsWith("https://") ||
    href.startsWith("mailto:")
  ) {
    return undefined;
  }

  const siteRoot = path.normalize(siteConfig.siteRoot);

  // Misses are the expensive case (a full candidate fan-out of existsSync
  // probes), so cache them too; the TTL bounds how long a newly built asset
  // can stay unnoticed.
  const cacheKey = `${siteRoot}|${docsRelPath}|${href}`;
  const now = Date.now();
  if (now - publishedPathCacheResetAt > PUBLISHED_PATH_CACHE_TTL_MS) {
    publishedPathCache.clear();
    publishedPathCacheResetAt = now;
  }
  const cached = publishedPathCache.get(cacheKey);
  if (cached !== undefined) {
    return cached ?? undefined;
  }

  const candidates = [
    path.normalize(path.join(docsRelToPublishedDir(siteRoot, docsRelPath), href)),
    path.normalize(
      path.join(path.dirname(path.join(siteRoot, siteConfig.docsDir, docsRelPath)), href),
    ),
  ];

  let found: string | undefined;
  for (const resolved of candidates) {
    if (!resolved.startsWith(siteRoot)) {
      continue;
    }
    found = firstExisting(assetFallbackCandidates(siteConfig, resolved));
    if (found) {
      break;
    }
  }

  if (publishedPathCache.size >= PUBLISHED_PATH_CACHE_MAX) {
    publishedPathCache.clear();
  }
  publishedPathCache.set(cacheKey, found ?? null);
  return found;
}

export function rewriteContentUrls(
  contentHtml: string,
  siteConfig: SiteConfig,
  docsRelPath: string,
  toWebviewUri: (filePath: string) => string,
): string {
  return contentHtml.replace(
    /\b(src|href|poster)="([^"]+)"/g,
    (match, attribute: string, value: string) => {
      if (attribute === "src") {
        const remoteSrc = normalizeRemoteMediaSrc(value);
        if (remoteSrc !== value) {
          return `${attribute}="${remoteSrc}"`;
        }
      }
      // Theme selectors such as #only-dark belong on the webview URL, not the filename.
      const pathname = value.split(/[?#]/, 1)[0];
      const filePath = resolvePublishedAssetPath(siteConfig, docsRelPath, pathname);
      if (!filePath) {
        return match;
      }
      return `${attribute}="${toWebviewUri(filePath)}${value.slice(pathname.length)}"`;
    },
  );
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
