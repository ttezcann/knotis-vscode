function normalizeUrl(candidate: string): string | undefined {
  const trimmed = candidate.trim().replace(/^<(.+)>$/, "$1");
  if (/\s/.test(trimmed)) {
    return undefined;
  }

  try {
    const url = new URL(trimmed);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
      return trimmed;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function extractUrlFromClipboardText(text: string): string | undefined {
  const trimmed = text.trim();
  if (!trimmed) {
    return undefined;
  }

  const markdownLinkMatch = /^\[[^\]\n]+\]\((\S+?)(?:\s+"[^"]*")?\)$/.exec(trimmed);
  if (markdownLinkMatch) {
    return normalizeUrl(markdownLinkMatch[1]);
  }

  return normalizeUrl(trimmed);
}

export function escapeMarkdownLinkText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\]/g, "\\]");
}

export function markdownLinkForSelection(selectedText: string, clipboardText: string): string | undefined {
  if (!selectedText || selectedText.includes("\n")) {
    return undefined;
  }

  const url = extractUrlFromClipboardText(clipboardText);
  if (!url) {
    return undefined;
  }

  return `[${escapeMarkdownLinkText(selectedText)}](${url})`;
}
