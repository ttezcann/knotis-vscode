import * as fs from "fs";
import * as path from "path";

export interface KnotisContentConfig {
  heading_numbering: boolean;
  heading_guides: boolean;
  nested_numbering_lists: boolean;
}

export interface SiteConfig {
  siteRoot: string;
  docsDir: string;
  basePath: string;
  content: KnotisContentConfig;
  theme: SiteThemeConfig;
  source: "zensical" | "standalone";
}

export interface SiteThemeConfig {
  colorScheme: string;
  primary: string;
  accent: string;
}

const DEFAULT_CONTENT_CONFIG: KnotisContentConfig = {
  heading_numbering: true,
  heading_guides: true,
  nested_numbering_lists: true,
};

function parseTomlBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) {
    return fallback;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  return fallback;
}

function parseKnotisContentConfig(raw: string): KnotisContentConfig {
  const section = /^\[project\.extra\.knotis\.content\]\s*$([\s\S]*?)(?=^\[[^\]]+\]\s*$|\Z)/m.exec(raw);
  const block = section?.[1] ?? "";
  const readBool = (key: string, fallback: boolean): boolean =>
    parseTomlBoolean(new RegExp(`^\\s*${key}\\s*=\\s*(true|false)`, "m").exec(block)?.[1], fallback);

  return {
    heading_numbering: readBool("heading_numbering", DEFAULT_CONTENT_CONFIG.heading_numbering),
    heading_guides: readBool("heading_guides", DEFAULT_CONTENT_CONFIG.heading_guides),
    nested_numbering_lists: DEFAULT_CONTENT_CONFIG.nested_numbering_lists,
  };
}

function parseThemeConfig(raw: string): SiteThemeConfig {
  // [[project.theme.palette]] entries override [project.theme] primary/accent in Material.
  // Find the first palette block with scheme = "default" (or without a scheme line).
  const paletteRe = /^\[\[project\.theme\.palette\]\]\s*$([\s\S]*?)(?=^\[)/gm;
  for (const m of raw.matchAll(paletteRe)) {
    const block = m[1];
    const scheme = /^\s*scheme\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    if (!scheme || scheme === "default") {
      const primary = /^\s*primary\s*=\s*"([^"]+)"/m.exec(block)?.[1]?.trim();
      const accent = /^\s*accent\s*=\s*"([^"]+)"/m.exec(block)?.[1]?.trim();
      if (primary) {
        return { colorScheme: "default", primary, accent: accent ?? primary };
      }
    }
  }

  // Fall back to [project.theme] primary/accent.
  const section = /^\[project\.theme\]\s*$([\s\S]*?)(?=^\[[^\]]+\]\s*$|\Z)/m.exec(raw);
  const block = section?.[1] ?? "";
  const readString = (key: string, fallback: string): string =>
    new RegExp(`^\\s*${key}\\s*=\\s*"([^"]+)"`, "m").exec(block)?.[1]?.trim() || fallback;

  return {
    colorScheme: "default",
    primary: readString("primary", "indigo"),
    accent: readString("accent", "indigo"),
  };
}

function parseProjectFields(raw: string): { siteUrl?: string; siteName?: string; docsDir?: string } {
  const projectSection = /^\[project\]\s*$([\s\S]*?)(?=^\[[^\]]+\]\s*$|\Z)/m.exec(raw);
  const block = projectSection?.[1] ?? raw;
  const siteUrl = /^\s*site_url\s*=\s*"([^"]+)"/m.exec(block)?.[1];
  const siteName = /^\s*site_name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
  const docsDir = /^\s*docs_dir\s*=\s*"([^"]+)"/m.exec(block)?.[1];
  return { siteUrl, siteName, docsDir };
}

function parseBasePath(siteUrl: string): string {
  const pathname = new URL(siteUrl).pathname.replace(/^\/+|\/+$/g, "");
  return pathname;
}

function readSiteConfig(siteRoot: string): SiteConfig | null {
  const tomlPath = path.join(siteRoot, "zensical.toml");
  if (!fs.existsSync(tomlPath)) {
    return null;
  }

  const raw = fs.readFileSync(tomlPath, "utf8");
  const { siteUrl, siteName, docsDir } = parseProjectFields(raw);
  // Require at least site_url or site_name to confirm this is a Knotis/Zensical config.
  if (!siteUrl && !siteName) {
    return null;
  }

  return {
    siteRoot,
    docsDir: docsDir ?? "docs",
    basePath: siteUrl ? parseBasePath(siteUrl) : "",
    content: parseKnotisContentConfig(raw),
    theme: parseThemeConfig(raw),
    source: "zensical",
  };
}

function candidateSiteRoots(workspaceRoot: string): string[] {
  return [
    workspaceRoot,
    path.join(workspaceRoot, "ssric-reg"),
    path.join(workspaceRoot, "soc399"),
    path.join(workspaceRoot, "knotis"),
    path.join(workspaceRoot, "regression"),
    path.join(workspaceRoot, "regression", "regression"),
  ];
}

function pathContains(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function findSiteConfig(startPath: string, workspaceRoots: string[]): SiteConfig | null {
  const candidates: string[] = [];
  let dir = path.dirname(startPath);

  while (dir !== path.dirname(dir)) {
    candidates.push(dir);
    dir = path.dirname(dir);
  }

  for (const root of workspaceRoots) {
    candidates.push(...candidateSiteRoots(root));
  }

  const seen = new Set<string>();
  const configs: SiteConfig[] = [];
  for (const candidate of candidates) {
    const normalized = path.normalize(candidate);
    if (seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);

    const config = readSiteConfig(normalized);
    if (config) {
      configs.push(config);
    }
  }

  configs.sort((a, b) => {
    const aContains = pathContains(a.siteRoot, startPath);
    const bContains = pathContains(b.siteRoot, startPath);
    if (aContains !== bContains) {
      return aContains ? -1 : 1;
    }
    return b.siteRoot.length - a.siteRoot.length;
  });

  return configs[0] ?? null;
}

export function standaloneSiteConfig(filePath: string, workspaceRoots: string[]): SiteConfig {
  const normalizedFile = path.normalize(filePath);
  const containingWorkspace = workspaceRoots
    .map((root) => path.normalize(root))
    .filter((root) => pathContains(root, normalizedFile))
    .sort((a, b) => b.length - a.length)[0];

  return {
    siteRoot: containingWorkspace ?? path.dirname(normalizedFile),
    docsDir: ".",
    basePath: "",
    content: DEFAULT_CONTENT_CONFIG,
    theme: {
      colorScheme: "default",
      primary: "indigo",
      accent: "indigo",
    },
    source: "standalone",
  };
}
