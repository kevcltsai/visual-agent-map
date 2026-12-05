// Local stand-in for the Obsidian Community scan. Run before tagging a release (release.yml runs it too).
//  (a) npm run lint: eslint with eslint-plugin-obsidianmd, plus scripts/check-css.mjs over styles.css and experiences/**/*.css.
//      Findings not listed in scripts/scan-baseline.json (each with a reason) fail.
//  (b) a plain `npm run build` from the committed tree leaves main.js and styles.css byte-identical to HEAD, which is what the
//      scan compares when it rebuilds the tag; and when release-channel.json names the manifest version, the banner says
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
const dirty = git("status", "--porcelain", "--", "main.js", "styles.css", "release-channel.json", "manifest.json").stdout.trim();
if (dirty) throw new Error(`Commit main.js, styles.css, manifest.json and release-channel.json before running the scan check:\n${dirty}`);

const { loadBaseline, unapprovedBaseline } = await import("./check-css.mjs");
const unapproved = unapprovedBaseline(loadBaseline());
if (unapproved.length) throw new Error(`scripts/scan-baseline.json entries without an owner_approved "<date> owner：<words>" line (owner approval is required before a release):\n${unapproved.map((e) => `  ${e.file} ${e.rule}`).join("\n")}`);
run("npm", ["run", "lint"]);
run("npm", ["run", "build"]);

const changed = git("diff", "--name-only", "--", "main.js", "styles.css", "experiences/sharing/viewer-bundle.generated.ts").stdout.trim();
if (changed) throw new Error(`A plain npm run build does not reproduce the committed files (the scan would report a build mismatch):\n${changed}`);
if (channel.release === manifest.version) {
  const banner = readFileSync("main.js", "utf8").slice(0, 400);
  if (!banner.includes(`Visual Agent Map release ${manifest.version}`)) throw new Error(`release-channel.json names ${manifest.version} but main.js does not carry the "Visual Agent Map release ${manifest.version}" banner.`);
}
process.stdout.write(`scan check: lint clean, plain build reproduces main.js and styles.css${channel.release === manifest.version ? `, release banner ${manifest.version} present` : " (candidate channel)"}.\n`);
