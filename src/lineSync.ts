import * as vscode from "vscode";
import { fractionalRevealRange } from "./scrollSync";

export interface LineAnchor {
  line: number;
  topRatio: number;
}

export function editorViewportAnchor(editor: vscode.TextEditor): LineAnchor {
  const visibleRange = editor.visibleRanges[0];
  const activeLine = editor.selection.active.line;

  if (!visibleRange) {
    return { line: activeLine, topRatio: 0 };
  }

  const line =
    activeLine >= visibleRange.start.line && activeLine <= visibleRange.end.line
      ? activeLine
      : visibleRange.start.line;

  return { line, topRatio: 0 };
}

export function revealLineAnchor(editor: vscode.TextEditor, anchor: LineAnchor): void {
  const line = Math.min(Math.max(0, Math.floor(anchor.line)), editor.document.lineCount - 1);
  const position = new vscode.Position(line, 0);
  editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
}

/** @deprecated use editorViewportAnchor */
export function topVisibleLine(editor: vscode.TextEditor): number {
  return editorViewportAnchor(editor).line;
}

/** @deprecated use editorViewportAnchor */
export function topRatioForLine(_editor: vscode.TextEditor, _line: number): number {
  return 0;
}

export function revealEditorLine(editor: vscode.TextEditor, line: number): void {
  revealLineAnchor(editor, { line, topRatio: 0 });
}

/** MPE-style reveal for preview-driven scroll sync (fractional line, InCenter). */
export function revealFractionalLine(editor: vscode.TextEditor, line: number): void {
  const target = fractionalRevealRange(
    line,
    editor.document.lineCount,
    (sourceLine) => editor.document.lineAt(sourceLine).text,
  );
  editor.revealRange(
    new vscode.Range(
      target.startLine,
      target.startCharacter,
      target.endLine,
      target.endCharacter,
    ),
    vscode.TextEditorRevealType.InCenter,
  );
}

/** Preview-driven sync: skip reveal when the target is already comfortably visible. */
export function revealPreviewScrollLine(editor: vscode.TextEditor, line: number): void {
  const targetLine = Math.min(Math.max(0, Math.floor(line)), editor.document.lineCount - 1);
  const visibleRange = editor.visibleRanges[0];
  if (visibleRange) {
    const margin = Math.max(2, Math.floor((visibleRange.end.line - visibleRange.start.line) * 0.12));
    if (
      targetLine >= visibleRange.start.line + margin &&
      targetLine <= visibleRange.end.line - margin
    ) {
      return;
    }
  }
  revealFractionalLine(editor, line);
}

/**
 * Preview→editor scroll sync (VS Code built-in model): reveal the reported line
 * at the TOP of the editor, instantly. The webview reports the source line at
 * the top of the preview viewport, so revealing it AtTop keeps both panes on
 * the same region. Preserve the fractional line as a character position, just
 * like VS Code's built-in Markdown preview.
 */
export function revealEditorLineContinuous(editor: vscode.TextEditor, line: number): void {
  const target = fractionalRevealRange(
    line,
    editor.document.lineCount,
    (sourceLine) => editor.document.lineAt(sourceLine).text,
  );
  editor.revealRange(
    new vscode.Range(
      target.startLine,
      target.startCharacter,
      target.endLine,
      target.endCharacter,
    ),
    vscode.TextEditorRevealType.AtTop,
  );
}
