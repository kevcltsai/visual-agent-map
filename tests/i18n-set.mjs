// scripts/i18n-set.mjs: one command writes a key into all three dictionaries.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("..", import.meta.url));
const script = path.join(repo, "scripts", "i18n-set.mjs");
const LANGS = ["en", "zh-TW", "zh-CN"];
const VALUES = { en: "Open {0}", "zh-TW": "開啟 {0}", "zh-CN": "打开 {0}" };

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), "vam-i18n-set-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(path.join(repo, "i18n"), path.join(root, "i18n"), { recursive: true });
  return root;
}
const read = (root, language) => readFileSync(path.join(root, "i18n", `${language}.ts`), "utf8");
const snapshot = root => LANGS.map(language => read(root, language));
function run(root, key, values) {
  const flags = Object.entries(values).map(([language, text]) => `--${language}=${text}`);
  return spawnSync(process.execPath, [script, key, ...flags, "--root", root], { encoding: "utf8" });
}
/** check:i18n and the repository's prettier rules both accept the written files. */
function assertClean(root) {
  execFileSync(process.execPath, [path.join(repo, "scripts", "check-i18n.mjs"), "--root", root]);
  const prettier = path.join(repo, "node_modules", "prettier", "bin", "prettier.cjs");
  for (const language of LANGS) {
    const stdinPath = path.join(repo, "i18n", `${language}.ts`);
    const formatted = execFileSync(process.execPath, [prettier, "--stdin-filepath", stdinPath], {
      input: read(root, language),
      encoding: "utf8",
      maxBuffer: 1 << 24
    });
    assert.ok(formatted === read(root, language), `${language} is not formatted`);
  }
}

test("a new key is added to all three languages, next to its section", t => {
  const root = fixture(t);
  const long = `He said "no", then \\ left.\n${"A long sentence. ".repeat(12)}{0}`;
  const result = run(root, "ui.clipboard_test_label_0", { ...VALUES, en: long, "zh-TW": "甲\n{0}", "zh-CN": "甲\n{0}" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /added ui\.clipboard_test_label_0/);
  for (const language of LANGS) {
    const keys = [...read(root, language).matchAll(/^ {2}"([^"]+)":/gm)].map(match => match[1]);
    const at = keys.indexOf("ui.clipboard_test_label_0");
    assert.match(keys[at - 1], /^ui\.clipboard_/, language);
  }
  assertClean(root);
});

test("an existing key is updated in place in all three languages", t => {
  const root = fixture(t);
  const count = text => [...text.matchAll(/"ui\.expand_0":/g)].length;
  const before = snapshot(root).map(text => text.split("\n").length);
  const result = run(root, "ui.expand_0", VALUES);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /updated ui\.expand_0/);
  snapshot(root).forEach((text, i) => {
    assert.ok(text.includes(`"ui.expand_0": "${VALUES[LANGS[i]]}"`), LANGS[i]);
    assert.equal(count(text), 1);
    assert.equal(text.split("\n").length, before[i]);
  });
  assertClean(root);
});

test("a missing or empty language is refused and nothing is written", t => {
  const root = fixture(t);
  const before = snapshot(root);
  const { "zh-CN": _dropped, ...two } = VALUES;
  for (const values of [two, { ...VALUES, "zh-CN": "" }]) {
    const result = run(root, "ui.new_label_0", values);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /missing text for zh-CN/);
  }
  assert.deepEqual(snapshot(root), before);
});

test("a key that is already duplicated in a dictionary is refused and nothing is written", t => {
  const root = fixture(t);
  const file = path.join(root, "i18n", "zh-CN.ts");
  writeFileSync(file, read(root, "zh-CN").replace(/\n};\n$/, ',\n  "ui.expand_0": "展开 {0}"\n};\n'));
  const before = snapshot(root);
  const result = run(root, "ui.expand_0", VALUES);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ui\.expand_0 appears 2 times/);
  assert.deepEqual(snapshot(root), before);
});

test("texts that check:i18n rejects are refused and the files are restored", t => {
  const root = fixture(t);
  const before = snapshot(root);
  const result = run(root, "ui.new_label_0", { ...VALUES, "zh-CN": "打开" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /zh-CN: placeholders differ/);
  assert.deepEqual(snapshot(root), before);
});
