export interface MarkdownFrontMatter {
  body: string;
  bodyStartLine: number;
  title?: string;
  tags: string[];
}

function unquoteYamlScalar(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function normalizeYamlTag(value: string): string {
  return unquoteYamlScalar(value).trim().replace(/^#+/, "").trim();
}

function splitInlineYamlList(value: string): string[] {
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | undefined;

  for (const char of value) {
    if ((char === '"' || char === "'") && !quote) {
      quote = char;
    } else if (char === quote) {
      quote = undefined;
    }

    if (char === "," && !quote) {
      items.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  items.push(current);
  return items;
}

function parseYamlTags(lines: string[]): string[] {
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^tags:\s*(.*?)\s*$/.exec(lines[index]);
    if (!match) {
      continue;
    }

    const inlineValue = match[1].trim();
    if (inlineValue) {
      const values = inlineValue.startsWith("[") && inlineValue.endsWith("]")
        ? splitInlineYamlList(inlineValue.slice(1, -1))
        : [inlineValue];
      return values.map(normalizeYamlTag).filter(Boolean);
    }

    const tags: string[] = [];
    for (const line of lines.slice(index + 1)) {
      if (!line.trim()) {
        continue;
      }
      const item = /^\s+-\s*(.+?)\s*$/.exec(line);
      if (!item) {
        break;
      }
      const tag = normalizeYamlTag(item[1]);
      if (tag) {
        tags.push(tag);
      }
    }
    return tags;
  }
  return [];
}

export function parseMarkdownFrontMatter(markdown: string): MarkdownFrontMatter {
  const lines = markdown.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return { body: markdown, bodyStartLine: 0, tags: [] };
  }

  let endLine = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === "---") {
      endLine = index;
      break;
    }
  }
  if (endLine < 0) {
    return { body: markdown, bodyStartLine: 0, tags: [] };
  }

  let title: string | undefined;
  const frontMatterLines = lines.slice(1, endLine);
  for (const line of frontMatterLines) {
    const match = /^title:\s*(.+?)\s*$/.exec(line);
    if (match) {
      title = unquoteYamlScalar(match[1]);
      break;
    }
  }

  return {
    body: lines.slice(endLine + 1).join("\n"),
    bodyStartLine: endLine + 1,
    title,
    tags: parseYamlTags(frontMatterLines),
  };
}

// zensical's Python render() expects front matter already removed (its Rust build step does
// that), so the preview must strip it or the YAML renders as <hr><p>…</p><hr>. Lines are
// blanked rather than dropped so source-line anchors still match the editor.
export function blankFrontMatter(markdown: string): string {
  const { bodyStartLine } = parseMarkdownFrontMatter(markdown);
  if (bodyStartLine === 0) {
    return markdown;
  }
  const parts = markdown.split(/(\r?\n)/);
  for (let line = 0; line < bodyStartLine; line += 1) {
    parts[line * 2] = "";
  }
  return parts.join("");
}
