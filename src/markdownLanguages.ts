/** Markdown-like language modes that get list editing + editor title buttons. */
export const KNOTIS_MARKDOWN_LANG_IDS = ["markdown", "rmd", "quarto"] as const;

export type KnotisMarkdownLangId = (typeof KNOTIS_MARKDOWN_LANG_IDS)[number];

/** For package.json `when` clauses (VS Code regex context). */
export const KNOTIS_MARKDOWN_EDITOR_WHEN =
  "editorLangId =~ /^(markdown|rmd|quarto)$/";

export function isKnotisMarkdownLanguage(languageId: string): boolean {
  return (KNOTIS_MARKDOWN_LANG_IDS as readonly string[]).includes(languageId);
}
