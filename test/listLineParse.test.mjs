import test from "node:test";
import assert from "node:assert/strict";
import {
  blankLineEnterReplacement,
  continuationText,
  findFenceBlockRange,
  findIndentableBlockRange,
  findIndentableSelectionBlockRange,
  findTableBlockRange,
  indentLineRange,
  indentListLine,
  indentListLinesInRange,
  indentPastedLinesForList,
  isBlankListLine,
  isListTableOpenerLine,
  isTableRowLine,
  outdentLineRange,
  outdentListLine,
  outdentListLinesInRange,
  parseListLine,
  realignListFenceContinuationLines,
  realignListTableContinuationLines,
  splitListLineOnEnter,
  tablePasteForListLine,
} from "../out/listLineParse.js";

test("continuationText increments numbered siblings at same indent", () => {
  assert.equal(
    continuationText("1. After recoding (creating a new variable), the data will include one more variable."),
    "2. ",
  );
  assert.equal(
    continuationText("    1. Instead, we often customize the values of variables for our needs."),
    "    2. ",
  );
});

test("continuationText repeats bullet markers at same indent", () => {
  assert.equal(continuationText("- dsadas"), "- ");
  assert.equal(continuationText("    - child"), "    - ");
});

test("splitListLineOnEnter splits bullet item at cursor into siblings", () => {
  const line =
    "- The demand for immigrant labor causes migration. Labor markets are divided into a primary sector.";
  const splitAt = line.indexOf("Labor markets");
  assert.deepEqual(splitListLineOnEnter(line, splitAt), {
    firstLine: "- The demand for immigrant labor causes migration.",
    secondLine: "- Labor markets are divided into a primary sector.",
  });
});

test("splitListLineOnEnter splits numbered item at cursor into siblings", () => {
  const line = "1. First sentence. Second sentence continues here.";
  const splitAt = line.indexOf("Second");
  assert.deepEqual(splitListLineOnEnter(line, splitAt), {
    firstLine: "1. First sentence.",
    secondLine: "2. Second sentence continues here.",
  });
});

test("splitListLineOnEnter returns undefined at end of line or with no trailing content", () => {
  const line = "- only one item";
  assert.equal(splitListLineOnEnter(line, line.length), undefined);
  assert.equal(splitListLineOnEnter(line, 2), undefined);
  assert.equal(splitListLineOnEnter("- foo", 5), undefined);
});

test("indentListLine deepens indent and restarts numbered children at 1", () => {
  assert.equal(
    indentListLine("2. Recoding means creating a new variable using the values of an original variable."),
    "    1. Recoding means creating a new variable using the values of an original variable.",
  );
  assert.equal(indentListLine("- dsadas"), "    - dsadas");
});

test("outdentListLine removes one indent step", () => {
  assert.equal(outdentListLine("    - child"), "- child");
  assert.equal(outdentListLine("    1. nested"), "1. nested");
});

test("indentListLinesInRange indents every selected list line together", () => {
  const input = [
    "- Summary statistics is used to obtain quick summaries of variables.",
    "    - For [[categorical]] variables, we use:",
    "        - [[Frequency table]]",
    "        - [[Bar graph]]",
    "    - For [[continuous]] variables, we use:",
    "        - [[Descriptive table]]",
    "        - [[Histogram graph]]",
  ];
  const { lines, changed } = indentListLinesInRange(input);
  assert.equal(changed, true);
  assert.deepEqual(lines, [
    "    - Summary statistics is used to obtain quick summaries of variables.",
    "        - For [[categorical]] variables, we use:",
    "            - [[Frequency table]]",
    "            - [[Bar graph]]",
    "        - For [[continuous]] variables, we use:",
    "            - [[Descriptive table]]",
    "            - [[Histogram graph]]",
  ]);
});

test("outdentListLinesInRange outdents every selected list line together", () => {
  const input = [
    "        - [[Frequency table]]",
    "        - [[Bar graph]]",
  ];
  const { lines, changed } = outdentListLinesInRange(input);
  assert.equal(changed, true);
  assert.deepEqual(lines, ["    - [[Frequency table]]", "    - [[Bar graph]]"]);
});

test("isBlankListLine detects marker-only lines", () => {
  assert.equal(isBlankListLine("    2. "), true);
  assert.equal(isBlankListLine("- "), true);
  assert.equal(isBlankListLine("- text"), false);
});

test("parseListLine splits indent marker and content", () => {
  assert.deepEqual(parseListLine("1. top"), {
    indent: "",
    bulletChar: undefined,
    number: 1,
    content: "top",
  });
});

const bulletPrior = [
  "- It is rare that we use variables as they are in our analyses.",
  "    - Instead, we often customize the values of variables for our needs.",
  "- Recoding means creating a new variable using the values of an original variable.",
  "    - After recoding (creating a new variable), the data will include one more variable.",
  "        - dasda",
];

test("blankLineEnterReplacement outdents nested blank bullets one level", () => {
  assert.equal(blankLineEnterReplacement("        - ", bulletPrior), "    - ");
  assert.equal(blankLineEnterReplacement("    - ", bulletPrior), "- ");
});

test("blankLineEnterReplacement clears top-level blank bullet", () => {
  assert.equal(blankLineEnterReplacement("- ", bulletPrior), "");
});

test("blankLineEnterReplacement outdents nested blank numbers one level", () => {
  const prior = [
    "1. It is rare that we use variables as they are in our analyses.",
    "    1. Instead, we often customize the values of variables for our needs.",
    "2. Recoding means creating a new variable using the values of an original variable.",
    "    1. After recoding (creating a new variable), the data will include one more variable.",
  ];
  assert.equal(blankLineEnterReplacement("    2. ", prior), "3. ");
  assert.equal(
    blankLineEnterReplacement("        2. ", [...prior, "        1. nested item"]),
    "    2. ",
  );
});

test("blankLineEnterReplacement clears top-level blank number", () => {
  const prior = ["1. first", "2. second"];
  assert.equal(blankLineEnterReplacement("3. ", [...prior, "3. "]), "");
});

test("indentPastedLinesForList formats a blank bullet table paste for insert", () => {
  const pasted = [
    "| value | value label | frq  | raw.prc | ==valid.prc== | cum.prc |",
    "|-------|-------------|------|---------|---------------|---------|",
    "| 1     | Better      | 1175 | 29.48   | **29.70**     | 29.70   |",
  ].join("\n");
  const out = indentPastedLinesForList("    - ", pasted);
  assert.equal(
    out,
    [
      "| value | value label | frq  | raw.prc | ==valid.prc== | cum.prc |",
      "      |-------|-------------|------|---------|---------------|---------|",
      "      | 1     | Better      | 1175 | 29.48   | **29.70**     | 29.70   |",
    ].join("\n"),
  );
});

test("tablePasteForListLine replaces a blank bullet line with the marital table", () => {
  const pasted = [
    "| Variable name | Variable label | Variable type | Question wording and response categories |",
    "  |---|---|---|---|",
    "  | `marital`| Respondents' marital status | Nominal | Are you currently — married, widowed, divorced, separated, or have you never been married?<br><br>*(1: Married; 2: Widowed; 3: Divorced; 4: Separated; 5: Never married)* |",
  ].join("\n");
  const out = tablePasteForListLine("    - ", pasted);
  assert.equal(out?.replaceWholeLine, true);
  assert.equal(
    out?.text,
    [
      "    - | Variable name | Variable label | Variable type | Question wording and response categories |",
      "      |---|---|---|---|",
      "      | `marital`| Respondents' marital status | Nominal | Are you currently — married, widowed, divorced, separated, or have you never been married?<br><br>*(1: Married; 2: Widowed; 3: Divorced; 4: Separated; 5: Never married)* |",
    ].join("\n"),
  );
});

test("indentPastedLinesForList strips clipboard continuation indent before aligning", () => {
  const pasted = "| A | B |\n  |---|---|\n  | 1 | 2 |";
  const out = indentPastedLinesForList("    - ", pasted);
  assert.equal(out, "| A | B |\n      |---|---|\n      | 1 | 2 |");
});

test("indentPastedLinesForList handles CR-only clipboard newlines", () => {
  const pasted = "| A | B |\r|---|---|\r| 1 | 2 |";
  const out = indentPastedLinesForList("    - ", pasted);
  assert.equal(out, "| A | B |\n      |---|---|\n      | 1 | 2 |");
});

test("indentPastedLinesForList aligns markdown table rows under a blank bullet", () => {
  const line = "    - ";
  const pasted = [
    "| Variable name | Variable label |",
    "|---|---|",
    "| `marital`| Respondents' marital status |",
  ].join("\n");
  const out = indentPastedLinesForList(line, pasted);
  assert.equal(
    out,
    [
      "| Variable name | Variable label |",
      "      |---|---|",
      "      | `marital`| Respondents' marital status |",
    ].join("\n"),
  );
});

test("indentPastedLinesForList aligns markdown table rows under a prose list line", () => {
  const line = "- [[Search]] the variable name, `marital`, in page.";
  const pasted = "| A |\n|---|---|\n| 1 |";
  const out = indentPastedLinesForList(line, pasted);
  assert.equal(out, "| A |\n  |---|---|\n  | 1 |");
});

test("indentPastedLinesForList indents under nested list markers", () => {
  const line = "    - ";
  const pasted = "| A | B |\n|---|---|\n| 1 | 2 |";
  const out = indentPastedLinesForList(line, pasted);
  assert.equal(
    out,
    "| A | B |\n      |---|---|\n      | 1 | 2 |",
  );
});

test("indentLineRange indents every line in a list-item fence block", () => {
  const lines = [
    "- ```r",
    "source()",
    "(function(){})()",
    "```",
  ];
  const updated = indentLineRange(lines, 0, 3);
  assert.equal(updated[0], "    - ```r");
  assert.equal(updated[1], "    source()");
  assert.equal(updated[2], "    (function(){})()");
  assert.equal(updated[3], "    ```");
});

test("indentLineRange aligns previously unindented fence content with nested opener", () => {
  const lines = [
    "        - ```r",
    "graph <- gss |> ",
    "select(variable1_here)",
    "        ```",
  ];
  assert.deepEqual(indentLineRange(lines, 0, 3), [
    "            - ```r",
    "            graph <- gss |> ",
    "            select(variable1_here)",
    "            ```",
  ]);
});

test("findListFenceBlockRange locates block from content line", () => {
  const lines = ["intro", "- ```r", "code", "```", "after"];
  assert.deepEqual(findFenceBlockRange(lines, 2), { start: 1, end: 3 });
});

test("findTableBlockRange includes list opener and continuation rows", () => {
  const lines = [
    "intro",
    "    - | A | B |",
    "    |---|---|",
    "    | 1 | 2 |",
    "after",
  ];
  assert.deepEqual(findTableBlockRange(lines, 2), { start: 1, end: 3 });
});

test("findTableBlockRange handles top-level list table", () => {
  const lines = [
    "- | Outcome | p |",
    "|---|---|",
    "| value | 0.01 |",
  ];
  assert.deepEqual(findTableBlockRange(lines, 1), { start: 0, end: 2 });
});

test("findIndentableBlockRange indents image line", () => {
  const lines = ["text", "- ![alt](img.png){ width=\"500\" }", "after"];
  assert.deepEqual(findIndentableBlockRange(lines, 1), { start: 1, end: 1 });
});

test("findFenceBlockRange handles mermaid under a bullet", () => {
  const lines = ["    - ```mermaid", "    graph TD", "    A-->B", "    ```"];
  assert.deepEqual(findFenceBlockRange(lines, 2), { start: 0, end: 3 });
});

test("findIndentableSelectionBlockRange matches a selected table block", () => {
  const lines = [
    "intro",
    "- | A | B |",
    "  |---|---|",
    "  | 1 | 2 |",
    "after",
  ];
  assert.deepEqual(findIndentableSelectionBlockRange(lines, 0, 3), undefined);
  assert.deepEqual(findIndentableSelectionBlockRange(lines, 1, 3), { start: 1, end: 3 });
  assert.deepEqual(findIndentableSelectionBlockRange(lines, 2, 2), { start: 1, end: 3 });
});

test("findIndentableSelectionBlockRange matches a selected fenced code block", () => {
  const lines = [
    "- ```r",
    "  ## this is code, not a heading",
    "  x <- 1",
    "  ```",
  ];
  assert.deepEqual(findIndentableSelectionBlockRange(lines, 0, 3), { start: 0, end: 3 });
  assert.deepEqual(findIndentableSelectionBlockRange(lines, 1, 2), { start: 0, end: 3 });
});

test("outdentLineRange reverses indentLineRange", () => {
  const lines = ["    - ```r", "    code", "    ```"];
  const outdented = outdentLineRange(lines, 0, 2);
  assert.deepEqual(outdented, ["- ```r", "code", "```"]);
});

test("realignListTableContinuationLines fixes native paste indent on table rows", () => {
  const opener = "    - | Variable name | Variable label |";
  const rows = [
    "  |---|---|---|---|",
    "  | `marital`| Respondents' marital status | Nominal | ... |",
  ];
  const fixed = realignListTableContinuationLines(opener, rows);
  assert.deepEqual(fixed, [
    "      |---|---|---|---|",
    "      | `marital`| Respondents' marital status | Nominal | ... |",
  ]);
});

test("realignListFenceContinuationLines fixes pasted mermaid/code fence indentation", () => {
  const opener = "    - ```mermaid";
  const pasted = [
    "flowchart LR",
    "    A --> B",
    "",
    "```",
  ];
  assert.deepEqual(realignListFenceContinuationLines(opener, pasted), [
    "    flowchart LR",
    "        A --> B",
    "",
    "    ```",
  ]);
});

test("isListTableOpenerLine detects a bullet line that starts a table", () => {
  assert.equal(isListTableOpenerLine("    - | A | B |"), true);
  assert.equal(isListTableOpenerLine("    - "), false);
});

test("indentPastedLinesForList leaves single-line paste unchanged", () => {
  assert.equal(indentPastedLinesForList("- item", "one line"), undefined);
});
