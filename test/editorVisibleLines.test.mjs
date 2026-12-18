import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getBottomVisibleLine,
  getTopVisibleLine,
} from "../out/editorVisibleLines.js";
import {
  alignedFigureTarget,
  editorScrollTarget,
  figureScrollTarget,
  fractionalRevealRange,
  shouldSyncEditorTarget,
} from "../out/scrollSync.js";

function mockEditor({ lines, visibleStart, visibleEnd, activeLine, activeCharacter = 0 }) {
  const document = {
    lineCount: lines.length,
    lineAt(line) {
      return { text: lines[line] ?? "" };
    },
  };
  return {
    document,
    visibleRanges: [
      {
        start: { line: visibleStart.line, character: visibleStart.character ?? 0 },
        end: { line: visibleEnd.line, character: visibleEnd.character ?? 0 },
      },
    ],
    selection: {
      active: { line: activeLine, character: activeCharacter },
    },
  };
}

describe("editorVisibleLines", () => {
  it("returns fractional top line based on character progress", () => {
    const editor = mockEditor({
      lines: ["abcdef", "ghij"],
      visibleStart: { line: 0, character: 3 },
      visibleEnd: { line: 1, character: 0 },
      activeLine: 0,
    });
    const top = getTopVisibleLine(editor);
    assert.ok(top !== undefined);
    assert.ok(Math.abs(top - 0.375) < 0.01);
  });

  it("returns fractional bottom line based on character progress", () => {
    const editor = mockEditor({
      lines: ["abcdef", "ghij"],
      visibleStart: { line: 0, character: 0 },
      visibleEnd: { line: 0, character: 3 },
      activeLine: 0,
    });
    const bottom = getBottomVisibleLine(editor);
    assert.ok(bottom !== undefined);
    assert.ok(Math.abs(bottom - 0.375) < 0.01);
  });
});

describe("scrolling within an image source line", () => {
  const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`);
  lines[34] = "    - ![Working hypothesis](../assets/working-hypothesis.png)";
  function at(line, bottom, character = 0) {
    const editor = mockEditor({
      lines,
      visibleStart: { line, character },
      visibleEnd: { line: bottom },
      activeLine: 14,
    });
    return { editor, target: editorScrollTarget(editor, false) };
  }

  it("starts at the top of the image and restores the next text line on exit", () => {
    const before = at(33, 50);
    const entry = at(34, 51);
    const next = at(35, 53);
    assert.equal(figureScrollTarget(entry.editor, entry.target, before.target, "visible").line, 34);
    assert.equal(figureScrollTarget(next.editor, next.target, entry.target, "visible").line, 35);
  });

  it("uses a small range change at the bottom to reach halfway with the same top line", () => {
    const first = at(34, 51);
    const second = at(34, 52);
    const middle = figureScrollTarget(second.editor, second.target, first.target, "visible");
    assert.equal(middle.line, 34.5);
    assert.equal(shouldSyncEditorTarget(first.target, middle, false), true);
    assert.equal(figureScrollTarget(first.editor, first.target, middle, "visible").line, 34);
    assert.equal(figureScrollTarget(first.editor, first.target, middle, "selection").line, 34.5);
  });

  it("leaves normal prose and large viewport changes at their regular positions", () => {
    const prose = at(35, 52);
    const larger = at(34, 57);
    assert.equal(figureScrollTarget(prose.editor, prose.target, at(35, 51).target, "visible").line, 35);
    assert.equal(figureScrollTarget(larger.editor, larger.target, at(34, 51).target, "visible").line, 34);
  });

  it("reaches halfway by command without a visible-range change", () => {
    const { editor, target } = at(34, 51);
    const middle = figureScrollTarget(editor, target, target, "command");
    assert.equal(middle.line, 34.5);
    assert.equal(middle.viewportTop, 34);
  });

  it("keeps the editor still as the preview crosses the same image, then follows the next text", () => {
    const { editor, target } = at(34, 51);
    for (const line of [34.08, 34.5, 34.92, 34.35]) {
      const aligned = alignedFigureTarget(editor, target, line);
      assert.equal(aligned.line, line);
      assert.equal(aligned.viewportTop, 34);
      assert.equal(figureScrollTarget(editor, target, aligned, "visible").line, line);
      assert.equal(figureScrollTarget(editor, target, aligned, "selection").line, line);
      assert.equal(figureScrollTarget(editor, at(35, 52).target, aligned, "visible").line, 35);
    }
    assert.equal(alignedFigureTarget(editor, target, 35), undefined);
    assert.equal(alignedFigureTarget(editor, at(35, 52).target, 35.5), undefined);
  });
});

describe("editorScrollTarget", () => {
  it("uses top visible line for selection-driven sync", () => {
    const editor = mockEditor({
      lines: Array.from({ length: 20 }, (_, index) => `line ${index}`),
      visibleStart: { line: 4, character: 0 },
      visibleEnd: { line: 14, character: 0 },
      activeLine: 9,
    });
    const target = editorScrollTarget(editor, true);
    assert.equal(target?.line, 4);
    assert.equal(target?.topRatio, 0);
    assert.equal(target?.viewportTop, 4);
  });

  it("uses top visible line with topRatio=0 for wheel sync", () => {
    const editor = mockEditor({
      lines: Array.from({ length: 30 }, (_, index) => `line ${index}`),
      visibleStart: { line: 10, character: 0 },
      visibleEnd: { line: 20, character: 0 },
      activeLine: 15,
    });
    const target = editorScrollTarget(editor, false);
    assert.equal(target?.line, 10);
    assert.equal(target?.topRatio, 0);
    assert.equal(target?.viewportTop, 10);
  });

  it("wheel sync tracks viewport top even when cursor stays on another line", () => {
    const editor = mockEditor({
      lines: Array.from({ length: 40 }, (_, index) => `line ${index}`),
      visibleStart: { line: 5, character: 0 },
      visibleEnd: { line: 15, character: 0 },
      activeLine: 13,
    });
    const target = editorScrollTarget(editor, false);
    assert.equal(target?.line, 5);
    assert.equal(target?.topRatio, 0);
    assert.equal(target?.viewportTop, 5);
  });

  it("pins to file start when top visible line is zero", () => {
    const editor = mockEditor({
      lines: Array.from({ length: 10 }, (_, index) => `line ${index}`),
      visibleStart: { line: 0, character: 0 },
      visibleEnd: { line: 4, character: 0 },
      activeLine: 0,
    });
    const target = editorScrollTarget(editor, false);
    assert.equal(target?.line, 0);
  });

  it("keeps following the top visible line when the viewport reaches end of file", () => {
    const editor = mockEditor({
      lines: Array.from({ length: 71 }, (_, index) => `line ${index}`),
      visibleStart: { line: 43, character: 0 },
      visibleEnd: { line: 70, character: 0 },
      activeLine: 43,
    });
    const target = editorScrollTarget(editor, false);
    assert.equal(target?.line, 43);
    assert.equal(target?.viewportTop, 43);
  });

  it("shouldSyncEditorTarget re-syncs when topRatio moves on the same line", () => {
    const last = { line: 42, topRatio: 0.3, viewportTop: 40 };
    const next = { line: 42, topRatio: 0.55, viewportTop: 40 };
    assert.equal(shouldSyncEditorTarget(last, next, true), true);
    assert.equal(shouldSyncEditorTarget(last, { line: 42, topRatio: 0.305, viewportTop: 40 }, true), false);
  });

  it("shouldSyncEditorTarget re-syncs when viewport moves after topRatio saturates", () => {
    const last = { line: 88, topRatio: 0, viewportTop: 85 };
    const next = { line: 88, topRatio: 0, viewportTop: 92 };
    assert.equal(shouldSyncEditorTarget(last, next, true), true);
  });

  it("wheel sync preserves small fractional viewport movement", () => {
    const last = { line: 153.05, topRatio: 0, viewportTop: 153.05 };
    const next = { line: 153.08, topRatio: 0, viewportTop: 153.08 };
    assert.equal(shouldSyncEditorTarget(last, next, false), true);
    assert.equal(shouldSyncEditorTarget(last, { ...last }, false), false);
    assert.equal(
      shouldSyncEditorTarget(last, { line: 154, topRatio: 0, viewportTop: 154 }, false),
      true,
    );
  });
});

describe("fractionalRevealRange", () => {
  it("preserves fractional preview positions as editor characters", () => {
    const range = fractionalRevealRange(43.625, 71, () => "x".repeat(80));
    assert.deepEqual(range, {
      startLine: 43,
      startCharacter: 50,
      endLine: 44,
      endCharacter: 0,
    });
  });

  it("clamps positions beyond the document to its final line", () => {
    const range = fractionalRevealRange(90, 71, () => "unused");
    assert.deepEqual(range, {
      startLine: 70,
      startCharacter: 0,
      endLine: 70,
      endCharacter: 0,
    });
  });
});
