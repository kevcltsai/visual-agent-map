// One decision for "is this a release build?", shared by esbuild.config.mjs, check-artifacts, make-share-demo and
// tests/build.cjs. A build is a release build when release-channel.json names the manifest version (committed by the
// release commit, so a plain `npm run build` at the tag reproduces the Release main.js), or when VAM_RELEASE_BUILD=1.
// VAM_RELEASE_BUILD=0 forces candidate mode (tests).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function decideReleaseBuild({ channelRelease, manifestVersion, env }) {
  if (env.VAM_RELEASE_BUILD === "0") return false;
  if (env.VAM_RELEASE_BUILD === "1") return true;
  return typeof channelRelease === "string" && channelRelease === manifestVersion;
}

export function isReleaseBuild(env = process.env, dir = root) {
  const manifestVersion = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")).version;
  let channelRelease;
  try { channelRelease = JSON.parse(readFileSync(path.join(dir, "release-channel.json"), "utf8")).release; } catch { channelRelease = undefined; }
  return decideReleaseBuild({ channelRelease, manifestVersion, env });
}
