import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const syntaxDir = join(dirname(fileURLToPath(import.meta.url)), "..", "syntaxes");
const grammarFiles = readdirSync(syntaxDir).filter((f) => f.endsWith(".tmLanguage.json"));

// vscode-textmate silently drops a begin/end or begin/while rule when every pattern it
// includes resolves to a grammar that is not installed (e.g. source.mermaid). The drop
// cascades to parents, and a dropped list-fence rule lets the built-in Markdown grammar
// misread the fence, turning the rest of the file into code. A rule therefore needs at
// least one pattern that resolves inside its own grammar.
function survivesMissingGrammars(rule, repository, seen = new Set()) {
  if (rule.include) {
    if (!rule.include.startsWith("#")) return false;
    const name = rule.include.slice(1);
    if (seen.has(name)) return true;
    const target = repository[name];
    return Boolean(target) && survivesMissingGrammars(target, repository, new Set(seen).add(name));
  }
  if (rule.match) return true;
  const patterns = rule.patterns || [];
  if (rule.begin) {
    return patterns.length === 0 || patterns.some((p) => survivesMissingGrammars(p, repository, seen));
  }
  return patterns.some((p) => survivesMissingGrammars(p, repository, seen));
}

for (const file of grammarFiles) {
  const grammar = JSON.parse(readFileSync(join(syntaxDir, file), "utf8"));
  const repository = grammar.repository || {};

  test(`${file}: every top-level pattern survives missing embedded grammars`, () => {
    for (const pattern of grammar.patterns) {
      assert.ok(
        survivesMissingGrammars(pattern, repository),
        `${pattern.include || JSON.stringify(pattern)} is dropped when its embedded grammars are absent`,
      );
    }
  });

  test(`${file}: every repository rule survives missing embedded grammars`, () => {
    for (const [name, rule] of Object.entries(repository)) {
      assert.ok(
        survivesMissingGrammars(rule, repository),
        `#${name} is dropped when its embedded grammars are absent`,
      );
    }
  });
}
