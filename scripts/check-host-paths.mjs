// No committed test or script may contain this machine's home directory (KNOWN_FAILURES KF-004: tool tests that read a path only
// the author's machine has passed locally and failed in CI). Runs in `npm run lint`, so the local pre-push catches it before CI.
// The home directory comes from the running machine, never from this file. Fake paths such as /Users/me stay allowed.
// Usage: node scripts/check-host-paths.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SCOPE = ["tests", "scripts", "esbuild.config.mjs", "package.json"];

export function findHostPaths(files, read, home = homedir()) {
  if (!home || home.split("/").filter(Boolean).length < 2) return []; // "/" or "/root": too short to tell apart from ordinary text
  return files.flatMap((file) =>
    read(file)
      .split("\n")
      .flatMap((line, i) => (line.includes(home) ? [`${file}:${i + 1}: contains this machine's home directory; derive the path from the repo root or os.tmpdir().`] : [])),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = execFileSync("git", ["ls-files", "-z", "--", ...SCOPE], { cwd: root, encoding: "utf8" }).split("\0").filter((f) => f && !/\.(?:png|jpe?g|webp|gif|zip)$/i.test(f));
  const found = findHostPaths(files, (f) => readFileSync(path.join(root, f), "utf8"));
  for (const line of found) process.stderr.write(`${line}\n`);
  if (found.length) process.exit(1);
  process.stdout.write(`host paths: no home-directory path in ${files.length} tracked test/script files.\n`);
}
