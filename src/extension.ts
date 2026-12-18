import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { clearAssetCaches, resolveLocalAssets } from "./assetResolver";
import type { ResolvedAssets } from "./assetResolver";
import { buildOfflinePreviewHtml } from "./offlineHtml";
import type { ContentTagColorRule } from "./offlineHtml";
import { buildPreviewErrorHtml } from "./errorHtml";
import { OfflineRenderError, renderMarkdownContent } from "./offlineRender";
import { revealEditorLine, revealEditorLineContinuous } from "./lineSync";
import {
  alignedFigureTarget,
  editorScrollTarget,
  figureScrollTarget,
  shouldSyncEditorTarget,
  CURSOR_VIEWPORT_LAG_LINES,
} from "./scrollSync";
import { RevealReserve, stickyScrollSeed } from "./revealReserve";
import type { EditorScrollTarget } from "./scrollSync";
import { canSyncEditorToPreview, canSyncPreviewToEditor, scrollSyncSettings } from "./scrollSettings";
import { knotisOutput, logPreview } from "./output";
import { PreviewPanel } from "./previewPanel";
import { resolvePreviewTarget } from "./previewUrl";
import { disposeRenderWorkers } from "./renderWorker";
import { clearPreviewTargetsForUri, clearSiteConfigCache } from "./siteConfigCache";
import { resolveZensicalPython } from "./pythonResolve";
import { findSiteConfig } from "./siteConfig";
import { registerAutoBullets } from "./autoBullets";
import { toggleBulletList, toggleNumberedList } from "./listTransform";
import { isKnotisMarkdownLanguage } from "./markdownLanguages";
import { setHeadingLevel, toggleBold, toggleHighlight, toggleItalic, toggleWikilink } from "./markdownFormat";
import { migrateLegacySettings } from "./settingsMigration";
import { insertFrontmatter } from "./insertFrontmatter";
import { pasteImageFromClipboard, registerKnotisMediaPasteProvider, smartPaste } from "./pasteImage";

const AUTO_OPEN_SETTING = "autoOpen";
const AUTO_OPEN_CONFIG_KEY = "knotisPreview.autoOpen";
const LIVE_UPDATE_DEBOUNCE_MS = 300;
const KNOTIS_PREVIEW_TAB_LABEL = "Knotis";

let suppressEditorSyncUntil = 0;
let selectionScrollSyncTimer: ReturnType<typeof setTimeout> | undefined;
const liveUpdateTimers = new Map<string, ReturnType<typeof setTimeout>>();
let activePreviewDocsPath: string | undefined;
let activeTrustDataLine = false;
let previewSessionActive = false;
let manualPreviewSession = false;
const SCROLL_ECHO_MS = 200;

let lastSentEditorScroll: EditorScrollTarget | undefined;
let lastPreviewLine = -1;
let pendingEditorScroll: EditorScrollTarget | undefined;
const revealReserve = new RevealReserve();
let previewRevealTimer: ReturnType<typeof setTimeout> | undefined;
const REVEAL_SETTLE_MS = 55;
// Monotonic id per render request; a finished render whose id is stale (a
// newer render started while it was awaiting Python) must not reach the
// panel, or an out-of-order response would clobber newer content.
let renderGeneration = 0;

let contentTagColorsCache:
  | { path: string; mtimeMs: number; colors: Record<string, ContentTagColorRule> | undefined }
  | undefined;

function readOfflineContentTagColors(assets: ResolvedAssets): Record<string, ContentTagColorRule> | undefined {
  const graphJsonPath = assets.graphJson?.fsPath;
  if (!graphJsonPath) {
    return undefined;
  }
  // graph.json can be large; one stat per render replaces a read+parse.
  let mtimeMs: number;
  try {
    mtimeMs = fs.statSync(graphJsonPath).mtimeMs;
  } catch {
    return undefined;
  }
  if (
    contentTagColorsCache &&
    contentTagColorsCache.path === graphJsonPath &&
    contentTagColorsCache.mtimeMs === mtimeMs
  ) {
    return contentTagColorsCache.colors;
  }
  const colors = parseOfflineContentTagColors(graphJsonPath);
  contentTagColorsCache = { path: graphJsonPath, mtimeMs, colors };
  return colors;
}

function parseOfflineContentTagColors(graphJsonPath: string): Record<string, ContentTagColorRule> | undefined {
  try {
    const graph = JSON.parse(fs.readFileSync(graphJsonPath, "utf8")) as {
      meta?: {
        knotis?: {
          defaults?: {
            content_tag_colors?: Record<string, ContentTagColorRule>;
          };
        };
      };
    };
    return graph.meta?.knotis?.defaults?.content_tag_colors;
  } catch (error) {
    logPreview(`Could not read content tag colors from graph.json: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

function getConfig(document?: vscode.TextDocument) {
  return document
    ? vscode.workspace.getConfiguration("knotisPreview", document.uri)
    : vscode.workspace.getConfiguration("knotisPreview");
}

function isAutoOpenEnabled(document?: vscode.TextDocument): boolean {
  return getConfig(document).get<boolean>(AUTO_OPEN_SETTING, true);
}

function shouldAutoOpen(document: vscode.TextDocument): boolean {
  if (!isAutoOpenEnabled(document)) {
    return false;
  }
  return resolvePreviewTarget(document) !== null;
}

function clearLiveUpdateTimers(): void {
  for (const timer of liveUpdateTimers.values()) {
    clearTimeout(timer);
  }
  liveUpdateTimers.clear();
}

function hasKnotisPreviewTab(): boolean {
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.label === KNOTIS_PREVIEW_TAB_LABEL) {
        return true;
      }
    }
  }
  return false;
}

async function closeAllKnotisPreviewTabs(): Promise<void> {
  const tabs: vscode.Tab[] = [];
  for (const group of vscode.window.tabGroups.all) {
    for (const tab of group.tabs) {
      if (tab.label === KNOTIS_PREVIEW_TAB_LABEL) {
        tabs.push(tab);
      }
    }
  }
  if (tabs.length > 0) {
    await vscode.window.tabGroups.close(tabs, true);
  }
}

function resetPreviewTracking(): void {
  clearTimeout(previewRevealTimer);
  activePreviewDocsPath = undefined;
  activeTrustDataLine = false;
  lastSentEditorScroll = undefined;
  lastPreviewLine = -1;
  pendingEditorScroll = undefined;
}

function closePreviewPanel(): void {
  previewSessionActive = false;
  manualPreviewSession = false;
  clearLiveUpdateTimers();
  PreviewPanel.getInstance().dispose();
  resetPreviewTracking();
  void closeAllKnotisPreviewTabs();
}

function beginPreviewSession(docsRelPath: string, manual: boolean): void {
  if (activePreviewDocsPath !== docsRelPath) {
    lastSentEditorScroll = undefined;
    lastPreviewLine = -1;
    pendingEditorScroll = undefined;
    suppressEditorSyncUntil = 0;
    clearTimeout(previewRevealTimer);
    revealReserve.reset();
    PreviewPanel.getInstance().clearPendingScroll();
  }
  previewSessionActive = true;
  manualPreviewSession = manual;
  activePreviewDocsPath = docsRelPath;
}

function previewPanelIsOpen(): boolean {
  return PreviewPanel.getInstance().hasPanel() || hasKnotisPreviewTab();
}

function handlePreviewWhenAutoOpenOff(
  editor: vscode.TextEditor | undefined,
  extensionUri: vscode.Uri,
): void {
  if (!previewPanelIsOpen()) {
    previewSessionActive = false;
    manualPreviewSession = false;
    return;
  }

  if (!previewSessionActive) {
    closePreviewPanel();
    return;
  }

  if (!editor) {
    return;
  }

  const target = resolvePreviewTarget(editor.document, { allowStandalone: manualPreviewSession });
  if (!target) {
    return;
  }

  if (target.docsRelPath === activePreviewDocsPath) {
    return;
  }

  void openPreviewForDocument(editor.document, extensionUri, { quiet: true, manual: true });
}

function formatError(error: unknown): string {
  if (error instanceof OfflineRenderError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function reportRenderError(error: unknown): void {
  const message = formatError(error);
  logPreview(`Render failed: ${message}`);
  void vscode.window.showErrorMessage(`Knotis: ${message.split("\n")[0]}`);
}

function showPreviewError(
  _extensionUri: vscode.Uri,
  _document: vscode.TextDocument,
  target: NonNullable<ReturnType<typeof resolvePreviewTarget>>,
  title: string,
  details: string,
): void {
  const assets = resolveLocalAssets(target.siteConfig);
  const panel = PreviewPanel.getInstance();
  const previewKey = `error:${target.docsRelPath}:${Date.now()}`;
  panel.showHtml(
    buildPreviewErrorHtml(title, details),
    previewKey,
    assets,
  );
  logPreview(`Opened error panel for ${target.docsRelPath}`);
}

function revealPreviewPosition(
  editor: vscode.TextEditor,
  desiredLine: number,
  requestedLine: number,
  remainingCorrections = 2,
): void {
  clearTimeout(previewRevealTimer);
  suppressEditorSyncUntil = Date.now() + SCROLL_ECHO_MS;
  revealEditorLineContinuous(editor, requestedLine);
  previewRevealTimer = setTimeout(() => {
    const landed = editorScrollTarget(editor, false);
    if (!landed || !previewSessionActive || activeMarkdownEditorFor(editor.document) !== editor) {
      return;
    }
    lastSentEditorScroll = alignedFigureTarget(editor, landed, desiredLine) ?? landed;
    const lineCount = editor.document.lineCount;
    const lastVisibleLine = editor.visibleRanges.at(-1)?.end.line ?? 0;
    revealReserve.learn(requestedLine, landed.line, lastVisibleLine >= lineCount - 1);
    const correctedLine = revealReserve.correctRevealLine(
      desiredLine, requestedLine, landed.line, lineCount,
    );
    if (correctedLine !== undefined && remainingCorrections > 0) {
      revealPreviewPosition(editor, desiredLine, correctedLine, remainingCorrections - 1);
    } else if (Math.floor(landed.line) === Math.floor(desiredLine)) {
      // The landed viewport is now recorded, so a new editor step is safe.
      suppressEditorSyncUntil = 0;
    }
  }, REVEAL_SETTLE_MS);
}

function syncEditorToPreview(
  editor: vscode.TextEditor,
  options: { useCursorLine: boolean; smooth: boolean; figureCommand?: boolean },
): void {
  const settings = scrollSyncSettings();
  if (!canSyncEditorToPreview(settings)) {
    return;
  }
  if (!options.figureCommand && Date.now() < suppressEditorSyncUntil) {
    return;
  }
  if (activePreviewDocsPath) {
    const target = resolvePreviewTarget(editor.document, { allowStandalone: manualPreviewSession });
    if (!target || target.docsRelPath !== activePreviewDocsPath) {
      return;
    }
  }

  const viewport = editorScrollTarget(editor, options.useCursorLine);
  if (!viewport) {
    return;
  }

  if (options.useCursorLine) {
    const viewportTarget = editorScrollTarget(editor, false);
    if (
      viewportTarget &&
      Math.abs(viewport.line - viewportTarget.line) > CURSOR_VIEWPORT_LAG_LINES
    ) {
      return;
    }
  }

  const scrollTarget = figureScrollTarget(
    editor,
    viewport,
    lastSentEditorScroll,
    options.figureCommand ? "command" : options.useCursorLine ? "selection" : "visible",
  );
  if (options.figureCommand && scrollTarget === viewport) {
    void vscode.window.showInformationMessage(
      "Scroll until the image's Markdown line is at the top of the editor, then run this command.",
    );
    return;
  }
  if (!shouldSyncEditorTarget(lastSentEditorScroll, scrollTarget, options.useCursorLine)) {
    if (scrollTarget.line === lastSentEditorScroll?.line &&
        scrollTarget.viewportTop === lastSentEditorScroll.viewportTop) {
      lastSentEditorScroll = scrollTarget;
    }
    return;
  }

  lastSentEditorScroll = scrollTarget;
  pendingEditorScroll = scrollTarget;

  const ratioNote =
    typeof scrollTarget.topRatio === "number"
      ? ` topRatio=${scrollTarget.topRatio.toFixed(3)}`
      : "";
  if (settings.debug) {
    logPreview(
      `Editor line ${scrollTarget.line}${ratioNote} → scroll preview${activeTrustDataLine ? "" : " (heading map)"}`,
    );
  }
  const useSmooth = options.smooth && settings.smooth;
  PreviewPanel.getInstance().queueScrollToLine(
    scrollTarget.line,
    useSmooth,
    scrollTarget.topRatio,
  );
}

function activeMarkdownEditorFor(document: vscode.TextDocument): vscode.TextEditor | undefined {
  const activeEditor = vscode.window.activeTextEditor;
  if (activeEditor?.document === document) {
    return activeEditor;
  }
  return vscode.window.visibleTextEditors.find((editor) => editor.document === document);
}

function scheduleEditorToPreviewSync(
  editor: vscode.TextEditor,
  kind: "selection" | "visible",
): void {
  if (!previewSessionActive) {
    return;
  }

  if (kind === "visible") {
    // The editor's ranges are live. A delayed read can lose the only
    // intermediate position VS Code reports while crossing an image.
    syncEditorToPreview(editor, { useCursorLine: false, smooth: true });
    return;
  }

  if (selectionScrollSyncTimer) {
    clearTimeout(selectionScrollSyncTimer);
  }
  // Selection/cursor sync: 40ms debounce to batch cursor-movement events.
  selectionScrollSyncTimer = setTimeout(() => {
    syncEditorToPreview(editor, {
      useCursorLine: true,
      smooth: true,
    });
  }, 40);
}

async function renderIntoPanel(
  document: vscode.TextDocument,
  target: NonNullable<ReturnType<typeof resolvePreviewTarget>>,
  extensionUri: vscode.Uri,
): Promise<void> {
  if (!previewSessionActive) {
    logPreview(`Skipped render for ${target.docsRelPath} (no active preview session)`);
    return;
  }

  const generation = ++renderGeneration;
  const assets = resolveLocalAssets(target.siteConfig);
  const settings = scrollSyncSettings();
  if (target.siteConfig.source === "zensical" && assets.missing.length > 0) {
    void vscode.window.showWarningMessage(
      `Knotis: missing local assets (${assets.missing.join(", ")}). Run build_wikilinks.py and build_site.py from the site root.`,
    );
  }

  const editor = activeMarkdownEditorFor(document);
  const shouldRestoreScroll =
    settings.enabled && editor?.document === document;

  logPreview(`Rendering ${target.docsRelPath} from ${target.siteConfig.siteRoot}`);

  let rendered;
  try {
    rendered = await renderMarkdownContent(
      target.siteConfig.siteRoot,
      target.docsRelPath,
      document.getText(),
      { preferZensical: target.siteConfig.source === "zensical" },
    );
  } catch (error) {
    reportRenderError(error);
    showPreviewError(
      extensionUri,
      document,
      target,
      "Render failed",
      formatError(error),
    );
    return;
  }

  for (const warning of rendered.warnings) {
    logPreview(`Render warning: ${warning}`);
  }

  logPreview(
    `Rendered ${target.docsRelPath} with ${rendered.renderMode} (${rendered.html.length} bytes, ${rendered.blocks.length} source blocks, ${rendered.headings.length} headings, ${rendered.sourceMap.anchorCount} source anchors, trusted=${rendered.sourceMap.trusted})`,
  );

  if (!previewSessionActive) {
    logPreview(`Aborted render for ${target.docsRelPath} (preview session ended)`);
    return;
  }

  if (generation !== renderGeneration) {
    logPreview(`Discarded stale render for ${target.docsRelPath} (a newer render is in flight)`);
    return;
  }

  const restoreTarget =
    shouldRestoreScroll && editor
      ? pendingEditorScroll ?? editorScrollTarget(editor, true)
      : undefined;

  const panel = PreviewPanel.getInstance();
  panel.setOnScrollApplied((line, ok) => {
    if (
      pendingEditorScroll &&
      ok &&
      Math.abs(pendingEditorScroll.line - line) < 0.5
    ) {
      lastPreviewLine = line;
    }
  });
  panel.setOnVisibleLine((line) => {
    // Renders restore the preview to pendingEditorScroll; after the reader scrolls
    // the preview, that must be the preview's own line, not the editor's last one.
    pendingEditorScroll = { line, topRatio: 0, viewportTop: line };
    if (!canSyncPreviewToEditor()) {
      return;
    }
    if (line === lastPreviewLine) {
      return;
    }
    const activeEditor = activeMarkdownEditorFor(document);
    if (!activeEditor || activeEditor.document !== document) {
      return;
    }
    lastPreviewLine = line;
    const viewport = editorScrollTarget(activeEditor, false);
    const aligned = viewport && alignedFigureTarget(activeEditor, viewport, line);
    if (aligned) {
      clearTimeout(previewRevealTimer);
      lastSentEditorScroll = aligned;
      suppressEditorSyncUntil = 0;
      return;
    }
    // Top-aligned model: the editor reveals `line` AtTop, so afterwards the
    // editor's top visible line ≈ line. Record that as the last sent target so
    // shouldSyncEditorTarget doesn't fire a spurious echo when suppression ends.
    lastSentEditorScroll = { line, topRatio: 0, viewportTop: line };
    const sticky = vscode.workspace.getConfiguration("editor.stickyScroll", document.uri);
    const revealLine = revealReserve.revealLineFor(
      line,
      document.lineCount,
      stickyScrollSeed({
        enabled: sticky.get<boolean>("enabled"),
        maxLineCount: sticky.get<number>("maxLineCount"),
      }),
    );
    revealPreviewPosition(activeEditor, line, revealLine);
  });
  panel.setOnRevealLine((line) => {
    const activeEditor = activeMarkdownEditorFor(document);
    if (!activeEditor) {
      return;
    }
    clearTimeout(previewRevealTimer);
    lastPreviewLine = line;
    lastSentEditorScroll = { line };
    suppressEditorSyncUntil = Date.now() + SCROLL_ECHO_MS;
    revealEditorLine(activeEditor, line);
  });
  panel.setOnDebug((message) => {
    logPreview(`Scroll debug: ${message}`);
  });

  activePreviewDocsPath = target.docsRelPath;
  const trustScrollAnchors = rendered.sourceMap.trusted && rendered.warnings.length === 0;
  activeTrustDataLine = trustScrollAnchors;
  const previewKey = target.docsRelPath;

  if (restoreTarget) {
    lastSentEditorScroll = restoreTarget;
    lastPreviewLine = restoreTarget.line;
    pendingEditorScroll = restoreTarget;
    panel.queueScrollToLine(restoreTarget.line, false, restoreTarget.topRatio);
  }

  panel.showContent(previewKey, assets, (webview) =>
    buildOfflinePreviewHtml(
      webview,
      extensionUri,
      target.siteConfig,
      target.docsRelPath,
      rendered.html,
      rendered.headings,
      assets,
      {
        syncScroll: true,
        previewKey,
        initialScrollLine: restoreTarget?.line,
        pageTitle: rendered.pageTitle,
        pageTags: rendered.pageTags,
        contentTagColors: readOfflineContentTagColors(assets),
        trustDataLine: trustScrollAnchors,
        trustSourceSpans: trustScrollAnchors,
        scrollDebug: settings.debug,
        sourceBlocks: rendered.blocks,
        sourceLineCount: document.lineCount,
        sourceLines: document.getText().split(/\r?\n/),
        sourceMap: rendered.sourceMap,
        // The offline webview never loads Material's clipboard bundle, so this
        // shim is the only source of copy buttons in either render mode.
        enableCodeCopyShim: true,
      },
    ),
  );
}

async function openPreviewForDocument(
  document: vscode.TextDocument,
  extensionUri: vscode.Uri,
  options: { quiet?: boolean; manual?: boolean } = {},
): Promise<void> {
  const manual = options.manual === true;
  const target = resolvePreviewTarget(document, { allowStandalone: manual });
  if (!target) {
    logPreview(`No Knotis site found for ${document.uri.fsPath}`);
    if (!options.quiet) {
      void vscode.window.showInformationMessage(
        "Knotis: no Knotis site found for this file (zensical.toml not found).",
      );
    }
    return;
  }

  if (!isAutoOpenEnabled(document) && !manual) {
    logPreview(`Skipped auto-open for ${target.docsRelPath} (autoOpen is off)`);
    return;
  }

  beginPreviewSession(target.docsRelPath, manual);
  await renderIntoPanel(document, target, extensionUri);
}

function scheduleLiveUpdate(document: vscode.TextDocument, extensionUri: vscode.Uri): void {
  if (!previewSessionActive || !activePreviewDocsPath) {
    return;
  }

  // Keep the change-event path cheap: only trivial checks here, and resolve
  // the preview target inside the debounced callback so per-keystroke work
  // never touches site-config discovery.
  if (!document.uri.fsPath.toLowerCase().endsWith(".md")) {
    return;
  }

  const key = document.uri.toString();
  const existing = liveUpdateTimers.get(key);
  if (existing) {
    clearTimeout(existing);
  }

  const debounceMs = LIVE_UPDATE_DEBOUNCE_MS;
  liveUpdateTimers.set(
    key,
    setTimeout(() => {
      liveUpdateTimers.delete(key);
      if (!previewSessionActive) {
        return;
      }
      const target = resolvePreviewTarget(document, { allowStandalone: true });
      if (!target || !activePreviewDocsPath || activePreviewDocsPath !== target.docsRelPath) {
        return;
      }
      void renderIntoPanel(document, target, extensionUri);
    }, debounceMs),
  );
}

async function openPreviewForActiveEditor(extensionUri: vscode.Uri): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Knotis: open a Markdown file first.");
    return;
  }
  await openPreviewForDocument(editor.document, extensionUri, { manual: true });
}

async function refreshPreview(extensionUri: vscode.Uri): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Knotis: open a Markdown file first.");
    return;
  }
  // Manual refresh doubles as the escape hatch for stale memoized state
  // (site config discovered before a rebuild, config created outside the
  // workspace watcher's reach, ...).
  clearSiteConfigCache();
  clearAssetCaches();
  const target = resolvePreviewTarget(editor.document, { allowStandalone: true });
  if (!target) {
    void vscode.window.showWarningMessage("Knotis: active editor is not a Markdown file.");
    return;
  }
  previewSessionActive = true;
  manualPreviewSession = true;
  activePreviewDocsPath = target.docsRelPath;
  await renderIntoPanel(editor.document, target, extensionUri);
}

async function checkSetup(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Knotis: open a Markdown file first.");
    return;
  }
  const target = resolvePreviewTarget(editor.document, { allowStandalone: true });
  if (!target) {
    void vscode.window.showWarningMessage("Knotis: active editor is not a Markdown file.");
    return;
  }

  const configuredPython = getConfig().get<string>("pythonPath", "");
  const python = resolveZensicalPython(configuredPython);
  const assets = resolveLocalAssets(target.siteConfig);
  const zensicalToml = path.join(target.siteConfig.siteRoot, "zensical.toml");
  const lines = [
    "Knotis setup check",
    `Python: ${python}`,
    `Site root: ${target.siteConfig.siteRoot}`,
    `zensical.toml: ${fs.existsSync(zensicalToml) ? "found" : "missing"} (${zensicalToml})`,
    `Document: ${target.docsRelPath}`,
    `Missing assets: ${assets.missing.length ? assets.missing.join(", ") : "none"}`,
  ];

  try {
    const rendered = await renderMarkdownContent(
      target.siteConfig.siteRoot,
      target.docsRelPath,
      editor.document.getText(),
      { preferZensical: target.siteConfig.source === "zensical" },
    );
    const density = `${(rendered.sourceMap.density * 100).toFixed(1)}%`;
    lines.push(
      `Source anchors: ${rendered.sourceMap.anchorCount} elements, ${rendered.sourceMap.uniqueLineCount} unique lines / ${rendered.sourceMap.lineCount} (${density})`,
      `Max anchor gap: ${rendered.sourceMap.maxGap}`,
      `Dense scroll map: ${rendered.sourceMap.denseScrollMapEligible ? "eligible" : "heading fallback only"}`,
      `Source map trusted: ${rendered.sourceMap.trusted}`,
      `Render mode: ${rendered.renderMode}`,
      `Source-map warnings: ${rendered.warnings.length ? rendered.warnings.join(" | ") : "none"}`,
    );
  } catch (error) {
    lines.push(`Render check failed: ${formatError(error)}`);
  }

  const output = knotisOutput();
  output.appendLine("");
  for (const line of lines) {
    output.appendLine(line);
  }
  output.show(true);
  void vscode.window.showInformationMessage("Knotis setup check written to the Knotis output.");
}

async function openHomePreview(extensionUri: vscode.Uri): Promise<void> {
  const workspaceRoots = vscode.workspace.workspaceFolders?.map((folder) => folder.uri.fsPath) ?? [];
  const startPath = vscode.window.activeTextEditor?.document.uri.fsPath ?? workspaceRoots[0];
  if (!startPath) {
    void vscode.window.showWarningMessage("Knotis: no workspace folder found.");
    return;
  }

  const siteConfig = findSiteConfig(startPath, workspaceRoots);
  if (!siteConfig) {
    void vscode.window.showWarningMessage("Knotis: could not find zensical.toml.");
    return;
  }

  const indexPath = vscode.Uri.file(path.join(siteConfig.siteRoot, siteConfig.docsDir, "index.md"));
  const doc = await vscode.workspace.openTextDocument(indexPath);
  await openPreviewForDocument(doc, extensionUri, { manual: true });
}

async function toggleAutoOpen(): Promise<void> {
  const config = vscode.workspace.getConfiguration("knotisPreview");
  const current = config.get<boolean>(AUTO_OPEN_SETTING, true);
  const next = !current;
  await config.update(AUTO_OPEN_SETTING, next, vscode.ConfigurationTarget.Global);
  if (!next) {
    closePreviewPanel();
  }
  void vscode.window.showInformationMessage(
    `Knotis: auto open ${next ? "enabled" : "disabled"}.`,
  );
}

function applyKnotisEditorSettings(editor: vscode.TextEditor): void {
  const tabSize = getConfig(editor.document).get<number>("editorSettings.tabSize", 4);
  if (tabSize > 0) {
    editor.options = { tabSize, insertSpaces: true };
  }
}

function handleActiveEditorChange(editor: vscode.TextEditor | undefined, extensionUri: vscode.Uri): void {
  // Apply tab settings and language mode to any markdown file, regardless of
  // whether it's under a Knotis docs/ folder.
  if (editor && isKnotisMarkdownLanguage(editor.document.languageId)) {
    applyKnotisEditorSettings(editor);
  }
  if (editor && editor.document.uri.fsPath.toLowerCase().endsWith(".md") && editor.document.languageId !== "markdown") {
    void vscode.languages.setTextDocumentLanguage(editor.document, "markdown");
  }

  if (!isAutoOpenEnabled(editor?.document)) {
    handlePreviewWhenAutoOpenOff(editor, extensionUri);
    return;
  }

  if (!editor) {
    return;
  }

  if (!resolvePreviewTarget(editor.document)) {
    return;
  }

  void openPreviewForDocument(editor.document, extensionUri, { quiet: true });
}

/**
 * Applies a per-line transform to the whole-line range covered by the active
 * selection (or the cursor's own line when nothing is selected).
 */
async function applyListTransform(
  transform: (lines: string[]) => string[],
  label: string,
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Knotis: open a Markdown file first.");
    return;
  }
  if (!isKnotisMarkdownLanguage(editor.document.languageId)) {
    void vscode.window.showInformationMessage(`Knotis: ${label} only applies to Markdown-like files.`);
    return;
  }

  const selection = editor.selection;
  const document = editor.document;
  const startLine = selection.start.line;
  const endLine = selection.end.character === 0 && selection.end.line > startLine
    ? selection.end.line - 1
    : selection.end.line;
  const hasSelection = !selection.isEmpty;

  // Anchor at column 0 of each selected line so the edit covers whole lines.
  const range = new vscode.Range(startLine, 0, endLine, document.lineAt(endLine).text.length);
  const originalLines = document.getText(range).split(/\r?\n/);
  const transformedLines = transform(originalLines);

  const success = await editor.edit((builder) => builder.replace(range, transformedLines.join("\n")));
  if (!success) {
    return;
  }
  // Restore a reasonable selection covering the transformed region.
  const newEndLine = Math.min(startLine + transformedLines.length - 1, document.lineCount - 1);
  if (hasSelection) {
    editor.selection = new vscode.Selection(startLine, 0, newEndLine, document.lineAt(newEndLine).text.length);
  } else {
    const cursorLine = document.lineAt(startLine).text.length;
    editor.selection = new vscode.Selection(startLine, cursorLine, startLine, cursorLine);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  migrateLegacySettings();
  const previewPanel = PreviewPanel.getInstance();
  previewPanel.configure(context.extensionUri);
  previewPanel.setOnDispose(() => {
    previewSessionActive = false;
    manualPreviewSession = false;
    clearLiveUpdateTimers();
    resetPreviewTracking();
  });
  if (!isAutoOpenEnabled()) {
    closePreviewPanel();
  }
  const siteConfigWatcher = vscode.workspace.createFileSystemWatcher("**/zensical.toml");
  context.subscriptions.push(
    siteConfigWatcher,
    siteConfigWatcher.onDidCreate(() => clearSiteConfigCache()),
    siteConfigWatcher.onDidChange(() => clearSiteConfigCache()),
    siteConfigWatcher.onDidDelete(() => clearSiteConfigCache()),
  );
  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer("knotisPreview", {
      async deserializeWebviewPanel(webviewPanel) {
        if (!isAutoOpenEnabled()) {
          logPreview("Disposing restored Knotis panel (autoOpen is off)");
          webviewPanel.dispose();
          await closeAllKnotisPreviewTabs();
          return;
        }
        previewPanel.adopt(webviewPanel);
        previewSessionActive = true;
        manualPreviewSession = false;
        handleActiveEditorChange(vscode.window.activeTextEditor, context.extensionUri);
      },
    }),
  );
  registerAutoBullets(context);
  registerKnotisMediaPasteProvider(context);
  context.subscriptions.push(knotisOutput());
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("knotisPreview.pythonPath")) {
        disposeRenderWorkers();
      }
      if (!event.affectsConfiguration(AUTO_OPEN_CONFIG_KEY)) {
        return;
      }
      if (!isAutoOpenEnabled()) {
        closePreviewPanel();
      }
    }),
    vscode.commands.registerCommand("knotis-preview.open", () => {
      void openPreviewForActiveEditor(context.extensionUri);
    }),
    vscode.commands.registerCommand("knotis-preview.openHome", () => {
      void openHomePreview(context.extensionUri);
    }),
    vscode.commands.registerCommand("knotis-preview.toggleFollowEditor", () => {
      void toggleAutoOpen();
    }),
    vscode.commands.registerCommand("knotis-preview.refresh", () => {
      void refreshPreview(context.extensionUri);
    }),
    vscode.commands.registerCommand("knotis-preview.scrollFigureHalfway", () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !previewSessionActive || !PreviewPanel.getInstance().hasPanel()) {
        void vscode.window.showInformationMessage("Open the Knotis preview beside the Markdown editor first.");
        return;
      }
      clearTimeout(previewRevealTimer);
      syncEditorToPreview(editor, { useCursorLine: false, smooth: true, figureCommand: true });
    }),
    vscode.commands.registerCommand("knotis-preview.checkSetup", () => {
      void checkSetup();
    }),
    vscode.commands.registerCommand("knotis-preview.toBulletList", () => {
      void applyListTransform(toggleBulletList, "Bullet list");
    }),
    vscode.commands.registerCommand("knotis-preview.toNumberedList", () => {
      void applyListTransform(toggleNumberedList, "Numbered list");
    }),
    vscode.commands.registerCommand("knotis-preview.toggleBold", () => {
      void toggleBold();
    }),
    vscode.commands.registerCommand("knotis-preview.toggleItalic", () => {
      void toggleItalic();
    }),
    vscode.commands.registerCommand("knotis-preview.toggleWikilink", () => {
      void toggleWikilink();
    }),
    vscode.commands.registerCommand("knotis-preview.toggleHighlight", () => {
      void toggleHighlight();
    }),
    ...[1, 2, 3, 4, 5, 6].map((level) =>
      vscode.commands.registerCommand(`knotis-preview.heading${level}`, () => {
        void setHeadingLevel(level);
      }),
    ),
    vscode.commands.registerCommand("knotis-preview.insertFrontmatter", () => {
      void insertFrontmatter();
    }),
    vscode.commands.registerCommand("knotis-preview.pasteImage", () => {
      void pasteImageFromClipboard();
    }),
    vscode.commands.registerCommand("knotis-preview.smartPaste", () => {
      void smartPaste();
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      handleActiveEditorChange(editor, context.extensionUri);
    }),
    vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
      scheduleEditorToPreviewSync(event.textEditor, "visible");
    }),
    vscode.window.onDidChangeTextEditorSelection((event) => {
      scheduleEditorToPreviewSync(event.textEditor, "selection");
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (!previewSessionActive) {
        return;
      }
      scheduleLiveUpdate(event.document, context.extensionUri);
    }),
    // Site-config discovery results are memoized (siteConfigCache); clear the
    // cache on any event that can change which zensical.toml a file maps to.
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      clearSiteConfigCache();
    }),
    vscode.workspace.onDidRenameFiles(() => {
      clearSiteConfigCache();
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      clearPreviewTargetsForUri(document.uri.toString());
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      if (document !== vscode.window.activeTextEditor?.document) {
        return;
      }
      if (shouldAutoOpen(document)) {
        void openPreviewForDocument(document, context.extensionUri, { quiet: true });
      }
    }),
  );

  handleActiveEditorChange(vscode.window.activeTextEditor, context.extensionUri);
}

export function deactivate(): void {
  clearLiveUpdateTimers();
  disposeRenderWorkers();
  PreviewPanel.getInstance().dispose();
}
