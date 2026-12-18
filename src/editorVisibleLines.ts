import * as vscode from "vscode";

/**
 * Fractional visible line at the top of the editor viewport.
 * Floor to get the real line number.
 */
export function getTopVisibleLine(editor: vscode.TextEditor): number | undefined {
  if (!editor.visibleRanges.length) {
    return undefined;
  }

  const firstVisiblePosition = editor.visibleRanges[0].start;
  const lineNumber = firstVisiblePosition.line;
  const line = editor.document.lineAt(lineNumber);
  const progress = firstVisiblePosition.character / (line.text.length + 2);
  return lineNumber + progress;
}

/**
 * Fractional visible line at the bottom of the editor viewport.
 * Floor to get the real line number.
 */
export function getBottomVisibleLine(editor: vscode.TextEditor): number | undefined {
  if (!editor.visibleRanges.length) {
    return undefined;
  }

  const endPosition = editor.visibleRanges[editor.visibleRanges.length - 1].end;
  const lineNumber = endPosition.line;
  let text = "";
  if (lineNumber < editor.document.lineCount) {
    text = editor.document.lineAt(lineNumber).text;
  }
  const progress = endPosition.character / (text.length + 2);
  return lineNumber + progress;
}
