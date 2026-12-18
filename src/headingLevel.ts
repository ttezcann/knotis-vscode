const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/;
const TOP_LEVEL_LIST_RE = /^ {0,3}(?:[-+*]|\d+[.)])[ \t]+(.*)$/;
// Four spaces or a tab put a line inside a list item (or make it code), where a heading
// cannot live in a Knotis outline, so those lines are not touched.
const NESTED_RE = /^(?: {4}|\t)/;

interface ParsedLine {
  editable: boolean;
  blank: boolean;
  level: number;
  text: string;
}

function parseLine(line: string): ParsedLine {
  if (line.trim() === "") {
    return { editable: true, blank: true, level: 0, text: "" };
  }
  if (NESTED_RE.test(line)) {
    return { editable: false, blank: false, level: 0, text: line };
  }
  const heading = HEADING_RE.exec(line);
  if (heading) {
    return { editable: true, blank: false, level: heading[1].length, text: (heading[2] ?? "").trimEnd() };
  }
  const listItem = TOP_LEVEL_LIST_RE.exec(line);
  if (listItem) {
    return { editable: true, blank: false, level: 0, text: listItem[1] };
  }
  return { editable: true, blank: false, level: 0, text: line.trimStart() };
}

export function applyHeadingLevel(lines: string[], level: number): string[] {
  if (!Number.isInteger(level) || level < 1 || level > 6) {
    throw new RangeError(`Heading level ${level} is outside 1 to 6`);
  }

  const parsed = lines.map(parseLine);
  const prefix = `${"#".repeat(level)} `;

  if (lines.length === 1 && parsed[0].blank) {
    return [prefix];
  }

  const targets = parsed.filter((line) => line.editable && !line.blank);
  // Like Bold and Italic, pressing the same level again undoes it; a mixed selection is
  // first made uniform so one key press never removes some headings and adds others.
  const removing = targets.length > 0 && targets.every((line) => line.level === level);

  return parsed.map((line, index) => {
    if (!line.editable || (line.blank && lines.length > 1)) {
      return lines[index];
    }
    if (removing) {
      return line.text;
    }
    return line.text === "" ? prefix : `${prefix}${line.text}`;
  });
}
