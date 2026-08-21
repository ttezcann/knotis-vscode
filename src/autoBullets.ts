import * as vscode from "vscode";
import {
  blankLineEnterReplacement,
  continuationText,
  findFenceBlockRange,
  findIndentableBlockRange,
  findIndentableSelectionBlockRange,
  indentLineRange,
  indentListLine,
  indentListLinesInRange,
  isBlankListLine,
  isListFenceOpenLine,
  isListTableOpenerLine,
  isMarkerDuplicated,
  isTableRowLine,
  outdentLineRange,
  outdentListLine,
  outdentListLinesInRange,
  parseListLine,
  realignListFenceContinuationLines,
  realignListTableContinuationLines,
  splitListLineOnEnter,
  tablePasteForListLine,
  listMarkerPrefixLength,
} from "./listLineParse";
import { isKnotisMarkdownLanguage } from "./markdownLanguages";

/**
 * Logseq-style Markdown list editing:
 *  - Enter continues at the **same indent** (`1.` → `2.`, `-` repeats).
 *  - Enter mid-line splits the item into two siblings (new `-` or next number).
 *  - Enter on nested blank marker promotes to root (`    2.` → `3.`).
 *  - Enter on top-level blank marker exits the list (empty line).
 *  - Tab deepens indent; numbered children restart at `1.`.
 *  - Shift+Tab outdents one step.
 */

const ENTER_TEXT = "\n";

let suppressTablePasteFix = false;

interface TypeArgs {
  text?: string;
}

function activeEditor(): vscode.TextEditor | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isKnotisMarkdownLanguage(editor.document.languageId)) {
    return undefined;
  }
  return editor;
}

function currentLineText(editor: vscode.TextEditor): string {
  return editor.document.lineAt(editor.selection.active.line).text;
}

function priorLines(editor: vscode.TextEditor): string[] {
  const end = editor.selection.active.line;
  const lines: string[] = [];
  for (let i = 0; i < end; i++) {
    lines.push(editor.document.lineAt(i).text);
  }
  return lines;
}

function selectedLineSpan(editor: vscode.TextEditor): { start: number; end: number } {
  const { start, end } = editor.selection;
  const normalizedEnd = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
  return {
    start: Math.min(start.line, end.line),
    end: Math.max(start.line, normalizedEnd),
  };
}

function linesInSpan(editor: vscode.TextEditor, start: number, end: number): string[] {
  const lines: string[] = [];
  for (let i = start; i <= end; i++) {
    lines.push(editor.document.lineAt(i).text);
  }
  return lines;
}

function selectLineSpan(editor: vscode.TextEditor, start: number, end: number): void {
  editor.selection = new vscode.Selection(
    start,
    0,
    end,
    editor.document.lineAt(end).text.length,
  );
}

async function clearCurrentLine(editor: vscode.TextEditor): Promise<void> {
  const line = editor.selection.active.line;
  const range = editor.document.lineAt(line).range;
  await editor.edit((builder) => builder.replace(range, ""));
}

async function replaceCurrentLine(editor: vscode.TextEditor, text: string): Promise<void> {
  const line = editor.selection.active.line;
  const range = editor.document.lineAt(line).range;
  await editor.edit((builder) => builder.replace(range, text));
}

async function handleBackspace(): Promise<void> {
  const editor = activeEditor();
  if (!editor) {
    await vscode.commands.executeCommand("deleteLeft");
    return;
  }

  const lineText = currentLineText(editor);
  if (isBlankListLine(lineText)) {
    await clearCurrentLine(editor);
    return;
  }
  await vscode.commands.executeCommand("deleteLeft");
}

async function insertListContinuation(editor: vscode.TextEditor, continuation: string): Promise<void> {
  const position = editor.selection.active;
  await editor.edit((builder) => {
    builder.insert(position, `${ENTER_TEXT}${continuation}`);
  });
}

async function splitListLineAtCursor(
  editor: vscode.TextEditor,
  firstLine: string,
  secondLine: string,
): Promise<void> {
  const line = editor.selection.active.line;
  const range = editor.document.lineAt(line).range;
  const contentStart = listMarkerPrefixLength(secondLine) ?? 0;
  const newLine = line + 1;
  await editor.edit((builder) => {
    builder.replace(range, `${firstLine}\n${secondLine}`);
  });
  editor.selection = new vscode.Selection(newLine, contentStart, newLine, contentStart);
}

async function handleType(args?: TypeArgs): Promise<void> {
  if (!args) {
    await vscode.commands.executeCommand("default:type", args);
    return;
  }

  const editor = activeEditor();
  if (!editor) {
    await vscode.commands.executeCommand("default:type", args);
    return;
  }

  if (args.text === ENTER_TEXT) {
    const lineText = currentLineText(editor);
    const cursorColumn = editor.selection.active.character;

    if (isBlankListLine(lineText)) {
      const replacement = blankLineEnterReplacement(lineText, priorLines(editor));
      if (replacement === null) {
        await clearCurrentLine(editor);
        return;
      }
      if (replacement === "") {
        await clearCurrentLine(editor);
        return;
      }
      await replaceCurrentLine(editor, replacement);
      return;
    }

    const split = splitListLineOnEnter(lineText, cursorColumn);
    if (split) {
      await splitListLineAtCursor(editor, split.firstLine, split.secondLine);
      return;
    }

    const continuation = continuationText(lineText);
    if (
      continuation &&
      cursorColumn >= lineText.length &&
      !isMarkerDuplicated(lineText, cursorColumn)
    ) {
      await insertListContinuation(editor, continuation);
      return;
    }
  }

  await vscode.commands.executeCommand("default:type", args);
}

async function replaceLineRange(
  editor: vscode.TextEditor,
  startLine: number,
  endLine: number,
  lines: string[],
): Promise<void> {
  const start = new vscode.Position(startLine, 0);
  const end = new vscode.Position(endLine, editor.document.lineAt(endLine).text.length);
  await editor.edit((builder) => builder.replace(new vscode.Range(start, end), lines.join("\n")));
}

async function indentStructuredBlock(editor: vscode.TextEditor): Promise<boolean> {
  const activeLine = editor.selection.active.line;
  const allLines = editor.document.getText().split(/\r?\n/);
  const block = findIndentableBlockRange(allLines, activeLine);
  if (!block) {
    return false;
  }
  const updated = indentLineRange(allLines, block.start, block.end);
  await replaceLineRange(
    editor,
    block.start,
    block.end,
    updated.slice(block.start, block.end + 1),
  );
  return true;
}

async function indentStructuredSelectionBlock(
  editor: vscode.TextEditor,
  startLine: number,
  endLine: number,
): Promise<boolean> {
  const allLines = editor.document.getText().split(/\r?\n/);
  const block = findIndentableSelectionBlockRange(allLines, startLine, endLine);
  if (!block) {
    return false;
  }
  const updated = indentLineRange(allLines, block.start, block.end);
  await replaceLineRange(
    editor,
    block.start,
    block.end,
    updated.slice(block.start, block.end + 1),
  );
  selectLineSpan(editor, block.start, block.end);
  return true;
}

async function outdentStructuredBlock(editor: vscode.TextEditor): Promise<boolean> {
  const activeLine = editor.selection.active.line;
  const allLines = editor.document.getText().split(/\r?\n/);
  const block = findIndentableBlockRange(allLines, activeLine);
  if (!block) {
    return false;
  }
  const updated = outdentLineRange(allLines, block.start, block.end);
  if (!updated) {
    return false;
  }
  await replaceLineRange(
    editor,
    block.start,
    block.end,
    updated.slice(block.start, block.end + 1),
  );
  return true;
}

async function outdentStructuredSelectionBlock(
  editor: vscode.TextEditor,
  startLine: number,
  endLine: number,
): Promise<boolean> {
  const allLines = editor.document.getText().split(/\r?\n/);
  const block = findIndentableSelectionBlockRange(allLines, startLine, endLine);
  if (!block) {
    return false;
  }
  const updated = outdentLineRange(allLines, block.start, block.end);
  if (!updated) {
    return false;
  }
  await replaceLineRange(
    editor,
    block.start,
    block.end,
    updated.slice(block.start, block.end + 1),
  );
  selectLineSpan(editor, block.start, block.end);
  return true;
}

async function handleListTab(): Promise<void> {
  const editor = activeEditor();
  if (!editor) {
    await vscode.commands.executeCommand("tab");
    return;
  }

  const { start, end } = selectedLineSpan(editor);
  if (start < end) {
    if (await indentStructuredSelectionBlock(editor, start, end)) {
      return;
    }
    const { lines, changed } = indentListLinesInRange(linesInSpan(editor, start, end));
    if (changed) {
      await replaceLineRange(editor, start, end, lines);
      selectLineSpan(editor, start, end);
      return;
    }
    await vscode.commands.executeCommand("tab");
    return;
  }

  if (await indentStructuredBlock(editor)) {
    return;
  }

  const lineText = currentLineText(editor);
  const indented = indentListLine(lineText);
  if (!indented || !parseListLine(lineText)) {
    await vscode.commands.executeCommand("tab");
    return;
  }

  await replaceCurrentLine(editor, indented);
}

async function handleListOutdent(): Promise<void> {
  const editor = activeEditor();
  if (!editor) {
    await vscode.commands.executeCommand("outdent");
    return;
  }

  const { start, end } = selectedLineSpan(editor);
  if (start < end) {
    if (await outdentStructuredSelectionBlock(editor, start, end)) {
      return;
    }
    const { lines, changed } = outdentListLinesInRange(linesInSpan(editor, start, end));
    if (changed) {
      await replaceLineRange(editor, start, end, lines);
      selectLineSpan(editor, start, end);
      return;
    }
    await vscode.commands.executeCommand("outdent");
    return;
  }

  if (await outdentStructuredBlock(editor)) {
    return;
  }

  const lineText = currentLineText(editor);
  const outdented = outdentListLine(lineText);
  if (!outdented) {
    await vscode.commands.executeCommand("outdent");
    return;
  }

  await replaceCurrentLine(editor, outdented);
}

async function fixTablePasteAfterDocumentChange(
  editor: vscode.TextEditor,
  event: vscode.TextDocumentChangeEvent,
): Promise<void> {
  if (suppressTablePasteFix) {
    return;
  }

  for (const change of event.contentChanges) {
    if (!change.text.includes("\n")) {
      continue;
    }

    const startLine = change.range.start.line;
    const openerLine = editor.document.lineAt(startLine).text;

    if (isListFenceOpenLine(openerLine)) {
      const allLines = editor.document.getText().split(/\r?\n/);
      const block = findFenceBlockRange(allLines, startLine);
      if (block && block.end > block.start) {
        const fixed = realignListFenceContinuationLines(
          openerLine,
          allLines.slice(block.start + 1, block.end + 1),
        );
        if (fixed) {
          suppressTablePasteFix = true;
          try {
            const success = await editor.edit((builder) => {
              for (let index = 0; index < fixed.length; index += 1) {
                const line = block.start + 1 + index;
                builder.replace(editor.document.lineAt(line).range, fixed[index]);
              }
            });
            if (success) {
              return;
            }
          } finally {
            suppressTablePasteFix = false;
          }
        }
      }
    }

    if (!change.text.includes("|")) {
      continue;
    }

    if (isBlankListLine(openerLine)) {
      const followingRows: string[] = [];
      let endLine = startLine;
      for (let line = startLine + 1; line < editor.document.lineCount; line += 1) {
        const row = editor.document.lineAt(line).text;
        if (!isTableRowLine(row)) {
          break;
        }
        followingRows.push(row);
        endLine = line;
      }
      if (followingRows.length > 0) {
        const clipboard = await vscode.env.clipboard.readText();
        const tablePaste = tablePasteForListLine(openerLine, clipboard);
        if (tablePaste?.replaceWholeLine) {
          suppressTablePasteFix = true;
          try {
            const range = new vscode.Range(
              startLine,
              0,
              endLine,
              editor.document.lineAt(endLine).text.length,
            );
            const success = await editor.edit((builder) => builder.replace(range, tablePaste.text));
            if (success) {
              return;
            }
          } finally {
            suppressTablePasteFix = false;
          }
        }
      }
    }

    if (!isListTableOpenerLine(openerLine)) {
      continue;
    }

    const continuationLines: string[] = [];
    let endLine = startLine;
    for (let line = startLine + 1; line < editor.document.lineCount; line += 1) {
      const row = editor.document.lineAt(line).text;
      if (!isTableRowLine(row)) {
        break;
      }
      continuationLines.push(row);
      endLine = line;
    }
    if (continuationLines.length === 0) {
      continue;
    }

    const fixed = realignListTableContinuationLines(openerLine, continuationLines);
    if (!fixed) {
      continue;
    }

    suppressTablePasteFix = true;
    try {
      const success = await editor.edit((builder) => {
        for (let index = 0; index < fixed.length; index += 1) {
          const line = startLine + 1 + index;
          builder.replace(editor.document.lineAt(line).range, fixed[index]);
        }
      });
      if (success) {
        return;
      }
    } finally {
      suppressTablePasteFix = false;
    }
  }
}

export function registerAutoBullets(context: vscode.ExtensionContext): void {
  let typeRegistration: vscode.Disposable | undefined;

  const registerTypeOverride = (): void => {
    if (typeRegistration) {
      return;
    }
    typeRegistration = vscode.commands.registerCommand("type", (args?: TypeArgs) =>
      handleType(args),
    );
    context.subscriptions.push(typeRegistration);
  };

  const disposeTypeOverride = (): void => {
    if (!typeRegistration) {
      return;
    }
    try {
      typeRegistration.dispose();
    } finally {
      typeRegistration = undefined;
    }
  };

  const syncForActiveEditor = (): void => {
    const languageId = vscode.window.activeTextEditor?.document.languageId;
    if (languageId && isKnotisMarkdownLanguage(languageId)) {
      registerTypeOverride();
    } else {
      disposeTypeOverride();
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("knotis-preview.backspace", () => handleBackspace()),
    vscode.commands.registerCommand("knotis-preview.listTab", () => handleListTab()),
    vscode.commands.registerCommand("knotis-preview.listOutdent", () => handleListOutdent()),
    vscode.workspace.onDidChangeTextDocument((event) => {
      // The paste fix only ever acts on multi-line insertions; bail before
      // any editor/language lookups so plain typing stays free of this path.
      if (!event.contentChanges.some((change) => change.text.includes("\n"))) {
        return;
      }
      const editor = vscode.window.activeTextEditor;
      if (!editor || event.document !== editor.document) {
        return;
      }
      if (!isKnotisMarkdownLanguage(editor.document.languageId)) {
        return;
      }
      void fixTablePasteAfterDocumentChange(editor, event);
    }),
    vscode.window.onDidChangeActiveTextEditor(() => syncForActiveEditor()),
    vscode.workspace.onDidOpenTextDocument(() => syncForActiveEditor()),
  );

  syncForActiveEditor();
}
