import * as vscode from "vscode";
import { isKnotisMarkdownLanguage } from "./markdownLanguages";

const FRONTMATTER_BLOCK = `---
title: ""
icon:
tags:
  - 
---

`;

/** Line index of the placeholder tag list item inside {@link FRONTMATTER_BLOCK}. */
const TAG_LINE = 4;
/** Column after \`  - \` on the tag placeholder line. */
const TAG_COLUMN = 4;

function documentHasFrontmatter(document: vscode.TextDocument): boolean {
  const firstLine = document.lineAt(0).text.trim();
  return firstLine === "---";
}

export async function insertFrontmatter(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Knotis: open a Markdown file first.");
    return;
  }
  if (!isKnotisMarkdownLanguage(editor.document.languageId)) {
    void vscode.window.showInformationMessage("Knotis: front matter only applies to Markdown-like files.");
    return;
  }
  if (documentHasFrontmatter(editor.document)) {
    void vscode.window.showInformationMessage("Knotis: this file already has YAML front matter.");
    return;
  }

  const success = await editor.edit((builder) => {
    builder.insert(new vscode.Position(0, 0), FRONTMATTER_BLOCK);
  });
  if (!success) {
    return;
  }

  editor.selection = new vscode.Selection(TAG_LINE, TAG_COLUMN, TAG_LINE, TAG_COLUMN);
  editor.revealRange(new vscode.Range(TAG_LINE, 0, TAG_LINE, TAG_COLUMN));
}
