// A version tag becomes a public Release only when this very build was installed in the owner's Obsidian and checked first
// (owner, 2026-12-30: 「不是應該先在我的電腦上面 安裝確認之後 才上版嗎?」). release/owner-install.json is that record: the version, the
// sha256 of the three released files and the date, nothing else (this repository is public). check-artifacts.mjs refuses a tag
// without a matching one, so release.yml stops before `gh release create`; pushes and PRs are not held.
// `node scripts/owner-install-record.mjs` on the owner's machine prints the record from what the install tool wrote there.
// It shows that these files were installed, not that anyone looked at the maps afterwards.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const RECORD = "release/owner-install.json";
const FILES = ["main.js", "manifest.json", "styles.css"];

const sha256 = path => createHash("sha256").update(readFileSync(path)).digest("hex");

/** "" when `dir` may be released as tag `tag`, or what is wrong. */
export function ownerInstallProblem(dir, tag) {
  let record;
  try { record = JSON.parse(readFileSync(join(dir, RECORD), "utf8")); }
  catch { return `there is no readable ${RECORD}: this build has not been recorded as installed in the owner's Obsidian`; }
  if (record.version !== tag) return `${RECORD} records version ${record.version}, the tag is ${tag}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date ?? "")) return `${RECORD} has no date (yyyy-mm-dd)`;
  const different = FILES.filter(name => record.sha256?.[name] !== sha256(join(dir, name)));
  return different.length ? `${different.join(", ")} of this build differ(s) from what was installed (${RECORD})` : "";
}

/** The record of what is installed in `vault`, checked against what the install tool wrote there. */
export function recordOfInstalled(vault, date) {
  const written = JSON.parse(readFileSync(join(vault, ".vam-test-environment.json"), "utf8"));
  const plugin = join(vault, ".obsidian/plugins/visual-agent-map");
  const hashes = Object.fromEntries(FILES.map(name => [name, sha256(join(plugin, name))]));
  const changed = FILES.filter(name => hashes[name] !== written.hashes?.[name]);
  if (changed.length) throw new Error(`${changed.join(", ")} in the vault is not the one the install tool recorded`);
  const { version } = JSON.parse(readFileSync(join(plugin, "manifest.json"), "utf8"));
  if (!readFileSync(join(plugin, "main.js"), "utf8").slice(0, 400).includes(`Visual Agent Map release ${version} `)) throw new Error(`the installed build is not a ${version} release build`);
  return { version, date, sha256: hashes };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { canonicalVault } = await import("./test-harness.mjs");
  // The date in Taipei.
  process.stdout.write(`${JSON.stringify(recordOfInstalled(canonicalVault, new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)), null, 2)}\n`);
}
