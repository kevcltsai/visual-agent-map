/* Stops a text pattern (regular expression) that can take twice as long for every
 * character more: a few dozen odd characters in a note then freeze Obsidian for good.
 * It happens when a repeated part can read the same text in two ways, as in
 * /^(?:\s*>|\s*-\s+)*done$/ or /(?:\s*ok\s*)+$/.
 *
 * How: each pattern becomes a graph of what can follow what. When one stretch of text
 * leads round a loop in two ways, that stretch is repeated and the pattern is run on it.
 * Only a pattern that really does not come back is reported, so there is no list of its
 * own for exceptions. Patterns that only get slow on very long text are not its business.
 *
 * It reads the patterns written as /.../ and the ones new RegExp() makes from a fixed
 * text or from constants of the same file. One put together while the program runs is
 * not seen.
 *
 *   node scripts/check-doubling-patterns.mjs            the whole product
 *   node scripts/check-doubling-patterns.mjs <file> ... only these files
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { RegExpParser } = require("@eslint-community/regexpp");
const ts = require("typescript");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Repeats of the double stretch. Doubling 40 times never ends; anything slower grows too little to notice here. */
const REPEATS = 40;
const GIVE_UP_MS = 1500;
/** A counted repeat up to this many is written out; a longer one counts as a loop. */
const WRITTEN_OUT = 4;
/** What may stand after the repeated stretch to make the match fail. */
const ENDINGS = ["", "\u0000", "\n", "\n\u0000", "!", "\u3042", " \u0000"];
const COMMON = [..." \t\n\r\u3000aAzZ_09\u3042,.:;!?#*`~-+=>|<[](){}\"'\\/%&$@^"];

// ---- the graph: one place per character of the pattern, and how many ways lead from one to the next

function graphOf(tree, flags) {
  const plain = flags.replace(/[gymd]/g, "");
  const letters = new Set(COMMON);
  const walk = (node, visit) => {
    visit(node);
    for (const child of [...(node.alternatives ?? []), ...(Array.isArray(node.elements) ? node.elements : [])])
      walk(child, visit);
    if (node.element) walk(node.element, visit);
  };
  walk(tree, node => {
    if (node.type === "Character") letters.add(String.fromCodePoint(node.value));
    if (node.type === "CharacterClassRange") letters.add(node.min.raw).add(node.max.raw);
  });
  const alphabet = [...letters].filter(letter => [...letter].length === 1);
  const known = new Map();
  const reads = raw => {
    if (!known.has(raw)) {
      const test = new RegExp(`^(?:${raw})$`, plain);
      known.set(raw, new Set(alphabet.filter(letter => test.test(letter))));
    }
    return known.get(raw);
  };
  const places = [];
  const next = new Map();
  const lead = (from, to) => {
    const ways = next.get(from) ?? next.set(from, new Map()).get(from);
    ways.set(to, (ways.get(to) ?? 0) + 1);
  };
  const join2 = (ends, starts) => ends.forEach(end => starts.forEach(start => lead(end, start)));
  const EMPTY = { starts: [], ends: [], empty: true };
  const inRow = parts =>
    parts.reduce((left, right) => {
      join2(left.ends, right.starts);
      return {
        starts: left.empty ? [...left.starts, ...right.starts] : left.starts,
        ends: right.empty ? [...left.ends, ...right.ends] : right.ends,
        empty: left.empty && right.empty
      };
    }, EMPTY);
  const eitherOf = parts => ({
    starts: parts.flatMap(part => part.starts),
    ends: parts.flatMap(part => part.ends),
    empty: parts.some(part => part.empty)
  });
  const build = node => {
    switch (node.type) {
      case "Pattern":
      case "Group":
      case "CapturingGroup":
        return eitherOf(node.alternatives.map(build));
      case "Alternative":
        return inRow(node.elements.map(build));
      case "Quantifier": {
        if (node.max === 0) return EMPTY;
        if (node.max <= WRITTEN_OUT) {
          const copies = Array.from({ length: node.max }, (_, index) => {
            const copy = build(node.element);
            return index < node.min ? copy : { ...copy, empty: true };
          });
          return inRow(copies);
        }
        const part = build(node.element);
        join2(part.ends, part.starts);
        return { ...part, empty: part.empty || node.min === 0 };
      }
      case "Assertion":
      case "Backreference":
        return EMPTY;
      default: {
        places.push(reads(node.raw));
        const here = [places.length - 1];
        return { starts: here, ends: here, empty: false };
      }
    }
  };
  const whole = build(tree);
  return { places, next, starts: whole.starts };
}

/** The stretches of text that lead from a place back to itself in two ways, each with a text that gets there. */
function doubleStretches({ places, next, starts }) {
  const common = new Map();
  const shared = (a, b) => {
    const key = a * places.length + b;
    if (!common.has(key)) common.set(key, [...places[a]].find(letter => places[b].has(letter)));
    return common.get(key);
  };
  const ways = places.map((_, place) => [...(next.get(place) ?? [])]);
  const steps = place => ways[place];
  // How to get to every place from the beginning.
  const reach = new Map();
  const queue = [];
  for (const start of starts)
    if (places[start].size && !reach.has(start)) {
      reach.set(start, [...places[start]][0]);
      queue.push(start);
    }
  for (const place of queue)
    for (const [to] of steps(place))
      if (places[to].size && !reach.has(to)) {
        reach.set(to, reach.get(place) + [...places[to]][0]);
        queue.push(to);
      }
  const found = [];
  const from = places.map((_, place) => {
    const all = new Set();
    const open = [place];
    while (open.length)
      for (const [to] of ways[open.pop()])
        if (!all.has(to)) {
          all.add(to);
          open.push(to);
        }
    return all;
  });
  for (const home of reach.keys()) {
    if (!from[home].has(home)) continue;
    /** Only places on a way back home. */
    const loop = new Set([...from[home]].filter(place => from[place].has(home)));
    // Two walkers leave home together and read the same text; once apart, do both come home again?
    const seen = new Map([[`${home},${home},0`, ""]]);
    const walkers = [[home, home, 0]];
    search: for (const [a, b, apart] of walkers) {
      const text = seen.get(`${a},${b},${apart}`);
      for (const [toA, waysA] of steps(a)) {
        if (!loop.has(toA)) continue;
        for (const [toB, waysB] of steps(b)) {
          if (!loop.has(toB)) continue;
          const letter = shared(toA, toB);
          if (letter === undefined) continue;
          const parted = apart || toA !== toB || (a === b && Math.max(waysA, waysB) > 1) ? 1 : 0;
          if (toA === home && toB === home && parted) {
            found.push({ before: reach.get(home), stretch: text + letter });
            break search;
          }
          const key = `${toA},${toB},${parted}`;
          if (seen.has(key)) continue;
          seen.set(key, text + letter);
          walkers.push([toA, toB, parted]);
        }
      }
    }
  }
  return found;
}

function comesBack(source, flags, text) {
  try {
    vm.runInNewContext("new RegExp(source, flags).test(text)", { source, flags, text }, { timeout: GIVE_UP_MS });
    return true;
  } catch (error) {
    if (error?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") return false;
    throw error;
  }
}

/** The stretch of text on which this pattern doubles, or null. */
export function doublingText(source, flags = "") {
  const parser = new RegExpParser({ ecmaVersion: 2025 });
  const mode = { unicode: flags.includes("u"), unicodeSets: flags.includes("v") };
  const tree = parser.parsePattern(source, 0, source.length, mode);
  const parts = [{ tree, source }];
  const look = node => {
    if (node.type === "Assertion" && node.alternatives) {
      const inside = node.alternatives.map(part => part.raw).join("|");
      // On its own, and only when it does not point back to a group outside it.
      if (!/\\[1-9k]/.test(inside)) parts.push({ tree: { ...node, type: "Group" }, source: `^(?:${inside})$` });
    }
    for (const child of [...(node.alternatives ?? []), ...(Array.isArray(node.elements) ? node.elements : [])])
      look(child);
    if (node.element) look(node.element);
  };
  look(tree);
  for (const part of parts)
    for (const { before, stretch } of doubleStretches(graphOf(part.tree, flags)))
      for (const ending of ENDINGS)
        if (!comesBack(part.source, flags, before + stretch.repeat(REPEATS) + ending)) return stretch;
  return null;
}

// ---- the patterns in a file

export function patternsIn(name, code) {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
  const constants = new Map();
  const found = [];
  const each = (node, visit) => {
    visit(node);
    ts.forEachChild(node, child => each(child, visit));
  };
  each(file, node => {
    if (!ts.isVariableDeclaration(node) || !node.initializer || !ts.isIdentifier(node.name)) return;
    if (!(ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const)) return;
    // Two constants of one name in one file: which one is meant is not known here.
    constants.set(node.name.text, constants.has(node.name.text) ? null : node.initializer);
  });
  const cut = text => ({ source: text.slice(1, text.lastIndexOf("/")), flags: text.slice(text.lastIndexOf("/") + 1) });
  const fixed = (node, depth = 0) => {
    if (!node || depth > 20) return null;
    const go = part => fixed(part, depth + 1);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return go(node.expression);
    if (ts.isIdentifier(node)) return go(constants.get(node.text));
    if (ts.isPropertyAccessExpression(node) && node.name.text === "source") {
      let from = node.expression;
      if (ts.isIdentifier(from)) from = constants.get(from.text);
      return from && ts.isRegularExpressionLiteral(from) ? cut(from.text).source : null;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const [left, right] = [go(node.left), go(node.right)];
      return left === null || right === null ? null : left + right;
    }
    const raw = ts.isTaggedTemplateExpression(node) && node.tag.getText(file) === "String.raw";
    const template = raw ? node.template : node;
    if (ts.isNoSubstitutionTemplateLiteral(template)) return raw ? template.rawText : template.text;
    if (!ts.isTemplateExpression(template)) return null;
    let text = raw ? template.head.rawText : template.head.text;
    for (const span of template.templateSpans) {
      const value = go(span.expression);
      if (value === null) return null;
      text += value + (raw ? span.literal.rawText : span.literal.text);
    }
    return text;
  };
  each(file, node => {
    const line = () => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    if (ts.isRegularExpressionLiteral(node)) found.push({ ...cut(node.text), line: line() });
    const made = (ts.isNewExpression(node) || ts.isCallExpression(node)) && node.expression.getText(file) === "RegExp";
    if (!made) return;
    const source = fixed(node.arguments?.[0]);
    const flags = node.arguments?.[1] ? fixed(node.arguments[1]) : "";
    if (source !== null) found.push({ source, flags: flags ?? "", line: line() });
  });
  return found;
}

export function check(files, read = file => readFileSync(join(ROOT, file), "utf8")) {
  const seen = new Map();
  const problems = [];
  let count = 0;
  for (const file of files)
    for (const { source, flags, line } of patternsIn(file, read(file))) {
      count++;
      const key = `${flags}/${source}`;
      if (!seen.has(key)) seen.set(key, doublingText(source, flags));
      const stretch = seen.get(key);
      if (stretch !== null) problems.push({ file, line, pattern: `/${source}/${flags}`, stretch });
    }
  return { count, problems };
}

/** Every file of the product, a new one that is not in git yet included. */
function productFiles() {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "*.ts"], {
    cwd: ROOT,
    encoding: "utf8"
  })
    .split("\n")
    .filter(file => file && !/^(?:tests|scripts|tools)\//.test(file) && !file.endsWith(".d.ts"))
    .filter(file => !/generated/.test(file));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const named = process.argv.slice(2).map(file => relative(ROOT, resolve(file)));
  const { count, problems } = check(named.length ? named : productFiles());
  for (const { file, line, pattern, stretch } of problems)
    console.error(
      `${file}:${line}: ${pattern}\n` +
        `  takes twice as long for every ${JSON.stringify(stretch)} more, so a short text can freeze Obsidian.\n` +
        "  A repeated part must read a text in one way only: let each character belong to one place in the loop."
    );
  if (problems.length) process.exit(1);
  console.log(`Doubling patterns: none in ${count} patterns.`);
}
