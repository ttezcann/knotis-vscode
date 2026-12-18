import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bridgeSource = fs.readFileSync(
  path.join(root, "media", "offline-bridge.js"),
  "utf8",
);

class FakeElement {
  constructor(tagName, textContent = "", children = []) {
    this.tagName = tagName;
    this.textContent = textContent;
    this.children = children;
    this.parentElement = null;
    this.parentNode = null;
    this.replacedWith = null;
    this.attributes = new Map();
    this.style = {};
    for (const child of children) {
      child.parentElement = this;
      child.parentNode = this;
    }
  }

  cloneNode() {
    return new FakeElement(
      this.tagName,
      this.textContent,
      this.children.map((child) => child.cloneNode(true)),
    );
  }

  closest() {
    return null;
  }

  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  getBoundingClientRect() {
    return { width: 640 };
  }

  hasAttribute(name) {
    return this.attributes.has(name);
  }

  insertBefore(node, reference) {
    const index = this.children.indexOf(reference);
    this.children.splice(index < 0 ? this.children.length : index, 0, node);
    node.parentElement = this;
    node.parentNode = this;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  querySelector() {
    return null;
  }

  querySelectorAll(selector) {
    const descendants = this.descendants();
    if (selector.startsWith("h1,")) {
      return descendants.filter((node) => /^(?:H[1-6]|LI|P|FIGURE|BLOCKQUOTE|DETAILS)$/.test(node.tagName));
    }
    if (selector.startsWith("ul, ol,")) {
      return descendants.filter((node) => node.tagName === "UL" || node.tagName === "OL");
    }
    return [];
  }

  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
      this.parentElement = null;
      this.parentNode = null;
    }
  }

  replaceWith(node) {
    this.replacedWith = node;
    if (!this.parentNode) {
      return;
    }
    const index = this.parentNode.children.indexOf(this);
    this.parentNode.children.splice(index, 1, node);
    node.parentElement = this.parentNode;
    node.parentNode = this.parentNode;
    this.parentElement = null;
    this.parentNode = null;
  }
}

async function runContentUpdateFixture(
  currentLines,
  nextLines,
  currentRoot,
  nextRoot,
  queuedUpdate = null,
) {
  const listeners = new Map();
  const messages = [];
  const metadataIds = [
    "knotis-heading-map",
    "knotis-source-blocks",
    "knotis-source-line-count",
    "knotis-source-lines",
    "knotis-source-map-health",
  ];
  const currentMetadata = new Map(metadataIds.map((id) => [id, { textContent: "[]" }]));
  const nextMetadata = new Map(metadataIds.map((id) => [id, { textContent: "[]" }]));
  currentMetadata.get("knotis-source-lines").textContent = JSON.stringify(currentLines);
  nextMetadata.get("knotis-source-lines").textContent = JSON.stringify(nextLines);

  const nextDocument = {
    getElementById(id) {
      return nextMetadata.get(id) || null;
    },
    querySelector(selector) {
      return selector === ".md-content__inner" ? nextRoot : null;
    },
  };
  const queuedMetadata = new Map(metadataIds.map((id) => [id, { textContent: "[]" }]));
  queuedMetadata.get("knotis-source-lines").textContent = JSON.stringify(
    queuedUpdate?.lines || [],
  );
  const queuedDocument = queuedUpdate ? {
    getElementById(id) {
      return queuedMetadata.get(id) || null;
    },
    querySelector(selector) {
      return selector === ".md-content__inner" ? queuedUpdate.root : null;
    },
  } : null;
  const host = new FakeElement("MAIN", "", [currentRoot]);
  const document = {
    body: {
      getAttribute(name) {
        return name === "data-knotis-preview-key" ? "fixture.md" : null;
      },
    },
    dispatchEvent() {},
    getElementById(id) {
      return currentMetadata.get(id) || null;
    },
    importNode(node) {
      return node;
    },
    querySelector(selector) {
      if (selector === ".md-content__inner") {
        return host.children.find((node) => node.tagName === "ARTICLE") || null;
      }
      if (selector === ".md-content__inner:not([data-knotis-preview-stage])") {
        return host.children.find((node) =>
          node.tagName === "ARTICLE" && !node.hasAttribute("data-knotis-preview-stage")
        ) || null;
      }
      return null;
    },
    readyState: "complete",
    scripts: [],
  };
  const window = {
    __knotisPreviewScroll: {
      createPreviewScroll() {
        return {
          invalidateAnchorMap() {},
          isSuppressed() { return false; },
          scheduleScrollMapInvalidation() {},
          scrollToLine() { return true; },
        };
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    clearTimeout() {},
    requestAnimationFrame(callback) {
      callback();
    },
    setTimeout() {
      return 1;
    },
  };

  class MutationObserver {
    disconnect() {}
    observe() {}
  }

  class DOMParser {
    parseFromString(html) {
      return html === "queued html" ? queuedDocument : nextDocument;
    }
  }

  vm.runInNewContext(bridgeSource, {
    acquireVsCodeApi() {
      return {
        postMessage(message) {
          messages.push(message);
        },
      };
    },
    console,
    document,
    DOMParser,
    Event,
    MutationObserver,
    window,
  });

  listeners.get("message")({
    data: {
      source: "knotis-preview-extension",
      type: "updateContent",
      html: "next html",
      updateId: 101,
    },
  });
  if (queuedUpdate) {
    listeners.get("message")({
      data: {
        source: "knotis-preview-extension",
        type: "updateContent",
        html: "queued html",
        updateId: 102,
      },
    });
  }
  await new Promise((resolve) => setImmediate(resolve));
  return { host, messages };
}

test("preview scroll reports start after the initial layout is briefly quiet", () => {
  const listeners = new Map();
  const messages = [];
  const timers = [];
  let suppressed = false;
  let scrollToLineCalls = 0;

  const scroll = {
    cancelAnimation() {},
    invalidateAnchorMap() {},
    isAnimating() {
      return false;
    },
    isProgrammaticScrollEvent() {
      return false;
    },
    isSuppressed() {
      return suppressed;
    },
    lineForElement() {
      return null;
    },
    scheduleScrollMapInvalidation() {},
    scrollToLine() {
      scrollToLineCalls += 1;
      suppressed = true;
      return true;
    },
    visibleLineAtTop() {
      return 42.5;
    },
  };

  const window = {
    __knotisPreviewScroll: {
      createPreviewScroll() {
        return scroll;
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    clearTimeout(id) {
      if (timers[id - 1]) {
        timers[id - 1].cancelled = true;
      }
    },
    requestAnimationFrame(callback) {
      callback();
    },
    setTimeout(callback, delay) {
      timers.push({ callback, delay, cancelled: false });
      return timers.length;
    },
  };

  const article = {
    querySelector() {
      return null;
    },
  };
  const document = {
    body: {
      getAttribute(name) {
        return name === "data-knotis-scroll-line" ? "64" : null;
      },
    },
    getElementById() {
      return null;
    },
    querySelector(selector) {
      return selector === ".md-content__inner" ? article : null;
    },
    readyState: "complete",
  };

  class MutationObserver {
    disconnect() {}
    observe() {}
  }

  vm.runInNewContext(bridgeSource, {
    acquireVsCodeApi() {
      return {
        postMessage(message) {
          messages.push(message);
        },
      };
    },
    console,
    document,
    MutationObserver,
    window,
  });

  const scrollListener = listeners.get("scroll");
  assert.equal(typeof scrollListener, "function");
  assert.equal(scrollToLineCalls, 1);

  scrollListener();
  assert.equal(messages.some((message) => message.type === "visibleLine"), false);

  const readinessTimer = timers.find(({ delay }) => delay === 120);
  assert.ok(readinessTimer);
  assert.equal(messages.some((message) => message.type === "contentReady"), false);
  readinessTimer.callback();
  assert.equal(
    messages.filter((message) => message.type === "contentReady").length,
    1,
  );

  const fallbackTimer = timers.find(({ delay }) => delay === 4000);
  assert.ok(fallbackTimer);
  assert.equal(fallbackTimer.cancelled, true);
  fallbackTimer.callback();
  assert.equal(
    messages.filter((message) => message.type === "contentReady").length,
    1,
  );

  suppressed = false;
  scrollListener();
  assert.equal(
    messages.filter((message) => message.type === "visibleLine").length,
    1,
  );
});

test("same-line Zensical text edits patch one uniquely matched rendered block", async () => {
  const currentItem = new FakeElement(
    "LI",
    "Wikilinks are the foundation for identifying and connecting concepts.",
  );
  const nextItem = new FakeElement(
    "LI",
    "Wikilinks are the foundation for identifying and connecting concepts.x",
  );
  const currentList = new FakeElement("UL", "", [currentItem]);
  const nextList = new FakeElement("UL", "", [nextItem]);
  const currentRoot = new FakeElement("ARTICLE", "", [currentList]);
  const nextRoot = new FakeElement("ARTICLE", "", [nextList]);
  const { host, messages } = await runContentUpdateFixture(
    ["- Wikilinks are the foundation for identifying and connecting concepts."],
    ["- Wikilinks are the foundation for identifying and connecting concepts.x"],
    currentRoot,
    nextRoot,
  );

  assert.deepEqual(host.children, [currentRoot]);
  assert.equal(currentRoot.parentNode, host);
  assert.equal(currentList.children[0], nextItem);
  assert.equal(currentItem.replacedWith, nextItem);
  assert.equal(messages.some((message) => message.type === "updateRejected"), false);
  assert.deepEqual(
    { ...messages.find((message) => message.type === "contentReady") },
    {
      source: "knotis-preview",
      type: "contentReady",
      key: "fixture.md",
      preserveScroll: true,
      updateId: 101,
    },
  );
});

test("duplicate same-line text edits use the complete article path", async () => {
  const currentFirst = new FakeElement("LI", "same bullet");
  const currentSecond = new FakeElement("LI", "same bullet");
  const nextFirst = new FakeElement("LI", "same bullet changed");
  const nextSecond = new FakeElement("LI", "same bullet");
  const currentList = new FakeElement("UL", "", [currentFirst, currentSecond]);
  const nextList = new FakeElement("UL", "", [nextFirst, nextSecond]);
  const currentRoot = new FakeElement("ARTICLE", "", [currentList]);
  const nextRoot = new FakeElement("ARTICLE", "", [nextList]);
  const { host, messages } = await runContentUpdateFixture(
    ["- same bullet", "- same bullet"],
    ["- same bullet changed", "- same bullet"],
    currentRoot,
    nextRoot,
  );

  assert.equal(currentFirst.replacedWith, null);
  assert.deepEqual(host.children, [nextRoot]);
  assert.equal(currentRoot.parentNode, null);
  assert.equal(messages.some((message) => message.type === "updateRejected"), false);
});

test("new nested bullets never target a guessed rendered list", async () => {
  const currentItem = new FakeElement("LI", "Sign up at GitHub.com.");
  const nextItem = new FakeElement("LI", "Sign up at GitHub.com.");
  const nextDdf = new FakeElement("LI", "ddf");
  const currentList = new FakeElement("UL", "", [currentItem]);
  const nextList = new FakeElement("UL", "", [nextItem, nextDdf]);
  const existingMermaid = new FakeElement("DIV", "flowchart LR");
  const currentRoot = new FakeElement("ARTICLE", "", [currentList, existingMermaid]);
  const nextRoot = new FakeElement("ARTICLE", "", [nextList]);

  const { host, messages } = await runContentUpdateFixture(
    ["- Sign up at [GitHub.com](https://github.com/)."],
    [
      "- Sign up at [GitHub.com](https://github.com/).",
      "- ddf",
    ],
    currentRoot,
    nextRoot,
  );

  assert.equal(currentList.replacedWith, null);
  assert.deepEqual(host.children, [nextRoot]);
  assert.equal(currentRoot.parentNode, null);
  assert.equal(existingMermaid.replacedWith, null);
  assert.equal(messages.some((message) => message.type === "updateRejected"), false);
});

test("indenting a bullet swaps the complete staged article without partial deletion", async () => {
  const currentDdf = new FakeElement("LI", "ddf");
  const currentDsa = new FakeElement("LI", "dsa");
  const nextDsa = new FakeElement("LI", "dsa");
  const nestedList = new FakeElement("UL", "", [nextDsa]);
  const nextDdf = new FakeElement("LI", "ddf", [nestedList]);
  const currentList = new FakeElement("UL", "", [currentDdf, currentDsa]);
  const nextList = new FakeElement("UL", "", [nextDdf]);
  const existingMermaid = new FakeElement("DIV", "flowchart LR");
  const currentRoot = new FakeElement("ARTICLE", "", [currentList, existingMermaid]);
  const nextRoot = new FakeElement("ARTICLE", "", [nextList]);

  const { host, messages } = await runContentUpdateFixture(
    ["- ddf", "- dsa"],
    ["- ddf", "    - dsa"],
    currentRoot,
    nextRoot,
  );

  assert.equal(currentList.replacedWith, null);
  assert.deepEqual(host.children, [nextRoot]);
  assert.equal(currentRoot.parentNode, null);
  assert.equal(existingMermaid.replacedWith, null);
  assert.equal(messages.some((message) => message.type === "updateRejected"), false);
});

test("rapid edits discard an older staged article before it becomes visible", async () => {
  const currentRoot = new FakeElement("ARTICLE", "old");
  const staleRoot = new FakeElement("ARTICLE", "stale");
  const latestRoot = new FakeElement("ARTICLE", "latest");
  const { host, messages } = await runContentUpdateFixture(
    ["- old"],
    ["- stale"],
    currentRoot,
    staleRoot,
    { lines: ["- latest"], root: latestRoot },
  );

  assert.deepEqual(host.children, [latestRoot]);
  assert.equal(staleRoot.parentNode, null);
  assert.equal(currentRoot.parentNode, null);
  assert.equal(
    messages.filter((message) => message.type === "contentReady").length,
    1,
  );
  assert.equal(messages.some((message) => message.type === "updateRejected"), false);
});

function runScrollRetryFixture() {
  const listeners = new Map();
  const messages = [];
  const timers = [];
  const state = { suppressed: false, animating: false, scrollToLineCalls: 0 };

  const scroll = {
    cancelAnimation() {
      state.animating = false;
    },
    invalidateAnchorMap() {},
    isAnimating() {
      return state.animating;
    },
    isProgrammaticScrollEvent() {
      return false;
    },
    isSuppressed() {
      return state.suppressed;
    },
    lineForElement() {
      return null;
    },
    scheduleScrollMapInvalidation() {},
    scrollToLine() {
      state.scrollToLineCalls += 1;
      return true;
    },
    visibleLineAtTop() {
      return 12;
    },
  };

  const window = {
    __knotisPreviewScroll: {
      createPreviewScroll() {
        return scroll;
      },
    },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    clearTimeout(id) {
      if (timers[id - 1]) timers[id - 1].cancelled = true;
    },
    requestAnimationFrame(callback) {
      callback();
    },
    setTimeout(callback, delay) {
      timers.push({ callback, delay });
      return timers.length;
    },
  };

  const article = {
    querySelector() {
      return null;
    },
  };
  const document = {
    body: {
      getAttribute(name) {
        return name === "data-knotis-scroll-line" ? "64" : null;
      },
    },
    getElementById() {
      return null;
    },
    querySelector(selector) {
      return selector === ".md-content__inner" ? article : null;
    },
    readyState: "complete",
  };

  class MutationObserver {
    disconnect() {}
    observe() {}
  }

  vm.runInNewContext(bridgeSource, {
    acquireVsCodeApi() {
      return {
        postMessage(message) {
          messages.push(message);
        },
      };
    },
    console,
    Date: { now: () => 1000 },
    document,
    MutationObserver,
    window,
  });

  // Fire the initial quiet-layout timer so signalReady applies the pending
  // scroll and schedules the safety-net retry.
  const readinessTimer = timers.find(({ delay }) => delay === 120);
  assert.ok(readinessTimer);
  readinessTimer.callback();

  return { listeners, timers, state, messages };
}

test("safety-net retry re-applies the pending scroll when the user has not scrolled", () => {
  const { timers, state } = runScrollRetryFixture();
  const callsAfterReady = state.scrollToLineCalls;
  const retryTimer = timers.find(({ delay }) => delay === 300);
  assert.ok(retryTimer);
  retryTimer.callback();
  assert.equal(state.scrollToLineCalls, callsAfterReady + 1);
});

test("a new editor target cancels a queued preview report", () => {
  const { listeners, timers, messages } = runScrollRetryFixture();
  listeners.get("scroll")();
  listeners.get("scroll")();
  const trailing = timers.find(({ delay }) => delay === 50);
  assert.ok(trailing);
  listeners.get("message")({
    data: { source: "knotis-preview-extension", type: "scrollToLine", line: 23, smooth: true },
  });
  assert.equal(trailing.cancelled, true);
  assert.equal(messages.filter(({ type }) => type === "visibleLine").length, 1);
});

test("wheel input in the preview interrupts an editor-driven animation", () => {
  const { listeners, timers, state } = runScrollRetryFixture();
  state.animating = true;
  listeners.get("wheel")();
  assert.equal(state.animating, false);
  const calls = state.scrollToLineCalls;
  timers.find(({ delay }) => delay === 300).callback();
  assert.equal(state.scrollToLineCalls, calls);
});

test("a genuine user scroll clears the pending target so retries stop yanking back", () => {
  const { listeners, timers, state } = runScrollRetryFixture();
  const scrollListener = listeners.get("scroll");
  assert.equal(typeof scrollListener, "function");

  // Genuine user scroll: not programmatic, not suppressed.
  scrollListener();

  const callsAfterUserScroll = state.scrollToLineCalls;
  const retryTimer = timers.find(({ delay }) => delay === 300);
  assert.ok(retryTimer);
  retryTimer.callback();
  assert.equal(state.scrollToLineCalls, callsAfterUserScroll);
});
