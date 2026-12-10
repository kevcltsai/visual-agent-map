// The two build outputs the tests read: experiences/sharing/viewer-bundle.generated.ts and main.js. Neither is committed
// (both are .gitignored), so test:unit and test:integration make them from the current source first: a fresh checkout or a
// one-file run never meets a missing or stale bundle. No typecheck here; `npm run build` and the CI checks job do that.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { timedSync } from "./dev-metrics.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

export function buildBundle(env = process.env, spawn = spawnSync) {
  if (env.VAM_BUNDLE_BUILT === "1") return false;
  for (const [stage, args] of [["build-viewer", ["scripts/build-viewer.mjs"]], ["bundle", ["esbuild.config.mjs", "production"]]]) {
    const result = timedSync(stage, () => spawn(process.execPath, args, { cwd: root, stdio: "inherit", env }));
    if (result.error || result.status !== 0) throw new Error(`Build failed at ${stage}`, { cause: result.error });
  }
  env.VAM_BUNDLE_BUILT = "1"; // children (and the second layer in the same process tree) reuse it
  return true;
}
/** Run selected or full test layers against a single build in this locked process tree. */
export function runTestLayers(env, { build = buildBundle, spawn = spawnSync, hashes = () => ["main.js", "experiences/sharing/viewer-bundle.generated.ts"].map(file => createHash("sha256").update(readFileSync(join(root, file))).digest("hex")).join(":") } = {}) {
  build(env);
  const before = hashes();
  for (const script of ["test:unit", "test:integration"]) {
    const result = spawn("npm", ["run", script], { cwd: root, stdio: "inherit", env });
    if (result.error || result.status !== 0) return result.status || 1;
    if (hashes() !== before) throw new Error(`Test layer changed generated bundles: ${script}`);
  }
  return 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) buildBundle();
