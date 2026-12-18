import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const syntaxDir = join(dirname(fileURLToPath(import.meta.url)), "..", "syntaxes");

// The Knotis grammars are injections into VS Code's built-in Markdown grammar, which is not
// published as a package, so the tests read it from the installed app. Set
// KNOTIS_MARKDOWN_GRAMMAR to its path on machines where VS Code lives elsewhere.
const HOST_GRAMMAR_CANDIDATES = [
  process.env.KNOTIS_MARKDOWN_GRAMMAR,
  "/Applications/Visual Studio Code.app/Contents/Resources/app/extensions/markdown-basics/syntaxes/markdown.tmLanguage.json",
  "/usr/share/code/resources/app/extensions/markdown-basics/syntaxes/markdown.tmLanguage.json",
].filter(Boolean);
const hostGrammarPath = HOST_GRAMMAR_CANDIDATES.find((candidate) => existsSync(candidate));
const skip = hostGrammarPath ? false : "VS Code's Markdown grammar not found; set KNOTIS_MARKDOWN_GRAMMAR";

const INJECTIONS = {
  "markdown.knotis.list.injection": "markdown-knotis-list.tmLanguage.json",
  "markdown.knotis.wikilink.injection": "markdown-knotis-wikilink.tmLanguage.json",
  "markdown.knotis.raw-list.injection": "markdown-knotis-raw-list.tmLanguage.json",
};

async function loadMarkdownGrammar() {
  const tm = require("vscode-textmate");
  const onig = require("vscode-oniguruma");
  const wasm = readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
  await onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const paths = { "text.html.markdown": hostGrammarPath };
  for (const [scope, file] of Object.entries(INJECTIONS)) {
    paths[scope] = join(syntaxDir, file);
  }
  const registry = new tm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns) => new onig.OnigScanner(patterns),
      createOnigString: (text) => new onig.OnigString(text),
    }),
    // No embedded-language grammars are provided on purpose: users often lack them.
    loadGrammar: async (scope) =>
      paths[scope] ? tm.parseRawGrammar(readFileSync(paths[scope], "utf8"), paths[scope]) : null,
    getInjections: (scope) => (scope === "text.html.markdown" ? Object.keys(INJECTIONS) : []),
  });
  const grammar = await registry.loadGrammar("text.html.markdown");
  return { grammar, initial: tm.INITIAL };
}

let loaded;
async function tokenize(markdown) {
  loaded ??= await loadMarkdownGrammar();
  const { grammar, initial } = loaded;
  let state = initial;
  return markdown.split("\n").map((text) => {
    const result = grammar.tokenizeLine(text, state);
    state = result.ruleStack;
    return result.tokens.map((token) => ({
      text: text.slice(token.startIndex, token.endIndex),
      scopes: token.scopes.join(" "),
    }));
  });
}

function scopesOf(lineTokens, text) {
  const token = lineTokens.find((candidate) => candidate.text === text);
  assert.ok(token, `no token "${text}" in ${JSON.stringify(lineTokens.map((t) => t.text))}`);
  return token.scopes;
}

test("bold after a wikilink that starts a nested list item is still bold", { skip }, async () => {
  const lines = await tokenize("- Topic\n    1. [[Alpha term|Alpha]]. Text with **strong words** here.");
  assert.match(scopesOf(lines[1], "strong words"), /markup\.bold\.markdown/);
  assert.match(scopesOf(lines[1], "[[Alpha term|Alpha]]"), /markup\.inline\.raw\.string\.markdown/);
});

test("a paragraph that starts with a wikilink keeps inline styling", { skip }, async () => {
  const lines = await tokenize("[[Alpha]] starts this line with *soft words* and **strong words**.");
  assert.match(scopesOf(lines[0], "[[Alpha]]"), /markup\.inline\.raw\.string\.markdown/);
  assert.match(scopesOf(lines[0], "soft words"), /markup\.italic\.markdown/);
  assert.match(scopesOf(lines[0], "strong words"), /markup\.bold\.markdown/);
});

test("wikilinks stay highlighted in headings, inside bold and mid-sentence", { skip }, async () => {
  const lines = await tokenize("# [[Alpha]] heading\n\n- Plain **[[Beta]]** and [[Gamma]] here.");
  assert.match(scopesOf(lines[0], "[[Alpha]]"), /markup\.heading\.markdown.*markup\.inline\.raw\.string/);
  assert.match(scopesOf(lines[2], "[[Beta]]"), /markup\.bold\.markdown.*markup\.inline\.raw\.string/);
  assert.match(scopesOf(lines[2], "[[Gamma]]"), /markup\.inline\.raw\.string\.markdown/);
});

test("a bullet fence in a language with no installed grammar closes before the next heading", { skip }, async () => {
  const lines = await tokenize("- ```mermaid\nflowchart LR\n    A --> B\n```\n\n### After\n- Item");
  assert.match(lines[1][0].scopes, /markup\.fenced_code\.block\.markdown/);
  assert.match(scopesOf(lines[5], "###"), /markup\.heading\.markdown/);
  assert.match(lines[6][0].scopes, /markup\.list\.unnumbered\.markdown/);
});
