import test from "node:test";
import assert from "node:assert/strict";
import { applyHeadingLevel } from "../out/headingLevel.js";

test("plain text becomes a heading of the requested level", () => {
  assert.deepEqual(applyHeadingLevel(["Topic"], 2), ["## Topic"]);
});

test("an existing heading changes to the requested level", () => {
  assert.deepEqual(applyHeadingLevel(["# Topic"], 3), ["### Topic"]);
  assert.deepEqual(applyHeadingLevel(["###### Topic"], 1), ["# Topic"]);
});

test("the same level again removes the heading", () => {
  assert.deepEqual(applyHeadingLevel(["## Topic"], 2), ["Topic"]);
});

test("a top-level bullet becomes a heading without its marker", () => {
  assert.deepEqual(applyHeadingLevel(["- Topic"], 2), ["## Topic"]);
  assert.deepEqual(applyHeadingLevel(["3. Topic"], 1), ["# Topic"]);
});

test("wikilinks and inline markup in the heading text are kept", () => {
  assert.deepEqual(applyHeadingLevel(["[[Topic]] and **more**"], 3), ["### [[Topic]] and **more**"]);
});

test("up to three leading spaces are dropped, as Markdown allows", () => {
  assert.deepEqual(applyHeadingLevel(["   ## Topic"], 1), ["# Topic"]);
});

test("indented lines such as nested bullets are left alone", () => {
  assert.deepEqual(applyHeadingLevel(["    - Child"], 2), ["    - Child"]);
  assert.deepEqual(applyHeadingLevel(["\tChild"], 2), ["\tChild"]);
});

test("a blank line on its own becomes an empty heading ready for typing", () => {
  assert.deepEqual(applyHeadingLevel([""], 2), ["## "]);
});

test("blank lines inside a multi-line selection stay blank", () => {
  assert.deepEqual(applyHeadingLevel(["One", "", "Two"], 2), ["## One", "", "## Two"]);
});

test("a mixed selection is set to the level, not toggled off", () => {
  assert.deepEqual(applyHeadingLevel(["## One", "Two"], 2), ["## One", "## Two"]);
});

test("a selection already at the level is toggled off together", () => {
  assert.deepEqual(applyHeadingLevel(["## One", "## Two"], 2), ["One", "Two"]);
});

test("a line of only hashes is treated as an empty heading", () => {
  assert.deepEqual(applyHeadingLevel(["##"], 3), ["### "]);
});

test("hashtags that are not headings are kept as text", () => {
  assert.deepEqual(applyHeadingLevel(["#tag in text"], 2), ["## #tag in text"]);
});

test("levels outside 1 to 6 are rejected", () => {
  assert.throws(() => applyHeadingLevel(["Topic"], 7), /level 7/);
  assert.throws(() => applyHeadingLevel(["Topic"], 0), /level 0/);
});
