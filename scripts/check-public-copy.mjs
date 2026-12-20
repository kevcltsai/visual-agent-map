// One sentence says what VAM is, everywhere people first meet it. scripts/public-copy.json holds it; this check fails when
// the README subtitles or the manifest description drift from it, when the description breaks Obsidian's directory rules
// (at most 250 characters, ends with a period, no emoji, does not open with "This is a plugin"), or when a public page
// still names a removed feature. Runs in `npm run lint`, so CI and the release workflow both enforce it.
// `--by-hand` prints the places outside the repo that a release must update by hand (used by .github/workflows/release.yml).
// Usage: node scripts/check-public-copy.mjs [--by-hand]
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PAGES = ["README.md", "README.zh-TW.md", "INSTALL.md", "manifest.json"];

const subtitle = (text) => text.split(/\r?\n/).find((line) => line.startsWith("### "))?.slice(4).trim();

export function checkPublicCopy(copy, read) {
  const problems = [];
  const { en, "zh-TW": zh } = copy.tagline;
  const description = JSON.parse(read("manifest.json")).description ?? "";
  if (subtitle(read("README.md")) !== en) problems.push(`README.md: the first ### subtitle must be the English tagline: "${en}"`);
  if (subtitle(read("README.zh-TW.md")) !== zh) problems.push(`README.zh-TW.md: the first ### subtitle must be the Chinese tagline: "${zh}"`);
  if (!description.startsWith(`${en}.`)) problems.push(`manifest.json: description must start with the English tagline and a period: "${en}."`);
  if (description.length > 250) problems.push(`manifest.json: description is ${description.length} characters; the Obsidian directory allows 250`);
  if (!description.endsWith(".")) problems.push("manifest.json: description must end with a period");
  if (/\p{Extended_Pictographic}/u.test(description)) problems.push("manifest.json: description must not contain emoji");
  if (/^this is a plugin/i.test(description)) problems.push('manifest.json: description must not open with "This is a plugin"');
  for (const page of PAGES) {
    const text = read(page);
    for (const name of copy.retired) {
      const at = text.split(/\r?\n/).findIndex((line) => new RegExp(`(^|[^\\p{L}])${name}([^\\p{L}]|$)`, "u").test(line));
      if (at >= 0) problems.push(`${page}:${at + 1}: names "${name}", which VAM no longer has`);
    }
  }
  return problems;
}

export function byHandList(copy, read) {
  const description = JSON.parse(read("manifest.json")).description;
  return [
    "## Update these by hand",
    "",
    "A release changes only GitHub and the plugin files. These places show their own copy of VAM's introduction:",
    "",
    ...copy.byHand.map((p) => `- [${p.where}](${p.url}): ${p.uses}`),
    "",
    `Manifest description: ${description}`,
    "",
    `Tagline: ${copy.tagline.en} / ${copy.tagline["zh-TW"]}`,
  ].join("\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = (f) => readFileSync(path.join(root, f), "utf8");
  const copy = JSON.parse(read("scripts/public-copy.json"));
  if (process.argv.includes("--by-hand")) {
    process.stdout.write(`${byHandList(copy, read)}\n`);
  } else {
    const problems = checkPublicCopy(copy, read);
    for (const line of problems) process.stderr.write(`public copy: ${line}\n`);
    if (problems.length) process.exit(1);
    process.stdout.write(`public copy: README subtitles and manifest description match scripts/public-copy.json.\n`);
  }
}
