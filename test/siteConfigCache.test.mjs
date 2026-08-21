import test from "node:test";
import assert from "node:assert/strict";
import {
  clearPreviewTargetsForUri,
  clearSiteConfigCache,
  getCachedPreviewTarget,
  setCachedPreviewTarget,
  siteConfigCacheSize,
} from "../out/siteConfigCache.js";

const uri = "file:///site/docs/page.md";
const target = { docsRelPath: "page.md", siteConfig: { siteRoot: "/site" } };

test("caches hits and misses separately per allowStandalone variant", () => {
  clearSiteConfigCache();
  assert.equal(getCachedPreviewTarget(uri, false), undefined);

  setCachedPreviewTarget(uri, false, null);
  setCachedPreviewTarget(uri, true, target);

  assert.equal(getCachedPreviewTarget(uri, false), null);
  assert.equal(getCachedPreviewTarget(uri, true), target);
});

test("clearPreviewTargetsForUri removes both variants for one uri only", () => {
  clearSiteConfigCache();
  const otherUri = "file:///site/docs/other.md";
  setCachedPreviewTarget(uri, false, target);
  setCachedPreviewTarget(uri, true, target);
  setCachedPreviewTarget(otherUri, true, target);

  clearPreviewTargetsForUri(uri);

  assert.equal(getCachedPreviewTarget(uri, false), undefined);
  assert.equal(getCachedPreviewTarget(uri, true), undefined);
  assert.equal(getCachedPreviewTarget(otherUri, true), target);
});

test("clearSiteConfigCache empties everything", () => {
  setCachedPreviewTarget(uri, true, target);
  clearSiteConfigCache();
  assert.equal(siteConfigCacheSize(), 0);
  assert.equal(getCachedPreviewTarget(uri, true), undefined);
});

test("cache resets instead of growing without bound", () => {
  clearSiteConfigCache();
  for (let i = 0; i < 600; i += 1) {
    setCachedPreviewTarget(`file:///doc-${i}.md`, false, null);
  }
  assert.ok(siteConfigCacheSize() <= 500);
  assert.ok(siteConfigCacheSize() > 0);
});
