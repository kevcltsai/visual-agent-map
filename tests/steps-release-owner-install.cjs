// A version tag is pushed only when the same build is installed in the owner's Obsidian (scripts/check-owner-install.mjs).
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");

test("a version tag needs that build installed in the owner's Obsidian", async () => {
  const { ownerInstallProblem } = await import(path.join(root, "scripts/check-owner-install.mjs"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vam-owner-install-"));
  const repo = path.join(dir, "repo"), vault = path.join(dir, "vault"), plugin = path.join(vault, ".obsidian/plugins/visual-agent-map");
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(plugin, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
  const commit = (file, text) => { fs.writeFileSync(path.join(repo, file), text); git("add", "-A"); git("commit", "-qm", file); return git("rev-parse", "HEAD"); };
  git("init", "-q");
  const built = commit("code.ts", "1");
  const docs = commit("NOTES.md", "note");
  const changed = commit("code.ts", "2");
  const install = (banner, source) => {
    const files = { "main.js": `// ${banner} — x\n`, "manifest.json": "{}", "styles.css": "a{}" };
    const hashes = {};
    for (const [name, text] of Object.entries(files)) { fs.writeFileSync(path.join(plugin, name), text); hashes[name] = createHash("sha256").update(text).digest("hex"); }
    fs.writeFileSync(path.join(vault, ".vam-test-environment.json"), JSON.stringify({ source, hashes }));
  };
  const problem = tagged => ownerInstallProblem({ vault, tag: "1.2.3", commit: tagged, checkout: repo });

  assert.match(problem(built), /no install record/);
  install("Visual Agent Map release 1.2.3", { commit: built, status: "" });
  assert.equal(problem(built), "");
  assert.equal(problem(docs), "");
  assert.match(problem(changed), /differs from the tag in code\.ts/);
  install("Visual Agent Map release 1.2.2", { commit: built, status: "" });
  assert.match(problem(built), /not a 1\.2\.3 release build/);
  install("Visual Agent Map release 1.2.3", { commit: built, status: " M code.ts" });
  assert.match(problem(built), /clean commit/);
  install("Visual Agent Map release 1.2.3", { commit: built, status: "" });
  fs.appendFileSync(path.join(plugin, "main.js"), "edited");
  assert.match(problem(built), /not the one the install tool recorded/);

  // The hook itself: a version tag is stopped before anything else when nothing is installed.
  const pushed = spawnSync("sh", [path.join(root, ".githooks/pre-push")], {
    cwd: root, encoding: "utf8", env: { ...process.env, VAM_OWNER_VAULT: path.join(dir, "none") },
    input: `refs/tags/9.9.9 ${execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()} refs/tags/9.9.9 ${"0".repeat(40)}\n`
  });
  assert.equal(pushed.status, 1);
  assert.match(pushed.stderr, /tag 9\.9\.9 is not pushed/);
  fs.rmSync(dir, { recursive: true, force: true });
});
