// Local stand-in for the Obsidian Community scan. Run before tagging a release (release.yml runs it too).
// The official preview scan of the candidate commit comes after it, still before the tag (community.obsidian.md, "Review branch").
//  (a) npm run lint: eslint with eslint-plugin-obsidianmd (the newest version and the one the scan runs), plus scripts/check-css.mjs over styles.css and experiences/**/*.css.
//      Findings not listed in scripts/scan-baseline.json (each with a reason) fail.
//  (b) a plain `npm run build` from the committed tree leaves styles.css unchanged (main.js is not committed: release.yml
//      builds it from the tag and attests it); and when release-channel.json names the manifest version, the banner says
//      "Visual Agent Map release <version>".
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const env = { ...process.env };
delete env.VAM_RELEASE_BUILD; // the scan builds with a plain `npm ci && npm run build`
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status}).`);
};
const git = (...args) => spawnSync("git", args, { encoding: "utf8" });

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const channel = JSON.parse(readFileSync("release-channel.json", "utf8"));
const dirty = git("status", "--porcelain", "--", "styles.css", "release-channel.json", "manifest.json").stdout.trim();
if (dirty) throw new Error(`Commit styles.css, manifest.json and release-channel.json before running the scan check:\n${dirty}`);

const { loadBaseline, unapprovedBaseline } = await import("./check-css.mjs");
const unapproved = unapprovedBaseline(loadBaseline());
if (unapproved.length) throw new Error(`scripts/scan-baseline.json entries without an owner_approved "<date> owner：<words>" line (owner approval is required before a release):\n${unapproved.map((e) => `  ${e.file} ${e.rule}`).join("\n")}`);
run("npm", ["run", "lint"]);
run("npm", ["run", "build"]);

const changed = git("diff", "--name-only", "--", "styles.css").stdout.trim();
if (changed) throw new Error(`A plain npm run build does not reproduce the committed files (the scan would report a build mismatch):\n${changed}`);
// The formal scan warns "Electron IPC" (0.41.0); the preview scan and the lint rules do not see it.
if (readFileSync("main.js", "utf8").includes("ipcRenderer")) throw new Error("main.js names ipcRenderer: the official scan warns about Electron IPC.");
if (channel.release === manifest.version) {
  const banner = readFileSync("main.js", "utf8").slice(0, 400);
  if (!banner.includes(`Visual Agent Map release ${manifest.version}`)) throw new Error(`release-channel.json names ${manifest.version} but main.js does not carry the "Visual Agent Map release ${manifest.version}" banner.`);
}
process.stdout.write(`scan check: lint clean, plain build leaves styles.css unchanged${channel.release === manifest.version ? `, release banner ${manifest.version} present` : " (candidate channel)"}.\n`);
