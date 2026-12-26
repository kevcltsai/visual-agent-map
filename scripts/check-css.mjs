// CSS lint for the stylesheets Obsidian's scan reads and the share viewer ships:
//  1. no `!important` (Obsidian's review rejects it; use higher specificity or a different source order instead).
//  2. no browser feature the review's CSS LINT flags: 'Unexpected browser feature "X" is only partially
//     supported by Obsidian 1.11.4'. That message is doiuse's (the engine behind
//     stylelint-no-unsupported-browser-features); the feature ids and line numbers of the 0.22.0
//     (`text-decoration`, styles.css:1069) and 0.23.0 (`css-clip-path`, styles.css:146) scan warnings reproduce
//     exactly with doiuse + caniuse-lite at Chrome 142 (Electron 39, Obsidian 1.11.x). Partial support counts.
//  3. no `:has()` selector and no `all` property: the review's CSS LINT warns 'Avoid :has — it can cause significant
//     performance issues due to broad selector invalidation.' and 'Unexpected property "all"' (0.32.0–0.35.1 scans).
//  4. no type selector that is not a standard element (0.40.0 scan: mjx-container, webview); use a class or an attribute.
// Usage: node scripts/check-css.mjs   (run from `npm run lint`)
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import doiuse from "doiuse";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Every committed .css file: Obsidian's scan lints all of the repo's stylesheets (0.37.1 flagged ebook.css, which no list here named).
// The deliberately bad samples under tests/fixtures/css-support/ are left out (the 0.37.1 scan did not report them).
export function lintedFiles(tracked) {
  return tracked.filter((f) => f.endsWith(".css") && !f.startsWith("tests/fixtures/css-support/")).sort();
}
export const FILES = lintedFiles(execFileSync("git", ["ls-files", "-z", "--", "*.css"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean));
// Findings we accept, each with a reason: scripts/scan-baseline.json = [{ file, rule, reason }]. `rule` is the doiuse feature id,
// "important", "has", "all", "unknown-type", "duplicate-property" or "token". Matching is by file and rule, never by line number.
export const BASELINE_FILE = "scripts/scan-baseline.json";
// Each entry also needs `owner_approved`: "<YYYY-MM-DD> owner：<the owner's words>". An entry without it still passes `npm run lint`
// (with a warning) but fails `npm run check:scan`, so no release ships an exception the owner has not approved (owner 2026-12-05).
export const OWNER_APPROVED = /^\d{4}-\d{2}-\d{2} owner：\S.{3,}/;
export function unapprovedBaseline(entries) {
  return entries.filter((entry) => !OWNER_APPROVED.test(entry.owner_approved ?? ""));
}
export function loadBaseline() {
  return JSON.parse(readFileSync(path.join(root, BASELINE_FILE), "utf8"));
}
export const BROWSERS = ["chrome 142"];

export function findImportant(css) {
  const found = [];
  let inComment = false;
  css.split("\n").forEach((line, index) => {
    let code = "";
    for (let i = 0; i < line.length; i++) {
      if (inComment) {
        if (line.startsWith("*/", i)) {
          inComment = false;
          i++;
        }
      } else if (line.startsWith("/*", i)) {
        inComment = true;
        i++;
      } else code += line[i];
    }
    if (/!\s*important/i.test(code)) found.push({ rule: "important", line: index + 1, message: "!important is not allowed (raise specificity or change order instead)." });
  });
  return found;
}

export async function findUnsupported(css, file = "input.css") {
  const found = [];
  await postcss([
    doiuse({
      browsers: BROWSERS,
      onFeatureUsage(usage) {
        found.push({
          rule: usage.feature,
          line: usage.usage.source.start.line,
          message: `Unexpected browser feature "${usage.feature}" is not fully supported by Obsidian's scan target (${BROWSERS.join(", ")}): ${usage.featureData.title}.`,
        });
      },
    }),
  ]).process(css, { from: file });
  return found;
}

// The elements of HTML, SVG and MathML that a stylesheet may name; a name with a hyphen (a custom element) is never one of them.
const ELEMENTS = new Set(
  `a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del
  details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input
  ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby
  s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time
  title tr track u ul var video wbr
  circle clippath defs desc ellipse fecolormatrix fegaussianblur filter foreignobject g image line lineargradient marker mask path pattern
  polygon polyline radialgradient rect stop svg switch symbol text textpath tspan use view
  annotation math menclose merror mfrac mi mmultiscripts mn mo mover mpadded mphantom mroot mrow ms mspace msqrt mstyle msub msubsup msup
  mtable mtd mtext mtr munder munderover semantics`.split(/\s+/)
);
export function unknownTypes(selector) {
  const bare = selector
    .replace(/\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]/g, "[]")
    .replace(/\\./g, "_")
    .replace(/:(?:lang|dir|highlight|nth-[a-z-]+)\([^)]*\)/gi, ":x");
  return [...bare.matchAll(/(?<![\w.#:\]&-])[a-z][\w-]*/gi)].map((m) => m[0]).filter((name) => !ELEMENTS.has(name.toLowerCase()));
}

export function findScanFlags(css, file = "input.css") {
  const found = [];
  const root = postcss.parse(css, { from: file });
  root.walkRules((rule) => {
    if (/:has\(/i.test(rule.selector)) found.push({ rule: "has", line: rule.source.start.line, message: "Avoid :has (Obsidian's scan warns about selector invalidation); mark the element with a class instead." });
    if (rule.parent.type === "atrule" && /keyframes$/i.test(rule.parent.name)) return; // `from` and `to`
    for (const name of unknownTypes(rule.selector))
      found.push({ rule: "unknown-type", line: rule.source.start.line, message: `Unknown type selector "${name}" (Obsidian's scan warns); select it by a class or an attribute.` });
  });
  root.walkDecls((decl) => {
    if (decl.prop.toLowerCase() === "all") found.push({ rule: "all", line: decl.source.start.line, message: 'Unexpected property "all" (Obsidian\'s scan warns); reset the properties one by one.' });
  });
  return found;
}

// VAM design tokens (V3.3 P1.1). They may only be declared on the VAM roots, never on :root/body or a card selector, so they cannot leak into Obsidian.
export const TOKENS = [
  "--vam-space-1", "--vam-space-2", "--vam-space-3", "--vam-space-4", "--vam-space-5",
  "--vam-card-padding", "--vam-radius-card", "--vam-radius-control",
  "--vam-surface", "--vam-text", "--vam-muted", "--vam-border", "--vam-accent", "--vam-focus", "--vam-selected", "--vam-error", "--vam-warning",
  "--vam-card-title-size", "--vam-card-summary-size",
];
const TOKEN_ROOTS = new Set([".vam-view", ".vam-stage", ".vam-tokens"]);

export function findUnscopedTokens(css, file = "input.css") {
  const found = [];
  postcss.parse(css, { from: file }).walkDecls((decl) => {
    if (!TOKENS.includes(decl.prop)) return;
    const rule = decl.parent;
    const selectors = rule.type === "rule" ? rule.selectors.map((s) => s.trim().replace(/^\.theme-dark\s+/, "")) : [];
    if (!selectors.length || !selectors.every((s) => TOKEN_ROOTS.has(s)))
      found.push({ rule: "token", line: decl.source.start.line, message: `${decl.prop} may only be declared on .vam-view, .vam-stage or .vam-tokens (got "${selectors.join(", ") || rule.type}").` });
  });
  return found;
}

// The scan warns when a rule declares the same property twice (a fallback pair such as `overflow: hidden; overflow: clip`).
export function findDuplicateProperties(css, file = "input.css") {
  const found = [];
  postcss.parse(css, { from: file }).walkRules((rule) => {
    const seen = new Set();
    rule.each((node) => {
      if (node.type !== "decl" || node.prop.startsWith("--")) return;
      const prop = node.prop.toLowerCase();
      if (seen.has(prop)) found.push({ rule: "duplicate-property", line: node.source.start.line, message: `Duplicate property "${prop}" in one rule (keep the effective declaration only).` });
      seen.add(prop);
    });
  });
  return found;
}

export async function checkCss(css, file) {
  return [...findImportant(css), ...findScanFlags(css, file), ...findUnscopedTokens(css, file), ...findDuplicateProperties(css, file), ...(await findUnsupported(css, file))].sort((a, b) => a.line - b.line);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let failures = 0;
  const baseline = loadBaseline();
  for (const entry of baseline) if (!entry.file || !entry.rule || !entry.reason) throw new Error(`${BASELINE_FILE}: every entry needs file, rule and reason.`);
  const used = new Set();
  for (const file of FILES) {
    for (const f of await checkCss(readFileSync(path.join(root, file), "utf8"), file)) {
      const accepted = baseline.findIndex((entry) => entry.file === file && entry.rule === f.rule);
      if (accepted >= 0) {
        used.add(accepted);
        continue;
      }
      process.stderr.write(`${file}:${f.line}: [${f.rule}] ${f.message}\n`);
      failures++;
    }
  }
  baseline.forEach((entry, i) => {
    if (!used.has(i)) {
      process.stderr.write(`${BASELINE_FILE}: "${entry.rule}" in ${entry.file} no longer occurs; remove the entry.\n`);
      failures++;
    }
  });
  for (const entry of unapprovedBaseline(baseline)) process.stderr.write(`warning: ${BASELINE_FILE}: "${entry.rule}" in ${entry.file} has no owner_approved; npm run check:scan refuses it.\n`);
  if (failures) process.exit(1);
  process.stdout.write(`CSS lint: no !important, :has, all, or partially supported browser feature (${BROWSERS.join(", ")}) in ${FILES.join(", ")} (accepted: ${baseline.length} baseline entries in ${BASELINE_FILE}).\n`);
}
