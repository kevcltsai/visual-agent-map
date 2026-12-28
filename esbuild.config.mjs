import esbuild from "esbuild";
import { builtinModules } from "node:module";
import process from "process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { isReleaseBuild as isReleaseBuildFor } from "./scripts/release-channel.mjs";
import { packedText } from "./scripts/packed-text.mjs";

const production = process.argv[2] === "production";
const root = path.dirname(fileURLToPath(import.meta.url));
const version = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8")).version;
const sourceUrl = `https://github.com/kevcltsai/visual-agent-map/archive/refs/tags/${version}.tar.gz`;
const isReleaseBuild = isReleaseBuildFor();
const licenseBanner = [
  `${isReleaseBuild ? `Visual Agent Map release ${version}` : `UNRELEASED CANDIDATE ${version}`} — AGPL-3.0-only. Corresponding Source: ${sourceUrl}`,
  "Copyright © 2026 Kevin Tsai",
  "Retained Apache License 2.0 text follows.",
  ...readFileSync(path.join(root, "LICENSE"), "utf8").trimEnd().split(/\r?\n/).map(line => line ? `AGPL: ${line}` : ""),
  ...readFileSync(path.join(root, "LICENSES/Apache-2.0.txt"), "utf8").trimEnd().split(/\r?\n/).map(line => line ? `Apache: ${line}` : ""),
  // NOTICE carries the Unicode notice for i18n/han-variants.ts, which has to go with every copy of that data.
  ...readFileSync(path.join(root, "NOTICE"), "utf8").trimEnd().split(/\r?\n/).map(line => line ? `NOTICE: ${line}` : "")
].map(line => line ? `// ${line}` : "//").join("\n");

const options = {
  absWorkingDir: root,
  entryPoints: ["main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/commands", "@codemirror/state", "@codemirror/view", "node:*", ...builtinModules],
  format: "cjs",
  // Obsidian 1.13.7 (minAppVersion) runs all of ES2021; "utf8" keeps Chinese as it is instead of six characters each.
  target: "es2021",
  charset: "utf8",
  banner: { js: licenseBanner },
  define: { __VAM_RELEASE_BUILD__: JSON.stringify(isReleaseBuild) },
  logLevel: "info",
  sourcemap: production ? false : "inline",
  treeShaking: true,
  ...(production ? { minify: true } : {}),
  loader: { ".md": "text", ".txt": "text" },
  outfile: "main.js"
};
// Development builds keep every text readable; only the shipped file packs them.
const context = await esbuild.context(production ? { ...options, plugins: [packedText(options)] } : options);

if (production) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
