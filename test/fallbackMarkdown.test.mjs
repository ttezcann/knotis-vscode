import test from "node:test";
import assert from "node:assert/strict";
import { renderFallbackMarkdown } from "../out/fallbackMarkdown.js";
import { parseMarkdownFrontMatter } from "../out/frontMatter.js";
import { preserveEmptyListItems } from "../out/previewMarkdown.js";

test("fallback markdown renders standalone Knotis affordances", () => {
  const markdown = [
    "# Standalone",
    "",
    "Open [[Concept panes|panes]], tag #workflow, and ==highlight==.",
    "",
    "```js",
    "console.log(1)",
    "```",
  ].join("\n");

  const rendered = renderFallbackMarkdown(markdown);

  assert.equal(rendered.renderMode, "markdown");
  assert.match(rendered.html, /id="standalone"/);
  assert.match(rendered.html, /class="wikilink wikilink--inline"/);
  assert.match(rendered.html, /data-keyword="Concept panes"/);
  assert.match(rendered.html, /class="content-tag"/);
  assert.match(rendered.html, /<mark>highlight<\/mark>/);
  assert.deepEqual(rendered.headings, [{ line: 0, level: 1, id: "standalone" }]);
  assert.deepEqual(rendered.blocks, [{ start: 4, end: 6 }]);
  assert.ok(rendered.sourceMap.anchorCount >= 3);
});

test("preview rendering preserves marker-only unordered and ordered list items", () => {
  const markdown = ["-", "    -   ", "1.", "Text"].join("\n");
  const prepared = preserveEmptyListItems(markdown);

  assert.match(prepared, /^-[ ]<span class="knotis-preview-empty-list-item"/);
  assert.match(prepared, /^    -[ ]<span class="knotis-preview-empty-list-item"/m);
  assert.match(prepared, /^1\.[ ]<span class="knotis-preview-empty-list-item"/m);
  assert.match(prepared, /\nText$/);
});

test("fallback markdown renders marker-only lines as empty list items", () => {
  const unordered = renderFallbackMarkdown("-");
  const ordered = renderFallbackMarkdown("1.");

  assert.match(unordered.html, /<ul[^>]*><li[^>]*><\/li><\/ul>/);
  assert.match(ordered.html, /<ol[^>]*><li[^>]*><\/li><\/ol>/);
});

test("fallback markdown uses YAML title without treating body h1 as page title", () => {
  const markdown = [
    "---",
    'title: "02. Introduction to data and scripting"',
    "tags:",
    "  - Module",
    "---",
    "",
    "# Module items",
    "",
    "## R Script file code",
  ].join("\n");

  const rendered = renderFallbackMarkdown(markdown);

  assert.equal(rendered.pageTitle, "02. Introduction to data and scripting");
  assert.deepEqual(rendered.pageTags, ["Module"]);
  assert.doesNotMatch(rendered.html, /title:/);
  assert.match(rendered.html, /<h1 data-source-start="6" data-source-end="6" id="module-items">Module items<\/h1>/);
  assert.match(rendered.html, /<h2 data-source-start="8" data-source-end="8" id="r-script-file-code">R Script file code<\/h2>/);
  assert.deepEqual(rendered.headings, [
    { line: 6, level: 1, id: "module-items" },
    { line: 8, level: 2, id: "r-script-file-code" },
  ]);
});

test("front matter parser reads page tags from YAML scalar, inline, and list forms", () => {
  assert.deepEqual(parseMarkdownFrontMatter(["---", "tags: Features", "---", "# One"].join("\n")).tags, ["Features"]);
  assert.deepEqual(parseMarkdownFrontMatter(["---", "tags: [Features, 'For faculty']", "---", "# One"].join("\n")).tags, ["Features", "For faculty"]);
  assert.deepEqual(parseMarkdownFrontMatter(["---", "tags:", "  - Module", "  - Resources", "---", "# One"].join("\n")).tags, ["Module", "Resources"]);
});

test("fallback markdown renders Mermaid fences as Mermaid blocks", () => {
  const rendered = renderFallbackMarkdown([
    "```mermaid",
    "flowchart LR",
    "  A --> B",
    "```",
  ].join("\n"));

  assert.match(rendered.html, /<div class="mermaid" data-source-start="0" data-source-end="3">flowchart LR/);
  assert.doesNotMatch(rendered.html, /<code class="language-mermaid">/);
});

test("fallback markdown renders admonitions", () => {
  const rendered = renderFallbackMarkdown([
    '!!! note "Read this"',
    "    Keep this in the preview.",
    "",
    "    - And in lists.",
  ].join("\n"));

  assert.match(rendered.html, /<div class="admonition note" data-source-start="0" data-source-end="3">/);
  assert.match(rendered.html, /<p class="admonition-title">Read this<\/p>/);
  assert.match(rendered.html, /Keep this in the preview\./);
  assert.match(rendered.html, /<ul data-source-start="3" data-source-end="3"><li data-source-start="3" data-source-end="3">And in lists\.<\/li><\/ul>/);
});

test("fallback markdown keeps list-item fenced code as one rendered block", () => {
  const rendered = renderFallbackMarkdown([
    "- ```r linenums=\"1\"",
    "  graph <- gss |> ",
    "  select(variable1_here)",
    "  ```",
  ].join("\n"));

  assert.match(rendered.html, /<ul data-source-start="0" data-source-end="3"><li data-source-start="0" data-source-end="3"><div class="language-r highlight" data-source-start="0" data-source-end="3">/);
  assert.match(rendered.html, /<code class="language-r">graph &lt;- gss \|&gt; \nselect\(variable1_here\)\n<\/code>/);
  assert.doesNotMatch(rendered.html, /```r/);
  assert.deepEqual(rendered.blocks, [{ start: 0, end: 3 }]);
});

test("table aliases keep the label, target and adjacent description", () => {
  const rendered = renderFallbackMarkdown([
    "- | Control | What it does |",
    "  | --- | --- |",
    "  | **[[Manual saving|Save]] button** | Writes a new project file. |",
    "  | [[Manual saving\\|Save]] | [[Undo|Back]] |",
  ].join("\n"));
  assert.equal(rendered.html.match(/<td>/g)?.length, 4);
  assert.equal(rendered.html.match(/data-keyword="Manual saving"[^>]*>Save<\/span>/g)?.length, 2);
  assert.match(rendered.html, /<strong><span[^>]+>Save<\/span> button<\/strong><\/td><td>Writes a new project file\.<\/td>/);
});

test("fallback markdown renders list-item tables as one table block", () => {
  const rendered = renderFallbackMarkdown([
    "- | id | score |",
    "  |:---|------:|",
    "  | 1  | 4.67  |",
  ].join("\n"));

  assert.match(rendered.html, /<ul data-source-start="0" data-source-end="2"><li data-source-start="0" data-source-end="2"><table data-source-start="0" data-source-end="2">/);
  assert.match(rendered.html, /<thead><tr><th>id<\/th><th>score<\/th><\/tr><\/thead>/);
  assert.match(rendered.html, /<tbody><tr><td>1<\/td><td>4\.67<\/td><\/tr><\/tbody>/);
});

test("fallback markdown preserves bullet raw iframe and video media blocks", () => {
  const rendered = renderFallbackMarkdown([
    "- <iframe id=\"ytplayer\" width=\"640\" height=\"360\"",
    "  src=\"https://www.youtube.com/embed/M7lc1UVf-VE?autoplay=1&origin=http://example.com\"",
    "  frameborder=\"0\"></iframe>",
    "",
    "- <video width=\"640\" height=\"360\" controls>",
    "  <source src=\"/assets/attachments/analyzing-arguments.mp4\" type=\"video/mp4\">",
    "</video>",
  ].join("\n"));

  assert.match(rendered.html, /<ul data-source-start="0" data-source-end="2"><li data-source-start="0" data-source-end="2"><div class="wl-sec-html-embed"/);
  assert.match(rendered.html, /<iframe id="ytplayer" width="640" height="360"/);
  assert.match(rendered.html, /src="https:\/\/www\.youtube-nocookie\.com\/embed\/M7lc1UVf-VE"/);
  assert.doesNotMatch(rendered.html, /autoplay=1|origin=http:\/\/example\.com|&lt;iframe/);
  assert.match(rendered.html, /<video width="640" height="360" controls>/);
  assert.match(rendered.html, /<source src="\/assets\/attachments\/analyzing-arguments\.mp4" type="video\/mp4">/);
  assert.doesNotMatch(rendered.html, /&lt;video/);
});
