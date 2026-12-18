import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import os from "node:os";
import path from "node:path";
import { clearAssetCaches, resolveLocalAssets, rewriteContentUrls } from "../out/assetResolver.js";

const originalModuleLoad = Module._load;
Module._load = function mockedModuleLoad(request, parent, isMain) {
  if (request === "vscode") {
    return {
      Uri: {
        file(filePath) {
          return {
            fsPath: filePath,
            toString() {
              return `file://${filePath}`;
            },
          };
        },
      },
    };
  }
  return originalModuleLoad.call(this, request, parent, isMain);
};

test("resolveLocalAssets finds fresh packaged Knotis assets", () => {
  const siteRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knotis-vscode-assets-"));
  const modernStyles = path.join(siteRoot, "site", "assets", "stylesheets", "modern");
  const knotisAssets = path.join(siteRoot, "site", "assets", "knotis");
  const vendorAssets = path.join(knotisAssets, "vendor");
  fs.mkdirSync(modernStyles, { recursive: true });
  fs.mkdirSync(vendorAssets, { recursive: true });
  fs.mkdirSync(path.join(siteRoot, "docs", "stylesheets"), { recursive: true });
  fs.mkdirSync(path.join(siteRoot, "site", "javascripts"), { recursive: true });

  for (const filePath of [
    path.join(modernStyles, "main.abc123.min.css"),
    path.join(modernStyles, "palette.abc123.min.css"),
    path.join(knotisAssets, "knotis-content.css"),
    path.join(knotisAssets, "knotis-wikilinks.css"),
    path.join(knotisAssets, "knotis-palette.css"),
    path.join(knotisAssets, "knotis-pane.css"),
    path.join(knotisAssets, "knotis-graph.css"),
    path.join(knotisAssets, "graph.json"),
    path.join(knotisAssets, "knotis-core.js"),
    path.join(knotisAssets, "knotis-icon-map.js"),
    path.join(knotisAssets, "knotis-media.js"),
    path.join(knotisAssets, "knotis-media.css"),
    path.join(knotisAssets, "knotis-wikilinks.js"),
    path.join(vendorAssets, "mermaid-10.9.6.min.js"),
    path.join(vendorAssets, "mathjax-3.2.2-tex-mml-chtml.js"),
    path.join(siteRoot, "docs", "stylesheets", "knotis-theme.css"),
    path.join(siteRoot, "site", "javascripts", "mathjax.js"),
  ]) {
    fs.writeFileSync(filePath, "");
  }

  clearAssetCaches();
  const assets = resolveLocalAssets({ siteRoot, docsDir: "docs" });

  assert.deepEqual(assets.missing, []);
  assert.equal(assets.graphJson.fsPath, path.join(knotisAssets, "graph.json"));
  assert.equal(assets.themeCss.fsPath, path.join(siteRoot, "docs", "stylesheets", "knotis-theme.css"));
  assert.ok(
    assets.resourceRoots.some((root) => root.fsPath === knotisAssets),
    "fresh bundled asset root should be allowed in the preview webview",
  );
});

test("rewriteContentUrls loads both local logo files and keeps their theme selectors", () => {
  const siteRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knotis-vscode-logos-"));
  const logoDir = path.join(siteRoot, "docs", "assets", "0-logo");
  fs.mkdirSync(logoDir, { recursive: true });
  fs.writeFileSync(path.join(logoDir, "qualia-hex.png"), "");
  fs.writeFileSync(path.join(logoDir, "qualia-hex-dark.png"), "");

  const html = [
    '<img src="assets/0-logo/qualia-hex.png#only-light" width="150">',
    '<img src="assets/0-logo/qualia-hex-dark.png#only-dark" width="150">',
    '<img src="assets/0-logo/qualia-hex.png?v=2&amp;x=1#only-light">',
    '<a href="#installation">Installation</a>',
    '<img src="https://example.org/other.png#only-light">',
    '<img src="missing.png#only-dark">',
  ].join("");

  const rewritten = rewriteContentUrls(html, { siteRoot, docsDir: "docs" }, "index.md", (file) =>
    `webview:${path.basename(file)}`,
  );
  assert.equal(rewritten, html.replaceAll("assets/0-logo/", "webview:"));
});

test("rewriteContentUrls rewrites video poster and caption track urls", () => {
  const siteRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knotis-vscode-assets-"));
  const mediaDir = path.join(siteRoot, "docs", "assets", "images", "module");
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.writeFileSync(path.join(mediaDir, "demo.mp4"), "");
  fs.writeFileSync(path.join(mediaDir, "demo.jpg"), "");
  fs.writeFileSync(path.join(mediaDir, "demo.vtt"), "");

  const siteConfig = { siteRoot, docsDir: "docs" };
  const html = [
    '<video src="../assets/images/module/demo.mp4" poster="../assets/images/module/demo.jpg">',
    '<track kind="captions" src="../assets/images/module/demo.vtt">',
    "</video>",
  ].join("");

  const rewritten = rewriteContentUrls(html, siteConfig, "modules/lesson.md", (filePath) =>
    `webview:${path.relative(siteRoot, filePath).replace(/\\/g, "/")}`,
  );

  assert.match(rewritten, /src="webview:docs\/assets\/images\/module\/demo\.mp4"/);
  assert.match(rewritten, /poster="webview:docs\/assets\/images\/module\/demo\.jpg"/);
  assert.match(rewritten, /src="webview:docs\/assets\/images\/module\/demo\.vtt"/);
});

test("rewriteContentUrls normalizes remote iframe src urls", () => {
  const siteRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knotis-vscode-assets-"));
  const siteConfig = { siteRoot, docsDir: "docs" };
  const html = [
    '<iframe src="https://www.youtube.com/embed/M7lc1UVf-VE?autoplay=1&origin=http://example.com"></iframe>',
    '<iframe src="https://drive.google.com/file/d/1aDezJtGTxYOySem3_7LIfvoMxg9g2z91/view"></iframe>',
  ].join("");

  const rewritten = rewriteContentUrls(html, siteConfig, "modules/lesson.md", (filePath) =>
    `webview:${path.relative(siteRoot, filePath).replace(/\\/g, "/")}`,
  );

  assert.match(rewritten, /src="https:\/\/www\.youtube-nocookie\.com\/embed\/M7lc1UVf-VE"/);
  assert.doesNotMatch(rewritten, /autoplay=1|origin=http:\/\/example\.com/);
  assert.match(rewritten, /src="https:\/\/drive\.google\.com\/file\/d\/1aDezJtGTxYOySem3_7LIfvoMxg9g2z91\/preview"/);
});

test("offline preview CSP allows supported remote video iframe providers", () => {
  const offlineHtmlSource = fs.readFileSync(new URL("../src/offlineHtml.ts", import.meta.url), "utf8");
  assert.match(offlineHtmlSource, /<meta name="referrer" content="strict-origin-when-cross-origin" \/>/);
  assert.match(offlineHtmlSource, /frame-src https:/);
  assert.match(offlineHtmlSource, /child-src https:/);
});
