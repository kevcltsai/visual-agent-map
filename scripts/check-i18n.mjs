// Checks every registered language dictionary against English (the key source):
//   - key set equal to en (missing and extra keys)
//   - placeholder multisets equal: {0}, {1}, ... and {{name}}
//   - Markdown/structure token counts equal: **, `, [[, ]], ](, line-start #, > and "- ", HTML tags, newlines
//   - zh-TW ui.* strings (except ui.aim_*) say 議題/心智圖/工作區: no 節點, 地圖 or bare Workspace (Agent Workspace/ is fine)
//   - a text that sends the user to 「a button」 names one that is there (checkNamedButtons)
// Usage: node scripts/check-i18n.mjs [--root <dir>]   (<dir> holds i18n/languages.ts; default: the repository root)
import { buildSync } from "esbuild";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

const count = (text, pattern) => (text.match(pattern) ?? []).length;
const placeholders = text => [...(text.match(/\{\{[^{}]*\}\}|\{\d+\}/g) ?? [])].sort().join(" ");
const TOKENS = [
  ["**", text => count(text, /\*\*/g)],
  ["`", text => count(text, /`/g)],
  ["[[", text => count(text, /\[\[/g)],
  ["]]", text => count(text, /\]\]/g)],
  ["](", text => count(text, /\]\(/g)],
  ["line-start #", text => count(text, /^#/gm)],
  ["line-start >", text => count(text, /^>/gm)],
  ["line-start '- '", text => count(text, /^- /gm)],
  ["HTML tag", text => count(text, /<\/?[A-Za-z][^<>]*>/g)],
  ["newline", text => count(text, /\n/g)]
];

/** Compares `dictionaries` ({ id: { key: string } }) with English; returns [{ language, key, reason }]. */
export function checkDictionaries(dictionaries) {
  const problems = [];
  const english = dictionaries.en;
  if (!english) return [{ language: "en", key: "-", reason: "English dictionary is not registered" }];
  const englishKeys = Object.keys(english);
  for (const [language, dictionary] of Object.entries(dictionaries)) {
    if (language === "en") continue;
    const keys = new Set(Object.keys(dictionary));
    for (const key of englishKeys) if (!keys.has(key)) problems.push({ language, key, reason: "missing key (present in en)" });
    for (const key of keys) if (!(key in english)) problems.push({ language, key, reason: "extra key (absent from en)" });
    for (const key of englishKeys) {
      const value = dictionary[key];
      if (typeof value !== "string") continue;
      const source = english[key];
      if (placeholders(value) !== placeholders(source)) {
        problems.push({ language, key, reason: `placeholders differ: en [${placeholders(source)}] vs [${placeholders(value)}]` });
      }
      for (const [name, measure] of TOKENS) {
        const expected = measure(source);
        const actual = measure(value);
        if (expected !== actual) problems.push({ language, key, reason: `${name} count differs: en ${expected} vs ${actual}` });
      }
    }
  }
  return problems;
}

/** Canonical zh-TW map UI wording rule. */
export function checkZhTwMapTerms(dictionaries) {
  const problems = [];
  for (const [key, value] of Object.entries(dictionaries["zh-TW"] ?? {})) {
    if (!key.startsWith("ui.") || key.includes("aim_") || typeof value !== "string") continue;
    if (value.includes("節點")) problems.push({ language: "zh-TW", key, reason: "uses 節點; write 議題" });
    if (value.includes("地圖")) problems.push({ language: "zh-TW", key, reason: "uses 地圖; write 心智圖" });
    if (value.replace("Agent Workspace/", "").includes("Workspace")) problems.push({ language: "zh-TW", key, reason: "uses Workspace; write 工作區" });
  }
  return problems;
}

/** What VAM's texts name and Obsidian, the computer or the web shows, and a form to write a name in. */
const ELSEWHERE = new Set(["Allow", "Visual Agent Map", "設定", "设置", "Settings", "自動更新內部連結", "自动更新内部链接", "Markdown 寫入中斷", "Interrupted Markdown writes", "快捷鍵", "快捷键", "英文短名稱 + 6 碼隨機英數字", "英文短名称 + 6 位随机英数字"]);
const NAMED = { en: /(?:press|click|choose|select|open|under|in|from|with|use|turn on)\s+“([^”]+)”/gi, "zh-TW": /(?:按下?|點擊?|選擇?|到|的|打開|開啟|開|用|從|在)\s*「([^」]+)」/g, "zh-CN": /(?:按下?|点击?|选择?|到|的|打开|开启|开|用|从|在)\s*[「“]([^」”]+)[」”]/g };
const nameOf = text => text.replace(/\{\d+\}/g, "").replace(/[…：:\s›▸⋯.]/g, "").toLowerCase();
/**
 * A text that says press 「X」 while the button got another name sends the user nowhere, and nobody sees it from the change that renamed
 * the button. So X has to be the whole text of another key, one the program uses. `used(key)`: whether the program names that key.
 */
export function checkNamedButtons(dictionaries, used = () => true) {
  const problems = [];
  for (const [language, pattern] of Object.entries(NAMED)) {
    const texts = Object.entries(dictionaries[language] ?? {}).filter(([, value]) => typeof value === "string"), names = new Map();
    // 「排版（整理全圖：T）」 is called 「排版」; 「並放回舊文字」 is what 「放棄，並放回舊文字」 and 「改回，並放回舊文字」 share.
    for (const [key, value] of texts) if (used(key)) for (const name of [value, value.replace(/（.*?）|\s*\(.*?\)/g, ""), value.length < 40 ? value.replace(/^.*(?:，|, )/, "") : value]) names.set(nameOf(name), [...(names.get(nameOf(name)) ?? []), key]);
    for (const [key, value] of texts) for (const [, path] of value.matchAll(pattern)) for (const name of path.split(/[>→]/).map(part => part.trim()))
      if (nameOf(name) && !ELSEWHERE.has(name) && !names.get(nameOf(name))?.some(other => other !== key)) problems.push({ language, key, reason: `sends the user to 「${name}」, and nothing on the screen has that name` });
  }
  return problems;
}

function bundle(file) {
  const code = buildSync({ entryPoints: [file], bundle: true, write: false, format: "cjs", platform: "node", logLevel: "silent" }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports });
  return module.exports;
}

function loadFromRoot(root) {
  const registry = (bundle(path.join(root, "i18n", "languages.ts"))).LANGUAGES;
  const dictionaries = {};
  const problems = [];
  for (const { id } of registry) {
    const file = path.join(root, "i18n", `${id}.ts`);
    if (!existsSync(file)) {
      problems.push({ language: id, key: "-", reason: `dictionary file i18n/${id}.ts is missing` });
      continue;
    }
    dictionaries[id] = Object.values(bundle(file)).find(value => value && typeof value === "object");
  }
  return { dictionaries, problems };
}

/** Whether a key stands in the program outside the dictionaries; a key put together from parts counts by its first part, or, when that
 * is only `ui.`, when the rest of it stands in the program as a word. */
export function usedKeys(root) {
  const files = readdirSync(root, { recursive: true }).filter(file => /\.ts$/.test(file) && !/(?:^|\/)(?:node_modules|i18n|tests|scripts|\.[^/]+)\/|generated/.test(file.replaceAll(path.sep, "/")));
  if (!files.length) return () => true;
  const code = files.map(file => readFileSync(path.join(root, file), "utf8")).join("\n");
  const whole = new Set([...code.matchAll(/["'`]((?:[a-z]\w*)\.[\w.]+)["'`]/g)].map(([, key]) => key)), parts = [...new Set([...code.matchAll(/`([a-z]\w*\.\w*)\$\{/g)].map(([, part]) => part))];
  const words = new Set([...code.matchAll(/["'`]([a-z]\w*)["'`]/g)].map(([, word]) => word));
  return key => whole.has(key) || parts.some(part => key.startsWith(part) && (!part.endsWith(".") || words.has(key.slice(part.length))));
}

export function checkRoot(root) {
  const { dictionaries, problems } = loadFromRoot(root);
  return [...problems, ...checkDictionaries(dictionaries), ...checkZhTwMapTerms(dictionaries), ...checkNamedButtons(dictionaries, usedKeys(root))];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = process.argv.indexOf("--root");
  const root = flag >= 0 ? path.resolve(process.argv[flag + 1]) : path.resolve(here, "..");
  const problems = checkRoot(root);
  if (problems.length) {
    for (const { language, key, reason } of problems.slice(0, 200)) process.stderr.write(`check:i18n ${language} ${key}: ${reason}\n`);
    if (problems.length > 200) process.stderr.write(`check:i18n ... and ${problems.length - 200} more\n`);
    process.stderr.write(`check:i18n failed with ${problems.length} problem(s).\n`);
    process.exit(1);
  }
  process.stdout.write("check:i18n passed.\n");
}
