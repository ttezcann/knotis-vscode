/**
 * Pure list-conversion helpers shared by the editor-title bullet/numbered
 * buttons. Operating on plain `string[]` keeps them trivially unit-testable
 * (see test/listTransform.test.mjs) and free of any vscode dependency.
 *
 * Marker grammar supported for both stripping and continuation:
 *   - bullets:  `-`, `*`, `+`
 *   - numbered: `1.` and decimal hierarchy `1.`, `1.1.`, `1.2.3.`
 */

/** Leading whitespace (spaces or tabs) of a line, plus its length. */
function splitIndent(line: string): { indent: string; rest: string; indentLen: number } {
  const match = /^([ \t]*)/.exec(line);
  const indent = match ? match[1] : "";
  return { indent, rest: line.slice(indent.length), indentLen: indent.length };
}

/** Strips a leading bullet or number marker (decimal hierarchy included). */
function stripMarker(rest: string): string {
  // Bullet: `- ` / `* ` / `+ `
  const bulletMatch = /^[-*+]\s+/.exec(rest);
  if (bulletMatch) {
    return rest.slice(bulletMatch[0].length);
  }
  // Number: `1.` / `1.1.` / `12.3.4.`
  const numberMatch = /^(\d+(?:\.\d+)*)\.\s+/.exec(rest);
  if (numberMatch) {
    return rest.slice(numberMatch[0].length);
  }
  return rest;
}

function hasBulletMarker(rest: string): boolean {
  return /^[-*+]\s+/.test(rest);
}

function hasNumberMarker(rest: string): boolean {
  return /^(\d+(?:\.\d+)*)\.\s+/.test(rest);
}

function listMarkerPrefixLength(line: string): number | undefined {
  const match = /^([ \t]*)(?:[-*+]|\d+(?:\.\d+)*\.)\s+/.exec(line);
  return match ? match[0].length : undefined;
}

function isFenceOpenLine(line: string): boolean {
  const { rest } = splitIndent(line);
  return /^(`{3,}|~{3,})/.test(stripMarker(rest).trimStart());
}

function isFenceCloseLine(line: string, marker: string): boolean {
  return line.trimStart().startsWith(marker.repeat(3));
}

function fenceMarker(line: string): string | undefined {
  const { rest } = splitIndent(line);
  const content = stripMarker(rest).trimStart();
  if (content.startsWith("```")) {
    return "`";
  }
  if (content.startsWith("~~~")) {
    return "~";
  }
  return undefined;
}

function isTableLine(line: string): boolean {
  const { rest } = splitIndent(line);
  return stripMarker(rest).trimStart().startsWith("|");
}

function isImageLine(line: string): boolean {
  const { rest } = splitIndent(line);
  return stripMarker(rest).trimStart().startsWith("![");
}

function structuredBlockKind(lines: string[]): "fence" | "table" | "image" | undefined {
  const nonBlank = lines
    .map((line, index) => ({ line, index }))
    .filter((entry) => entry.line.trim() !== "");
  if (nonBlank.length === 0) {
    return undefined;
  }

  if (nonBlank.length === 1 && isImageLine(nonBlank[0].line)) {
    return "image";
  }
  if (nonBlank.length > 1 && nonBlank.every((entry) => isTableLine(entry.line))) {
    return "table";
  }
  if (nonBlank.length > 1 && isFenceOpenLine(nonBlank[0].line)) {
    const marker = fenceMarker(nonBlank[0].line);
    if (marker && isFenceCloseLine(nonBlank[nonBlank.length - 1].line, marker)) {
      return "fence";
    }
  }
  return undefined;
}

function structuredBlockHasBullet(lines: string[]): boolean {
  const firstContent = lines.find((line) => line.trim() !== "");
  return firstContent !== undefined && listMarkerPrefixLength(firstContent) !== undefined;
}

function removeContinuationIndent(line: string, count: number): string {
  let remaining = count;
  let index = 0;
  while (remaining > 0 && index < line.length) {
    if (line[index] === " ") {
      index += 1;
      remaining -= 1;
      continue;
    }
    if (line[index] === "\t") {
      index += 1;
      remaining -= 4;
      continue;
    }
    break;
  }
  return line.slice(index);
}

function toStructuredBulletBlock(lines: string[]): string[] | undefined {
  const kind = structuredBlockKind(lines);
  if (!kind || structuredBlockHasBullet(lines)) {
    return undefined;
  }
  const firstContentIndex = lines.findIndex((line) => line.trim() !== "");
  if (firstContentIndex < 0) {
    return undefined;
  }

  const { indent, rest } = splitIndent(lines[firstContentIndex]);
  const markerPrefix = `${indent}- `;
  const continuationIndent = kind === "fence" ? indent : " ".repeat(markerPrefix.length);

  return lines.map((line, index) => {
    if (line.trim() === "") {
      return line;
    }
    if (index === firstContentIndex) {
      return `${markerPrefix}${rest}`;
    }
    if (kind === "fence") {
      return line;
    }
    return `${continuationIndent}${line.trimStart()}`;
  });
}

function fromStructuredBulletBlock(lines: string[]): string[] | undefined {
  if (!structuredBlockKind(lines) || !structuredBlockHasBullet(lines)) {
    return undefined;
  }

  const firstContentIndex = lines.findIndex((line) => line.trim() !== "");
  if (firstContentIndex < 0) {
    return undefined;
  }

  const prefixLen = listMarkerPrefixLength(lines[firstContentIndex]);
  if (prefixLen === undefined) {
    return undefined;
  }
  const { indent, rest } = splitIndent(lines[firstContentIndex]);
  const firstLine = `${indent}${stripMarker(rest)}`;

  return lines.map((line, index) => {
    if (index === firstContentIndex) {
      return firstLine;
    }
    if (line.trim() === "") {
      return line;
    }
    return removeContinuationIndent(line, prefixLen);
  });
}

type LineKind = "blank" | "bullet" | "number" | "plain";

function lineKind(line: string): LineKind {
  const { rest } = splitIndent(line);
  if (!rest.trim()) {
    return "blank";
  }
  if (hasBulletMarker(rest)) {
    return "bullet";
  }
  if (hasNumberMarker(rest)) {
    return "number";
  }
  return "plain";
}

function isAllBulletLines(lines: string[]): boolean {
  let sawBullet = false;
  for (const line of lines) {
    const kind = lineKind(line);
    if (kind === "blank") {
      continue;
    }
    if (kind === "bullet") {
      sawBullet = true;
      continue;
    }
    return false;
  }
  return sawBullet;
}

function isAllNumberedLines(lines: string[]): boolean {
  let sawNumber = false;
  for (const line of lines) {
    const kind = lineKind(line);
    if (kind === "blank") {
      continue;
    }
    if (kind === "number") {
      sawNumber = true;
      continue;
    }
    return false;
  }
  return sawNumber;
}

/**
 * Remove bullet markers from each line, preserving indentation and body text.
 */
export function fromBulletList(lines: string[]): string[] {
  return lines.map((line) => {
    const { indent, rest } = splitIndent(line);
    if (!rest.trim()) {
      return indent;
    }
    if (!hasBulletMarker(rest)) {
      return line;
    }
    const body = stripMarker(rest);
    return body ? `${indent}${body}` : indent;
  });
}

/**
 * Remove numbered-list markers from each line, preserving indentation and body text.
 */
export function fromNumberedList(lines: string[]): string[] {
  return lines.map((line) => {
    const { indent, rest } = splitIndent(line);
    if (!rest.trim()) {
      return indent;
    }
    if (!hasNumberMarker(rest)) {
      return line;
    }
    const body = stripMarker(rest);
    return body ? `${indent}${body}` : indent;
  });
}

/**
 * Convert to bullets, or strip bullets when every non-blank line is already bulleted.
 */
export function toggleBulletList(lines: string[]): string[] {
  const structured = fromStructuredBulletBlock(lines);
  if (structured) {
    return structured;
  }
  return isAllBulletLines(lines) ? fromBulletList(lines) : toBulletList(lines);
}

/**
 * Convert to numbered list, or strip numbers when every non-blank line is already numbered.
 */
export function toggleNumberedList(lines: string[]): string[] {
  return isAllNumberedLines(lines) ? fromNumberedList(lines) : toNumberedList(lines);
}

/**
 * Convert each line to a Markdown bullet list item (`- `), preserving leading
 * indentation and stripping any pre-existing bullet/number marker.
 */
export function toBulletList(lines: string[]): string[] {
  const structured = toStructuredBulletBlock(lines);
  if (structured) {
    return structured;
  }
  return lines.map((line) => {
    const { indent, rest } = splitIndent(line);
    if (!rest.trim()) {
      return `${indent}- `;
    }
    return `${indent}- ${stripMarker(rest)}`;
  });
}

interface NumberStackEntry {
  indent: number;
  count: number;
}

/**
 * Convert each line to a Logseq-style numbered list (`1.`, `2.` per indent level),
 * preserving leading indentation.
 */
export function toNumberedList(lines: string[]): string[] {
  const stack: NumberStackEntry[] = [];
  return lines.map((line) => {
    const { indent, rest, indentLen } = splitIndent(line);
    if (!rest.trim()) {
      while (stack.length > 0 && stack[stack.length - 1].indent > indentLen) {
        stack.pop();
      }
      if (stack.length > 0 && stack[stack.length - 1].indent === indentLen) {
        stack[stack.length - 1].count += 1;
      } else {
        stack.push({ indent: indentLen, count: 1 });
      }
      const marker = `${stack[stack.length - 1].count}. `;
      return `${indent}${marker}`;
    }

    while (stack.length > 0 && stack[stack.length - 1].indent > indentLen) {
      stack.pop();
    }
    if (stack.length > 0 && stack[stack.length - 1].indent === indentLen) {
      stack[stack.length - 1].count += 1;
    } else {
      stack.push({ indent: indentLen, count: 1 });
    }

    const marker = `${stack[stack.length - 1].count}. `;
    return `${indent}${marker}${stripMarker(rest)}`;
  });
}

/** Apply a line transform to the whole-line range(s) covered by a selection. */
export interface LineRange {
  /** Inclusive start line. */
  start: number;
  /** Inclusive end line. */
  end: number;
}

export type LineTransform = (lines: string[]) => string[];
