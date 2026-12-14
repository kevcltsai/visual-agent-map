// Adds or updates one key in i18n/en.ts, zh-TW.ts and zh-CN.ts at once. All three texts are required; nothing is translated.
// A new key goes after the last key that shares the most leading words with it (ui.book_setting_x next to ui.book_setting_*).
// The files are restored when check:i18n would reject the new texts.
// Usage: npm run i18n:set -- <key> --en "..." --zh-TW "..." --zh-CN "..."   (a value starting with "-": --en="-...")
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import prettier from "prettier";
import ts from "typescript";
import { checkRoot } from "./check-i18n.mjs";

const repo = fileURLToPath(new URL("..", import.meta.url));
const LANGS = ["en", "zh-TW", "zh-CN"];

/** The dictionary's `"key": value` properties: those of the first object literal a top-level const holds. */
function entries(file, source) {
  for (const statement of ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true).statements) {
    if (!ts.isVariableStatement(statement)) continue;
    let value = statement.declarationList.declarations[0].initializer;
    while (value && ts.isAsExpression(value)) value = value.expression;
    if (value && ts.isObjectLiteralExpression(value)) return value.properties.filter(ts.isPropertyAssignment);
  }
  throw new Error(`${file}: no dictionary object found`);
}

function sharedWords(a, b) {
  const left = a.split(/[._]/);
  const right = b.split(/[._]/);
  let n = 0;
  while (n < left.length && left[n] === right[n]) n += 1;
  return n;
}

/** `source` with `key` set to `text`: replaced in place, or inserted into its section. */
function setKey(file, source, key, text) {
  const all = entries(file, source);
  const found = all.filter(property => property.name.text === key);
  if (found.length > 1) throw new Error(`${file}: key ${key} appears ${found.length} times; remove the duplicates first`);
  const literal = JSON.stringify(text);
  if (found.length) {
    const value = found[0].initializer;
    return { added: false, source: source.slice(0, value.getStart()) + literal + source.slice(value.end) };
  }
  let anchor = all.at(-1);
  let best = 0;
  for (const property of all) {
    const score = sharedWords(property.name.text, key);
    if (score && score >= best) [anchor, best] = [property, score];
  }
  if (!anchor) throw new Error(`${file}: the dictionary is empty`);
  return { added: true, source: `${source.slice(0, anchor.end)},\n  ${JSON.stringify(key)}: ${literal}${source.slice(anchor.end)}` };
}

/** Writes `values` ({ en, "zh-TW", "zh-CN" }) under `key` in the dictionaries of `root`; returns "added" or "updated". */
export async function setTranslation(root, key, values) {
  if (!/^[a-z]+(\.\w+)+$/.test(key ?? "")) throw new Error(`invalid key: ${key ?? "(none)"} (expected e.g. ui.my_label_0)`);
  const missing = LANGS.filter(language => !values[language]?.trim());
  if (missing.length) throw new Error(`missing text for ${missing.join(", ")}; all of ${LANGS.join(", ")} are required`);
  const options = await prettier.resolveConfig(path.join(repo, "i18n", "en.ts"));
  const files = [];
  for (const language of LANGS) {
    const file = path.join(root, "i18n", `${language}.ts`);
    const before = readFileSync(file, "utf8");
    const next = setKey(file, before, key, values[language]);
    files.push({ file, before, added: next.added, after: await prettier.format(next.source, { ...options, parser: "typescript" }) });
  }
  for (const { file, after } of files) writeFileSync(file, after);
  let problems;
  try {
    problems = checkRoot(root).filter(problem => problem.key === key);
  } catch (error) {
    for (const { file, before } of files) writeFileSync(file, before);
    throw error;
  }
  if (problems.length) {
    for (const { file, before } of files) writeFileSync(file, before);
    throw new Error(problems.map(({ language, reason }) => `${language}: ${reason}`).join("\n"));
  }
  return files.some(file => file.added) ? "added" : "updated";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { root: { type: "string" }, ...Object.fromEntries(LANGS.map(language => [language, { type: "string" }])) }
    });
    if (positionals.length !== 1) throw new Error('usage: npm run i18n:set -- <key> --en "..." --zh-TW "..." --zh-CN "..."');
    const result = await setTranslation(path.resolve(values.root ?? repo), positionals[0], values);
    process.stdout.write(`i18n:set ${result} ${positionals[0]} in ${LANGS.join(", ")}.\n`);
  } catch (error) {
    process.stderr.write(`i18n:set failed: ${error.message}\n`);
    process.exit(1);
  }
}
