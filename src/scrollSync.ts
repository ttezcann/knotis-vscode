import * as vscode from "vscode";
import { getTopVisibleLine } from "./editorVisibleLines";

/** Minimum source-line delta before syncing again (Editor -> Preview). */
export const LINE_SYNC_THRESHOLD = 0.25;
export const WHEEL_LINE_SYNC_THRESHOLD = 0.05;
/** When the cursor is farther than this from the viewport top, wheel scroll drives sync. */
export const CURSOR_VIEWPORT_LAG_LINES = 2.5;
export const DEFAULT_SCROLL_TOP_RATIO = 0.372;

export interface EditorScrollTarget {
  line: number;
  topRatio?: number;
  /** Fractional top visible line — detects wheel scroll after topRatio saturates. */
  viewportTop?: number;
}

export interface FractionalRevealRange {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
}

/** Match VS Code's fractional source-line to editor-range conversion. */
export function fractionalRevealRange(
  line: number,
  lineCount: number,
  lineText: (line: number) => string,
): FractionalRevealRange {
  const normalizedLine = Math.max(0, line);
  const sourceLine = Math.floor(normalizedLine);
  if (sourceLine >= lineCount) {
    const lastLine = Math.max(0, lineCount - 1);
    return { startLine: lastLine, startCharacter: 0, endLine: lastLine, endCharacter: 0 };
  }

  const fraction = normalizedLine - sourceLine;
  const startCharacter = Math.floor(fraction * lineText(sourceLine).length);
  return {
    startLine: sourceLine,
    startCharacter,
    endLine: sourceLine + 1,
    endCharacter: 0,
  };
}

export function editorScrollTarget(
  editor: vscode.TextEditor,
  preferSelection: boolean,
): EditorScrollTarget | undefined {
  const topLine = getTopVisibleLine(editor);
  if (topLine === undefined) {
    return undefined;
  }

  // VS Code built-in markdown preview model: the preview follows the editor's
  // TOP visible line, top-aligned. This is true for both wheel/viewport scrolls
  // and cursor moves — the cursor position itself does not yank the preview, it
  // only re-syncs when the viewport actually moves. Combined with instant
  // (non-tweened) top-aligned scrolling in the webview, the preview tracks the
  // editor 1:1: no center anchor, no animation, no jumps.
  void preferSelection;
  if (topLine === 0) {
    return { line: 0, topRatio: 0, viewportTop: 0 };
  }
  return { line: topLine, topRatio: 0, viewportTop: topLine };
}

/** @deprecated use editorScrollTarget */
export function editorSyncLine(editor: vscode.TextEditor, preferSelection: boolean): number {
  return editorScrollTarget(editor, preferSelection)?.line ?? editor.selection.active.line;
}

export function shouldSyncLine(
  lastLine: number,
  nextLine: number,
  preferSelection = false,
): boolean {
  if (lastLine < 0) {
    return true;
  }
  const threshold = preferSelection ? LINE_SYNC_THRESHOLD : WHEEL_LINE_SYNC_THRESHOLD;
  return Math.abs(nextLine - lastLine) >= threshold;
}

/** Minimum viewport-position delta before re-syncing the same source line. */
export const TOP_RATIO_SYNC_THRESHOLD = 0.008;

export function shouldSyncEditorTarget(
  last: EditorScrollTarget | undefined,
  next: EditorScrollTarget,
  preferSelection: boolean,
): boolean {
  if (!last) {
    return true;
  }

  if (!preferSelection) {
    const lastPos = last.viewportTop ?? last.line;
    const nextPos = next.viewportTop ?? next.line;
    return nextPos !== lastPos;
  }

  if (shouldSyncLine(last.line, next.line, preferSelection)) {
    return true;
  }
  if (
    typeof last.topRatio === "number" &&
    typeof next.topRatio === "number" &&
    Math.abs(last.topRatio - next.topRatio) >= TOP_RATIO_SYNC_THRESHOLD
  ) {
    return true;
  }
  if (
    typeof last.viewportTop === "number" &&
    typeof next.viewportTop === "number" &&
    Math.abs(last.viewportTop - next.viewportTop) >= WHEEL_LINE_SYNC_THRESHOLD
  ) {
    return true;
  }
  return false;
}
