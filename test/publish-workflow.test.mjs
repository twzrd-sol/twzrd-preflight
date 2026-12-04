// Guards .github/workflows/publish.yml. The publish job must stay reachable
// only by a person pressing the button on main; no repository, dependency or
// test code may run where the OIDC token or NPM_TOKEN can be read; and no
// expression may be expanded inside a shell script (an expression in a run
// script is expanded before the shell parses it, so a version such as
// 1.2.3$(command) would run). No YAML parser: the checks read lines, which is
// enough for the shapes this file uses, and they fail closed on other shapes.
//
// A line reader cannot see every YAML spelling, so the first test also pins
// the file's exact bytes. Changing publish.yml means changing PUBLISH_YML_SHA256
// below in the same commit, which puts the edit in front of a reviewer; the
// other tests are the rules that edit must still keep.
import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, ".github", "workflows", "publish.yml");
const TEXT = fs.readFileSync(FILE, "utf8");
const LINES = TEXT.split("\n");

const indentOf = (line) => line.length - line.trimStart().length;
const isComment = (line) => line.trimStart().startsWith("#");
const BLOCK_SCALAR = /^[|>]([+-]?[0-9]?|[0-9][+-])$/;
const ALLOWED_PUBLISH = 'npm publish "$TGZ" --access public --provenance --tag latest';
const ALLOWED_SECRET_LINE = "NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}";
const MAIN_CHECK = 'if [ "$GITHUB_REF" != "refs/heads/main" ]; then';

/** Lines of the block that starts at index start, up to the next line indented at most baseIndent. */
function blockAfter(start, baseIndent) {
  const out = [];
  for (let j = start + 1; j < LINES.length; j++) {
    const next = LINES[j];
    if (next.trim() === "") continue;
    if (indentOf(next) <= baseIndent) break;
    out.push(next);
  }
  return out;
}

/** Every run script of the lines given, as an array of its lines. */
function runScripts(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(- )?run:\s*(.*)$/);
    if (!m) continue;
    const rest = m[3].trim();
    if (BLOCK_SCALAR.test(rest)) {
      const base = indentOf(lines[i]) + (m[2] ? 2 : 0);
      const body = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === "") continue;
        if (indentOf(lines[j]) <= base) break;
        body.push(lines[j]);
      }
      out.push(body);
    } else {
      // Anything but a plain one-line command or a block header fails closed.
      assert.ok(rest.length > 0 && !/^[|>]/.test(rest) && !/^["']/.test(rest), "unsupported run shape: " + lines[i].trim());
      out.push([rest]);
    }
  }
  return out;
}

/** The lines of each job, by name. */
function jobs() {
  const start = LINES.findIndex((l) => l === "jobs:");
  assert.notEqual(start, -1, "no top-level jobs: block");
  const out = new Map();
  let name = null;
  for (const line of blockAfter(start, 0)) {
    if (indentOf(line) === 2 && !isComment(line)) {
      const m = line.match(/^  ([A-Za-z0-9_-]+):\s*$/);
      assert.ok(m, "unexpected line at job level: " + line);
      name = m[1];
      out.set(name, []);
    } else {
      assert.ok(name, "line before the first job: " + line);
      out.get(name).push(line);
    }
  }
  return out;
}

const JOBS = jobs();

// sha256 of .github/workflows/publish.yml as reviewed. Update it only together
// with a reviewed change to that file.
const PUBLISH_YML_SHA256 = "0d28b61ede5328e2b5ede0ce3f91d25da490ec2a79467346682532e69b783813";

test("no other workflow can reach the publish environment, OIDC or a secret", () => {
  const dir = path.dirname(FILE);
  const others = fs.readdirSync(dir).filter((f) => f !== "publish.yml");
  for (const name of others) {
    const text = fs.readFileSync(path.join(dir, name), "utf8");
    assert.doesNotMatch(text, /id-token|npm-publish|secrets|npm\s+publish|environment\s*:/, name);
  }
});

test("publish.yml is byte for byte the reviewed file", () => {
  const got = createHash("sha256").update(fs.readFileSync(FILE)).digest("hex");
  assert.equal(got, PUBLISH_YML_SHA256, "publish.yml changed: have the change reviewed, then update PUBLISH_YML_SHA256 in the same commit");
});

test("no quoted keys, anchors, aliases, tags or merge keys outside shell scripts", () => {
  const shell = runBodyIndexes();
  for (const [i, line] of LINES.entries()) {
    if (shell.has(i) || isComment(line) || line.trim() === "") continue;
    assert.doesNotMatch(line, /^\s*(- )?["'?<&*!]/, "unsupported YAML key form: " + line.trim());
    assert.doesNotMatch(line, /:\s+[&*!]/, "anchor, alias or tag: " + line.trim());
    assert.match(line, /^\s*(- )?[A-Za-z_][\w-]*:( |$)/, "not a plain key line: " + line.trim());
  }
});

test("the top-level env holds the package name and the three inputs, and no secret", () => {
  const start = LINES.indexOf("env:");
  assert.notEqual(start, -1);
  assert.deepEqual(blockAfter(start, 0).map((l) => l.trim()), [
    "PACKAGE: twzrd-preflight",
    "EXPECTED_VERSION: ${{ inputs.expected_version }}",
    "EXPECTED_COMMIT: ${{ inputs.expected_commit }}",
    "EXPECTED_CONTENT_SHA256: ${{ inputs.expected_content_sha256 }}",
  ]);
  assert.equal(LINES.filter((l) => /^env\s*:/.test(l)).length, 1);
});
const allRunLines = () => runScripts(LINES).flat();

test("the workflow is dispatched by hand and by nothing else", () => {
  assert.equal(LINES.filter((l) => /^on\s*:/.test(l)).length, 1);
  assert.ok(LINES.includes("on:"), "on: must be a block");
  const start = LINES.indexOf("on:");
  const triggers = blockAfter(start, 0).filter((l) => indentOf(l) === 2 && !isComment(l)).map((l) => l.trim());
  assert.deepEqual(triggers, ["workflow_dispatch:"]);
});

test("exactly two jobs: build without OIDC or environment, publish with both and nothing else", () => {
  assert.deepEqual([...JOBS.keys()], ["build", "publish"]);
  const build = JOBS.get("build").join("\n");
  const publish = JOBS.get("publish").join("\n");
  assert.doesNotMatch(build, /id-token/);
  assert.doesNotMatch(build, /^\s+environment:/m);
  assert.match(publish, /^    environment: npm-publish$/m);
  assert.match(publish, /^    needs: build$/m);
  assert.match(publish, /^      id-token: write$/m);
  assert.equal((TEXT.match(/id-token/g) || []).length, 1 + (TEXT.match(/^#.*id-token/gm) || []).length);
  assert.doesNotMatch(TEXT, /contents: write|write-all|^permissions:/m);
  for (const [name, lines] of JOBS) {
    assert.ok(lines.includes("    permissions:"), name + " sets its own permissions");
    assert.ok(lines.includes("    if: github.ref == 'refs/heads/main'"), name + " runs only on main");
  }
});

test("each job's first run script refuses any ref but main, and nothing runs before it", () => {
  for (const [name, lines] of JOBS) {
    const scripts = runScripts(lines);
    assert.ok(scripts.length > 0, name);
    assert.equal(scripts[0][0].trim(), MAIN_CHECK, name + ": the first run script is the main check");
    assert.match(scripts[0].join("\n"), /exit 1/);
    assert.doesNotMatch(scripts[0].join("\n"), /exit 0/);
  }
});

test("build checks the npm-publish environment's branch rule before anything else is used", () => {
  const build = JOBS.get("build").join("\n");
  assert.match(build, /\[ "\$POLICY" != "false true" \] \|\| \[ "\$BRANCHES" != "main:branch" \]/);
});

test("no expression of any kind is expanded inside a run script", () => {
  const lines = allRunLines();
  assert.ok(lines.length >= 40, "expected the run scripts to be found, got " + lines.length);
  for (const line of lines) assert.ok(!line.includes("${{"), "expression inside a run script: " + line.trim());
});

test("a secret is read only into NODE_AUTH_TOKEN, and only in the publish job", () => {
  for (const line of LINES) {
    if (isComment(line) || !/secrets|toJSON/i.test(line)) continue;
    assert.equal(line.trim(), ALLOWED_SECRET_LINE, "secret use outside the allowed line: " + line.trim());
  }
  assert.doesNotMatch(JOBS.get("build").join("\n"), /secrets/);
});

test("each job uses only its listed actions, each pinned to a commit", () => {
  const allowed = {
    build: ["actions/checkout", "actions/setup-node", "actions/upload-artifact"],
    publish: ["actions/setup-node", "actions/download-artifact"],
  };
  for (const [name, lines] of JOBS) {
    const uses = lines.filter((l) => /\buses:/.test(l) && !isComment(l));
    for (const line of uses) assert.match(line, /^\s+- uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40}( # v\d+)?$/, line.trim());
    const names = uses.map((l) => l.trim().slice("- uses: ".length).split("@")[0]);
    assert.deepEqual(names, allowed[name], name);
  }
  assert.doesNotMatch(TEXT, /^\s+cache:/m);
});

test("the checkout step itself drops its credentials", () => {
  const at = LINES.findIndex((l) => /^\s+- uses: actions\/checkout@/.test(l));
  const step = blockAfter(at, indentOf(LINES[at]));
  assert.deepEqual(step.map((l) => l.trim()), ["with:", "persist-credentials: false"]);
  assert.equal(LINES.filter((l) => l.includes("persist-credentials")).length, 1);
});

test("build uploads the packed tarball and publish downloads that artifact", () => {
  const withOf = (re) => {
    const at = LINES.findIndex((l) => re.test(l));
    assert.notEqual(at, -1, String(re));
    return blockAfter(at, indentOf(LINES[at])).map((l) => l.trim());
  };
  assert.deepEqual(withOf(/^\s+- uses: actions\/upload-artifact@/), ["with:", "name: tarball", "path: ${{ steps.pack.outputs.tgz }}", "if-no-files-found: error", "retention-days: 3"]);
  assert.deepEqual(withOf(/^\s+- uses: actions\/download-artifact@/), ["with:", "name: tarball", "path: ${{ runner.temp }}/tarball"]);
});

test("no step can be skipped or turned into a warning", () => {
  assert.doesNotMatch(TEXT, /continue-on-error/);
  const stepIfs = LINES.filter((l) => /^\s+if:/.test(l) && indentOf(l) > 4).map((l) => l.trim());
  assert.deepEqual(stepIfs, ["if: steps.auth.outputs.mode == 'token'", "if: steps.auth.outputs.mode == 'oidc'"]);
  const jobIfs = LINES.filter((l) => /^\s+if:/.test(l) && indentOf(l) === 4).map((l) => l.trim());
  assert.deepEqual(jobIfs, ["if: github.ref == 'refs/heads/main'", "if: github.ref == 'refs/heads/main'"]);
});

/** Indexes of the lines inside run block scripts (shell, not YAML). */
function runBodyIndexes() {
  const out = new Set();
  for (let i = 0; i < LINES.length; i++) {
    const m = LINES[i].match(/^(\s*)(- )?run:\s*(.*)$/);
    if (!m || !BLOCK_SCALAR.test(m[3].trim())) continue;
    const base = indentOf(LINES[i]) + (m[2] ? 2 : 0);
    for (let j = i + 1; j < LINES.length; j++) {
      if (LINES[j].trim() === "") continue;
      if (indentOf(LINES[j]) <= base) break;
      out.add(j);
    }
  }
  return out;
}

test("every expression sits in a plain key: value line, never in a flow mapping or a run key", () => {
  const shell = runBodyIndexes();
  for (const [i, line] of LINES.entries()) {
    if (isComment(line)) continue;
    if (!shell.has(i)) {
      assert.doesNotMatch(line, /^\s*-?\s*[{[]/, "flow collection: " + line.trim());
      assert.doesNotMatch(line, /:\s+[{[]/, "flow collection: " + line.trim());
    }
    if (/\brun\s*:/.test(line)) assert.match(line, /^\s+(- )?run:/, "run outside a key position: " + line.trim());
    if (line.includes("${{")) {
      assert.match(line, /^\s+[\w-]+: [^{]*\$\{\{ [^}]+ \}\}[^{]*$/, "expression outside a key: value line: " + line.trim());
      assert.doesNotMatch(line, /^\s+(- )?run:/, "expression in a run key: " + line.trim());
    }
  }
});

test("the publish job runs exactly the reviewed steps, and publishes only the checked tarball", () => {
  const steps = JOBS.get("publish").filter((l) => /^      - /.test(l)).map((l) => l.trim().replace(/@[0-9a-f]{40}.*$/, ""));
  assert.deepEqual(steps, [
    "- name: Refuse unless dispatched from main",
    "- uses: actions/setup-node",
    "- name: Refuse unless npm can publish with OIDC",
    "- name: Decide publish auth",
    "- uses: actions/download-artifact",
    "- name: Refuse unless the tarball is the one build packed before its tests",
    "- name: Refuse if the version appeared on npm meanwhile",
    "- name: Publish with token",
    "- name: Publish with OIDC trusted publishing",
    "- name: Verify against the live registry",
  ]);
  const tgz = LINES.filter((l) => /^\s+TGZ:/.test(l)).map((l) => l.trim());
  assert.deepEqual(tgz, ["TGZ: ${{ steps.tarball.outputs.tgz }}", "TGZ: ${{ steps.tarball.outputs.tgz }}"]);
  assert.doesNotMatch(TEXT, /NODE_OPTIONS/);
  // The OIDC step reads NPM_CONFIG_USERCONFIG; nothing may set an npm or node setting through
  // env, except NODE_AUTH_TOKEN (pinned by the secrets test).
  assert.doesNotMatch(TEXT, /^\s+(NPM_CONFIG_|npm_config_|NODE_(?!AUTH_TOKEN:))\w*:/m);
  for (const [name, lines] of JOBS) assert.ok(!lines.includes("    env:"), name + " has no job-level env");
});

test("no repository, dependency or test code runs in the publish job", () => {
  const publish = JOBS.get("publish").join("\n");
  assert.doesNotMatch(publish, /actions\/checkout|npm (ci|install|i|test|run|exec|pack)\b|npx |node --test|node \.\/|node test/);
});

test("build packs and uploads the tarball before installing or testing", () => {
  const build = JOBS.get("build");
  const at = (re) => build.findIndex((l) => re.test(l));
  const pack = at(/npm pack --ignore-scripts/);
  const upload = at(/uses: actions\/upload-artifact@/);
  const ci = at(/npm ci --ignore-scripts/);
  const testRun = at(/run: npm test$/);
  assert.ok(pack > 0 && upload > pack && ci > upload && testRun > ci, [pack, upload, ci, testRun].join(","));
});

test("install and pack never run lifecycle scripts", () => {
  for (const line of allRunLines()) {
    if (/\bnpm\s+(ci|install|i|pack)\b/.test(line)) assert.match(line, /--ignore-scripts/, line.trim());
  }
});

test("the only publish commands ship the checked tarball with provenance", () => {
  // "npm-publish" is the environment's name; publishes and publishing are prose.
  const publishes = allRunLines().filter((l) => !isComment(l) && /publish(?![ei])/i.test(l.replace(/npm-publish/g, "")));
  assert.deepEqual(publishes.map((l) => l.trim()), [ALLOWED_PUBLISH, ALLOWED_PUBLISH]);
});

test("publish refuses a downloaded tarball whose integrity is not the one build packed", () => {
  const lines = JOBS.get("publish").map((l) => l.trim()).filter((l) => l !== "");
  const at = lines.indexOf('GOT="sha512-$(openssl dgst -sha512 -binary "$TGZ" | base64 -w0)"');
  assert.notEqual(at, -1, "the publish job hashes the downloaded tarball");
  assert.equal(lines[at + 1], 'if [ "$GOT" != "$INTEGRITY" ]; then');
  assert.match(lines[at + 2], /^echo "::error::/);
  assert.equal(lines[at + 3], "exit 1");
  assert.ok(lines.indexOf("INTEGRITY: ${{ needs.build.outputs.integrity }}") !== -1 && lines.indexOf("INTEGRITY: ${{ needs.build.outputs.integrity }}") < at);
  const firstPublish = lines.findIndex((l) => l.includes("npm publish"));
  assert.ok(firstPublish > at, "the check comes before any publish");
});
