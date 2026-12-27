// A finding switched off by a comment is still a finding for the official Obsidian scan, and nobody sees it any more: one was hidden that
// way until 2026-12-28. Part of `npm run lint`, so every PR is checked and not only a release. The one rule that may be switched off is
// no-control-regex, for one line: 0.40.0 carried it and the official scan did not report it.
// Not seen: a rule turned off in eslint.config.mjs.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ALLOWED = /eslint-disable-next-line no-control-regex /;

/** The lines of one file that switch a rule off, as "file:line: text". */
export function switchedOff(file, code) {
  return code.split("\n").flatMap((line, at) => (/eslint-disable/.test(line) && !ALLOWED.test(line) ? [`${file}:${at + 1}: ${line.trim()}`] : []));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = execFileSync("git", ["ls-files", "--", "*.ts", ":!tests"], { cwd: root, encoding: "utf8" }).trim().split("\n");
  const found = files.flatMap((file) => switchedOff(file, readFileSync(path.join(root, file), "utf8")));
  if (found.length) {
    process.stderr.write(`Lint rules switched off by a comment (the official scan may still report them). Repair what the rule names:\n${found.join("\n")}\n`);
    process.exitCode = 1;
  } else process.stdout.write("switched-off: no lint rule is switched off, except no-control-regex.\n");
}
