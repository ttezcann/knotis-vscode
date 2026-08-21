import { spawn } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { isBlankListLine } from "./listLineParse";
import { isKnotisMarkdownLanguage } from "./markdownLanguages";
import { markdownLinkForSelection } from "./pasteLink";
import {
  ClipboardImagePath,
  clipboardTextImagePath,
  DEFAULT_PASTE_IMAGE_ALT_TEXT,
  DEFAULT_PASTE_IMAGE_BASE_DIR,
  DEFAULT_PASTE_IMAGE_FILE_NAME,
  DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
  DEFAULT_PASTE_IMAGE_SAVE_DIR,
  PasteImageSettings,
  isSupportedPasteImageExtension,
  resolveExistingAssetPasteImagePath,
  resolvePasteImagePaths,
} from "./pasteImagePaths";

type ClipboardSaveResult =
  | { status: "saved" }
  | { status: "no-image" }
  | { status: "unsupported"; message: string }
  | { status: "error"; message: string };

interface PasteImageOptions {
  fallbackToDefaultPaste?: boolean;
}

const PASTE_IMAGE_SETTINGS: PasteImageSettings = {
  saveDir: DEFAULT_PASTE_IMAGE_SAVE_DIR,
  baseDir: DEFAULT_PASTE_IMAGE_BASE_DIR,
  fileName: DEFAULT_PASTE_IMAGE_FILE_NAME,
  altText: DEFAULT_PASTE_IMAGE_ALT_TEXT,
  insertPattern: DEFAULT_PASTE_IMAGE_INSERT_PATTERN,
};

export function findNearestZensicalRoot(startPath: string): string | undefined {
  let dir = fs.statSync(startPath).isDirectory() ? startPath : path.dirname(startPath);
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, "zensical.toml"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  return undefined;
}

function macPasteImageScript(): string {
  const pngClass = `${String.fromCharCode(0xab)}class PNGf${String.fromCharCode(0xbb)}`;
  return `
on run argv
  if (count of argv) is 0 then return ""
  set imagePath to item 1 of argv
  set pngType to ${pngClass}
  set hasImage to false
  repeat with itemInfo in (clipboard info)
    if (item 1 of itemInfo) is pngType then set hasImage to true
  end repeat
  if hasImage is false then return "no image"
  try
    set fileRef to open for access (POSIX file imagePath) with write permission
    set eof fileRef to 0
    write (the clipboard as pngType) to fileRef
    close access fileRef
    return imagePath
  on error errMsg
    try
      close access fileRef
    end try
    return "error: " & errMsg
  end try
end run
`;
}

function macClipboardHasPngScript(): string {
  const pngClass = `${String.fromCharCode(0xab)}class PNGf${String.fromCharCode(0xbb)}`;
  return `
set pngType to ${pngClass}
repeat with itemInfo in (clipboard info)
  if (item 1 of itemInfo) is pngType then return "image"
end repeat
return "no image"
`;
}

function macClipboardHasPng(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn("osascript", ["-e", macClipboardHasPngScript()]);
    let stdout = "";
    proc.stdout.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    proc.on("error", () => {
      resolve(false);
    });
    proc.on("close", () => {
      resolve(stdout.trim() === "image");
    });
  });
}

function saveMacClipboardImage(destinationPath: string): Promise<ClipboardSaveResult> {
  return new Promise((resolve) => {
    const proc = spawn("osascript", ["-e", macPasteImageScript(), destinationPath]);
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    proc.stderr.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    proc.on("error", (error) => {
      resolve({ status: "error", message: error.message });
    });
    proc.on("close", (code) => {
      const result = stdout.trim();
      if (result === "no image") {
        resolve({ status: "no-image" });
        return;
      }
      if (result.startsWith("error:")) {
        resolve({ status: "error", message: result.slice("error:".length).trim() });
        return;
      }
      if (code !== 0) {
        resolve({ status: "error", message: (stderr || result || `osascript exited ${code}`).trim() });
        return;
      }
      resolve({ status: "saved" });
    });
  });
}

async function saveClipboardImage(
  destinationPath: string,
  clipboardTextPath?: ClipboardImagePath,
): Promise<ClipboardSaveResult> {
  if (clipboardTextPath) {
    await fs.promises.mkdir(path.dirname(destinationPath), { recursive: true });
    await fs.promises.copyFile(clipboardTextPath.path, destinationPath);
    return { status: "saved" };
  }

  if (process.platform !== "darwin") {
    return {
      status: "unsupported",
      message: "Knotis: Paste Image currently supports macOS clipboard images only.",
    };
  }
  await fs.promises.mkdir(path.dirname(destinationPath), { recursive: true });
  return saveMacClipboardImage(destinationPath);
}

async function clipboardHasPasteableImage(): Promise<boolean> {
  if (clipboardTextImagePath(await vscode.env.clipboard.readText(), fs.existsSync)) {
    return true;
  }
  if (process.platform !== "darwin") {
    return false;
  }
  return macClipboardHasPng();
}

async function defaultPaste(): Promise<void> {
  await vscode.commands.executeCommand("editor.action.clipboardPasteAction");
}

async function insertImageMarkdown(editor: vscode.TextEditor, markdown: string): Promise<void> {
  const selection = editor.selection;
  const lineText = editor.document.lineAt(selection.active.line).text;
  if (selection.isEmpty && isBlankListLine(lineText)) {
    const range = editor.document.lineAt(selection.active.line).range;
    await editor.edit((builder) => builder.replace(range, `${lineText}${markdown}`));
    return;
  }

  await editor.edit((builder) => {
    if (selection.isEmpty) {
      builder.insert(selection.active, markdown);
    } else {
      builder.replace(selection, markdown);
    }
  });
}

async function pasteMarkdownLinkForSelection(editor: vscode.TextEditor, clipboardText: string): Promise<boolean> {
  if (editor.selection.isEmpty) {
    return false;
  }

  const markdown = markdownLinkForSelection(editor.document.getText(editor.selection), clipboardText);
  if (!markdown) {
    return false;
  }

  await editor.edit((builder) => builder.replace(editor.selection, markdown));
  return true;
}

export async function pasteImageFromClipboard(options: PasteImageOptions = {}): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isKnotisMarkdownLanguage(editor.document.languageId)) {
    if (options.fallbackToDefaultPaste) {
      await defaultPaste();
      return;
    }
    void vscode.window.showInformationMessage("Knotis: open a Markdown file first.");
    return;
  }

  if (
    options.fallbackToDefaultPaste &&
    (await pasteMarkdownLinkForSelection(editor, await vscode.env.clipboard.readText()))
  ) {
    return;
  }

  if (options.fallbackToDefaultPaste && !(await clipboardHasPasteableImage())) {
    await defaultPaste();
    return;
  }

  if (editor.document.isUntitled || editor.document.uri.scheme === "untitled") {
    void vscode.window.showInformationMessage("Knotis: save this Markdown file before pasting an image.");
    return;
  }

  const currentFilePath = editor.document.uri.fsPath;
  const siteRoot = findNearestZensicalRoot(currentFilePath);
  if (!siteRoot) {
    void vscode.window.showInformationMessage("Knotis: could not find zensical.toml for this file.");
    return;
  }

  const settings = PASTE_IMAGE_SETTINGS;
  const clipboardTextPath = clipboardTextImagePath(await vscode.env.clipboard.readText(), fs.existsSync);
  const existingAsset = clipboardTextPath
    ? resolveExistingAssetPasteImagePath(siteRoot, currentFilePath, settings, clipboardTextPath.path)
    : undefined;
  if (existingAsset) {
    await insertImageMarkdown(editor, existingAsset.markdown);
    return;
  }

  const resolved = resolvePasteImagePaths(
    siteRoot,
    currentFilePath,
    settings,
    clipboardTextPath?.extension ?? ".png",
  );
  if (fs.existsSync(resolved.imagePath)) {
    const choice = await vscode.window.showWarningMessage(
      `Knotis: ${resolved.imagePath} already exists. Replace it?`,
      "Replace",
      "Cancel",
    );
    if (choice !== "Replace") {
      return;
    }
  }

  const result = await saveClipboardImage(resolved.imagePath, clipboardTextPath);
  if (result.status === "no-image") {
    void vscode.window.showInformationMessage("Knotis: clipboard does not contain a supported image.");
    return;
  }
  if (result.status === "unsupported" || result.status === "error") {
    void vscode.window.showWarningMessage(result.message);
    return;
  }

  await insertImageMarkdown(editor, resolved.markdown);
}

export async function smartPaste(): Promise<void> {
  await pasteImageFromClipboard({ fallbackToDefaultPaste: true });
}

function pasteEditForExistingAssetFile(
  document: vscode.TextDocument,
  file: vscode.DataTransferFile,
): vscode.DocumentPasteEdit | undefined {
  const filePath = file.uri?.scheme === "file" ? file.uri.fsPath : undefined;
  if (!filePath || !isSupportedPasteImageExtension(path.extname(filePath))) {
    return undefined;
  }
  if (document.isUntitled || document.uri.scheme === "untitled" || !isKnotisMarkdownLanguage(document.languageId)) {
    return undefined;
  }

  const siteRoot = findNearestZensicalRoot(document.uri.fsPath);
  if (!siteRoot) {
    return undefined;
  }

  const resolved = resolveExistingAssetPasteImagePath(
    siteRoot,
    document.uri.fsPath,
    PASTE_IMAGE_SETTINGS,
    filePath,
  );
  if (!resolved) {
    return undefined;
  }

  const edit = new vscode.DocumentPasteEdit(
    resolved.markdown,
    "Paste Knotis media link",
    vscode.DocumentDropOrPasteEditKind.Text.append("knotis", "media"),
  );
  edit.yieldTo = [];
  return edit;
}

export function registerKnotisMediaPasteProvider(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerDocumentPasteEditProvider(
      ["markdown", "rmd", "quarto"],
      {
        provideDocumentPasteEdits(document, _ranges, dataTransfer) {
          for (const [_mimeType, item] of dataTransfer) {
            const file = item.asFile();
            if (!file) {
              continue;
            }
            const edit = pasteEditForExistingAssetFile(document, file);
            if (edit) {
              return [edit];
            }
          }
          return [];
        },
      },
      {
        providedPasteEditKinds: [vscode.DocumentDropOrPasteEditKind.Text.append("knotis", "media")],
        pasteMimeTypes: ["files"],
      },
    ),
  );
}
