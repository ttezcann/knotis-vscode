export type ScrollSyncDirection = "both" | "editorToPreview" | "previewToEditor";

export interface ScrollSyncSettings {
  enabled: boolean;
  direction: ScrollSyncDirection;
  smooth: boolean;
  debug: boolean;
}

export function scrollSyncSettings(): ScrollSyncSettings {
  return {
    enabled: true,
    direction: "both",
    smooth: true,
    debug: false,
  };
}

export function canSyncEditorToPreview(settings = scrollSyncSettings()): boolean {
  return settings.enabled && settings.direction !== "previewToEditor";
}

export function canSyncPreviewToEditor(settings = scrollSyncSettings()): boolean {
  return settings.enabled && settings.direction !== "editorToPreview";
}
