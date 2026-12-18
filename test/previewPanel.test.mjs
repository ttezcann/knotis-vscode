import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import test, { after, afterEach, beforeEach } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const originalLoad = Module._load;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;

let nextPanel;
let logged = [];
let timers = [];

function createWebviewPanel() {
  const messageListeners = [];
  const disposeListeners = [];
  const webview = {
    html: "",
    options: {},
    messages: [],
    onDidReceiveMessage(listener) {
      messageListeners.push(listener);
      return { dispose() {} };
    },
    postMessage(message) {
      this.messages.push(message);
      return Promise.resolve(true);
    },
    receive(message) {
      for (const listener of messageListeners) {
        listener(message);
      }
    },
  };
  return {
    webview,
    onDidDispose(listener) {
      disposeListeners.push(listener);
      return { dispose() {} };
    },
    dispose() {
      for (const listener of disposeListeners) {
        listener();
      }
    },
    reveal() {},
  };
}

const vscodeStub = {
  ViewColumn: { Beside: 2 },
  window: {
    createOutputChannel() {
      return {
        appendLine(message) {
          logged.push(message);
        },
      };
    },
    createWebviewPanel() {
      nextPanel = createWebviewPanel();
      return nextPanel;
    },
  },
};

Module._load = function (request, parent, isMain) {
  if (request === "vscode") {
    return vscodeStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};

const { PreviewPanel } = require(path.join(root, "out", "previewPanel.js"));

after(() => {
  Module._load = originalLoad;
});

beforeEach(() => {
  timers = [];
  logged = [];
  nextPanel = undefined;
  globalThis.setTimeout = (callback, delay) => {
    const timer = { callback, delay, cleared: false };
    timers.push(timer);
    return timer;
  };
  globalThis.clearTimeout = (timer) => {
    if (timer) {
      timer.cleared = true;
    }
  };
  PreviewPanel.instance = undefined;
});

afterEach(() => {
  PreviewPanel.getInstance().dispose();
  PreviewPanel.instance = undefined;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
});

function openReadyPanel(html = "initial html") {
  const preview = PreviewPanel.getInstance();
  preview.configure({ fsPath: "/extension" });
  preview.showContent("lesson.md", { resourceRoots: [] }, () => html);
  nextPanel.webview.receive({
    source: "knotis-preview",
    type: "contentReady",
    key: "lesson.md",
  });
  return { preview, panel: nextPanel };
}

test("a missing content acknowledgement reloads the latest complete HTML", async () => {
  const { preview, panel } = openReadyPanel();

  preview.showContent("lesson.md", { resourceRoots: [] }, () => "updated html");
  const update = panel.webview.messages.find((message) => message.type === "updateContent");
  assert.equal(update.updateId, 1);
  assert.equal(panel.webview.html, "initial html");

  const watchdog = timers.find((timer) => timer.delay === 6_000 && !timer.cleared);
  assert.ok(watchdog);
  watchdog.callback();

  assert.equal(panel.webview.html, "updated html");
  assert.match(logged.at(-1), /content acknowledgement timed out/);
  await Promise.resolve();
});

test("an old content acknowledgement cannot clear a newer pending update", () => {
  const { preview, panel } = openReadyPanel();

  preview.showContent("lesson.md", { resourceRoots: [] }, () => "first update");
  preview.showContent("lesson.md", { resourceRoots: [] }, () => "second update");
  const updates = panel.webview.messages.filter((message) => message.type === "updateContent");
  assert.equal(updates.length, 2);

  panel.webview.receive({
    source: "knotis-preview",
    type: "contentReady",
    key: "lesson.md",
    updateId: updates[0].updateId,
  });
  panel.webview.receive({
    source: "knotis-preview",
    type: "updateRejected",
    updateId: updates[1].updateId,
  });

  assert.equal(panel.webview.html, "second update");
});

test("a missing scroll acknowledgement reloads the current preview", () => {
  const { preview, panel } = openReadyPanel("current html");

  preview.queueScrollToLine(24, false);
  const scroll = panel.webview.messages.find((message) => message.type === "scrollToLine");
  assert.equal(scroll.requestId, 1);

  const watchdog = timers.find((timer) => timer.delay === 1_500 && !timer.cleared);
  assert.ok(watchdog);
  watchdog.callback();

  assert.equal(panel.webview.html, "current html");
  assert.match(logged.at(-1), /scroll acknowledgement timed out/);
});

test("a live update keeps the line the reader scrolled the preview to", () => {
  const { preview, panel } = openReadyPanel();

  preview.queueScrollToLine(40, false);
  panel.webview.receive({ source: "knotis-preview", type: "visibleLine", line: 120.5 });
  preview.showContent("lesson.md", { resourceRoots: [] }, () => "edited html");

  const update = panel.webview.messages.find((message) => message.type === "updateContent");
  assert.equal(update.line, 120.5);
});

test("clearing a document's pending scroll prevents it from reaching the next document", () => {
  const { preview, panel } = openReadyPanel();

  preview.queueScrollToLine(64, false);
  assert.equal(
    panel.webview.messages.filter((message) => message.type === "scrollToLine").length,
    1,
  );

  preview.clearPendingScroll();
  preview.showContent("next.md", { resourceRoots: [] }, () => "next html");
  panel.webview.receive({
    source: "knotis-preview",
    type: "contentReady",
    key: "next.md",
  });

  assert.equal(
    panel.webview.messages.filter((message) => message.type === "scrollToLine").length,
    1,
  );
});

test("disposing an obsolete restored panel does not end the active panel session", () => {
  const preview = PreviewPanel.getInstance();
  const oldPanel = createWebviewPanel();
  const activePanel = createWebviewPanel();
  let disposed = 0;
  preview.setOnDispose(() => {
    disposed += 1;
  });

  preview.adopt(oldPanel);
  preview.adopt(activePanel);
  oldPanel.dispose();

  assert.equal(preview.hasPanel(), true);
  assert.equal(preview.getWebview(), activePanel.webview);
  assert.equal(disposed, 0);
});
