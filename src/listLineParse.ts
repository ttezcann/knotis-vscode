/** One Logseq-style indent step (four spaces). */
export const INDENT_STEP = "    ";

export interface ParsedListLine {
  indent: string;
  bulletChar: string | undefined;
  number: number | undefined;
  content: string;
}

/** A list line with only a marker and no content. */
const BLANK_LIST_RE = /^([ \t]*)(?:([-*+])|(\d+)\.)\s*$/u;

/** Leading indent + bullet or single-level number + content. */
const LIST_LINE_RE = /^([ \t]*)(?:([-*+])|(\d+)\.)\s+(.*)$/u;

export function isBlankListLine(text: string): boolean {
  return BLANK_LIST_RE.test(text);
}

export function parseListLine(text: string): ParsedListLine | undefined {
  const blank = BLANK_LIST_RE.exec(text);
  if (blank) {
    return {
      indent: blank[1],
      bulletChar: blank[2],
      number: blank[3] ? Number.parseInt(blank[3], 10) : undefined,
      content: "",
    };
  }

  const match = LIST_LINE_RE.exec(text);
  if (!match) {
    return undefined;
  }

  return {
    indent: match[1],
    bulletChar: match[2],
    number: match[3] ? Number.parseInt(match[3], 10) : undefined,
    content: match[4],
  };
}

/**
 * Enter mid-line on a list item: split content at the cursor into two sibling items.
 * Returns undefined when the cursor is at the end, inside the marker, or there is no
 * trailing content to move to the new item.
 */
export function splitListLineOnEnter(
  lineText: string,
  cursorColumn: number,
): { firstLine: string; secondLine: string } | undefined {
  const parsed = parseListLine(lineText);
  if (!parsed || parsed.content === "") {
    return undefined;
  }

  const prefixLen = listMarkerPrefixLength(lineText);
  if (prefixLen === undefined || cursorColumn <= prefixLen || cursorColumn >= lineText.length) {
    return undefined;
  }

  const afterCursor = lineText.slice(cursorColumn).replace(/^\s+/, "");
  if (!afterCursor) {
    return undefined;
  }

  const continuation = continuationText(lineText);
  if (!continuation) {
    return undefined;
  }

  const firstLine = lineText.slice(0, cursorColumn).replace(/\s+$/, "");
  return {
    firstLine,
    secondLine: `${continuation}${afterCursor}`,
  };
}

/** Next-line marker at the same indent (Enter continuation). */
export function continuationText(text: string): string | undefined {
  const parsed = parseListLine(text);
  if (!parsed) {
    return undefined;
  }

  if (parsed.bulletChar) {
    return `${parsed.indent}${parsed.bulletChar} `;
  }
  if (parsed.number !== undefined) {
    return `${parsed.indent}${parsed.number + 1}. `;
  }
  return undefined;
}

/** Tab: deepen indent; numbered items restart at `1.` */
export function indentListLine(text: string): string | undefined {
  const parsed = parseListLine(text);
  if (!parsed) {
    return undefined;
  }

  const indent = parsed.indent + INDENT_STEP;
  if (parsed.bulletChar) {
    return `${indent}${parsed.bulletChar} ${parsed.content}`;
  }
  return `${indent}1. ${parsed.content}`;
}

/** Shift+Tab: reduce one indent step; keep the marker text. */
export function outdentListLine(text: string): string | undefined {
  const parsed = parseListLine(text);
  if (!parsed || !parsed.indent) {
    return undefined;
  }

  const indent = removeOneIndentStep(parsed.indent);
  if (indent === parsed.indent) {
    return undefined;
  }

  if (parsed.bulletChar) {
    return `${indent}${parsed.bulletChar} ${parsed.content}`;
  }
  if (parsed.number !== undefined) {
    return `${indent}${parsed.number}. ${parsed.content}`;
  }
  return undefined;
}

/** Tab on a multi-line selection: indent every list line, preserving relative structure. */
export function indentListLinesInRange(lines: string[]): { lines: string[]; changed: boolean } {
  let changed = false;
  const result = lines.map((line) => {
    const indented = indentListLine(line);
    if (!indented) {
      return line;
    }
    changed = true;
    return indented;
  });
  return { lines: result, changed };
}

/** Shift+Tab on a multi-line selection: outdent every list line that can move left. */
export function outdentListLinesInRange(lines: string[]): { lines: string[]; changed: boolean } {
  let changed = false;
  const result = lines.map((line) => {
    const outdented = outdentListLine(line);
    if (!outdented) {
      return line;
    }
    changed = true;
    return outdented;
  });
  return { lines: result, changed };
}

function removeOneIndentStep(indent: string): string {
  if (indent.endsWith(INDENT_STEP)) {
    return indent.slice(0, -INDENT_STEP.length);
  }
  if (indent.endsWith("\t")) {
    return indent.slice(0, -1);
  }
  return indent;
}

function nextNumberAtIndent(priorLines: string[], indent: string): number {
  let max = 0;
  for (const line of priorLines) {
    const parsed = parseListLine(line);
    if (parsed?.number !== undefined && parsed.indent === indent) {
      max = Math.max(max, parsed.number);
    }
  }
  return max + 1;
}

const LIST_MARKER_PREFIX_RE = /^([ \t]*)(?:([-*+])|(\d+)\.)\s*/u;

/** Column index where list item content begins (length of indent + marker). */
export function listMarkerPrefixLength(lineText: string): number | undefined {
  const match = LIST_MARKER_PREFIX_RE.exec(lineText);
  return match ? match[0].length : undefined;
}

/** Split clipboard text on any common newline sequence. */
export function splitPasteLines(text: string): string[] {
  return text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/u);
}

function normalizePasteLines(lines: string[]): string[] {
  const normalized = [...lines];
  while (normalized.length > 0 && normalized[0].trim() === "") {
    normalized.shift();
  }
  while (normalized.length > 0 && normalized[normalized.length - 1].trim() === "") {
    normalized.pop();
  }
  return normalized;
}

function tablePasteLines(pastedText: string): string[] | undefined {
  const lines = normalizePasteLines(splitPasteLines(pastedText));
  if (lines.length <= 1) {
    return undefined;
  }
  return lines;
}

export interface TablePasteForListLine {
  replaceWholeLine: boolean;
  text: string;
}

function stripLeadingWhitespace(line: string): string {
  return line.replace(/^[ \t]+/, "");
}

function leadingWhitespaceLength(line: string): number {
  const match = /^[ \t]*/u.exec(line);
  return match ? match[0].length : 0;
}

/**
 * Multi-line paste on any list line: indent continuation rows to align with the
 * list marker prefix (0.6.5 behavior, with improved newline splitting).
 */
export function indentPastedLinesForList(lineText: string, pastedText: string): string | undefined {
  const prefixLen = listMarkerPrefixLength(lineText);
  if (prefixLen === undefined) {
    return undefined;
  }
  const lines = tablePasteLines(pastedText);
  if (!lines) {
    return undefined;
  }
  const continuationIndent = " ".repeat(prefixLen);
  return lines
    .map((line, index) => {
      const normalized = line.trim() === "" ? line : stripLeadingWhitespace(line);
      if (index === 0 || normalized.length === 0) {
        return normalized;
      }
      return continuationIndent + normalized;
    })
    .join("\n");
}

/** Blank list lines replace the whole row; other list lines insert at the cursor. */
export function tablePasteForListLine(
  lineText: string,
  pastedText: string,
): TablePasteForListLine | undefined {
  const body = indentPastedLinesForList(lineText, pastedText);
  if (!body) {
    return undefined;
  }
  if (isBlankListLine(lineText)) {
    const marker = listMarkerPrefixLength(lineText)
      ? lineText.slice(0, listMarkerPrefixLength(lineText))
      : lineText.trimEnd();
    return { replaceWholeLine: true, text: `${marker}${body}` };
  }
  return { replaceWholeLine: false, text: body };
}

export function isTableRowLine(line: string): boolean {
  return line.trim().startsWith("|");
}

export function isListTableOpenerLine(line: string): boolean {
  const prefixLen = listMarkerPrefixLength(line);
  if (prefixLen === undefined) {
    return false;
  }
  return line.slice(prefixLen).trimStart().startsWith("|");
}

/** Fix continuation table rows after native paste on a list opener line. */
export function realignListTableContinuationLines(
  openerLine: string,
  continuationLines: string[],
): string[] | undefined {
  const prefixLen = listMarkerPrefixLength(openerLine);
  if (prefixLen === undefined) {
    return undefined;
  }
  const continuationIndent = " ".repeat(prefixLen);
  let changed = false;
  const fixed = continuationLines.map((line) => {
    if (!isTableRowLine(line)) {
      return line;
    }
    const normalized = stripLeadingWhitespace(line);
    const expected = continuationIndent + normalized;
    if (line !== expected) {
      changed = true;
      return expected;
    }
    return line;
  });
  return changed ? fixed : undefined;
}

export function realignListFenceContinuationLines(
  openerLine: string,
  continuationLines: string[],
): string[] | undefined {
  const parsed = parseListLine(openerLine);
  if (!parsed || !isListFenceOpenLine(openerLine)) {
    return undefined;
  }
  const contentIndents = continuationLines
    .filter((line) => line.trim() !== "" && !FENCE_CLOSE_RE.test(line))
    .map((line) => leadingWhitespaceLength(line));
  const priorBaseIndent = contentIndents.length > 0 ? Math.min(...contentIndents) : 0;
  let changed = false;
  const fixed = continuationLines.map((line) => {
    if (line.trim() === "") {
      return line;
    }
    if (FENCE_CLOSE_RE.test(line)) {
      const expected = `${parsed.indent}${line.trimStart()}`;
      if (line !== expected) {
        changed = true;
        return expected;
      }
      return line;
    }
    const expected = `${parsed.indent}${line.slice(Math.min(priorBaseIndent, leadingWhitespaceLength(line)))}`;
    if (line !== expected) {
      changed = true;
      return expected;
    }
    return line;
  });
  return changed ? fixed : undefined;
}

/**
 * Enter on a blank marker line:
 *  - top-level blank → empty line (exit list)
 *  - nested blank → outdent one level (bullet keeps `-`; number gets next at that level)
 */
export function blankLineEnterReplacement(
  lineText: string,
  priorLines: string[],
): string | null {
  if (!isBlankListLine(lineText)) {
    return null;
  }
  const parsed = parseListLine(lineText);
  if (!parsed) {
    return "";
  }

  if (parsed.indent === "") {
    return "";
  }

  const outIndent = removeOneIndentStep(parsed.indent);
  if (outIndent === parsed.indent) {
    return "";
  }

  if (parsed.bulletChar) {
    return `${outIndent}${parsed.bulletChar} `;
  }
  if (parsed.number !== undefined) {
    return `${outIndent}${nextNumberAtIndent(priorLines, outIndent)}. `;
  }
  return "";
}

const MARKER_PREFIX_RE = /^([ \t]*)(?:([-*+])|(\d+)\.)\s+/u;

export function isMarkerDuplicated(lineText: string, cursorColumn: number): boolean {
  if (cursorColumn === lineText.length - 1) {
    return false;
  }
  const subLineText = lineText.substring(cursorColumn, lineText.length - 1);
  const subMatch = MARKER_PREFIX_RE.exec(subLineText);
  if (!subMatch) {
    return false;
  }
  const lineMatch = MARKER_PREFIX_RE.exec(lineText);
  if (!lineMatch) {
    return false;
  }
  if (subMatch[2] && lineMatch[2]) {
    return subMatch[2] === lineMatch[2];
  }
  if (subMatch[3] && lineMatch[3]) {
    return subMatch[3] === lineMatch[3];
  }
  return false;
}

const FENCE_CLOSE_RE = /^[ \t]*```[ \t]*$/u;

const TABLE_ROW_RE = /^\s*\|/u;

const IMAGE_LINE_RE = /!\[/u;

/** List line whose content opens a fenced code block (`- ```r`). */
export function isListFenceOpenLine(text: string): boolean {
  const parsed = parseListLine(text);
  if (!parsed) {
    return false;
  }
  return /^```/u.test(parsed.content.trimStart());
}

/** Any fence opener: list (`- ```r`) or standalone (```` ```r`). */
export function isFenceOpenLine(text: string): boolean {
  if (isListFenceOpenLine(text)) {
    return true;
  }
  const trimmed = text.trimStart();
  return trimmed.startsWith("```") && trimmed.length > 3 && !FENCE_CLOSE_RE.test(text);
}

/** List line whose content is a table header row (`- | col |`). */
export function isListTableOpenLine(text: string): boolean {
  const parsed = parseListLine(text);
  if (!parsed) {
    return false;
  }
  return parsed.content.trimStart().startsWith("|");
}

export function isTableRow(text: string): boolean {
  return TABLE_ROW_RE.test(text);
}

export function isTableLine(text: string): boolean {
  return isTableRow(text) || isListTableOpenLine(text);
}

/** Markdown image on a list line or standalone (`![alt](url)`). */
export function isImageLine(text: string): boolean {
  const parsed = parseListLine(text);
  if (parsed && IMAGE_LINE_RE.test(parsed.content)) {
    return true;
  }
  return /^\s*!\[/u.test(text);
}

export function findFenceBlockEnd(lines: string[], startLine: number): number | undefined {
  if (!isFenceOpenLine(lines[startLine] ?? "")) {
    return undefined;
  }
  for (let index = startLine + 1; index < lines.length; index += 1) {
    if (FENCE_CLOSE_RE.test(lines[index])) {
      return index;
    }
  }
  return undefined;
}

/** Range of a fence block containing `line` (list or standalone). */
export function findFenceBlockRange(
  lines: string[],
  line: number,
): { start: number; end: number } | undefined {
  for (let start = line; start >= 0; start -= 1) {
    if (!isFenceOpenLine(lines[start] ?? "")) {
      continue;
    }
    const end = findFenceBlockEnd(lines, start);
    if (end !== undefined && line >= start && line <= end) {
      return { start, end };
    }
  }
  return undefined;
}

/** @deprecated use findFenceBlockRange */
export function findListFenceBlockEnd(lines: string[], startLine: number): number | undefined {
  return findFenceBlockEnd(lines, startLine);
}

/** @deprecated use findFenceBlockRange */
export function findListFenceBlockRange(
  lines: string[],
  line: number,
): { start: number; end: number } | undefined {
  return findFenceBlockRange(lines, line);
}

export function findTableBlockRange(
  lines: string[],
  line: number,
): { start: number; end: number } | undefined {
  if (!isTableLine(lines[line] ?? "")) {
    return undefined;
  }

  let start = line;
  let end = line;
  while (start > 0 && isTableLine(lines[start - 1])) {
    start -= 1;
  }
  while (end < lines.length - 1 && isTableLine(lines[end + 1])) {
    end += 1;
  }
  return { start, end };
}

export function findImageBlockRange(
  lines: string[],
  line: number,
): { start: number; end: number } | undefined {
  if (!isImageLine(lines[line] ?? "")) {
    return undefined;
  }
  return { start: line, end: line };
}

/** Fence, table, or image block containing `line`. */
export function findIndentableBlockRange(
  lines: string[],
  line: number,
): { start: number; end: number } | undefined {
  return (
    findFenceBlockRange(lines, line) ??
    findTableBlockRange(lines, line) ??
    findImageBlockRange(lines, line)
  );
}

export function findIndentableSelectionBlockRange(
  lines: string[],
  start: number,
  end: number,
): { start: number; end: number } | undefined {
  const startBlock = findIndentableBlockRange(lines, start);
  const endBlock = findIndentableBlockRange(lines, end);
  if (!startBlock || !endBlock) {
    return undefined;
  }
  if (startBlock.start !== endBlock.start || startBlock.end !== endBlock.end) {
    return undefined;
  }
  return startBlock;
}

export function indentLineRange(lines: string[], start: number, end: number): string[] {
  const updated = [...lines];
  const opener = updated[start] ?? "";
  if (isListFenceOpenLine(opener)) {
    updated[start] = `${INDENT_STEP}${opener}`;
    const fixed = realignListFenceContinuationLines(
      updated[start],
      updated.slice(start + 1, end + 1),
    );
    for (let index = start + 1; index <= end; index += 1) {
      const line = updated[index];
      updated[index] = fixed?.[index - start - 1] ?? line;
    }
    return updated;
  }
  for (let index = start; index <= end; index += 1) {
    updated[index] = `${INDENT_STEP}${updated[index]}`;
  }
  return updated;
}

export function outdentLineRange(lines: string[], start: number, end: number): string[] | undefined {
  const updated = [...lines];
  const opener = updated[start] ?? "";
  if (isListFenceOpenLine(opener)) {
    const oldParsed = parseListLine(opener);
    const outdentedOpener = outdentListLine(opener);
    const newParsed = outdentedOpener ? parseListLine(outdentedOpener) : undefined;
    if (!outdentedOpener || !oldParsed || !newParsed) {
      return undefined;
    }
    updated[start] = outdentedOpener;
    for (let index = start + 1; index <= end; index += 1) {
      const line = updated[index];
      if (line.trim() === "") {
        continue;
      }
      const moved = oldParsed.indent && line.startsWith(oldParsed.indent)
        ? line.slice(oldParsed.indent.length)
        : line;
      updated[index] = newParsed.indent
        ? (moved.startsWith(newParsed.indent) ? moved : newParsed.indent + moved)
        : moved.trimStart();
    }
    return updated;
  }
  for (let index = start; index <= end; index += 1) {
    const line = updated[index];
    if (line.length === 0) {
      continue;
    }
    if (line.startsWith(INDENT_STEP)) {
      updated[index] = line.slice(INDENT_STEP.length);
      continue;
    }
    if (line.startsWith("\t")) {
      updated[index] = line.slice(1);
      continue;
    }
    return undefined;
  }
  return updated;
}
