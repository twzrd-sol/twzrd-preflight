// Guards .github/workflows/publish.yml: the publish job must stay reachable only
// by a person pressing the button on main, and dispatch inputs must reach shell
// scripts as environment variables, never as text inside them (an expression
// in a run script is expanded before the shell parses it, so a version such as
// 1.2.3$(command) would run). No YAML parser: the checks read lines, which is
// enough for the shapes this file uses, and fail closed on anything else.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, ".github", "workflows", "publish.yml");
const TEXT = fs.readFileSync(FILE, "utf8");
const LINES = TEXT.split("\n");

const indentOf = (line) => line.length - line.trimStart().length;

/** Every line inside a run: script, block or inline. */
function runScriptLines() {
  const out = [];
  for (let i = 0; i < LINES.length; i++) {
    const line = LINES[i];
    const m = line.match(/^(\s*)(- )?run:\s*(.*)$/);
    if (!m) continue;
    const rest = m[3];
    if (rest !== "|" && rest !== "|-" && rest !== ">" && rest !== ">-") {
      out.push(rest);
      continue;
    }
    const base = indentOf(line) + (m[2] ? 2 : 0);
    for (let j = i + 1; j < LINES.length; j++) {
      const next = LINES[j];
      if (next.trim() === "") continue;
      if (indentOf(next) <= base) break;
      out.push(next);
    }
  }
  return out;
}

/** The top-level on: block, up to the next top-level key. */
function topLevelBlock(key) {
  const start = LINES.findIndex((l) => l === key + ":");
  assert.notEqual(start, -1, "no top-level " + key + ": block");
  const out = [];
  for (let j = start + 1; j < LINES.length; j++) {
    const next = LINES[j];
    if (next.trim() === "" || next.trimStart().startsWith("#")) continue;
    if (indentOf(next) === 0) break;
    out.push(next);
  }
  return out;
}

test("the publish workflow is dispatched by hand and by nothing else", () => {
  const triggers = topLevelBlock("on").filter((l) => indentOf(l) === 2).map((l) => l.trim());
  assert.deepEqual(triggers, ["workflow_dispatch:"]);
});

test("the job runs in the npm-publish environment with read-only contents and an OIDC token", () => {
  assert.match(TEXT, /^    environment: npm-publish$/m);
  assert.match(TEXT, /^      contents: read$/m);
  assert.match(TEXT, /^      id-token: write$/m);
  assert.doesNotMatch(TEXT, /contents: write/);
  assert.doesNotMatch(TEXT, /^permissions: write-all/m);
});

test("it refuses any ref but main inside the job as well", () => {
  assert.match(TEXT, /if \[ "\$GITHUB_REF" != "refs\/heads\/main" \]; then/);
});

test("no dispatch input, secret or step output is expanded inside a run script", () => {
  const scripts = runScriptLines();
  assert.ok(scripts.length >= 8, "expected the run scripts to be found, got " + scripts.length);
  for (const line of scripts) {
    assert.doesNotMatch(line, /\$\{\{\s*(inputs|github\.event|secrets|steps|env)\b/, "expression inside a run script: " + line.trim());
  }
});

test("the token is read only into an environment variable", () => {
  for (const line of LINES) {
    if (!line.includes("secrets.")) continue;
    assert.match(line, /^\s+NODE_AUTH_TOKEN: \$\{\{ secrets\.NPM_TOKEN \}\}$/, "secret used outside env: " + line.trim());
  }
});

test("both publish paths ship the checked tarball with provenance", () => {
  const publishes = runScriptLines().filter((l) => /\bnpm publish\b/.test(l));
  assert.equal(publishes.length, 2);
  for (const line of publishes) {
    assert.match(line, /npm publish "\$TGZ" --access public --provenance --tag latest/);
  }
});

test("install scripts never run in the publish job", () => {
  const installs = runScriptLines().filter((l) => /\bnpm (ci|install|i)\b/.test(l));
  assert.ok(installs.length >= 1);
  for (const line of installs) assert.match(line, /npm ci --ignore-scripts/);
});
