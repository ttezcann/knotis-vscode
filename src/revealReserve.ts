/**
 * Preview→editor sync reveals the preview's top line with revealRange(AtTop), but VS Code
 * keeps a few rows free above the revealed line for sticky-scroll headers. The editor's
 * top row then sits several lines above the preview's top, while editor→preview sync
 * reads that same top row, so the two directions disagreed and the editor never caught
 * up with the preview. Revealing `line + reserve` puts the preview's line on the top row.
 * The reserve is learned from where reveals actually land, because wrapped lines and
 * settings change it; the sticky-scroll setting only seeds it.
 */
export const MAX_REVEAL_RESERVE_LINES = 12;

export interface StickyScrollSettings {
  enabled?: boolean;
  maxLineCount?: number;
}

export function stickyScrollSeed(settings: StickyScrollSettings): number {
  if (settings.enabled === false) {
    return 0;
  }
  return Math.max(0, settings.maxLineCount ?? 5);
}

export class RevealReserve {
  private learned: number | undefined;

  revealLineFor(line: number, lineCount: number, seed: number): number {
    const target = line + (this.learned ?? seed);
    return Math.min(Math.max(0, target), Math.max(0, lineCount - 1));
  }

  correctRevealLine(
    desiredLine: number,
    requestedLine: number,
    landedTop: number,
    lineCount: number,
  ): number | undefined {
    // VS Code's reserve is in screen rows. A sample from a different part of
    // the document can overshoot or undershoot when nearby lines wrap.
    const offset = Math.floor(desiredLine) - Math.floor(landedTop);
    const next = Math.min(Math.max(0, requestedLine + offset), lineCount - 1);
    return offset !== 0 && next !== requestedLine ? next : undefined;
  }

  /** Record where a settled reveal of `requestedLine` left the editor's top row. */
  learn(requestedLine: number, landedTop: number, atDocumentEnd: boolean): void {
    // A reveal clamped by the start or end of the document says nothing about the reserve.
    if (landedTop < 1 || atDocumentEnd) {
      return;
    }
    const reserve = requestedLine - landedTop;
    if (reserve < 0 || reserve > MAX_REVEAL_RESERVE_LINES) {
      return;
    }
    this.learned = reserve;
  }

  reset(): void {
    this.learned = undefined;
  }
}
