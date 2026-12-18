import * as vscode from "vscode";
import { getBottomVisibleLine, getTopVisibleLine } from "./editorVisibleLines";
import { isImageLine } from "./listLineParse";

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
  viewportBottom?: number;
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

  // The viewport drives both wheel and cursor sync. Reading the selection
  // instead would move the preview while the editor is still in place.
  void preferSelection;
  return { line: topLine, topRatio: 0, viewportTop: topLine, viewportBottom: getBottomVisibleLine(editor) };
}

/** Re-revealing the same image for each preview pixel can move the editor
 * when the sticky header reserve falls inside a wrapped line below it. */
export function alignedFigureTarget(
  editor: vscode.TextEditor,
  viewport: EditorScrollTarget,
  previewLine: number,
): EditorScrollTarget | undefined {
  const row = Math.floor(viewport.viewportTop ?? viewport.line);
  if (Math.floor(previewLine) === row && isImageLine(editor.document.lineAt(row).text)) {
    return { ...viewport, line: previewLine };
  }
  return undefined;
}

export function figureScrollTarget(
  editor: vscode.TextEditor,
  current: EditorScrollTarget,
  previous: EditorScrollTarget | undefined,
  source: "visible" | "selection" | "command",
): EditorScrollTarget {
  const top = current.viewportTop ?? current.line;
  const row = Math.floor(top);
  if (!isImageLine(editor.document.lineAt(row).text)) {
    return current;
  }
  const halfway = row + 0.5;
  if (source === "command") {
    return { ...current, line: halfway };
  }
  const lastTop = previous?.viewportTop;
  if (!previous || lastTop === undefined || Math.floor(lastTop) !== row) {
    return current;
  }
  if (top !== lastTop) {
    // Wrapped rows already provide finer positions. Keep moving in the same
    // direction when a wrapped row follows an inferred halfway position.
    const line = top > lastTop ? Math.max(top, previous.line) : Math.min(top, previous.line);
    return { ...current, line };
  }
  // VS Code sometimes reports movement at the bottom while the top is still
  // on the same row. Use that extra step to pass halfway through the image.
  if (source === "visible" && Number.isInteger(top) &&
      current.viewportBottom !== undefined && previous.viewportBottom !== undefined) {
    const delta = current.viewportBottom - previous.viewportBottom;
    if (delta > 0 && delta < 2) {
      return { ...current, line: Math.max(halfway, previous.line) };
    }
    if (delta < 0 && delta > -2) {
      return { ...current, line: previous.line > halfway ? halfway : row };
    }
  }
  return { ...current, line: previous.line };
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
    return nextPos !== lastPos || next.line !== last.line;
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
