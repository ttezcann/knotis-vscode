import test from "node:test";
import assert from "node:assert/strict";
import { blankFrontMatter } from "../out/frontMatter.js";

test("blankFrontMatter empties every front-matter line and keeps the line count", () => {
  const markdown = '---\ntitle: "Page"\ntags:\n  - Topic\n---\n# Heading\n- Item\n';
  const blanked = blankFrontMatter(markdown);
  assert.equal(blanked, "\n\n\n\n\n# Heading\n- Item\n");
  assert.equal(blanked.split("\n").length, markdown.split("\n").length);
});

test("blankFrontMatter keeps blank lines that follow the front matter", () => {
  assert.equal(blankFrontMatter("---\ntitle: Page\n---\n\n\n# Heading\n"), "\n\n\n\n\n# Heading\n");
});

test("blankFrontMatter preserves CRLF line endings", () => {
  assert.equal(blankFrontMatter("---\r\ntitle: Page\r\n---\r\n# Heading\r\n"), "\r\n\r\n\r\n# Heading\r\n");
});

test("blankFrontMatter leaves documents without front matter unchanged", () => {
  const markdown = "# Heading\n\n---\n\nText after a rule\n";
  assert.equal(blankFrontMatter(markdown), markdown);
});

test("blankFrontMatter leaves an unclosed opening rule unchanged", () => {
  const markdown = "---\ntitle: Page\n# Heading\n";
  assert.equal(blankFrontMatter(markdown), markdown);
});

test("blankFrontMatter only removes the first block, not later horizontal rules", () => {
  assert.equal(
    blankFrontMatter("---\ntitle: Page\n---\nIntro\n\n---\n\nMore\n---\n"),
    "\n\n\nIntro\n\n---\n\nMore\n---\n",
  );
});
