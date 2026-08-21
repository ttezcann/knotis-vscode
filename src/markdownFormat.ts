import * as vscode from "vscode";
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
