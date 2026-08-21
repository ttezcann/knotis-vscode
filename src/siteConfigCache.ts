import type { PreviewTarget } from "./previewUrl";

/**
 * Memoized resolvePreviewTarget results. Site-config discovery walks ancestor
 * directories with synchronous fs reads, and callers run on every keystroke
 * and scroll-sync tick, so results are cached until a config-affecting event
 * (zensical.toml change, workspace folder change, rename) clears the cache.
 * The invalidation wiring lives in extension.ts to keep this module free of
 * the vscode API (and therefore unit-testable).
 */
const targetCache = new Map<string, PreviewTarget | null>();

// Closed documents clear their own entries, but cap the map anyway so a
// pathological session (many transient untitled/temp docs) cannot grow it
// without bound.
const MAX_CACHE_ENTRIES = 500;

function cacheKey(docUri: string, allowStandalone: boolean): string {
  return `${allowStandalone ? "s" : "z"}|${docUri}`;
}

export function getCachedPreviewTarget(
  docUri: string,
  allowStandalone: boolean,
): PreviewTarget | null | undefined {
  return targetCache.get(cacheKey(docUri, allowStandalone));
}

export function setCachedPreviewTarget(
  docUri: string,
  allowStandalone: boolean,
  target: PreviewTarget | null,
): void {
  if (targetCache.size >= MAX_CACHE_ENTRIES) {
    targetCache.clear();
  }
  targetCache.set(cacheKey(docUri, allowStandalone), target);
}

export function clearPreviewTargetsForUri(docUri: string): void {
  targetCache.delete(cacheKey(docUri, false));
  targetCache.delete(cacheKey(docUri, true));
}

export function clearSiteConfigCache(): void {
  targetCache.clear();
}

export function siteConfigCacheSize(): number {
  return targetCache.size;
}
