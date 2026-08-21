import * as path from "path";
import * as vscode from "vscode";
import { findSiteConfig, SiteConfig, standaloneSiteConfig } from "./siteConfig";
import { getCachedPreviewTarget, setCachedPreviewTarget } from "./siteConfigCache";

export interface PreviewTarget {
  docsRelPath: string;
  siteConfig: SiteConfig;
}

export function resolvePreviewTarget(
  document: vscode.TextDocument,
  options: { allowStandalone?: boolean } = {},
): PreviewTarget | null {
  if (!document.uri.fsPath.toLowerCase().endsWith(".md")) {
    return null;
  }

  const allowStandalone = options.allowStandalone === true;
  const docUri = document.uri.toString();
  const cached = getCachedPreviewTarget(docUri, allowStandalone);
  if (cached !== undefined) {
    return cached;
  }

  const target = computePreviewTarget(document, allowStandalone);
  setCachedPreviewTarget(docUri, allowStandalone, target);
  return target;
}

function computePreviewTarget(
  document: vscode.TextDocument,
  allowStandalone: boolean,
): PreviewTarget | null {
  const workspaceRoots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [];
  const siteConfig = findSiteConfig(document.uri.fsPath, workspaceRoots);
  if (!siteConfig) {
    if (!allowStandalone) {
      return null;
    }
    const standalone = standaloneSiteConfig(document.uri.fsPath, workspaceRoots);
    const docsRelPath = path
      .relative(standalone.siteRoot, document.uri.fsPath)
      .replace(/\\/g, "/");
    return { docsRelPath, siteConfig: standalone };
  }

  const docsRoot = path.join(siteConfig.siteRoot, siteConfig.docsDir);
  const relToDocsRoot = path.relative(docsRoot, document.uri.fsPath);

  // File is under docs/ — normal path.
  if (!relToDocsRoot.startsWith("..") && !path.isAbsolute(relToDocsRoot)) {
    return { docsRelPath: relToDocsRoot.replace(/\\/g, "/"), siteConfig };
  }

  // File is outside docs/ but within the site root — use its basename.
  const relToSiteRoot = path.relative(siteConfig.siteRoot, document.uri.fsPath);
  if (!relToSiteRoot.startsWith("..") && !path.isAbsolute(relToSiteRoot)) {
    return { docsRelPath: path.basename(document.uri.fsPath), siteConfig };
  }

  // File is outside the site root entirely (e.g. workspace-root-level files like
  // search.md). A site config was still found via workspace lookup, so use it.
  // docs_rel is only used for link-resolution context in Zensical.
  return { docsRelPath: path.basename(document.uri.fsPath), siteConfig };
}
