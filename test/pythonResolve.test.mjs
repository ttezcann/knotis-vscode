import test from "node:test";
import assert from "node:assert/strict";
import { resolveZensicalPython, zensicalPythonHint } from "../out/pythonResolve.js";

function env(existing, overrides = {}) {
  const present = new Set(existing);
  return {
    homedir: "/home/user",
    platform: "darwin",
    vars: {},
    exists: (candidate) => present.has(candidate),
    ...overrides,
  };
}

const BREW_ARM = "/opt/homebrew/opt/knotis/libexec/bin/python";
const BREW_INTEL = "/usr/local/opt/knotis/libexec/bin/python";
const LINUXBREW = "/home/linuxbrew/.linuxbrew/opt/knotis/libexec/bin/python";
const PIPX = "/home/user/.local/pipx/venvs/zensical/bin/python3";

test("an explicit pythonPath setting wins over every detected interpreter", () => {
  assert.equal(resolveZensicalPython(" /custom/python ", env([BREW_ARM, PIPX])), "/custom/python");
});

test("ZENSICAL_PYTHON wins over detected interpreters when the file exists", () => {
  const resolved = resolveZensicalPython("", env(["/env/python", BREW_ARM], { vars: { ZENSICAL_PYTHON: "/env/python" } }));
  assert.equal(resolved, "/env/python");
});

test("the pipx Zensical venv stays ahead of Homebrew Knotis", () => {
  assert.equal(resolveZensicalPython("", env([PIPX, BREW_ARM])), PIPX);
});

test("Homebrew Knotis on Apple silicon is used when there is no pipx venv", () => {
  assert.equal(resolveZensicalPython("", env([BREW_ARM, BREW_INTEL])), BREW_ARM);
});

test("Homebrew Knotis on Intel macOS is found", () => {
  assert.equal(resolveZensicalPython("", env([BREW_INTEL])), BREW_INTEL);
});

test("Homebrew Knotis on Linux is found", () => {
  assert.equal(resolveZensicalPython("", env([LINUXBREW], { platform: "linux" })), LINUXBREW);
});

test("falls back to python3 when nothing is installed", () => {
  assert.equal(resolveZensicalPython("", env([])), "python3");
});

test("falls back to python on Windows when nothing is installed", () => {
  assert.equal(resolveZensicalPython("", env([], { platform: "win32" })), "python");
});

test("the missing-module hint names the Homebrew Knotis option", () => {
  assert.match(zensicalPythonHint(), /brew install/);
});
