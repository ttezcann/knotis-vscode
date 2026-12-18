(function () {
  const vscode = window.__knotisVsCodeApi || (window.__knotisVsCodeApi = acquireVsCodeApi());
  const SCROLL_REPORT_INTERVAL_MS = 50;
  const INITIAL_LAYOUT_QUIET_MS = 120;

  const scroll = window.__knotisPreviewScroll.createPreviewScroll({
    anchorY: 0,
    smoothMs: 240,
  });

  let pendingScroll = null;
  let lastReportedLine = -1;
  let activeAnchorTopRatio = undefined;
  let contentReady = false;
  let scrollReportTimer = null;
  let lastScrollReportAt = 0;

  function readInitialScrollLine() {
    const raw = document.body.getAttribute("data-knotis-scroll-line");
    if (raw == null) {
      return null;
    }
    const line = Number(raw);
    return Number.isFinite(line) ? line : null;
  }

  function reportScrollApplied(line, ok, requestId) {
    const message = {
      source: "knotis-preview",
      type: "scrollApplied",
      line,
      ok,
    };
    if (Number.isFinite(requestId)) {
      message.requestId = requestId;
    }
    vscode.postMessage(message);
  }

  function applyScroll(line, smooth, forceRemeasure, topRatio, requestId) {
    if (line == null || !Number.isFinite(line)) {
      reportScrollApplied(line, false, requestId);
      return false;
    }
    if (Number.isFinite(topRatio)) {
      activeAnchorTopRatio = topRatio;
    }
    // A trailing preview report would otherwise send the intermediate position
    // back to the editor after it has taken over.
    if (scrollReportTimer !== null) {
      window.clearTimeout(scrollReportTimer);
      scrollReportTimer = null;
    }
    lastReportedLine = -1;
    const ok = scroll.scrollToLine(line, { smooth, forceRemeasure, topRatio });
    reportScrollApplied(line, ok, requestId);
    return ok;
  }

  // One short safety-net retry after content becomes ready. Late layout
  // shifts (images, mermaid, MathJax finishing after this) are handled by the
  // ResizeObserver below instead of a blind retry ladder, which used to yank
  // the preview back to the last target for 2.4s even after the user had
  // scrolled away.
  function scheduleScrollRetries() {
    window.setTimeout(() => {
      if (!pendingScroll || scroll.isAnimating()) {
        return;
      }
      scroll.invalidateAnchorMap();
      if (typeof scroll.scheduleScrollMapInvalidation === "function") {
        scroll.scheduleScrollMapInvalidation(2000);
      }
      applyScroll(
        pendingScroll.line,
        false,
        true,
        pendingScroll.topRatio,
      );
    }, 300);
  }

  function applyInitialScroll() {
    if (!pendingScroll) {
      const initialLine = readInitialScrollLine();
      if (initialLine != null) {
        pendingScroll = { line: initialLine };
      }
    }
    if (pendingScroll) {
      applyScroll(pendingScroll.line, false, true, pendingScroll.topRatio);
    }
  }

  function signalReady(updateId) {
    scroll.invalidateAnchorMap();
    if (typeof scroll.scheduleScrollMapInvalidation === "function") {
      scroll.scheduleScrollMapInvalidation(2000);
    }
    if (!pendingScroll) {
      const initialLine = readInitialScrollLine();
      if (initialLine != null) {
        pendingScroll = { line: initialLine };
      }
    }
    if (pendingScroll) {
      applyScroll(pendingScroll.line, false, true, pendingScroll.topRatio);
      scheduleScrollRetries();
    }
    contentReady = true;
    const message = {
      source: "knotis-preview",
      type: "contentReady",
      key: document.body.getAttribute("data-knotis-preview-key") || undefined,
    };
    if (Number.isFinite(updateId)) {
      message.updateId = updateId;
    }
    vscode.postMessage(message);
  }

  function debugEnabled() {
    return document.body.getAttribute("data-knotis-scroll-debug") === "true";
  }

  function readSourceMapHealth() {
    const node = document.getElementById("knotis-source-map-health");
    if (!node) {
      return null;
    }
    try {
      return JSON.parse(node.textContent || "null");
    } catch (_error) {
      return null;
    }
  }

  function waitForStableLayout() {
    const article = document.querySelector(".md-content__inner");
    if (!article) {
      window.setTimeout(waitForStableLayout, 40);
      return;
    }

    if (!pendingScroll) {
      const initialLine = readInitialScrollLine();
      if (initialLine != null) {
        pendingScroll = { line: initialLine };
      }
    }

    let debounceTimer = null;
    let quietTimer = null;
    let fallbackTimer = null;
    let settled = false;
    let sawHeadingFlow = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
      }
      if (quietTimer) {
        window.clearTimeout(quietTimer);
      }
      if (fallbackTimer) {
        window.clearTimeout(fallbackTimer);
      }
      observer.disconnect();
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => signalReady());
      });
    };
    const observer = new MutationObserver(() => {
      if (settled) {
        return;
      }
      if (article.querySelector(".heading-flow")) {
        sawHeadingFlow = true;
      }
      if (quietTimer) {
        window.clearTimeout(quietTimer);
        quietTimer = null;
      }
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(finish, sawHeadingFlow ? 260 : 420);
    });

    observer.observe(article, { childList: true, subtree: true, characterData: true });
    quietTimer = window.setTimeout(finish, INITIAL_LAYOUT_QUIET_MS);
    fallbackTimer = window.setTimeout(finish, 4000);
  }

  function updateSourceMetadata(nextDocument) {
    for (const id of [
      "knotis-heading-map",
      "knotis-source-blocks",
      "knotis-source-line-count",
      "knotis-source-lines",
      "knotis-source-map-health",
    ]) {
      const current = document.getElementById(id);
      const next = nextDocument.getElementById(id);
      if (current && next) {
        current.textContent = next.textContent;
      }
    }
  }

  function readJsonScript(id, fallback) {
    const node = document.getElementById(id);
    if (!node) {
      return fallback;
    }
    try {
      return JSON.parse(node.textContent || "");
    } catch (_error) {
      return fallback;
    }
  }

  function readNextJsonScript(nextDocument, id, fallback) {
    const node = nextDocument.getElementById(id);
    if (!node) {
      return fallback;
    }
    try {
      return JSON.parse(node.textContent || "");
    } catch (_error) {
      return fallback;
    }
  }

  function parseNextArticle(html) {
    if (typeof DOMParser !== "function") {
      return null;
    }
    const nextDocument = new DOMParser().parseFromString(html, "text/html");
    const nextRoot = nextDocument.querySelector(".md-content__inner");
    return nextRoot ? { nextDocument, nextRoot } : null;
  }

  function rerunRuntime(fileName) {
    const escapedName = fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filePattern = new RegExp(`(?:^|/)${escapedName}(?:[?#]|$)`);
    const source = Array.from(document.scripts).find((script) =>
      filePattern.test(script.src || "") &&
      !script.hasAttribute("data-knotis-refresh")
    );
    if (!source?.src) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = source.src;
      script.setAttribute("data-knotis-refresh", "true");
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeout);
        script.remove();
        resolve();
      };
      const timeout = window.setTimeout(finish, 1000);
      script.addEventListener("load", finish, { once: true });
      script.addEventListener("error", finish, { once: true });
      document.head.appendChild(script);
    });
  }

  function nextFrame() {
    return new Promise((resolve) => window.requestAnimationFrame(resolve));
  }

  function mediaStem(value) {
    const clean = String(value || "")
      .trim()
      .replace(/^<|>$/g, "")
      .split(/[?#]/, 1)[0];
    const name = clean.split("/").pop() || clean;
    return name.replace(/\.[^.]+$/, "");
  }

  function normalizeComparableText(text) {
    return String(text || "")
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
      .replace(/\[\[([^\]]+)\]\]/g, "$1")
      .replace(/!\[([^\]]*)\]\(([^)]+)\)(?:\{[^}]*\})?/g, (_match, alt, source) => alt || mediaStem(source))
      .replace(/\[([^\]]+)\]\([^)]+\)(?:\{[^}]*\})?/g, "$1")
      .replace(/<!--.*?-->/g, " ")
      .replace(/[`*_~=#>|:[\]().,;!?{}+\-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function directRenderedText(element) {
    const clone = element.cloneNode(true);
    clone.querySelectorAll?.("ul, ol, table, pre, details, .admonition, .highlight, .mermaid, .headerlink, button, [role='menu'], [role='menuitem'], .knotis-gif-player__controls, .knotis-media__controls").forEach((node) => {
      node.remove();
    });
    const text = normalizeComparableText(clone.textContent || "");
    if (text) {
      return text;
    }
    const media = element.querySelector?.("img, video");
    return media
      ? normalizeComparableText(
        media.getAttribute("alt") || mediaStem(media.getAttribute("src") || ""),
      )
      : "";
  }

  function changedLineIndex(currentLines, nextLines) {
    if (!Array.isArray(currentLines) || !Array.isArray(nextLines)) {
      return null;
    }
    if (currentLines.length !== nextLines.length) {
      return null;
    }
    let changed = null;
    for (let index = 0; index < currentLines.length; index += 1) {
      if (currentLines[index] === nextLines[index]) {
        continue;
      }
      if (changed !== null) {
        return null;
      }
      changed = index;
    }
    return changed;
  }

  function listMarkerShape(line) {
    const match = String(line || "").match(/^(\s*(?:[-+*]|\d+[.)])\s+)/);
    return match ? match[1] : "";
  }

  function lineIsInSourceBlock(line, blocks) {
    return Array.isArray(blocks) && blocks.some((block) =>
      Number.isFinite(block?.start) &&
      Number.isFinite(block?.end) &&
      line >= block.start &&
      line <= block.end
    );
  }

  function canPatchSingleLineText(line, currentLines, nextLines, currentBlocks, nextBlocks) {
    const currentLine = currentLines[line] || "";
    const nextLine = nextLines[line] || "";
    if (lineIsInSourceBlock(line, currentBlocks) || lineIsInSourceBlock(line, nextBlocks)) {
      return false;
    }
    if (!normalizeComparableText(currentLine) || !normalizeComparableText(nextLine)) {
      return false;
    }
    if (listMarkerShape(currentLine) !== listMarkerShape(nextLine)) {
      return false;
    }
    if (/^\s*(?:#{1,6}\s*)?$/.test(currentLine) || /^\s*(?:#{1,6}\s*)?$/.test(nextLine)) {
      return false;
    }
    if (/[|]/.test(currentLine) || /[|]/.test(nextLine)) {
      return false;
    }
    if (/\[\[|#\w|!\[/.test(currentLine) || /\[\[|#\w|!\[/.test(nextLine)) {
      return false;
    }
    return true;
  }

  function sourceLineOfElement(element) {
    const value =
      element.getAttribute?.("data-source-start") ||
      element.getAttribute?.("data-line") ||
      "";
    const line = Number.parseInt(value, 10);
    return Number.isFinite(line) ? line : null;
  }

  function isElementLike(element) {
    return element && typeof element.tagName === "string";
  }

  function renderedBlockCandidates(root) {
    return Array.from(root.querySelectorAll?.("h1,h2,h3,h4,h5,h6,li,p,figure,blockquote,details") || [])
      .filter(isElementLike);
  }

  function uniqueRenderedBlockForLine(root, line, sourceLine) {
    const normalized = normalizeComparableText(sourceLine);
    if (!normalized) {
      return null;
    }
    const lineMatches = renderedBlockCandidates(root).filter((element) => sourceLineOfElement(element) === line);
    if (lineMatches.length === 1) {
      return lineMatches[0];
    }
    const textMatches = renderedBlockCandidates(root).filter((element) => {
      const rendered = directRenderedText(element);
      return rendered && (rendered === normalized || rendered.includes(normalized) || normalized.includes(rendered));
    });
    return textMatches.length === 1 ? textMatches[0] : null;
  }

  function signalPatchedReady(updateId) {
    contentReady = true;
    const message = {
      source: "knotis-preview",
      type: "contentReady",
      key: document.body.getAttribute("data-knotis-preview-key") || undefined,
      preserveScroll: true,
    };
    if (Number.isFinite(updateId)) {
      message.updateId = updateId;
    }
    vscode.postMessage(message);
  }

  function tryPatchSingleLineText(currentRoot, nextRoot, nextDocument, updateId) {
    const currentLines = readJsonScript("knotis-source-lines", []);
    const nextLines = readNextJsonScript(nextDocument, "knotis-source-lines", []);
    const line = changedLineIndex(currentLines, nextLines);
    if (line === null) {
      return false;
    }
    const currentBlocks = readJsonScript("knotis-source-blocks", []);
    const nextBlocks = readNextJsonScript(nextDocument, "knotis-source-blocks", []);
    if (!canPatchSingleLineText(line, currentLines, nextLines, currentBlocks, nextBlocks)) {
      return false;
    }
    const currentBlock = uniqueRenderedBlockForLine(currentRoot, line, currentLines[line]);
    const nextBlock = uniqueRenderedBlockForLine(nextRoot, line, nextLines[line]);
    if (!currentBlock || !nextBlock || currentBlock.tagName !== nextBlock.tagName) {
      return false;
    }

    currentBlock.replaceWith(nextBlock);
    updateSourceMetadata(nextDocument);
    scroll.invalidateAnchorMap();
    signalPatchedReady(updateId);
    return true;
  }

  async function prepareStagedArticle(nextRoot) {
    await rerunRuntime("knotis-media.js");
    await rerunRuntime("knotis-wikilinks.js");
    if (
      nextRoot.querySelector(".mermaid") &&
      typeof window.KnotisMermaid?.ensureReady === "function"
    ) {
      try {
        await window.KnotisMermaid.ensureReady(nextRoot);
      } catch (_error) {
        // The preview can still show the rendered Markdown if Mermaid fails.
      }
    }
    if (
      nextRoot.querySelector(".arithmatex, math, script[type^='math/tex']") &&
      typeof window.MathJax?.typesetPromise === "function"
    ) {
      try {
        await window.MathJax.typesetPromise([nextRoot]);
      } catch (_error) {
        // MathJax reports malformed expressions without blocking the preview.
      }
    }
    await nextFrame();
    await nextFrame();
  }

  function stageArticle(currentRoot, nextRoot) {
    const rect = currentRoot.getBoundingClientRect();
    nextRoot.setAttribute("data-knotis-preview-stage", "true");
    nextRoot.style.position = "absolute";
    nextRoot.style.visibility = "hidden";
    nextRoot.style.pointerEvents = "none";
    nextRoot.style.width = `${rect.width}px`;
    currentRoot.parentNode.insertBefore(nextRoot, currentRoot);
  }

  function activateStagedArticle(currentRoot, nextRoot, nextDocument) {
    updateSourceMetadata(nextDocument);
    nextRoot.removeAttribute("data-knotis-preview-stage");
    nextRoot.style.position = "";
    nextRoot.style.visibility = "";
    nextRoot.style.pointerEvents = "";
    nextRoot.style.width = "";
    currentRoot.remove();
  }

  let queuedContentUpdate = null;
  let contentUpdateRunning = false;
  let latestContentUpdate = 0;

  function rejectUpdate(updateId) {
    const message = {
      source: "knotis-preview",
      type: "updateRejected",
    };
    if (Number.isFinite(updateId)) {
      message.updateId = updateId;
    }
    vscode.postMessage(message);
  }

  async function updateContent(data, updateId) {
    contentReady = false;
    if (Number.isFinite(data.line)) {
      pendingScroll = {
        line: data.line,
        topRatio: Number.isFinite(data.topRatio) ? data.topRatio : undefined,
      };
    }
    let nextRoot = null;
    try {
      const parsed = parseNextArticle(data.html || "");
      const currentRoot = document.querySelector(
        ".md-content__inner:not([data-knotis-preview-stage])",
      );
      if (!parsed || !currentRoot || !currentRoot.parentNode) {
        rejectUpdate(data.updateId);
        return;
      }

      nextRoot = document.importNode(parsed.nextRoot, true);
      if (tryPatchSingleLineText(currentRoot, nextRoot, parsed.nextDocument, data.updateId)) {
        return;
      }

      stageArticle(currentRoot, nextRoot);
      await prepareStagedArticle(nextRoot);
      if (updateId !== latestContentUpdate) {
        nextRoot.remove();
        return;
      }

      activateStagedArticle(currentRoot, nextRoot, parsed.nextDocument);
    } catch (_error) {
      nextRoot?.remove();
      rejectUpdate(data.updateId);
      return;
    }
    scroll.invalidateAnchorMap();
    applyInitialScroll();
    document.dispatchEvent(new Event("wikilink:pane-content-updated"));
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => signalReady(data.updateId));
    });
  }

  async function runQueuedContentUpdates() {
    if (contentUpdateRunning) {
      return;
    }
    contentUpdateRunning = true;
    try {
      while (queuedContentUpdate) {
        const update = queuedContentUpdate;
        queuedContentUpdate = null;
        await updateContent(update.data, update.id);
      }
    } finally {
      contentUpdateRunning = false;
    }
  }

  function queueContentUpdate(data) {
    latestContentUpdate += 1;
    queuedContentUpdate = { data, id: latestContentUpdate };
    void runQueuedContentUpdates();
  }

  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.source !== "knotis-preview-extension") {
      return;
    }
    if (data.type === "scrollToLine" && Number.isFinite(data.line)) {
      pendingScroll = {
        line: data.line,
        topRatio: Number.isFinite(data.topRatio) ? data.topRatio : undefined,
      };
      applyScroll(
        pendingScroll.line,
        data.smooth === true,
        false,
        pendingScroll.topRatio,
        data.requestId,
      );
      return;
    }
    if (data.type === "updateContent" && typeof data.html === "string") {
      queueContentUpdate(data);
    }
  });

  function reportVisibleLineFromPreview() {
    if (!contentReady || scroll.isSuppressed()) {
      return;
    }
    // VS Code built-in model: report the source line at the TOP of the preview
    // viewport so the editor can reveal it AtTop — symmetric top-aligned sync.
    const line = scroll.visibleLineAtTop();
    if (line === null) {
      return;
    }
    if (line === lastReportedLine) {
      return;
    }
    lastReportedLine = line;
    vscode.postMessage({
      source: "knotis-preview",
      type: "visibleLine",
      line,
    });
  }

  function scheduleVisibleLineReport() {
    const now = Date.now();
    const remaining = SCROLL_REPORT_INTERVAL_MS - (now - lastScrollReportAt);
    if (remaining <= 0) {
      lastScrollReportAt = now;
      reportVisibleLineFromPreview();
      return;
    }
    if (scrollReportTimer !== null) {
      return;
    }
    scrollReportTimer = window.setTimeout(() => {
      scrollReportTimer = null;
      lastScrollReportAt = Date.now();
      reportVisibleLineFromPreview();
    }, remaining);
  }

  function stopFollowingEditor() {
    scroll.cancelAnimation();
    pendingScroll = null;
    activeAnchorTopRatio = undefined;
  }

  for (const event of ["wheel", "touchmove"]) {
    window.addEventListener(event, () => {
      if (scroll.isAnimating()) stopFollowingEditor();
    }, { passive: true });
  }

  window.addEventListener(
    "scroll",
    () => {
      if (!contentReady) {
        return;
      }
      if (scroll.isProgrammaticScrollEvent()) {
        return;
      }
      if (scroll.isSuppressed()) {
        return;
      }
      // A genuine user scroll takes over: drop the last editor-driven target
      // so retries and resize re-anchoring stop pulling the preview back.
      stopFollowingEditor();
      scheduleVisibleLineReport();
    },
    { passive: true },
  );

  // Late-loading content (images without intrinsic size, mermaid, MathJax)
  // resizes the document after the line→pixel map is built, silently breaking
  // scroll sync. Watch the body's size and rebuild the map when it settles;
  // if an editor-driven scroll target is still active, re-anchor to it.
  if (typeof ResizeObserver === "function") {
    let resizeDebounceTimer = null;
    const bodyResizeObserver = new ResizeObserver(() => {
      if (resizeDebounceTimer) {
        window.clearTimeout(resizeDebounceTimer);
      }
      resizeDebounceTimer = window.setTimeout(() => {
        resizeDebounceTimer = null;
        scroll.invalidateAnchorMap();
        if (contentReady && pendingScroll) {
          applyScroll(pendingScroll.line, scroll.isAnimating(), true, pendingScroll.topRatio);
        }
      }, 100);
    });
    bodyResizeObserver.observe(document.body);
  }

  window.addEventListener(
    "resize",
    () => {
      scroll.invalidateAnchorMap();
      if (typeof scroll.scheduleScrollMapInvalidation === "function") {
        scroll.scheduleScrollMapInvalidation(200);
      }
    },
    { passive: true },
  );

  window.addEventListener("click", (event) => {
    if (!event.altKey) {
      return;
    }
    const line = scroll.lineForElement(event.target);
    if (line === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    vscode.postMessage({
      source: "knotis-preview",
      type: "revealLine",
      line,
    });
  }, true);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", waitForStableLayout);
  } else {
    waitForStableLayout();
  }

  // The script runs after the article and blocking runtime scripts. Restore the
  // embedded editor anchor now so the replacement document's first paint is in
  // the right place; signalReady() will correct it after late layout settles.
  applyInitialScroll();

  if (debugEnabled()) {
    vscode.postMessage({
      source: "knotis-preview",
      type: "debug",
      message: `source-map ${JSON.stringify(readSourceMapHealth())}`,
    });
  }
})();
