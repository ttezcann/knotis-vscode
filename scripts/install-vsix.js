#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const version = require("../package.json").version;
const vsix = path.join(__dirname, "..", `knotis-preview-${version}.vsix`);

if (!fs.existsSync(vsix)) {
  console.error(`Missing VSIX: ${vsix}`);
  process.exit(1);
}

const candidates = [
  process.env.CURSOR_CLI,
  "/Applications/Cursor.app/Contents/Resources/app/bin/cursor",
  "cursor",
  process.env.VSCODE_CLI,
  "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
  "code",
].filter(Boolean);

const seen = new Set();
let installedAny = false;
for (const cli of candidates) {
  if (seen.has(cli)) {
    continue;
  }
  seen.add(cli);
  try {
    execFileSync(cli, ["--install-extension", vsix, "--force"], { stdio: "inherit" });
    console.log(`Installed with ${cli}`);
    installedAny = true;
  } catch (_error) {
    // try next CLI
  }
}

if (!installedAny) {
  console.error("Could not install VSIX with cursor or code CLI.");
  process.exit(1);
}
