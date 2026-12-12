// .githooks/commit-msg + scripts/check-commit-msg.mjs: the reproduce-first gate, run at commit time.
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { refusal } from "../scripts/check-commit-msg.mjs";

const root = resolve(import.meta.dirname, "..");

test("fix subjects without a test file or a 3-word No-test line are refused; the known counterexamples hold", () => {
  for (const subject of ["fix: a", "fix(ebook): a", "fix!: a", "fix(x)!: a"]) assert.ok(refusal(subject, ["core/a.ts"]), subject);
  for (const subject of ["feat: a", "chore: bump; fix: later", "docs(fix): a", "refactor: a"]) assert.equal(refusal(subject, ["core/a.ts"]), null, subject);
  for (const files of [["tests/a.cjs"], ["core/test/a.ts"], ["core/a.test.ts"], ["ui/b.spec.mjs"]]) assert.equal(refusal("fix: a", ["core/a.ts", ...files]), null, files[0]);
  for (const line of ["No-test:", "No-test: n/a", "No-test: two words", "no-test: reproduced in Obsidian UI"]) assert.ok(refusal(`fix: a\n\n${line}\n`, ["core/a.ts"]), line);
  assert.equal(refusal("fix: a\n\nNo-test: reproduced in Obsidian UI before the fix\n", ["core/a.ts"]), null);
});

test("git comment lines and the scissors part do not count", () => {
  assert.ok(refusal("fix: a\n\n# No-test: reproduced in Obsidian UI\n", ["core/a.ts"]));
  assert.ok(refusal("fix: a\n# ------------------------ >8 ------------------------\nNo-test: reproduced in Obsidian UI\n", ["core/a.ts"]));
  assert.ok(refusal("# Please enter the commit message\nfix: a\n", ["core/a.ts"]));
});

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "vam-commit-msg-"));
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
  for (const k of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[k];
  const git = (...args) => spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "core.hooksPath", join(root, ".githooks"));
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(dir, "scripts"));
  copyFileSync(join(root, "scripts/check-commit-msg.mjs"), join(dir, "scripts/check-commit-msg.mjs"));
  const write = (file, text) => {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
    git("add", "--", file);
  };
  write("core/a.ts", "0\n");
  assert.equal(git("commit", "-q", "-m", "chore: init").status, 0);
  return { dir, git, write, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("the real hook: refuses a bare fix commit, passes with a test file or a No-test line", () => {
  const r = repo();
  try {
    r.write("core/a.ts", "1\n");
    const refused = r.git("commit", "-q", "-m", "fix: a");
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /REFUSED "fix: a".*\n.*No-test:/);
    assert.equal(r.git("commit", "-q", "-m", "fix: a", "-m", "No-test: n/a").status, 1);
    assert.equal(r.git("commit", "-q", "-m", "fix: a", "-m", "No-test: reproduced in Obsidian UI").status, 0);
    r.write("core/a.ts", "2\n");
    r.write("tests/a.cjs", "t\n");
    assert.equal(r.git("commit", "-q", "-m", "fix(core): b").status, 0);
    r.write("core/a.ts", "3\n");
    assert.equal(r.git("commit", "-q", "-m", "feat: c").status, 0);
  } finally {
    r.cleanup();
  }
});

test("the real hook: amend compares with HEAD^, a normal commit never borrows the previous commit's test", () => {
  const r = repo();
  try {
    r.write("tests/a.cjs", "t\n");
    assert.equal(r.git("commit", "-q", "-m", "test: a").status, 0);
    r.write("core/a.ts", "1\n");
    assert.equal(r.git("commit", "-q", "-m", "fix: a").status, 1, "a test in HEAD does not cover a new fix commit");
    r.write("tests/b.cjs", "t\n");
    assert.equal(r.git("commit", "-q", "-m", "fix: a").status, 0);
    assert.equal(r.git("commit", "-q", "--amend", "-m", "fix: a, reworded").status, 0, "rewording a fix commit that has its test");
    assert.equal(r.git("commit", "-q", "--amend", "--no-edit").status, 0, "amend without -m (prepare-commit-msg says commit HEAD)");
    assert.equal(r.git("commit", "-q", "--allow-empty", "-m", "fix: d").status, 1, "after the amend the marker is gone");
    r.write("core/a.ts", "2\n");
    r.write("tests/c.cjs", "t\n");
    assert.equal(r.git("commit", "-q", "-m", "fix: e", "--", "core/a.ts").status, 1, "partial commit: the test staged in the main index is not in this commit");
  } finally {
    r.cleanup();
  }
});

test("the real hook without ps (sandbox): an amend reword still passes, a fresh fix commit with no test is still refused", () => {
  const r = repo();
  const bin = mkdtempSync(join(tmpdir(), "vam-no-ps-"));
  writeFileSync(join(bin, "ps"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const env = { PATH: `${bin}:${process.env.PATH}` };
  const git = (...args) => spawnSync("git", args, { cwd: r.dir, env: { ...process.env, ...env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }, encoding: "utf8" });
  try {
    r.write("core/a.ts", "1\n");
    r.write("tests/a.cjs", "t\n");
    assert.equal(git("commit", "-q", "-m", "fix: a").status, 0);
    assert.equal(git("commit", "-q", "--amend", "-m", "fix: a, reworded").status, 0);
    r.write("docs.md", "x\n");
    assert.equal(git("commit", "-q", "-m", "docs: x").status, 0);
    r.write("core/a.ts", "2\n");
    assert.equal(git("commit", "-q", "-m", "fix: b").status, 1, "no test against HEAD or HEAD^");
    // Known lean without ps: right after a commit that added a test, HEAD^ shows that test, so a new fix commit passes here (a known gap: nothing later catches it).
  } finally {
    r.cleanup();
    rmSync(bin, { recursive: true, force: true });
  }
});
