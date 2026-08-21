import * as path from "path";

export const DEFAULT_PASTE_IMAGE_SAVE_DIR = "docs/assets/images/rstudio/${moduleSlug}";
export const DEFAULT_PASTE_IMAGE_BASE_DIR = "${currentFileDir}";
export const DEFAULT_PASTE_IMAGE_FILE_NAME = "${timestamp}";
export const DEFAULT_PASTE_IMAGE_ALT_TEXT = "Alt text";
export const DEFAULT_PASTE_IMAGE_INSERT_PATTERN = "![${altText}](${imageFilePath})";
export const SUPPORTED_PASTE_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".mp4"] as const;

export interface ClipboardImagePath {
  path: string;
  extension: string;
}

/**
 * Detects a copied file path (or file:// URL, as Finder produces) on the
 * clipboard pointing at a supported image/video. `exists` is injected so the
 * path logic stays unit-testable without vscode/fs.
 */
export function clipboardTextImagePath(
  text: string,
  exists: (candidate: string) => boolean,
): ClipboardImagePath | undefined {
  const withoutScheme = text.trim().replace(/^file:\/\/(localhost)?/, "");
  const trimmed = withoutScheme === text.trim() ? withoutScheme : decodeURI(withoutScheme);
  const extension = path.extname(trimmed).toLowerCase();
  if (
    !path.isAbsolute(trimmed) ||
    !(SUPPORTED_PASTE_IMAGE_EXTENSIONS as readonly string[]).includes(extension)
  ) {
    return undefined;
  }
  return exists(trimmed) ? { path: trimmed, extension } : undefined;
}

export interface PasteImageSettings {
  saveDir: string;
  baseDir: string;
  fileName: string;
  altText: string;
  insertPattern: string;
}

export interface PasteImagePaths {
  imagePath: string;
  imageFilePath: string;
  markdown: string;
  moduleSlug: string;
}

interface PasteVariables extends Record<string, string> {
  projectRoot: string;
  currentFileDir: string;
  currentFileName: string;
  currentFileNameWithoutExt: string;
  moduleSlug: string;
  timestamp: string;
}

function timestampForFileName(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("-");
}

function posixPath(value: string): string {
  return value.replace(/\\/g, "/");
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function moduleSlugForFile(filePath: string): string {
  return path.basename(filePath, path.extname(filePath));
}

function isDocsModuleFile(siteRoot: string, filePath: string): boolean {
  const modulesRoot = path.join(siteRoot, "docs", "modules");
  return isInside(modulesRoot, filePath);
}

function fallbackDefaultSaveDir(siteRoot: string, filePath: string, saveDir: string): string {
  if (saveDir !== DEFAULT_PASTE_IMAGE_SAVE_DIR || isDocsModuleFile(siteRoot, filePath)) {
    return saveDir;
  }
  return "docs/assets/images/${currentFileNameWithoutExt}";
}

function pasteVariables(siteRoot: string, currentFilePath: string): PasteVariables {
  const currentFileName = path.basename(currentFilePath);
  const currentFileNameWithoutExt = moduleSlugForFile(currentFilePath);
  return {
    projectRoot: siteRoot,
    currentFileDir: path.dirname(currentFilePath),
    currentFileName,
    currentFileNameWithoutExt,
    moduleSlug: currentFileNameWithoutExt,
    timestamp: timestampForFileName(),
  };
}

function substituteVariables(pattern: string, variables: Record<string, string>): string {
  return pattern.replace(/\$\{([A-Za-z0-9_]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(variables, key) ? variables[key] : match,
  );
}

function normalizeImageExtension(extension: string): string {
  const normalized = extension.trim().toLowerCase();
  return isSupportedPasteImageExtension(normalized) ? normalized : ".png";
}

export function isSupportedPasteImageExtension(extension: string): boolean {
  return (SUPPORTED_PASTE_IMAGE_EXTENSIONS as readonly string[]).includes(extension.trim().toLowerCase());
}

function ensureImageExtension(fileName: string, defaultExtension: string): string {
  const extension = path.extname(fileName).toLowerCase();
  if (isSupportedPasteImageExtension(extension)) {
    return fileName;
  }
  return `${fileName}${normalizeImageExtension(defaultExtension)}`;
}

function resolveConfigPath(siteRoot: string, pattern: string, variables: PasteVariables): string {
  const rendered = substituteVariables(pattern, variables);
  return path.isAbsolute(rendered) ? path.normalize(rendered) : path.join(siteRoot, rendered);
}

export function renderPasteImagePattern(
  pattern: string,
  altText: string,
  imageFilePath: string,
): string {
  const imageFileName = path.posix.basename(imageFilePath);
  const imageFileNameWithoutExt = imageFileName.slice(
    0,
    imageFileName.length - path.posix.extname(imageFileName).length,
  );
  return substituteVariables(pattern, {
    altText,
    imageFilePath,
    imageFileName,
    imageFileNameWithoutExt,
  });
}

export function resolvePasteImagePaths(
  siteRoot: string,
  currentFilePath: string,
  settings: PasteImageSettings,
  imageExtension = ".png",
): PasteImagePaths {
  const variables = pasteVariables(siteRoot, currentFilePath);
  const saveDir = fallbackDefaultSaveDir(siteRoot, currentFilePath, settings.saveDir);
  const imageDir = resolveConfigPath(siteRoot, saveDir, variables);
  const fileName = ensureImageExtension(substituteVariables(settings.fileName, variables), imageExtension);
  const imagePath = path.join(imageDir, fileName);
  const baseDir = resolveConfigPath(siteRoot, settings.baseDir, variables);
  const imageFilePath = posixPath(path.relative(baseDir, imagePath));
  const altText = substituteVariables(settings.altText, variables);
  const markdown = renderPasteImagePattern(settings.insertPattern, altText, imageFilePath);
  return {
    imagePath,
    imageFilePath,
    markdown,
    moduleSlug: variables.moduleSlug,
  };
}

function isExistingSiteMediaAsset(siteRoot: string, sourcePath: string): boolean {
  const normalizedSiteRoot = path.normalize(siteRoot);
  const normalizedSource = path.normalize(sourcePath);
  return [
    path.join(normalizedSiteRoot, "docs", "assets"),
    path.join(normalizedSiteRoot, "assets"),
  ].some((assetRoot) => isInside(assetRoot, normalizedSource));
}

export function resolveExistingAssetPasteImagePath(
  siteRoot: string,
  currentFilePath: string,
  settings: PasteImageSettings,
  sourcePath: string,
): PasteImagePaths | undefined {
  if (!isSupportedPasteImageExtension(path.extname(sourcePath)) || !isExistingSiteMediaAsset(siteRoot, sourcePath)) {
    return undefined;
  }

  const variables = pasteVariables(siteRoot, currentFilePath);
  const baseDir = resolveConfigPath(siteRoot, settings.baseDir, variables);
  const imageFilePath = posixPath(path.relative(baseDir, sourcePath));
  const altText = substituteVariables(settings.altText, variables);
  return {
    imagePath: sourcePath,
    imageFilePath,
    markdown: renderPasteImagePattern(settings.insertPattern, altText, imageFilePath),
    moduleSlug: variables.moduleSlug,
  };
}
