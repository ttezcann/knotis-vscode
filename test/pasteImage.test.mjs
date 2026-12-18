import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  clipboardTextImagePath,
  DEFAULT_PASTE_IMAGE_ALT_TEXT,
  DEFAULT_PASTE_IMAGE_BASE_DIR,
  DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  DEFAULT_PASTE_IMAGE_SAVE_DIR,
  moduleSlugForFile,
  renderPasteImagePattern,
  resolveExistingAssetPasteImagePath,
  resolvePasteImagePaths,
} from "../out/pasteImagePaths.js";

test("package exposes only the essential Knotis settings", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(manifest.contributes.configuration.properties), [
    "knotisPreview.autoOpen",
    "knotisPreview.pythonPath",
    "knotisPreview.editorSettings.tabSize",
  ]);
});

test("moduleSlugForFile derives slug from current filename", () => {
  assert.equal(
    moduleSlugForFile("/site/docs/modules/15.-regression-assumptions-diagnostics.md"),
    "15.-regression-assumptions-diagnostics",
  );
});

test("resolvePasteImagePaths builds Knotis module image path and relative Markdown URL", () => {
  const siteRoot = "/Users/ttezcan/sync/09_github/01-knotis-project/ssric-reg";
  const currentFile = path.join(siteRoot, "docs/modules/15.-regression-assumptions-diagnostics.md");
  const resolved = resolvePasteImagePaths(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "curvilinear",
    altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  });

  assert.equal(
    resolved.imagePath,
    path.join(
      siteRoot,
      "docs/assets/images/rstudio/15.-regression-assumptions-diagnostics/curvilinear.png",
    ),
  );
  assert.equal(
    resolved.imageFilePath,
    "../assets/images/rstudio/15.-regression-assumptions-diagnostics/curvilinear.png",
  );
  assert.equal(
    resolved.markdown,
    "![Alt text](../assets/images/rstudio/15.-regression-assumptions-diagnostics/curvilinear.png)",
  );
});

test("resolvePasteImagePaths falls back outside docs/modules with the default saveDir", () => {
  const siteRoot = "/site";
  const currentFile = "/site/docs/features/graph-navigation.md";
  const resolved = resolvePasteImagePaths(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "figure.png",
    altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  });

  assert.equal(resolved.imagePath, "/site/docs/assets/images/graph-navigation/figure.png");
  assert.equal(resolved.imageFilePath, "../assets/images/graph-navigation/figure.png");
});

test("resolvePasteImagePaths preserves jpg and jpeg extensions from image source", () => {
  const siteRoot = "/site";
  const currentFile = "/site/docs/modules/module.md";
  const jpg = resolvePasteImagePaths(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "figure",
    altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  }, ".jpg");
  const jpeg = resolvePasteImagePaths(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "figure",
    altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  }, ".jpeg");

  assert.equal(jpg.imageFilePath, "../assets/images/rstudio/module/figure.jpg");
  assert.equal(jpeg.imageFilePath, "../assets/images/rstudio/module/figure.jpeg");
});

test("resolvePasteImagePaths keeps explicit supported filename extension", () => {
  const siteRoot = "/site";
  const currentFile = "/site/docs/modules/module.md";
  const resolved = resolvePasteImagePaths(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "chosen.jpeg",
    altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  }, ".png");

  assert.equal(resolved.imageFilePath, "../assets/images/rstudio/module/chosen.jpeg");
});

test("resolvePasteImagePaths preserves mp4 and gif extensions from copied file paths", () => {
  const siteRoot = "/site";
  const currentFile = "/site/docs/modules/module.md";
  const settings = {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "clip",
    altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  };
  const mp4 = resolvePasteImagePaths(siteRoot, currentFile, settings, ".mp4");
  const gif = resolvePasteImagePaths(siteRoot, currentFile, settings, ".gif");

  assert.equal(mp4.imageFilePath, "../assets/images/rstudio/module/clip.mp4");
  assert.equal(mp4.markdown, "![Alt text](../assets/images/rstudio/module/clip.mp4)");
  assert.equal(gif.imageFilePath, "../assets/images/rstudio/module/clip.gif");
});

test("resolveExistingAssetPasteImagePath links media already under docs assets", () => {
  const siteRoot = "/Users/ttezcan/sync/09_github/01-knotis-project/knotis-docs";
  const currentFile = path.join(siteRoot, "docs/what-is-knotis.md");
  const sourcePath = path.join(siteRoot, "docs/assets/images/analyzing-arguments.mp4");
  const resolved = resolveExistingAssetPasteImagePath(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "ignored",
    altText: "Title",
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  }, sourcePath);

  assert.equal(resolved.imagePath, sourcePath);
  assert.equal(resolved.imageFilePath, "assets/images/analyzing-arguments.mp4");
  assert.equal(resolved.markdown, "![Title](assets/images/analyzing-arguments.mp4)");
});

test("resolveExistingAssetPasteImagePath rejects media outside site assets", () => {
  const siteRoot = "/site";
  const currentFile = "/site/docs/index.md";
  const resolved = resolveExistingAssetPasteImagePath(siteRoot, currentFile, {
    saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
    baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
    fileName: "ignored",
    altText: "Title",
    insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  }, "/Downloads/analyzing-arguments.mp4");

  assert.equal(resolved, undefined);
});

test("clipboardTextImagePath accepts absolute video and gif paths when the file exists", () => {
  const exists = () => true;
  assert.deepEqual(clipboardTextImagePath("/Users/x/clip.mp4", exists), {
    path: "/Users/x/clip.mp4",
    extension: ".mp4",
  });
  assert.deepEqual(clipboardTextImagePath("/Users/x/anim.GIF", exists), {
    path: "/Users/x/anim.GIF",
    extension: ".gif",
  });
});

test("clipboardTextImagePath decodes file URLs including localhost hosts", () => {
  const exists = () => true;
  assert.deepEqual(clipboardTextImagePath("file:///Users/x/My%20Clip.mp4", exists), {
    path: "/Users/x/My Clip.mp4",
    extension: ".mp4",
  });
  assert.deepEqual(clipboardTextImagePath("file://localhost/Users/x/clip.gif", exists), {
    path: "/Users/x/clip.gif",
    extension: ".gif",
  });
});

test("clipboardTextImagePath rejects unsupported extensions, relative paths, and missing files", () => {
  const exists = () => true;
  assert.equal(clipboardTextImagePath("/Users/x/clip.mov", exists), undefined);
  assert.equal(clipboardTextImagePath("./clip.mp4", exists), undefined);
  assert.equal(clipboardTextImagePath("/Users/x/clip.mp4", () => false), undefined);
});

test("renderPasteImagePattern substitutes alt text and image variables", () => {
  assert.equal(
    renderPasteImagePattern(
      "![${altText}](${imageFilePath}) <!-- ${imageFileNameWithoutExt} -->",
      "Alt text",
      "../assets/images/rstudio/module/file.png",
    ),
    "![Alt text](../assets/images/rstudio/module/file.png) <!-- file -->",
  );
});
