import test from "node:test";
import assert from "node:assert/strict";
import {
  extractUrlFromClipboardText,
  markdownLinkForSelection,
} from "../out/pasteLink.js";

test("markdownLinkForSelection wraps selected text with a plain URL", () => {
  assert.equal(
    markdownLinkForSelection("Scans running apps' menu bar shortcuts", "https://github.com/wunderlandmedia/hotkeyclash"),
    "[Scans running apps' menu bar shortcuts](https://github.com/wunderlandmedia/hotkeyclash)",
  );
});

test("markdownLinkForSelection reuses URL from clipboard Markdown link", () => {
  assert.equal(
    markdownLinkForSelection(
      "Scans running apps' menu bar shortcuts",
      "[wunderlandmedia/hotkeyclash](https://github.com/wunderlandmedia/hotkeyclash)",
    ),
    "[Scans running apps' menu bar shortcuts](https://github.com/wunderlandmedia/hotkeyclash)",
  );
});

test("extractUrlFromClipboardText accepts angle-bracketed URLs", () => {
  assert.equal(extractUrlFromClipboardText("<https://example.com/path>"), "https://example.com/path");
});

test("markdownLinkForSelection ignores non-url clipboard text", () => {
  assert.equal(markdownLinkForSelection("selected text", "not a url"), undefined);
});

test("markdownLinkForSelection escapes selected closing brackets", () => {
  assert.equal(
    markdownLinkForSelection("Survey [draft]", "https://example.com"),
    "[Survey [draft\\]](https://example.com)",
  );
});

test("markdownLinkForSelection leaves multi-line selections to normal paste", () => {
  assert.equal(markdownLinkForSelection("first\nsecond", "https://example.com"), undefined);
});
