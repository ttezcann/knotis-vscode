(function (global) {
  "use strict";

  const DEFAULT_TOP_RATIO = 0.372;
  const SCROLL_MAP_BLOCK_TAGS = new Set([
    "P",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "OL",
    "UL",
    "LI",
    "PRE",
    "BLOCKQUOTE",
    "HR",
    "TABLE",
    "TR",
    "FIGURE",
    "DETAILS",
    "DIV",
    "A",
  ]);

  function createPreviewScroll(options) {
    const anchorY = options?.anchorY ?? 0;
    const smoothMs = options?.smoothMs ?? 120;
    const rootSelector = options?.rootSelector ?? ".md-content__inner";

    let suppressUntil = 0;
    let lastProgrammaticTop = null;
    let animationFrame = null;
    let lastFrameAt = 0;
    let velocity = 0;
    let cachedAnchors = null;
    let cachedScrollMap = null;
    let scrollMapInvalidationTimer = null;

    function scrollRoot() {
      return document.scrollingElement || document.documentElement || document.body;
    }

    function currentScrollY() {
      return scrollRoot().scrollTop || global.scrollY || 0;
    }

    function viewportOffsetY(topRatio) {
      const ratio = Number.isFinite(topRatio) ? topRatio : DEFAULT_TOP_RATIO;
      return Math.max(anchorY, global.innerHeight * ratio);
    }

    function setScrollY(value) {
      global.scrollTo({ top: value, behavior: "instant" });
    }

    function elementTop(element) {
      return element.getBoundingClientRect().top + currentScrollY();
    }

    function elementBottom(element) {
      return element.getBoundingClientRect().bottom + currentScrollY();
    }

    function contentEndY(root) {
      return root ? elementBottom(root) : document.body.scrollHeight;
    }

    function debugEnabled() {
      return document.body?.getAttribute("data-knotis-scroll-debug") === "true";
    }

    function debugLog(message, details) {
      if (!debugEnabled()) {
        return;
      }
      if (details === undefined) {
        console.info(`[Knotis Preview scroll] ${message}`);
        return;
      }
      console.info(`[Knotis Preview scroll] ${message}`, details);
    }

    function readHeadingMap() {
      const node = document.getElementById("knotis-heading-map");
      if (!node) {
        return [];
      }
      try {
        const parsed = JSON.parse(node.textContent || "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch (_error) {
        return [];
      }
    }

    function readSourceLineCount() {
      const node = document.getElementById("knotis-source-line-count");
      if (!node) {
        return 0;
      }
      try {
        const parsed = JSON.parse(node.textContent || "0");
        return Number.isFinite(parsed) ? parsed : 0;
      } catch (_error) {
        return 0;
      }
    }

    function readSourceLines() {
      const node = document.getElementById("knotis-source-lines");
      if (!node) {
        return [];
      }
      try {
        const parsed = JSON.parse(node.textContent || "[]");
        return Array.isArray(parsed) ? parsed : [];
      } catch (_error) {
        return [];
      }
    }

    function mediaStem(value) {
      const clean = String(value || "")
        .trim()
        .replace(/^<|>$/g, "")
        .split(/[?#]/, 1)[0];
      const name = clean.split("/").pop() || clean;
      return name.replace(/\.[^.]+$/, "");
    }

    function normalizeText(text) {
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

    function sourceEntries() {
      return readSourceLines()
        .map((text, line) => ({ line, text: normalizeText(text) }))
        .filter((entry) => entry.text && !/^slide /.test(entry.text));
    }

    function directElementText(element) {
      const clone = element.cloneNode(true);
      if (clone instanceof Element) {
        clone.querySelectorAll("ul, ol, table, pre, details, .admonition, .highlight, .mermaid, .headerlink, button, [role='menu'], [role='menuitem'], .knotis-gif-player__controls, .knotis-media__controls").forEach((node) => {
          node.remove();
        });
      }
      const text = normalizeText(clone.textContent || "");
      if (text) {
        return text;
      }
      const media = element.querySelector("img, video");
      if (!media) {
        return "";
      }
      return normalizeText(
        media.getAttribute("alt") || mediaStem(media.getAttribute("src") || ""),
      );
    }

    function matchScore(rendered, source) {
      if (!rendered || !source) {
        return 0;
      }
      // Containment only counts when the two texts are of similar length: a rendered
      // fragment such as "example" (its table or wikilink chips stripped) is contained
      // in many later source lines and used to pin them all to the wrong place.
      const shorter = Math.min(rendered.length, source.length);
      const longer = Math.max(rendered.length, source.length);
      if ((rendered.includes(source) || source.includes(rendered)) && shorter / longer >= 0.6) {
        return shorter + 20;
      }
      const renderedTerms = new Set(rendered.split(" ").filter((term) => term.length > 2));
      const sourceTerms = source.split(" ").filter((term) => term.length > 2);
      if (!renderedTerms.size || !sourceTerms.length) {
        return 0;
      }
      const matches = sourceTerms.filter((term) => renderedTerms.has(term)).length;
      const ratio = matches / sourceTerms.length;
      const renderedRatio = matches / renderedTerms.size;
      return ratio >= 0.75 && renderedRatio >= 0.25 ? matches : 0;
    }

    function buildTextMatchedAnchors(root) {
      const entries = sourceEntries();
      if (!entries.length) {
        return [];
      }

      const selector = "h1,h2,h3,h4,h5,h6,li,p,figure,blockquote,details,.admonition";
      const anchors = [];
      let cursor = 0;
      let lastLine = -1;

      // An element can only stand for a source line of its own heading section, so a
      // loose text match can never pin lines from a section further down the page.
      const sections = buildHeadingAnchors().filter((anchor) => Number.isFinite(anchor.top));
      function sectionLineRange(top) {
        let start = 0;
        let end = Number.POSITIVE_INFINITY;
        for (const section of sections) {
          if (section.top <= top + 1) {
            start = section.line;
            end = Number.POSITIVE_INFINITY;
          } else {
            end = section.line;
            break;
          }
        }
        return { start, end };
      }

      for (const element of root.querySelectorAll(selector)) {
        if (!(element instanceof Element)) {
          continue;
        }
        if (element.tagName === "P" && element.closest("li")) {
          continue;
        }
        const rendered = directElementText(element);
        if (!rendered) {
          continue;
        }

        let best = null;
        const range = sectionLineRange(elementTop(element));
        const maxLookahead = Math.min(entries.length, cursor + 36);
        for (let index = cursor; index < maxLookahead; index += 1) {
          const entry = entries[index];
          if (entry.line <= lastLine) {
            continue;
          }
          if (entry.line < range.start || entry.line >= range.end) {
            continue;
          }
          const score = matchScore(rendered, entry.text);
          if (score > 0 && (!best || score > best.score)) {
            best = { index, entry, score };
            if (score >= entry.text.length + 20) {
              break;
            }
          }
        }
        if (!best) {
          continue;
        }

        const top = elementTop(element);
        anchors.push({
          line: best.entry.line,
          endLine: best.entry.line,
          top,
          bottom: Math.max(top + 1, elementBottom(element)),
          type: "text-match",
          element,
        });
        lastLine = best.entry.line;
        cursor = best.index + 1;
      }

      return anchors;
    }

    function readSourceSpanWidth(element) {
      const start = Number.parseInt(element.getAttribute("data-source-start") || "", 10);
      const end = Number.parseInt(element.getAttribute("data-source-end") || "", 10);
      if (!Number.isFinite(start) || !Number.isFinite(end)) {
        return 0;
      }
      return Math.max(0, end - start);
    }

    function buildDataLineAnchors(root) {
      const byLine = new Map();
      for (const element of root.querySelectorAll("[data-line]")) {
        const line = Number.parseInt(element.getAttribute("data-line") || "", 10);
        if (!Number.isFinite(line)) {
          continue;
        }
        /* Code fences are stamped with whole-block source spans; they make bad scroll anchors. */
        if (readSourceSpanWidth(element) > 15) {
          continue;
        }
        const top = elementTop(element);
        const bottom = elementBottom(element);
        const existing = byLine.get(line);
        if (existing === undefined || top < existing.top) {
          byLine.set(line, {
            line,
            endLine: line,
            top,
            bottom: Math.max(top + 1, bottom),
            type: "data-line",
            element,
          });
        }
      }
      return Array.from(byLine.values()).sort((left, right) => left.line - right.line);
    }

    function buildSourceSpanAnchors(root) {
      const byLine = new Map();
      for (const element of root.querySelectorAll("[data-source-start]")) {
        const line = Number.parseInt(element.getAttribute("data-source-start") || "", 10);
        const endLine = Number.parseInt(element.getAttribute("data-source-end") || "", 10);
        if (!Number.isFinite(line)) {
          continue;
        }
        const top = elementTop(element);
        const bottom = elementBottom(element);
        const existing = byLine.get(line);
        if (existing === undefined || top < existing.top) {
          byLine.set(line, {
            line,
            endLine: Number.isFinite(endLine) ? Math.max(line, endLine) : line,
            top,
            bottom: Math.max(top + 1, bottom),
            type: "source-span",
            element,
          });
        }
      }
      return Array.from(byLine.values()).sort((left, right) => left.line - right.line || left.top - right.top);
    }

    function buildHeadingAnchors() {
      const headingMap = readHeadingMap();
      const anchors = [];
      for (let index = 0; index < headingMap.length; index += 1) {
        const entry = headingMap[index];
        const element = document.getElementById(entry.id);
        if (!element) {
          continue;
        }
        const nextLine = index + 1 < headingMap.length ? headingMap[index + 1].line : Number.POSITIVE_INFINITY;
        const endLine = Number.isFinite(nextLine) ? Math.max(entry.line, nextLine - 1) : entry.line;
        const target = element.closest(".heading-flow") || element;
        const top = elementTop(target);
        anchors.push({
          line: entry.line,
          endLine,
          top,
          bottom: Math.max(top + 1, elementBottom(target)),
          type: "heading",
          element,
        });
      }
      anchors.sort((left, right) => left.line - right.line);
      // The .heading-flow wrapper holds the whole section, subsections included, so its
      // bottom is far below this heading's own lines; a line just before a subheading
      // then mapped to the end of the parent section. End each span at the next heading.
      for (let index = 0; index + 1 < anchors.length; index += 1) {
        const nextTop = anchors[index + 1].top;
        if (nextTop > anchors[index].top && anchors[index].bottom > nextTop) {
          anchors[index].bottom = nextTop;
        }
      }
      return anchors;
    }

    function trustSourceSpanAnchors() {
      return document.body?.getAttribute("data-knotis-trust-source-spans") === "true";
    }

    function trustDataLineAnchors() {
      return document.body?.getAttribute("data-knotis-trust-data-line") === "true";
    }

    function buildAnchorMap() {
      const root = document.querySelector(rootSelector);
      if (!root) {
        return [];
      }

      const headingAnchors = buildHeadingAnchors();
      const sourceSpanAnchors = buildSourceSpanAnchors(root);
      const dataLineAnchors = buildDataLineAnchors(root);
      if (trustSourceSpanAnchors() && sourceSpanAnchors.length > 0) {
        debugLog("using source-span anchors", { count: sourceSpanAnchors.length });
        return sourceSpanAnchors;
      }
      if (trustDataLineAnchors() && dataLineAnchors.length > 0) {
        debugLog("using data-line anchors", { count: dataLineAnchors.length });
        return dataLineAnchors;
      }
      if (headingAnchors.length >= 3) {
        debugLog("using heading anchors", { count: headingAnchors.length });
        return headingAnchors;
      }
      const textAnchors = buildTextMatchedAnchors(root);
      if (textAnchors.length > Math.max(headingAnchors.length, 4)) {
        debugLog("using text-matched anchors", { count: textAnchors.length });
        return textAnchors;
      }
      if (headingAnchors.length > 0) {
        debugLog("using heading anchors", { count: headingAnchors.length });
        return headingAnchors;
      }
      debugLog("using proportional fallback");
      return [];
    }

    function getAnchors(force) {
      if (force || !cachedAnchors) {
        cachedAnchors = buildAnchorMap();
        // Bound the introduction in both directions without counting it as a
        // heading when choosing the map. Otherwise the first heading wins
        // even when a bullet above it has an exact text match.
        const first = cachedAnchors[0];
        if (first?.type === "heading" && first.line > 0) {
          cachedAnchors.unshift({ line: 0, endLine: 0, top: 0, bottom: 0, type: "start" });
        }
      }
      return cachedAnchors;
    }

    function invalidateAnchorMap() {
      cachedAnchors = null;
      cachedScrollMap = null;
    }

    function scheduleScrollMapInvalidation(delayMs = 2000) {
      if (scrollMapInvalidationTimer) {
        global.clearTimeout(scrollMapInvalidationTimer);
      }
      scrollMapInvalidationTimer = global.setTimeout(() => {
        scrollMapInvalidationTimer = null;
        invalidateAnchorMap();
        debugLog("delayed scroll-map invalidation");
      }, delayMs);
    }

    function stampPriority(element) {
      if (!(element instanceof Element)) {
        return 0;
      }
      const tag = element.tagName;
      if (/^H[1-6]$/.test(tag)) {
        return 5;
      }
      if (element.id) {
        return 4;
      }
      if (tag === "TABLE" || element.classList.contains("highlight")) {
        return 3;
      }
      if (tag === "DETAILS" && element.classList.contains("admonition")) {
        return 2;
      }
      return 1;
    }

    function recordScrollPoint(byLine, line, top, priority) {
      const existing = byLine.get(line);
      if (!existing) {
        byLine.set(line, { top, priority });
        return;
      }
      if (priority > existing.priority) {
        byLine.set(line, { top, priority });
        return;
      }
      if (priority === existing.priority && top < existing.top) {
        byLine.set(line, { top, priority });
      }
    }

    /**
     * Dense per-line Y map (ported from crossnote preview.ts buildScrollMap).
     * Uses every stamped block element, then linearly interpolates gaps.
     */
    function buildDenseScrollMap() {
      const totalLineCount = readSourceLineCount();
      const root = document.querySelector(rootSelector);
      if (!root || totalLineCount < 1) {
        return null;
      }

      const byLine = new Map();
      recordScrollPoint(byLine, 0, 0, 9);

      // A heading's text can sit below its section wrapper. Interpolate to
      // the same position used for the exact heading to avoid a backward step.
      for (const anchor of getAnchors(false)) {
        if (anchor.type === "heading") {
          recordScrollPoint(byLine, anchor.line, anchor.top, 9);
        }
      }

      for (const anchor of buildTextMatchedAnchors(root)) {
        recordScrollPoint(byLine, anchor.line, Math.round(anchor.top), 8);
      }

      for (const element of root.querySelectorAll("[data-source-start], [data-line]")) {
        if (!(element instanceof Element)) {
          continue;
        }
        if (!SCROLL_MAP_BLOCK_TAGS.has(element.tagName)) {
          continue;
        }
        const line = Number.parseInt(
          element.getAttribute("data-source-start") || element.getAttribute("data-line") || "",
          10,
        );
        if (!Number.isFinite(line)) {
          continue;
        }

        const top = Math.round(elementTop(element));
        if (top <= 0 && line > 0) {
          continue;
        }

        recordScrollPoint(byLine, line, top, stampPriority(element));
      }

      const sortedLines = Array.from(byLine.keys()).sort((left, right) => left - right);
      const monotonicLines = [];
      let lastTop = -1;
      for (const line of sortedLines) {
        const top = byLine.get(line).top;
        if (top < lastTop) {
          debugLog("drop backwards scroll stamp", { line, top, lastTop });
          continue;
        }
        lastTop = top;
        monotonicLines.push(line);
      }
      if (monotonicLines.length < 3) {
        return null;
      }

      const map = new Array(totalLineCount).fill(-1);
      for (const line of monotonicLines) {
        if (line < totalLineCount) {
          map[line] = byLine.get(line).top;
        }
      }

      const endY = Math.round(contentEndY(root));
      const lineBoundaries = [...monotonicLines, totalLineCount];

      for (let index = 0; index < lineBoundaries.length - 1; index += 1) {
        const startLine = lineBoundaries[index];
        const endLine = lineBoundaries[index + 1];
        const startY = startLine < totalLineCount ? map[startLine] : 0;
        const endYLine = endLine < totalLineCount ? map[endLine] : endY;
        const span = endLine - startLine;
        if (span <= 0) {
          continue;
        }
        for (let line = startLine + 1; line < endLine && line < totalLineCount; line += 1) {
          if (map[line] !== -1) {
            continue;
          }
          map[line] = Math.round(
            (endYLine * (line - startLine) + startY * (endLine - line)) / span,
          );
        }
      }

      map.push(endY);
      return map;
    }

    function getScrollMap(force) {
      if (force) {
        cachedScrollMap = null;
      }
      if (!cachedScrollMap) {
        cachedScrollMap = buildDenseScrollMap();
        if (cachedScrollMap) {
          debugLog("using dense scroll map", { lines: cachedScrollMap.length - 1 });
        }
      }
      return cachedScrollMap;
    }

    function scrollMapMonotonicAt(line, scrollMap) {
      if (!scrollMap || line < 0) {
        return false;
      }
      const maxIndex = scrollMap.length - 2;
      if (maxIndex < 0) {
        return false;
      }
      const start = Math.max(0, Math.floor(line));
      const end = Math.min(maxIndex, Math.ceil(line));
      return scrollMap[end] >= scrollMap[start];
    }

    function linePixelYFromScrollMap(line, scrollMap) {
      if (!scrollMap || line < 0) {
        return null;
      }
      const maxIndex = scrollMap.length - 2;
      if (maxIndex < 0) {
        return null;
      }
      const clamped = Math.min(line, maxIndex);
      const start = Math.floor(clamped);
      const end = Math.min(maxIndex, Math.ceil(clamped));
      if (start === end) {
        return scrollMap[start];
      }
      const ratio = clamped - start;
      return scrollMap[start] + (scrollMap[end] - scrollMap[start]) * ratio;
    }

    function lineAtPixelYFromScrollMap(pixelY, scrollMap) {
      if (!scrollMap || scrollMap.length < 2) {
        return null;
      }
      const totalLines = scrollMap.length - 1;
      if (pixelY <= scrollMap[0]) {
        return 0;
      }
      const endY = scrollMap[totalLines];
      if (pixelY >= endY) {
        return totalLines;
      }

      let low = 0;
      let high = totalLines;
      while (low + 1 < high) {
        const mid = Math.floor((low + high) / 2);
        if (scrollMap[mid] <= pixelY) {
          low = mid;
        } else {
          high = mid;
        }
      }

      const span = scrollMap[high] - scrollMap[low];
      if (span <= 0) {
        return low;
      }
      // Dense anchors are rounded to CSS pixels. Flooring a value like 34.999
      // would reveal the previous image when its following text is already at top.
      if (scrollMap[high] - pixelY <= 0.5) {
        return high;
      }
      const ratio = (pixelY - scrollMap[low]) / span;
      return low + (high - low) * ratio;
    }

    function preferHeadingScrollMap() {
      if (trustDataLineAnchors() || trustSourceSpanAnchors()) {
        return false;
      }
      return readHeadingMap().length >= 3;
    }

    function linePixelYFromAnchors(line, anchors, endY) {
      if (!anchors.length) {
        const sourceLineCount = readSourceLineCount();
        if (sourceLineCount > 1) {
          const maxScroll = Math.max(0, endY - global.innerHeight);
          return maxScroll * Math.min(1, Math.max(0, line / (sourceLineCount - 1)));
        }
        return 0;
      }
      if (line <= anchors[0].line) {
        return anchors[0].top;
      }

      let index = 0;
      while (index + 1 < anchors.length && anchors[index + 1].line <= line) {
        index += 1;
      }

      const start = anchors[index];
      const spanEnd = Math.max(start.line, start.endLine ?? start.line);
      if (line <= spanEnd && spanEnd > start.line) {
        const ratio = (line - start.line) / Math.max(1, spanEnd - start.line);
        return start.top + (start.bottom - start.top) * ratio;
      }

      const end = anchors[index + 1] || { line: spanEnd + 1, top: endY };
      const span = Math.max(1, end.line - spanEnd);
      const ratio = (line - spanEnd) / span;
      return start.bottom + (end.top - start.bottom) * ratio;
    }

    function headingGapForLine(line, anchors) {
      if (!anchors.length) {
        return null;
      }
      let index = 0;
      while (index + 1 < anchors.length && anchors[index + 1].line <= line) {
        index += 1;
      }
      const start = anchors[index];
      const end = anchors[index + 1];
      return { start, end };
    }

    function linePixelYForLine(line, anchors, endY, forceRemeasure) {
      const remeasure = Boolean(forceRemeasure);
      const resolvedAnchors = anchors.length ? anchors : getAnchors(remeasure);

      if (preferHeadingScrollMap() && resolvedAnchors.length >= 3) {
        const exactHeading = resolvedAnchors.find((anchor) => anchor.line === line);
        if (exactHeading) {
          return exactHeading.top;
        }

        const gap = headingGapForLine(line, resolvedAnchors);
        const scrollMap = getScrollMap(remeasure);
        const mapped = linePixelYFromScrollMap(line, scrollMap);
        if (
          mapped !== null &&
          scrollMapMonotonicAt(line, scrollMap) &&
          gap &&
          mapped >= gap.start.top &&
          mapped <= (gap.end ? gap.end.top : endY)
        ) {
          return mapped;
        }

        return linePixelYFromAnchors(line, resolvedAnchors, endY);
      }

      const scrollMap = getScrollMap(remeasure);
      const mapped = linePixelYFromScrollMap(line, scrollMap);
      if (mapped !== null && scrollMapMonotonicAt(line, scrollMap)) {
        return mapped;
      }

      return linePixelYFromAnchors(line, resolvedAnchors, endY);
    }

    function scrollYForLine(line, anchors, endY, topRatio, forceRemeasure) {
      const pixelY = linePixelYForLine(line, anchors, endY, forceRemeasure);
      return Math.max(0, pixelY - viewportOffsetY(topRatio));
    }

    function lineAtPixelYFromAnchors(pixelY, anchors, endY) {
      if (!anchors.length) {
        const sourceLineCount = readSourceLineCount();
        if (sourceLineCount <= 1) {
          return 0;
        }
        const maxScroll = Math.max(1, endY - global.innerHeight);
        return Math.min(1, Math.max(0, pixelY / maxScroll)) * (sourceLineCount - 1);
      }

      if (pixelY <= anchors[0].top) {
        return anchors[0].line;
      }

      let index = 0;
      while (index + 1 < anchors.length && anchors[index + 1].top <= pixelY) {
        index += 1;
      }

      const start = anchors[index];
      const spanEnd = Math.max(start.line, start.endLine ?? start.line);
      if (pixelY <= start.bottom && spanEnd > start.line) {
        const ratio = (pixelY - start.top) / Math.max(1, start.bottom - start.top);
        return start.line + (spanEnd - start.line) * Math.min(1, Math.max(0, ratio));
      }

      const end = anchors[index + 1] || { line: spanEnd + 1, top: endY };
      const span = Math.max(1, end.top - start.bottom);
      const ratio = (pixelY - start.bottom) / span;
      return spanEnd + (end.line - spanEnd) * Math.min(1, Math.max(0, ratio));
    }

    function lineAtPixelY(pixelY, anchors, endY, forceRemeasure) {
      const remeasure = Boolean(forceRemeasure);
      const resolvedAnchors = anchors.length ? anchors : getAnchors(remeasure);

      if (preferHeadingScrollMap() && resolvedAnchors.length >= 3) {
        const scrollMap = getScrollMap(remeasure);
        const mapped = lineAtPixelYFromScrollMap(pixelY, scrollMap);
        if (mapped !== null && scrollMapMonotonicAt(mapped, scrollMap)) {
          const gap = headingGapForLine(mapped, resolvedAnchors);
          if (
            gap &&
            pixelY >= gap.start.top &&
            pixelY <= (gap.end ? gap.end.top : endY)
          ) {
            return mapped;
          }
        }
        return lineAtPixelYFromAnchors(pixelY, resolvedAnchors, endY);
      }

      const scrollMap = getScrollMap(remeasure);
      const mapped = lineAtPixelYFromScrollMap(pixelY, scrollMap);
      if (mapped !== null && scrollMapMonotonicAt(mapped, scrollMap)) {
        return mapped;
      }

      return lineAtPixelYFromAnchors(pixelY, resolvedAnchors, endY);
    }

    function programmaticSetScrollY(top) {
      const previous = currentScrollY();
      setScrollY(top);
      const landed = currentScrollY();
      if (landed !== previous) {
        lastProgrammaticTop = landed;
      }
    }

    function cancelAnimation() {
      if (animationFrame !== null) {
        global.cancelAnimationFrame(animationFrame);
        animationFrame = null;
      }
    }

    function isAnimating() {
      return animationFrame !== null;
    }

    function moveToScrollY(value, smooth, line) {
      const retargeting = isAnimating();
      cancelAnimation();
      const root = scrollRoot();
      const target = Math.max(0, Math.min(value, root.scrollHeight - root.clientHeight));
      const start = currentScrollY();
      const distance = target - start;
      const pixels = Math.abs(distance);
      // A single image can span several screens in a short window.
      if (!smooth || smoothMs <= 0 || pixels < 1 ||
          (pixels > global.innerHeight * 2 && Math.abs(line - visibleLineAtTop()) > 1.01) ||
          global.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        programmaticSetScrollY(target);
        return;
      }

      // Short text steps should settle quickly. Carry motion across successive
      // editor reports, even if they arrive just before every animation frame.
      const duration = Math.min(smoothMs, 60 + pixels / 5);
      const now = global.performance.now();
      const startedAt = retargeting ? Math.max(now - 32, lastFrameAt) : now;
      // Cubic Hermite interpolation ends at rest. A starting slope in [0,3]
      // keeps the path monotone and drops old momentum on a direction change.
      const slope = retargeting ? Math.min(3, Math.max(0, velocity * duration / distance)) : 0;
      lastFrameAt = startedAt;
      velocity = slope * distance / duration;
      function step(now) {
        const t = Math.max(0, Math.min(1, (now - startedAt) / duration));
        const eased = t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2;
        velocity = distance / duration * (1 - t) * (6 * t + slope * (1 - 3 * t));
        lastFrameAt = Math.max(startedAt, now);
        programmaticSetScrollY(t === 1 ? target : start + distance * eased);
        animationFrame = t < 1 ? global.requestAnimationFrame(step) : null;
      }
      animationFrame = global.requestAnimationFrame(step);
    }

    function pixelYForLineTopAligned(line, forceRemeasure) {
      const root = document.querySelector(rootSelector);
      const anchors = getAnchors(forceRemeasure);
      getScrollMap(forceRemeasure);
      return linePixelYForLine(line, anchors, contentEndY(root), forceRemeasure);
    }

    /** Editor -> preview: settle with the matching source line at the top. */
    function scrollToLine(line, scrollOptions) {
      if (!Number.isFinite(line)) {
        return false;
      }
      const forceRemeasure = Boolean(scrollOptions?.forceRemeasure);
      const anchors = getAnchors(forceRemeasure);
      if (!anchors.length && readSourceLineCount() <= 1) {
        return false;
      }
      if (line <= 0) {
        moveToScrollY(0, scrollOptions?.smooth, 0);
        return true;
      }
      const pixelY = pixelYForLineTopAligned(line, forceRemeasure);
      moveToScrollY(pixelY - anchorY, scrollOptions?.smooth, line);
      return true;
    }

    /**
     * Preview -> editor: the fractional source line currently at the TOP of the
     * preview viewport. Symmetric with scrollToLine's top alignment, so the two
     * panes always show the same document region.
     */
    function visibleLineAtTop() {
      const root = document.querySelector(rootSelector);
      const anchors = getAnchors(false);
      if (!anchors.length && readSourceLineCount() <= 1) {
        return null;
      }
      const scrollTop = currentScrollY();
      if (scrollTop <= 0) {
        return 0;
      }
      return lineAtPixelY(scrollTop + anchorY, anchors, contentEndY(root), false);
    }

    /** Back-compat aliases (topRatio is ignored; mapping is always top-aligned). */
    function visibleLineAtAnchor() {
      return visibleLineAtTop();
    }

    function visibleLineAtScrollMapCenter() {
      return visibleLineAtTop();
    }

    function lineForElement(element) {
      if (!(element instanceof Element)) {
        return null;
      }
      const anchor = element.closest("[data-source-start],[data-line]");
      if (!anchor) {
        return null;
      }
      const line = Number.parseInt(
        anchor.getAttribute("data-source-start") || anchor.getAttribute("data-line") || "",
        10,
      );
      return Number.isFinite(line) ? line : null;
    }

    function isSuppressed() {
      return Date.now() < suppressUntil;
    }

    function isProgrammaticScrollEvent() {
      // Frames can be coalesced into a single event. Compare where the preview
      // actually landed so the next real user scroll can take over immediately.
      const matches = currentScrollY() === lastProgrammaticTop;
      lastProgrammaticTop = null;
      return matches;
    }

    function markSuppressed(durationMs) {
      suppressUntil = Date.now() + durationMs;
    }

    return {
      buildAnchorMap,
      getAnchors,
      invalidateAnchorMap,
      scheduleScrollMapInvalidation,
      scrollToLine,
      visibleLineAtTop,
      visibleLineAtAnchor,
      visibleLineAtScrollMapCenter,
      scrollYForLine,
      linePixelYForLine,
      lineAtPixelY,
      lineForElement,
      isSuppressed,
      isProgrammaticScrollEvent,
      markSuppressed,
      cancelAnimation,
      isAnimating,
      currentScrollY,
    };
  }

  global.__knotisPreviewScroll = { createPreviewScroll };

  if (global.parent !== global && /^localhost$|^127\.0\.0\.1$/.test(global.location.hostname)) {
    const scroll = createPreviewScroll({ anchorY: 96, smoothMs: 0 });
    let suppressUntil = 0;

    global.addEventListener("message", (event) => {
      const data = event.data;
      if (!data || data.source !== "knotis-preview") {
        return;
      }
      if (data.type === "scrollToLine") {
        scroll.scrollToLine(Number.parseInt(data.line, 10), { smooth: false, forceRemeasure: true });
        suppressUntil = Date.now() + 400;
        return;
      }
      if (data.type === "scrollToHeading" && data.id) {
        const target = document.getElementById(data.id);
        if (!target) {
          return;
        }
        suppressUntil = Date.now() + 400;
        target.scrollIntoView({ block: "start", behavior: "auto" });
      }
    });

    let scrollTimer = null;
    global.addEventListener(
      "scroll",
      () => {
        if (scroll.isProgrammaticScrollEvent()) {
          return;
        }
        if (scroll.isAnimating()) {
          scroll.cancelAnimation();
        }
        if (Date.now() < suppressUntil || scroll.isSuppressed()) {
          return;
        }
        if (scrollTimer) {
          clearTimeout(scrollTimer);
        }
        scrollTimer = setTimeout(() => {
          const line = scroll.visibleLineAtAnchor();
          if (line === null) {
            return;
          }
          global.parent.postMessage(
            {
              source: "knotis-preview",
              type: "visibleLine",
              line,
            },
            "*",
          );
        }, 120);
      },
      { passive: true },
    );

    global.__knotisPreviewBridge = {
      scrollToLine: (line) => scroll.scrollToLine(line, { smooth: false, forceRemeasure: true }),
      visibleLineAtAnchor: () => scroll.visibleLineAtAnchor(),
      lineForElement: (element) => scroll.lineForElement(element),
      lineElements: () => scroll.getAnchors(true),
    };
  }
})(window);
