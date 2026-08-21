const EMPTY_LIST_ITEM = '<span class="knotis-preview-empty-list-item" aria-hidden="true">&#8203;</span>';

export function preserveEmptyListItems(markdown: string): string {
  return markdown.replace(
    /^(\s*(?:[-+*]|\d+[.)]))[ \t]*$/gm,
    `$1 ${EMPTY_LIST_ITEM}`,
  );
}
