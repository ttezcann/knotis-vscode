import test from "node:test";
import assert from "node:assert/strict";
import {
  fromBulletList,
  fromNumberedList,
  toBulletList,
  toNumberedList,
  toggleBulletList,
  toggleNumberedList,
} from "../out/listTransform.js";

test("toBulletList converts numbered lines to dashes (user example 1)", () => {
  const input = [
    "1. We will create a descriptive table for the `educ` variable, then interpret it.",
    "2. We want to make sure that `educ` is a continuous variable.",
    "3. [[Search]] the variable name, `educ`, in [Variables in GSS](../resources/variables-in-gss.md) page.",
  ];
  const out = toBulletList(input);
  assert.deepEqual(out, [
    "- We will create a descriptive table for the `educ` variable, then interpret it.",
    "- We want to make sure that `educ` is a continuous variable.",
    "- [[Search]] the variable name, `educ`, in [Variables in GSS](../resources/variables-in-gss.md) page.",
  ]);
});

test("toBulletList strips existing bullet markers", () => {
  const out = toBulletList(["- one", "* two", "+ three"]);
  assert.deepEqual(out, ["- one", "- two", "- three"]);
});

test("toBulletList preserves indentation and adds markers on blank lines", () => {
  const out = toBulletList(["parent", "", "  child"]);
  assert.deepEqual(out, ["- parent", "- ", "  - child"]);
});

test("toBulletList adds a marker on a whitespace-only line", () => {
  assert.deepEqual(toBulletList(["    "]), ["    - "]);
});

test("toBulletList makes selected markdown table one list item", () => {
  const input = [
    "| respondent id | marital           | maritalgroups",
    "|---------------|-------------------|----------------------",
    "| 1             | 1 (married)       | 1 (married)",
    "| 2             | 2 (widowed)       | 2 (formerly in union)",
  ];
  assert.deepEqual(toBulletList(input), [
    "- | respondent id | marital           | maritalgroups",
    "  |---------------|-------------------|----------------------",
    "  | 1             | 1 (married)       | 1 (married)",
    "  | 2             | 2 (widowed)       | 2 (formerly in union)",
  ]);
});

test("toBulletList makes selected fenced code one list item", () => {
  const input = [
    '```r linenums="1"',
    "gss$new_variable_here <-",
    "  mutate(x = 1)",
    "rec(gss$original_variable_here)",
    "```",
  ];
  assert.deepEqual(toBulletList(input), [
    '- ```r linenums="1"',
    "gss$new_variable_here <-",
    "  mutate(x = 1)",
    "rec(gss$original_variable_here)",
    "```",
  ]);
});

test("toBulletList keeps nested structured block visual indentation", () => {
  const input = [
    "    | A | B |",
    "    |---|---|",
    "    | 1 | 2 |",
  ];
  assert.deepEqual(toBulletList(input), [
    "    - | A | B |",
    "      |---|---|",
    "      | 1 | 2 |",
  ]);
});

test("toggleBulletList strips a structured bullet block as one item", () => {
  const input = [
    "- | A | B |",
    "  |---|---|",
    "  | 1 | 2 |",
  ];
  assert.deepEqual(toggleBulletList(input), [
    "| A | B |",
    "|---|---|",
    "| 1 | 2 |",
  ]);
});

test("toNumberedList emits per-level numbering with indentation (user example 2)", () => {
  const input = [
    "- In Brief Perceived Ethnic Discrimination Questionnaire questionnaire:",
    "    - The response category is: **1:** Never; **2:** Rarely.",
    "    - However, in GSS and in many other datasets, this is not always the case.",
  ];
  const out = toNumberedList(input);
  assert.deepEqual(out, [
    "1. In Brief Perceived Ethnic Discrimination Questionnaire questionnaire:",
    "    1. The response category is: **1:** Never; **2:** Rarely.",
    "    2. However, in GSS and in many other datasets, this is not always the case.",
  ]);
});

test("toNumberedList restarts numbering for a new top-level item", () => {
  const input = ["- a", "- b", "  - b1", "  - b2", "- c"];
  const out = toNumberedList(input);
  assert.deepEqual(out, ["1. a", "2. b", "  1. b1", "  2. b2", "3. c"]);
});

test("toNumberedList pops deeper levels when returning to a parent", () => {
  const input = ["- top", "    - deep1", "    - deep2", "- back"];
  const out = toNumberedList(input);
  assert.deepEqual(out, ["1. top", "    1. deep1", "    2. deep2", "2. back"]);
});

test("toNumberedList handles three-level nesting", () => {
  const input = ["- l1", "  - l2", "    - l3", "  - l2b"];
  const out = toNumberedList(input);
  assert.deepEqual(out, ["1. l1", "  1. l2", "    1. l3", "  2. l2b"]);
});

test("transforms add markers on blank lines", () => {
  assert.deepEqual(toBulletList(["", ""]), ["- ", "- "]);
  assert.deepEqual(toNumberedList(["", ""]), ["1. ", "2. "]);
  assert.deepEqual(toNumberedList(["- a", "", "- b"]), ["1. a", "2. ", "3. b"]);
});

test("toBulletList strips decimal-hierarchy markers", () => {
  const out = toBulletList(["1. a", "1.1. b"]);
  assert.deepEqual(out, ["- a", "- b"]);
});

test("toggleBulletList strips bullets when selection is already bulleted", () => {
  assert.deepEqual(toggleBulletList(["- one"]), ["one"]);
  assert.deepEqual(toggleBulletList(["- one", "- two", "- three"]), ["one", "two", "three"]);
  assert.deepEqual(toggleBulletList(["    - nested"]), ["    nested"]);
  assert.deepEqual(toggleBulletList(["    - "]), ["    "]);
});

test("toggleBulletList converts plain lines to bullets", () => {
  assert.deepEqual(toggleBulletList(["one"]), ["- one"]);
  assert.deepEqual(toggleBulletList(["one", "two"]), ["- one", "- two"]);
});

test("toggleBulletList does not strip when lines are mixed", () => {
  assert.deepEqual(toggleBulletList(["- one", "two"]), ["- one", "- two"]);
});

test("toggleNumberedList strips numbers when selection is already numbered", () => {
  assert.deepEqual(toggleNumberedList(["1. one"]), ["one"]);
  assert.deepEqual(toggleNumberedList(["1. one", "2. two", "3. three"]), ["one", "two", "three"]);
  assert.deepEqual(toggleNumberedList(["    1. nested"]), ["    nested"]);
});

test("toggleNumberedList converts plain lines to numbers", () => {
  assert.deepEqual(toggleNumberedList(["one"]), ["1. one"]);
  assert.deepEqual(toggleNumberedList(["one", "two"]), ["1. one", "2. two"]);
});

test("toggleNumberedList does not strip when lines are mixed", () => {
  assert.deepEqual(toggleNumberedList(["1. one", "two"]), ["1. one", "2. two"]);
});

test("fromBulletList and fromNumberedList leave plain lines unchanged", () => {
  assert.deepEqual(fromBulletList(["plain"]), ["plain"]);
  assert.deepEqual(fromNumberedList(["plain"]), ["plain"]);
});
