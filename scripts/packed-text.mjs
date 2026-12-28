// Packs the texts inside main.js: the interface texts, the prompts (.md), the license texts for shared files and the share
// viewer. They are plain text that every start needs once, and together they are what pushed main.js over the 5 MB the
// Obsidian scan warns about (Obsidian Sync Standard does not sync a bigger file). Nothing is left out or hidden: the source
// files are the ones in this repository, and the program reads exactly the same strings (tests/compliance-gates.mjs compares).
//
// Obsidian rebuilds main.js and compares it byte for byte, so the packed bytes may not depend on the Node version: the
// compressor is the pinned brotli-wasm, not node:zlib. Reading them back uses node:zlib, which gives the same text in every version.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { brotliDecompressSync } from "node:zlib";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
/** Modules that hold nothing but text. */
export const TEXT_MODULES = ["i18n/en.ts", "i18n/zh-TW.ts", "i18n/zh-CN.ts", "experiences/sharing/viewer-bundle.generated.ts"];
const PACK = "vam-packed-text";
const SETTINGS = { quality: 11 };
const slashes = (file) => file.split(path.sep).join("/");

/** Compresses, and keeps the result under node_modules/.cache (it takes some seconds, and most builds change no text). */
function compress(root, text) {
  const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).devDependencies["brotli-wasm"];
  const folder = path.join(root, "node_modules/.cache/vam");
  const file = path.join(folder, `packed-text-${createHash("sha256").update(`${version}\n${JSON.stringify(SETTINGS)}\n${text}`).digest("hex")}.br`);
  if (existsSync(file)) {
    const kept = readFileSync(file);
    try {
      if (brotliDecompressSync(kept).toString("utf8") === text) return kept;
    } catch {
      /* half-written: made again below */
    }
  }
  const packed = Buffer.from(require("brotli-wasm").compress(Buffer.from(text, "utf8"), SETTINGS));
  if (brotliDecompressSync(packed).toString("utf8") !== text) throw new Error("The packed texts do not read back as they were.");
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, packed);
  return packed;
}

/** What a text module exports, as data. Anything but strings and flat records of strings would be lost, so it stops the build. */
async function exportsOf(root, file) {
  const bundled = await build({ absWorkingDir: root, entryPoints: [file], bundle: true, write: false, format: "cjs", charset: "utf8", logLevel: "error" });
  const values = { ...runInNewContext(`var module = { exports: {} };\n${bundled.outputFiles[0].text}\nmodule.exports;`) };
  for (const [name, value] of Object.entries(values)) {
    const texts = typeof value === "string" ? [value] : Object.values(value ?? {});
    if (!texts.length || texts.some((text) => typeof text !== "string")) throw new Error(`${file}: ${name} is more than text and cannot be packed (scripts/packed-text.mjs).`);
  }
  return values;
}

/** esbuild plugin; `options` are the build's own, used once more to learn which text files the program contains. */
export function packedText(options) {
  const root = options.absWorkingDir;
  const from = (name) => ({ loader: "js", resolveDir: root, contents: name });
  return {
    name: PACK,
    setup(pluginBuild) {
      let packed;
      let files;
      const modules = {};
      pluginBuild.onStart(async () => {
        const { metafile } = await build({ ...options, plugins: [], banner: {}, minify: false, sourcemap: false, write: false, metafile: true, logLevel: "error" });
        const inputs = Object.keys(metafile.inputs).sort();
        files = Object.fromEntries(inputs.filter((file) => /\.(md|txt)$/.test(file)).map((file) => [file, readFileSync(path.join(root, file), "utf8")]));
        for (const file of TEXT_MODULES.filter((each) => inputs.includes(each))) modules[file] = await exportsOf(root, file);
        packed = compress(root, JSON.stringify({ files, modules })).toString("base64");
      });
      pluginBuild.onResolve({ filter: new RegExp(`^${PACK}$`) }, () => ({ path: PACK, namespace: PACK }));
      pluginBuild.onLoad({ filter: /.*/, namespace: PACK }, () =>
        from(`import { brotliDecompressSync } from "node:zlib";\nexport default JSON.parse(brotliDecompressSync(Buffer.from("${packed}", "base64")).toString("utf8"));`)
      );
      pluginBuild.onLoad({ filter: /\.(md|txt)$/ }, ({ path: file }) => {
        const name = slashes(path.relative(root, file));
        if (files[name] === undefined) throw new Error(`${name} is not among the packed texts (scripts/packed-text.mjs).`);
        return from(`import texts from "${PACK}";\nexport default texts.files[${JSON.stringify(name)}];`);
      });
      pluginBuild.onLoad({ filter: /\.ts$/ }, ({ path: file }) => {
        const name = slashes(path.relative(root, file));
        if (!modules[name]) return undefined;
        return from(`import texts from "${PACK}";\n${Object.keys(modules[name]).map((each) => `export const ${each} = texts.modules[${JSON.stringify(name)}].${each};`).join("\n")}`);
      });
    }
  };
}
