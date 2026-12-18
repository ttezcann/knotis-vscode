import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { RevealReserve, stickyScrollSeed } = require(path.join(root, "out", "revealReserve.js"));

test("before any reveal has landed, the reserve comes from the sticky scroll settings", () => {
  const reserve = new RevealReserve();
  assert.equal(reserve.revealLineFor(100, 500, 5), 105);
  assert.equal(reserve.revealLineFor(100, 500, 0), 100);
});

test("a landed reveal teaches the reserve so the preview's line lands on the editor's top row", () => {
  const reserve = new RevealReserve();
  // Asked VS Code to put 394.68 at the top; it left the top row at 389.68.
  reserve.learn(394.68, 389.68, false);
  assert.equal(reserve.revealLineFor(200, 500, 5), 205);
  reserve.learn(203.5, 200, false);
  assert.equal(reserve.revealLineFor(300, 500, 5), 303.5);
});

test("reveals pinned at the top or bottom of the document teach nothing", () => {
  const reserve = new RevealReserve();
  reserve.learn(4, 0, false);
  reserve.learn(540, 520, true);
  assert.equal(reserve.revealLineFor(100, 500, 5), 105);
});

test("implausible samples are ignored", () => {
  const reserve = new RevealReserve();
  reserve.learn(100, 103, false);
  reserve.learn(100, 50, false);
  assert.equal(reserve.revealLineFor(100, 500, 5), 105);
});

test("the reveal line stays inside the document", () => {
  const reserve = new RevealReserve();
  assert.equal(reserve.revealLineFor(498, 500, 5), 499);
  assert.equal(reserve.revealLineFor(-2, 500, 0), 0);
});

test("reset forgets what was learned", () => {
  const reserve = new RevealReserve();
  reserve.learn(110, 100, false);
  reserve.reset();
  assert.equal(reserve.revealLineFor(100, 500, 5), 105);
});

test("the seed follows editor.stickyScroll", () => {
  assert.equal(stickyScrollSeed({ enabled: true, maxLineCount: 5 }), 5);
  assert.equal(stickyScrollSeed({ enabled: true, maxLineCount: 3 }), 3);
  assert.equal(stickyScrollSeed({ enabled: false, maxLineCount: 5 }), 0);
  assert.equal(stickyScrollSeed({}), 5);
});

test("corrects an overshoot when wrapped rows change how far a reveal moves", () => {
  const reserve = new RevealReserve();
  assert.equal(reserve.correctRevealLine(34.5, 39.5, 36.25, 130), 37.5);
  assert.equal(reserve.correctRevealLine(34.5, 37.5, 34, 130), undefined);
});

test("corrects an undershoot and stops if a document boundary prevents progress", () => {
  const reserve = new RevealReserve();
  assert.equal(reserve.correctRevealLine(35.5, 39.5, 33.2, 130), 41.5);
  assert.equal(reserve.correctRevealLine(129, 129, 128, 130), undefined);
  assert.equal(reserve.correctRevealLine(0, 0, 1, 130), undefined);
});
