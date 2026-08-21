import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const bridgeSource = fs.readFileSync(
  path.join(__dirname, "../media/knotis-preview-bridge.js"),
  "utf8",
);

function createScroll(innerHeight = 800) {
  const context = {
    parent: {},
    location: { hostname: "test" },
    window: {},
    document: {
      scrollingElement: { scrollTop: 0 },
      documentElement: { scrollTop: 0 },
      body: { scrollHeight: 2000, getAttribute: () => null },
      querySelector: () => null,
      getElementById: () => null,
    },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    Date,
    Math,
    Number,
    parseInt: Number.parseInt,
    console,
  };
  context.window = context;
  context.global = context;
  context.window.innerHeight = innerHeight;
  context.window.scrollY = 0;
  context.window.scrollTo = (_x, y) => {
    context.window.scrollY = y;
    context.document.scrollingElement.scrollTop = y;
  };

  vm.runInContext(bridgeSource, vm.createContext(context));
  return context.__knotisPreviewScroll.createPreviewScroll({ anchorY: 0, smoothMs: 0 });
}

const anchors = [
  { line: 0, endLine: 0, top: 0, bottom: 24 },
  { line: 10, endLine: 12, top: 400, bottom: 520 },
  { line: 20, endLine: 20, top: 900, bottom: 924 },
];

describe("scroll math", () => {
  it("subtracts viewport topRatio when scrolling editor line to preview Y", () => {
    const scroll = createScroll(1000);
    const endY = 1200;
    const defaultY = scroll.scrollYForLine(10, anchors, endY);
    const highRatioY = scroll.scrollYForLine(10, anchors, endY, 0.5);
    assert.ok(highRatioY < defaultY);
    assert.equal(defaultY, scroll.linePixelYForLine(10, anchors, endY) - 1000 * 0.372);
  });

  it("maps viewport center back to a fractional source line", () => {
    const scroll = createScroll(800);
    const endY = 1200;
    const centerY = 460;
    const line = scroll.lineAtPixelY(centerY, anchors, endY);
    assert.ok(line > 10 && line < 12);
  });

  it("round-trips line pixel mapping within a source span", () => {
    const scroll = createScroll(800);
    const endY = 1200;
    const sourceLine = 11.5;
    const pixelY = scroll.linePixelYForLine(sourceLine, anchors, endY);
    const recovered = scroll.lineAtPixelY(pixelY, anchors, endY);
    assert.ok(Math.abs(recovered - sourceLine) < 0.01);
  });

  it("round-trips editor scroll position through the topRatio anchor point", () => {
    const scroll = createScroll(1000);
    const endY = 1200;
    const topRatio = 0.372;
    const sourceLine = 11.5;
    const scrollY = scroll.scrollYForLine(sourceLine, anchors, endY, topRatio);
    const anchorPixelY = scrollY + 1000 * topRatio;
    const recovered = scroll.lineAtPixelY(anchorPixelY, anchors, endY);
    assert.ok(Math.abs(recovered - sourceLine) < 0.05);
  });
});
