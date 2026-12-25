// Picks the rules the share viewer needs out of styles.css, verbatim, so the cards, canvas and side panel of a shared
// map come from the same rules as the plugin. Used by build-viewer.mjs and by tests/support-sharing-viewer.cjs.

import { readFileSync } from "node:fs";

/** The rules an ebook takes are picked by the first class of their selector (a `.theme-dark ` prefix is allowed). */
const allowPattern = prefixes => new RegExp(`^(?:\\.theme-dark\\s+)?\\.(?:${prefixes.join("|")})`);
/** What a book never takes, whatever its first class: parts of the program round a note, and words the leak scan forbids. */
const DENY =
  /relevance-(?:goal|level|context|tier|reason|manual)|vam-goal-bar|model-tag|source-notes|agent-map-references|content-language|(?:^|[^a-z])aim(?:[^a-z]|$)|marquee|add-child|research|structure|conclusion|new-map|topic-more|ai-explore|is-selecting|sample-tour|sample-start|empty|proposal|inspector-topic|inspector-section|title-suggestion|change-tag|proof-tag|vam-trust/;
/** How plugin rules say "ordinary topic". */
const ORDINARY_TOPIC = ":not([data-aim-kind])";

/** Splits CSS into top-level chunks `{ prelude, body, text }`; comments are dropped, strings respected. */
export function parseCss(css) {
  const chunks = [];
  let i = 0;
  const n = css.length;
  while (i < n) {
    while (i < n && /\s/.test(css[i])) i++;
    if (css.startsWith("/*", i)) {
      const end = css.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (i >= n) break;
    const start = i;
    let depth = 0;
    let bodyStart = -1;
    let quote = "";
    for (; i < n; i++) {
      const c = css[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = "";
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (css.startsWith("/*", i)) {
        const end = css.indexOf("*/", i + 2);
        i = end < 0 ? n : end + 1;
      } else if (c === "{") {
        if (depth === 0) bodyStart = i;
        depth++;
      } else if (c === "}") {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      } else if (c === ";" && depth === 0) {
        i++;
        break;
      }
    }
    if (bodyStart < 0) continue;
    const text = css.slice(start, i).trim();
    chunks.push({
      prelude: css.slice(start, bodyStart).trim(),
      body: css.slice(bodyStart + 1, css.lastIndexOf("}", i - 1)),
      text
    });
  }
  return chunks;
}

function splitSelectors(prelude) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const c of prelude) {
    if (c === "(" || c === "[") depth++;
    if (c === ")" || c === "]") depth--;
    if (c === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += c;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** A book's rule: a selector starts with one of `prefixes`, and nothing in it is denied. */
function bookRule(rule, allow) {
  if (!splitSelectors(rule.prelude).some(selector => allow.test(selector)) || DENY.test(rule.text.split(ORDINARY_TOPIC).join(""))) return null;
  return rule.text;
}
/**
 * A rule for the page of a map, without the selectors that only touch what the page does not have (scripts/html-parity.json); null when
 * none is left. A selector of Obsidian's own elements, with no name of the plugin's in it, stays out.
 */
function mapRule(rule, left) {
  const selectors = splitSelectors(rule.prelude);
  const kept = selectors.filter(selector => neededNames(selector).some(needed => needed.some(name => /^(?:vam|data)-/.test(name)) && !needed.some(left)));
  if (!kept.length) return null;
  return kept.length === selectors.length ? rule.text : `${kept.join(", ")} {${rule.body}}`;
}

/** Style rules, the @media and @container wrappers around the ones they keep, and the @keyframes those rules use. `pick` gives a rule's text or null. */
function extractRules(stylesCss, pick, wrappers) {
  const kept = [];
  const keyframes = new Map();
  for (const chunk of parseCss(stylesCss)) {
    if (chunk.prelude.startsWith("@keyframes")) keyframes.set(chunk.prelude.replace("@keyframes", "").trim(), chunk.text);
    else if (wrappers.test(chunk.prelude)) {
      if (/prefers-reduced-motion/.test(chunk.prelude)) continue;
      const inner = parseCss(chunk.body)
        .map(pick)
        .filter(text => text !== null);
      if (inner.length) kept.push({ text: `${chunk.prelude} {\n${inner.map(text => `  ${text}`).join("\n")}\n}`, rules: inner });
    } else if (!chunk.prelude.startsWith("@")) {
      const text = pick(chunk);
      if (text !== null) kept.push({ text, rules: [text] });
    }
  }
  const used = kept.map(item => item.text).join("\n");
  for (const [name, text] of keyframes)
    if (new RegExp(`animation(?:-name)?:[^;}]*\\b${name}\\b`).test(used)) kept.push({ text, rules: [text] });
  return kept;
}
/** What of the map is not in its page, and why (check-html-parity.mjs keeps it honest). */
export function pageList() {
  return JSON.parse(readFileSync(new URL("html-parity.json", import.meta.url), "utf8"));
}
/**
 * The rules a page gets from styles.css. A map's page gets every rule but those of what it does not have (`list`: html-parity.json);
 * a book gets the families it names.
 */
export function extractViewerRules(stylesCss, { list = pageList(), prefixes } = {}) {
  if (prefixes) {
    const allow = allowPattern(prefixes);
    return extractRules(stylesCss, rule => bookRule(rule, allow), /^@media/);
  }
  const left = nameMatcher([...list.notInPage, ...list.notYet].flatMap(group => group.names));
  return extractRules(stylesCss, rule => mapRule(rule, left), /^@(?:media|container)/);
}

/** Every top-level rule of styles.css, plus the rules inside its @media and @container blocks, as text. */
export function allRuleTexts(stylesCss) {
  const texts = new Set();
  for (const chunk of parseCss(stylesCss)) {
    texts.add(chunk.text);
    if (chunk.prelude.startsWith("@media") || chunk.prelude.startsWith("@container"))
      for (const inner of parseCss(chunk.body)) texts.add(inner.text);
  }
  return texts;
}

/** The viewer stylesheet: tokens and base, the extracted rules, then the viewer-only rules (at the marker). */
export function composeViewerCss(viewerCss, stylesCss, options) {
  const marker = "/* @@vam-extracted-rules@@ */";
  if (!viewerCss.includes(marker)) throw new Error("viewer.css is missing the extracted-rules marker.");
  const extracted = extractViewerRules(stylesCss, options)
    .map(item => item.text)
    .join("\n");
  return viewerCss.replace(marker, () => `/* From styles.css. */\n${extracted}`);
}

/** Every style rule, those inside @media, @container and @supports too. */
export function cssRules(css) {
  return parseCss(css).flatMap(chunk =>
    /^@(?:media|container|supports)/.test(chunk.prelude) ? cssRules(chunk.body) : chunk.prelude.startsWith("@") ? [] : [chunk]
  );
}

/** The end of the group that opens at `open`. */
function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return text.length;
}
/** One selector as the plain selectors it stands for: `:is(a, b)` and `:where(a, b)` give one each, and what `:not()` names is not needed. */
function plainSelectors(selector) {
  const found = /:(is|where|not|has)\(/.exec(selector);
  if (!found) return [selector];
  const open = found.index + found[0].length - 1;
  const end = closing(selector, open);
  const [before, inner, after] = [selector.slice(0, found.index), selector.slice(open + 1, end), selector.slice(end + 1)];
  const parts = found[1] === "not" ? [""] : splitSelectors(inner);
  return parts.flatMap(part => plainSelectors(`${before} ${part} ${after}`));
}
/**
 * For each selector of a rule, the names something must have for the rule to touch it: `vam-*` classes, states (`is-*`, `has-*`) and data
 * attributes (`data-x` or `data-x=value`). A selector of Obsidian's own elements only gives an empty list.
 */
export function neededNames(prelude) {
  return splitSelectors(prelude)
    .flatMap(plainSelectors)
    .map(selector => {
      const classes = [...selector.matchAll(/\.((?:vam|is|has)-[\w-]+)/g)].map(match => match[1]);
      const attributes = [...selector.matchAll(/\[(data-[\w-]+)(?:([~|^$*]?)=["']?([^"'\]]*)["']?)?\]/g)].map(([, name, part, value]) => (value === undefined || part ? name : `${name}=${value}`));
      return [...new Set([...classes, ...attributes])];
    });
}
/** Whether a name is on a list; `vam-chat-*` stands for a family. An attribute on the list covers all its values. */
export function nameMatcher(names) {
  const exact = new Set(names.filter(name => !name.endsWith("*")));
  const starts = names.filter(name => name.endsWith("*")).map(name => name.slice(0, -1));
  return name => exact.has(name) || exact.has(name.split("=")[0]) || starts.some(start => name.startsWith(start));
}
