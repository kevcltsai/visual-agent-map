#!/usr/bin/env node
// A version tag may only be pushed when that same build is already installed in the owner's Obsidian (owner, 2026-12-30:
// 「不是應該先在我的電腦上面 安裝確認之後 才上版嗎?」). The pre-push hook runs this for every X.Y.Z tag.
// It reads the record the install tool wrote there; it does not open Obsidian and says nothing about maps opening or notes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// What may differ between the installed commit and the tagged one: nothing of it goes into the three release files.
const NOT_IN_BUILD = /^(docs|tests|\.claude|\.github|\.githooks)\/|\.md$/;

export function ownerInstallProblem({ vault, tag, commit, checkout }) {
  const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const plugin = join(vault, ".obsidian/plugins/visual-agent-map");
  let record, main;
  try {
    record = JSON.parse(readFileSync(join(vault, ".vam-test-environment.json"), "utf8"));
    for (const name of ["main.js", "manifest.json", "styles.css"]) {
      const found = createHash("sha256").update(readFileSync(join(plugin, name))).digest("hex");
      if (found !== record.hashes?.[name]) return `${name} in ${plugin} is not the one the install tool recorded`;
    }
    main = readFileSync(join(plugin, "main.js"), "utf8");
  } catch {
    return `no install record at ${vault}`;
  }
  const installed = record.source?.commit;
  if (!installed || record.source?.status) return "the installed build does not name a clean commit";
  if (!main.slice(0, 200).includes(`Visual Agent Map release ${tag} `)) return `the installed build is not a ${tag} release build`;
  let changed;
  try {
    changed = git("diff", "--name-only", installed, commit).split("\n").filter(file => file && !NOT_IN_BUILD.test(file));
  } catch {
    return `the installed commit ${installed.slice(0, 9)} is not in this checkout (git fetch origin)`;
  }
  return changed.length ? `the installed commit ${installed.slice(0, 9)} differs from the tag in ${changed.slice(0, 5).join(", ")}` : "";
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, commit] = process.argv.slice(2);
  const { canonicalVault } = await import("./test-harness.mjs");
  const problem = ownerInstallProblem({ vault: canonicalVault, tag, commit, checkout: process.cwd() });
  if (problem) {
    console.error(`pre-push: tag ${tag} is not pushed: ${problem}. Install the candidate into the owner's Obsidian first (vam-ai-team deliver/release.md, step 4).`);
    process.exit(1);
  }
  console.log(`pre-push: ${tag} is installed in the owner's Obsidian`);
}
