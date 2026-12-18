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

// Just enough DOM for the bridge's text matching: block elements with a tag,
// text and a fixed page position, in document order.
class FakeElement {
  constructor(tagName, text, top, height = 24, id = null) {
    this.tagName = tagName;
    this.textContent = text;
    this.top = top;
    this.height = height;
    this.id = id;
  }
  getBoundingClientRect() {
    return { top: this.top, bottom: this.top + this.height };
  }
  cloneNode() {
    return this;
  }
  querySelectorAll() {
    return [];
  }
  querySelector() {
    return null;
  }
  closest(selector) {
    return selector === ".heading-flow" ? this.wrapper ?? null : null;
  }
  getAttribute() {
    return null;
  }
}

function createScroll({ sourceLines, blocks, headings, endY, smoothMs = 0, reducedMotion = false, height = 800 }) {
  const SELECTABLE = new Set(["H1", "H2", "H3", "H4", "H5", "H6", "LI", "P"]);
  const root = new FakeElement("DIV", "", 0, endY);
  root.querySelectorAll = (selector) => {
    return selector.includes("data-source-start")
      ? []
      : blocks.filter((block) => SELECTABLE.has(block.tagName));
  };
  const json = (value) => ({ textContent: JSON.stringify(value) });
  const byId = new Map([
    ["knotis-heading-map", json(headings)],
    ["knotis-source-lines", json(sourceLines)],
    ["knotis-source-line-count", json(sourceLines.length)],
  ]);
  for (const block of blocks) {
    if (block.id) {
      byId.set(block.id, block);
    }
  }
  let time = 0;
  let frameId = 0;
  const frames = new Map();
  const context = {
    parent: {},
    location: { hostname: "test" },
    Element: FakeElement,
    document: {
      scrollingElement: { scrollTop: 0, scrollHeight: endY, clientHeight: height },
      documentElement: { scrollTop: 0 },
      body: { scrollHeight: endY, getAttribute: () => null },
      querySelector: () => root,
      getElementById: (id) => byId.get(id) ?? null,
    },
    performance: { now: () => time },
    requestAnimationFrame: (callback) => {
      frames.set(++frameId, callback);
      return frameId;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    matchMedia: () => ({ matches: reducedMotion }),
    Date,
    Math,
    Number,
    JSON,
    Array,
    Map,
    Set,
    parseInt: Number.parseInt,
    console,
  };
  context.window = context;
  context.global = context;
  context.innerHeight = height;
  context.scrollY = 0;
  context.scrollTo = ({ top }) => {
    context.document.scrollingElement.scrollTop = top;
  };
  vm.runInContext(bridgeSource, vm.createContext(context));
  const scroll = context.__knotisPreviewScroll.createPreviewScroll({ anchorY: 0, smoothMs });
  return Object.assign(scroll, {
    elapse(ms) {
      time += ms;
    },
    advanceFrame(ms) {
      time += ms;
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(time);
    },
    setUserScroll(y) {
      context.document.scrollingElement.scrollTop = y;
    },
  });
}

describe("text-matched scroll anchors", () => {
  // A list item whose rendered text was split into short pieces ("Example:" and a
  // phrase) must not be pinned to a later source line that merely contains those
  // words; that pulled every line of the next section ahead of the editor.
  const sourceLines = [
    "# Working hypothesis",
    "- Example: WH1, *Intensity of conflict with the adult child increases role loss*.",
    "",
    "# Weighing the evidence",
    "## WH evidence",
    "- Supports: the excerpt shows the relationship the WH proposes.",
    "    - Example: WH1 reads *Intensity of conflict with the adult child increases extent of role loss*, and the excerpt agrees.",
    "- Contradicts: the excerpt goes against the relationship.",
    "    - Example: for the same WH1, a two-week silence changed nothing.",
    "",
    "## Next section",
    "- Closing text for the next section.",
  ];
  const blocks = [
    new FakeElement("H1", "Working hypothesis", 0, 30, "working-hypothesis"),
    new FakeElement("LI", "Example:", 40),
    new FakeElement("LI", "Intensity of conflict with the adult child,", 70),
    new FakeElement("H1", "Weighing the evidence", 200, 30, "weighing-the-evidence"),
    new FakeElement("H2", "WH evidence", 240, 30, "wh-evidence"),
    new FakeElement("LI", "Supports: the excerpt shows the relationship the WH proposes.", 280),
    new FakeElement(
      "LI",
      "Example: WH1 reads Intensity of conflict with the adult child increases extent of role loss, and the excerpt agrees.",
      400,
    ),
    new FakeElement("LI", "Contradicts: the excerpt goes against the relationship.", 600),
    new FakeElement("LI", "Example: for the same WH1, a two-week silence changed nothing.", 700),
    new FakeElement("H2", "Next section", 1000, 30, "next-section"),
    new FakeElement("LI", "Closing text for the next section.", 1040),
  ];
  const headings = [
    { line: 0, level: 1, id: "working-hypothesis" },
    { line: 3, level: 1, id: "weighing-the-evidence" },
    { line: 4, level: 2, id: "wh-evidence" },
    { line: 10, level: 2, id: "next-section" },
  ];

  it("maps each list line to its own item", () => {
    const scroll = createScroll({ sourceLines, blocks, headings, endY: 1200 });
    assert.equal(scroll.linePixelYForLine(5, [], 1200), 280);
    assert.equal(scroll.linePixelYForLine(6, [], 1200), 400);
    assert.equal(scroll.linePixelYForLine(7, [], 1200), 600);
    assert.equal(scroll.linePixelYForLine(8, [], 1200), 700);
  });

  it("keeps the line-to-position map moving forward", () => {
    const scroll = createScroll({ sourceLines, blocks, headings, endY: 1200 });
    let previous = -1;
    for (let line = 0; line < sourceLines.length; line += 1) {
      const y = scroll.linePixelYForLine(line, [], 1200);
      assert.ok(y >= previous, `line ${line} maps to ${y}, above line ${line - 1} at ${previous}`);
      previous = y;
    }
  });
});

describe("heading section spans", () => {
  // Knotis wraps each heading and everything under it, subsections included, in a
  // .heading-flow section. The last line before a subheading (here a closing code
  // fence) must map to that subheading, not to the end of the whole parent section.
  function headingWithSection(tagName, text, top, sectionHeight, id) {
    const heading = new FakeElement(tagName, text, top, 30, id);
    heading.wrapper = new FakeElement("SECTION", "", top, sectionHeight);
    return heading;
  }
  const sourceLines = [
    "## Attached memos",
    "- An attached memo stays with one item.",
    "    - ```mermaid",
    "    flowchart TD",
    "        A --> B",
    "    ```",
    "### Code memo",
    "- A code memo says what one code means.",
    "## Analytic memos",
    "- An analytic memo is not tied to one item.",
  ].map(() => "");
  const blocks = [
    headingWithSection("H2", "Attached memos", 0, 1000, "attached-memos"),
    headingWithSection("H3", "Code memo", 400, 600, "code-memo"),
    headingWithSection("H2", "Analytic memos", 1000, 200, "analytic-memos"),
  ];
  const headings = [
    { line: 0, level: 2, id: "attached-memos" },
    { line: 6, level: 3, id: "code-memo" },
    { line: 8, level: 2, id: "analytic-memos" },
  ];

  it("maps the last line before a subheading inside its own section", () => {
    const scroll = createScroll({ sourceLines, blocks, headings, endY: 1200 });
    const y = scroll.linePixelYForLine(5, [], 1200);
    assert.ok(y <= 400, `line 5 maps to ${y}, below the Code memo heading at 400`);
  });
});

describe("content before the first heading", () => {
  const sourceLines = [
    "---", "title: Evidence tab", "icon: lucide/scale", "tags:", "  - Tabs", "---", "",
    "- In Evidence tab you link excerpts to working hypotheses. Start with a full [[code chain]].",
    "- The right column lists the WHs.",
    "- The left column shows the model.",
    "",
    "# [[Weighing the evidence]]",
    "## Working hypothesis evidence",
    "### Link from the pane",
  ];
  const headings = [
    { line: 11, id: "weighing" },
    { line: 12, id: "working" },
    { line: 13, id: "pane" },
  ];
  const blocks = [
    new FakeElement("H1", "Evidence tab", 24, 30, "__skip"),
    new FakeElement("LI", "In Evidence tab you link excerpts to working hypotheses. Start with a full code chain.", 98),
    new FakeElement("LI", "The right column lists the WHs.", 150),
    new FakeElement("LI", "The left column shows the model.", 180),
    new FakeElement("H1", "Weighing the evidence", 240, 30, "weighing"),
    new FakeElement("H2", "Working hypothesis evidence", 280, 30, "working"),
    new FakeElement("H3", "Link from the pane", 380, 30, "pane"),
  ];

  it("keeps the opening bullet visible when the editor starts inside front matter", () => {
    const scroll = createScroll({ sourceLines, blocks, headings, endY: 1400 });
    scroll.scrollToLine(3);
    assert.ok(scroll.currentScrollY() < 98);
    assert.equal(scroll.linePixelYForLine(7, [], 1400), 98);
    assert.equal(scroll.linePixelYForLine(7.5, [], 1400), 124);
    assert.equal(scroll.linePixelYForLine(11, [], 1400), 240);
  });

  it("reports fractional source lines when scrolling back up through the introduction", () => {
    const scroll = createScroll({ sourceLines, blocks, headings, endY: 1400 });
    assert.equal(scroll.lineAtPixelY(124, [], 1400), 7.5);
    assert.equal(scroll.lineAtPixelY(98, [], 1400), 7);
    assert.equal(scroll.lineAtPixelY(0, [], 1400), 0);
  });

  it("interpolates up to the first heading even without text matches", () => {
    const scroll = createScroll({ sourceLines: sourceLines.map(() => ""), blocks, headings, endY: 1400 });
    assert.equal(scroll.linePixelYForLine(5.5, [], 1400), 120);
    assert.equal(scroll.lineAtPixelY(120, [], 1400), 5.5);
  });

  it("does not reverse direction as the top line crosses a padded heading", () => {
    const heading = new FakeElement("H1", "Weighing the evidence", 260, 30, "weighing");
    heading.wrapper = new FakeElement("SECTION", "", 240, 1000);
    const wrapped = blocks.map((block) => block.id === heading.id ? heading : block);
    const scroll = createScroll({ sourceLines, blocks: wrapped, headings, endY: 1400 });
    for (let line = 9; line <= 12; line += 0.25) {
      const y = scroll.linePixelYForLine(line, [], 1400);
      assert.ok(y > scroll.linePixelYForLine(line - 0.25, [], 1400));
      assert.equal(scroll.lineAtPixelY(y, [], 1400), line);
    }
  });
});

describe("scrolling through a tall figure", () => {
  function evidenceSection(memoHeight = 580) {
    const nextHeadingTop = 1270 + memoHeight;
    const sourceLines = [
      "# Evidence",
      "- Opening paragraph",
      "## Working hypotheses",
      "- Open the hypothesis card.",
      "- ![Expanded hypothesis card](card.png)",
      "1. Read the excerpt cards.",
      "2. Assign an evidence status.",
      "3. Write a memo.",
      "   ![Memo pane](memo.png)",
      "",
      "## Next section",
      "- This prose stays aligned.",
    ];
    const headings = [
      { line: 0, id: "evidence" },
      { line: 2, id: "hypotheses" },
      { line: 10, id: "next" },
    ];
    const blocks = [
      new FakeElement("H1", "Evidence", 0, 30, "evidence"),
      new FakeElement("LI", "Opening paragraph", 60),
      new FakeElement("H2", "Working hypotheses", 100, 30, "hypotheses"),
      new FakeElement("LI", "Open the hypothesis card.", 150),
      new FakeElement("LI", "Expanded hypothesis card", 180, 920),
      new FakeElement("LI", "Read the excerpt cards.", 1120),
      new FakeElement("LI", "Assign an evidence status.", 1160),
      new FakeElement("LI", "Write a memo.", 1200),
      new FakeElement("LI", "Memo pane", 1240, memoHeight),
      new FakeElement("H2", "Next section", nextHeadingTop, 30, "next"),
      new FakeElement("LI", "This prose stays aligned.", nextHeadingTop + 50),
    ];
    return createScroll({ sourceLines, blocks, headings, endY: 3000 });
  }

  it("starts at the top, can stop halfway on a fractional line, and matches the following text", () => {
    const scroll = evidenceSection();
    scroll.scrollToLine(3);
    assert.equal(scroll.currentScrollY(), 150);
    scroll.scrollToLine(4);
    assert.equal(scroll.currentScrollY(), 180);
    scroll.scrollToLine(4.5);
    assert.equal(scroll.currentScrollY(), 650);
    scroll.scrollToLine(5);
    assert.equal(scroll.currentScrollY(), 1120);
  });

  it("maps the midpoint back near the figure and leaves section boundaries in place", () => {
    const scroll = evidenceSection();
    const midpoint = 650;
    const editorLine = scroll.lineAtPixelY(midpoint, [], 3000);
    assert.equal(editorLine, 4.5);
    assert.ok(Math.abs(scroll.linePixelYForLine(editorLine, [], 3000) - midpoint) < 0.001);
    assert.equal(scroll.linePixelYForLine(1, [], 3000), 60);
    assert.equal(scroll.linePixelYForLine(2, [], 3000), 100);
    assert.equal(scroll.linePixelYForLine(8, [], 3000), 1240);
    assert.equal(scroll.linePixelYForLine(10, [], 3000), 1850);
    assert.equal(scroll.linePixelYForLine(11, [], 3000), 1900);
  });

  it("preserves the next image's start when its height already spans multiple source steps", () => {
    const scroll = evidenceSection(330);
    assert.equal(scroll.linePixelYForLine(8, [], 3000), 1240);
  });

  it("aligns the text after a figure from the first following line in both directions", () => {
    const scroll = evidenceSection();
    for (const [line, top] of [[5, 1120], [6, 1160], [7, 1200]]) {
      assert.equal(scroll.linePixelYForLine(line, [], 3000), top);
      assert.equal(scroll.lineAtPixelY(top, [], 3000), line);
    }
  });

  function withFigure(reducedMotion = false, height = 800) {
    return createScroll({
      sourceLines: ["# Evidence", "- ![WH card](card.png)", "1. Read the excerpt cards.", "## Next"],
      headings: [{ line: 0, id: "evidence" }, { line: 3, id: "next" }],
      blocks: [
        new FakeElement("H1", "Evidence", 0, 30, "evidence"),
        new FakeElement("LI", "WH card", 100, 900),
        new FakeElement("LI", "Read the excerpt cards.", 1020),
        new FakeElement("H2", "Next", 1100, 30, "next"),
      ],
      endY: 3000,
      smoothMs: 180,
      reducedMotion,
      height,
    });
  }

  it("eases into a full figure crossing and passes halfway at half time in either direction", () => {
    for (const [from, to, start] of [[1, 2, 100], [2, 1, 1020]]) {
      const scroll = withFigure();
      scroll.scrollToLine(from);
      scroll.scrollToLine(to, { smooth: true });
      scroll.advanceFrame(16);
      const firstStep = Math.abs(scroll.currentScrollY() - start);
      assert.ok(firstStep > 0 && firstStep < 50, `first step was ${firstStep}px`);
      scroll.advanceFrame(74);
      assert.equal(scroll.currentScrollY(), 560);
      scroll.advanceFrame(90);
      assert.equal(scroll.currentScrollY(), start === 100 ? 1020 : 100);
    }
  });

  it("animates a single tall figure even in a short window, but skips a long navigation jump", () => {
    const scroll = withFigure(false, 400);
    scroll.scrollToLine(1);
    scroll.scrollToLine(2, { smooth: true });
    scroll.advanceFrame(90);
    assert.equal(scroll.currentScrollY(), 560);
    scroll.advanceFrame(90);
    scroll.scrollToLine(0, { smooth: true });
    assert.equal(scroll.currentScrollY(), 0);
  });

  it("settles on nearby text without waiting for the full figure duration", () => {
    const scroll = withFigure();
    scroll.scrollToLine(2);
    scroll.scrollToLine(3, { smooth: true });
    scroll.advanceFrame(80);
    assert.equal(scroll.currentScrollY(), 1100);
    assert.equal(scroll.isAnimating(), false);
  });

  it("keeps moving when the editor sends new targets just before each frame", () => {
    const scroll = withFigure();
    scroll.scrollToLine(1);
    scroll.scrollToLine(1.5, { smooth: true });
    for (let index = 1; index <= 5; index++) {
      scroll.elapse(16);
      scroll.scrollToLine(1.5 + index / 10, { smooth: true });
      const before = scroll.currentScrollY();
      scroll.advanceFrame(0);
      assert.ok(scroll.currentScrollY() > before);
    }
    scroll.advanceFrame(180);
    assert.equal(scroll.currentScrollY(), 1020);
  });

  it("does not report the previous image when the text top rounds up by half a pixel", () => {
    const scroll = withFigure();
    assert.equal(scroll.lineAtPixelY(1019.6, [], 3000), 2);
    assert.ok(scroll.lineAtPixelY(1018, [], 3000) < 2);
  });

  it("moves through the figure before settling at the next source line", () => {
    const scroll = withFigure();
    scroll.scrollToLine(1);
    scroll.scrollToLine(2, { smooth: true });
    assert.equal(scroll.currentScrollY(), 100);
    scroll.advanceFrame(-5);
    assert.equal(scroll.currentScrollY(), 100);
    scroll.advanceFrame(65);
    assert.ok(scroll.currentScrollY() > 100 && scroll.currentScrollY() < 1000);
    scroll.advanceFrame(120);
    assert.equal(scroll.currentScrollY(), 1020);
    assert.equal(scroll.lineAtPixelY(scroll.currentScrollY(), [], 3000), 2);
  });

  it("reverses from the current position when the editor changes direction", () => {
    const scroll = withFigure();
    scroll.scrollToLine(1);
    scroll.scrollToLine(2, { smooth: true });
    scroll.advanceFrame(60);
    const current = scroll.currentScrollY();
    scroll.scrollToLine(1, { smooth: true });
    assert.equal(scroll.currentScrollY(), current);
    scroll.advanceFrame(60);
    assert.ok(scroll.currentScrollY() < current && scroll.currentScrollY() > 100);
    scroll.advanceFrame(120);
    assert.equal(scroll.currentScrollY(), 100);
  });

  it("ignores a delayed animation event and recognizes the next real preview scroll", () => {
    const scroll = withFigure();
    scroll.scrollToLine(1);
    scroll.scrollToLine(2, { smooth: true });
    scroll.advanceFrame(60);
    scroll.advanceFrame(60);
    assert.equal(scroll.isProgrammaticScrollEvent(), true);
    scroll.setUserScroll(500);
    assert.equal(scroll.isProgrammaticScrollEvent(), false);
    scroll.cancelAnimation();
    scroll.advanceFrame(180);
    assert.equal(scroll.currentScrollY(), 500);
  });

  it("syncs instantly when reduced motion is enabled", () => {
    const scroll = withFigure(true);
    scroll.scrollToLine(1);
    scroll.scrollToLine(2, { smooth: true });
    assert.equal(scroll.currentScrollY(), 1020);
    assert.equal(scroll.isAnimating(), false);
  });
});
