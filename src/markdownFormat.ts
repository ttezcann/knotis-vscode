import * as vscode from "vscode";
import { applyHeadingLevel } from "./headingLevel";
import { isKnotisMarkdownLanguage } from "./markdownLanguages";

async function toggleWrap(marker: string): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isKnotisMarkdownLanguage(editor.document.languageId)) {
    return;
  }

  const selection = editor.selection;
  const doubled = marker.repeat(2);

  if (selection.isEmpty) {
    const position = selection.active;
    const success = await editor.edit((builder) => {
      builder.insert(position, doubled);
    });
    if (!success) {
      return;
    }
    const middle = new vscode.Position(position.line, position.character + marker.length);
    editor.selection = new vscode.Selection(middle, middle);
    return;
  }

  const selectedText = editor.document.getText(selection);
  const wrapRe = new RegExp(`^${escapeRegExp(marker)}(.+)${escapeRegExp(marker)}$`, "su");
  const unwrapped = wrapRe.exec(selectedText)?.[1];
  const replacement = unwrapped !== undefined ? unwrapped : `${marker}${selectedText}${marker}`;

  await editor.edit((builder) => {
    builder.replace(selection, replacement);
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function selectedLineNumbers(selection: vscode.Selection): number[] {
  const last =
    !selection.isEmpty && selection.end.character === 0 && selection.end.line > selection.start.line
      ? selection.end.line - 1
      : selection.end.line;
  const lines: number[] = [];
  for (let line = selection.start.line; line <= last; line += 1) {
    lines.push(line);
  }
  return lines;
}

export async function setHeadingLevel(level: number): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isKnotisMarkdownLanguage(editor.document.languageId)) {
    return;
  }

  const { document } = editor;
  const handled = new Set<number>();
  const changes: { line: number; before: string; after: string }[] = [];
  for (const selection of editor.selections) {
    const lineNumbers = selectedLineNumbers(selection).filter((line) => !handled.has(line));
    lineNumbers.forEach((line) => handled.add(line));
    if (lineNumbers.length === 0) {
      continue;
    }
    const before = lineNumbers.map((line) => document.lineAt(line).text);
    const after = applyHeadingLevel(before, level);
    lineNumbers.forEach((line, index) => {
      if (before[index] !== after[index]) {
        changes.push({ line, before: before[index], after: after[index] });
      }
    });
  }
  if (changes.length === 0) {
    return;
  }

  const previousSelections = editor.selections;
  const success = await editor.edit((builder) => {
    for (const change of changes) {
      builder.replace(document.lineAt(change.line).range, change.after);
    }
  });
  if (!success) {
    return;
  }

  // Replacing a whole line sends the cursor to an end of it; keep it on the same word
  // by shifting it by the change in prefix length instead.
  const changedByLine = new Map(changes.map((change) => [change.line, change]));
  const shift = (position: vscode.Position): vscode.Position => {
    const change = changedByLine.get(position.line);
    if (!change) {
      return position;
    }
    const delta = change.after.length - change.before.length;
    const character = Math.min(Math.max(position.character + delta, 0), change.after.length);
    return new vscode.Position(position.line, character);
  };
  editor.selections = previousSelections.map((selection) =>
    selection.isEmpty
      ? new vscode.Selection(shift(selection.active), shift(selection.active))
      : new vscode.Selection(shift(selection.anchor), shift(selection.active)),
  );
}

export function toggleBold(): Promise<void> {
  return toggleWrap("**");
}

export function toggleItalic(): Promise<void> {
  return toggleWrap("*");
}

export function toggleHighlight(): Promise<void> {
  return toggleWrap("==");
}

export async function toggleWikilink(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isKnotisMarkdownLanguage(editor.document.languageId)) {
    return;
  }

  const selection = editor.selection;
  const open = "[[";
  const close = "]]";

  if (selection.isEmpty) {
    const position = selection.active;
    const success = await editor.edit((builder) => {
      builder.insert(position, `${open}${close}`);
    });
    if (!success) {
      return;
    }
    const middle = new vscode.Position(position.line, position.character + open.length);
    editor.selection = new vscode.Selection(middle, middle);
    return;
  }

  const selectedText = editor.document.getText(selection);
  const wrapRe = /^\[\[(.+)\]\]$/su;
  const unwrapped = wrapRe.exec(selectedText)?.[1];
  const replacement = unwrapped !== undefined ? unwrapped : `${open}${selectedText}${close}`;

  await editor.edit((builder) => {
    builder.replace(selection, replacement);
  });
}
