import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveZensicalPython } from "../out/pythonResolve.js";

const workerScript = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "python",
  "render_worker.py",
);

function zensicalPythonOrNull() {
  const python = resolveZensicalPython();
  if (!path.isAbsolute(python) || !fs.existsSync(python)) {
    return null;
  }
  return python;
}

function makeSiteRoot() {
  const siteRoot = fs.mkdtempSync(path.join(os.tmpdir(), "knotis-worker-test-"));
  fs.mkdirSync(path.join(siteRoot, "docs"), { recursive: true });
  fs.writeFileSync(
    path.join(siteRoot, "zensical.toml"),
    '[project]\nsite_name = "Worker Test"\nsite_url = "https://example.com/test/"\n',
  );
  return siteRoot;
}

function runWorker(python, siteRoot, requests, { expectedFrames, timeoutMs = 60_000 }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(python, [workerScript, siteRoot], { cwd: siteRoot });
    const frames = [];
    let buffer = "";
    let stderr = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`worker timed out; stderr:\n${stderr}`));
    }, timeoutMs);

    proc.stdout.on("data", (chunk) => {
      buffer += String(chunk);
      let index = buffer.indexOf("\n");
      while (index !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) {
          frames.push(JSON.parse(line));
        }
        index = buffer.indexOf("\n");
      }
      if (frames.length >= expectedFrames) {
        clearTimeout(timer);
        proc.kill();
        resolve(frames);
      }
    });
    proc.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    proc.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    proc.on("close", () => {
      if (frames.length < expectedFrames) {
        clearTimeout(timer);
        reject(new Error(`worker exited early; got ${frames.length} frames; stderr:\n${stderr}`));
      }
    });

    for (const request of requests) {
      proc.stdin.write(JSON.stringify(request) + "\n");
    }
  });
}

const python = zensicalPythonOrNull();

test("render worker serves renders and survives per-request errors", { skip: !python }, async () => {
  const siteRoot = makeSiteRoot();
  const frames = await runWorker(
    python,
    siteRoot,
    [
      { id: 1, docsRelPath: "index.md", markdown: "# Hello\n\nSome *text*.\n" },
      // Invalid docsRelPath must produce an error frame, not kill the worker.
      { id: 2, docsRelPath: "not-markdown.txt", markdown: "x" },
      { id: 3, docsRelPath: "again.md", markdown: "## Second\n" },
    ],
    { expectedFrames: 4 },
  );

  const ready = frames[0];
  assert.equal(ready.ready, true);

  const first = frames.find((frame) => frame.id === 1);
  assert.equal(first.ok, true);
  assert.match(first.html, /<h1[^>]*>Hello/);
  assert.deepEqual(first.headings[0], { line: 0, level: 1, id: "hello" });
  assert.equal(first.renderMode, "zensical");
  assert.equal(typeof first.sourceMap.lineCount, "number");

  const second = frames.find((frame) => frame.id === 2);
  assert.equal(second.ok, false);
  assert.match(second.error, /docsPath must end with \.md/);

  const third = frames.find((frame) => frame.id === 3);
  assert.equal(third.ok, true);
  assert.match(third.html, /<h2[^>]*>Second/);
});
