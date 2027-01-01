/** Digits that belong to an identifier (A1, v2, C4, H2O, quadrant-1) are not quantities. */
export function numberTokens(text: string): string[] {
  const s = text.normalize("NFKC"),
    out: string[] = [];
  const re = /\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const p = m.index > 0 ? s[m.index - 1] : "",
      pp = m.index > 1 ? s[m.index - 2] : "";
    if (/[A-Za-z_]/.test(p)) continue;
    if (p === "-" && /[A-Za-z]/.test(pp)) continue;
    out.push(m[0].replace(/,/g, ""));
  }
  return out;
}

/** The note body without diagrams, link targets, URLs, footnote markers, comments and the program's source quotes. */
function noteProse(detail: string): string {
  // Source quote lines (core/source-quotes.ts, marked %%vam-q:…%%) are the pages' sentences, not the note's: their numbers are no
  // evidence of the note. Matched here by their mark alone, so this file keeps no imports.
  let t = detail.replace(/\r\n/g, "\n").replace(/^[ \t][^\n]*%%vam-q:[0-9a-f]{8}%%[ \t]*(?:\n|$)/gm, "");
  t = t.replace(/^[ \t]*(`{3,}|~{3,})[ \t]*mermaid[^\n]*\n[\s\S]*?\n[ \t]*\1[ \t]*$/gm, "");
  return t
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/%%vam-src:[^%\n]*%%/g, "");
}

/** Numbers available as evidence: those in the note body, never in diagrams, link targets, URLs, footnote markers or comments. */
export function noteNumbers(detail: string): Set<string> {
  return new Set(numberTokens(noteProse(detail)));
}

/** The comparable form of a number: 2.0 and 2 are the same quantity; very long digit strings stay as written. */
export function normalNumber(token: string): string {
  const value = Number(token);
  return Number.isFinite(value) && token.length < 16 ? String(value) : token;
}

const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)(?:\.\d+)?`;
const UNIT = String.raw`(?:[百千]?[萬万億亿]|千|\s(?:thousand|million|billion)\b|k\b|M\b)`;
const SCALES: Record<string, number> = {
  ...{ 百: 1e2, 千: 1e3, 萬: 1e4, 万: 1e4, 億: 1e8, 亿: 1e8 },
  ...{ thousand: 1e3, k: 1e3, million: 1e6, M: 1e6, billion: 1e9 }
};
const scaleOf = (unit: string): number =>
  SCALES[unit.trim()] ?? [...unit.trim()].reduce((product, char) => product * SCALES[char], 1);
const valueOf = (number: string): number => Number(number.replace(/,/g, ""));
/** Twelve digits: 20.3 times 10,000 is 203,000. */
const written = (value: number): string => String(Number(value.toPrecision(12)));
/** "3–4萬": the lower end has the unit of the upper one (not "8,000–1.2萬", and not the end of "3萬7,616–3萬8,116"). */
const SHARED_UNIT = new RegExp(
  String.raw`(?<![\d.,百千萬万億亿])(${NUMBER})(?=\s*[-–—~至到]\s*(${NUMBER})\s*(${UNIT}))`,
  "g"
);
/** "28萬", "1億2,000萬" and "34萬3,200" (an end of three digits or more: "200萬5年" is two numbers). */
const WITH_UNIT = new RegExp(
  String.raw`(${NUMBER}\s*${UNIT}(?:${NUMBER}\s*${UNIT})*)(\d{1,3}(?:,\d{3})+(?!\d)|\d{3,})?`,
  "g"
);
const PART = new RegExp(`(${NUMBER})\\s*(${UNIT})`, "g");
/** The unit a table names once for its numbers: "(萬元)", "單位:萬元", "(NT$ million)". */
const HEAD_UNIT = new RegExp(String.raw`[(:$幣]\s*(${UNIT})`, "g");

/** The unit a table's column header names ("運量（萬人次）" is 萬, "單位:億元" is 億), if it names one. */
export function headerUnit(header: string): string | undefined {
  for (const match of header.normalize("NFKC").matchAll(HEAD_UNIT)) return match[1].trim();
  return undefined;
}

/**
 * The amounts of a text as plain digits with how finely each is written: its `step` (16.8萬 is 168000 to the nearest 1,000; 10.46 to the
 * nearest 0.01; a figure of 1,000 or more that ends in two zeros, 2,500, to the nearest 100, as a round figure is read). A rounded number
 * stands for every figure that rounds to it.
 */
export function amountsWithStep(text: string): { amount: string; step: number }[] {
  const steps = new Map<string, number>();
  const plain = text
    .normalize("NFKC")
    .replace(/\{,\}/g, ",")
    .replace(SHARED_UNIT, (low: string, _low: string, high: string, unit: string) =>
      valueOf(low) < valueOf(high) ? low + unit : low
    )
    .replace(WITH_UNIT, (_all, parts: string, end: string | undefined) => {
      const list = [...parts.matchAll(PART)];
      const sum = list.reduce(
        (total, [, number, unit]) => total + valueOf(number) * scaleOf(unit),
        end ? valueOf(end) : 0
      );
      const last = list[list.length - 1];
      const step = end
        ? 10 ** -(end.split(".")[1]?.length ?? 0)
        : 10 ** -(last[1].split(".")[1]?.length ?? 0) * scaleOf(last[2]);
      const amount = written(sum);
      steps.set(amount, Math.min(steps.get(amount) ?? Infinity, step));
      // The space keeps it apart from a number that follows at once.
      return `${amount} `;
    });
  return numberTokens(plain).map(token => {
    const amount = normalNumber(token);
    const places = token.split(".")[1]?.length ?? 0;
    const round = !places && Number(token) >= 1000 && /00$/.test(token);
    return { amount, step: steps.get(amount) ?? (places ? 10 ** -places : round ? 100 : 1) };
  });
}

/** The numbers of a text as plain digits, however they are written: "28萬800", "280,800" and "280{,}800" are one amount. */
export const amountsIn = (text: string): string[] => amountsWithStep(text).map(item => item.amount);

/** The amounts a note holds; a table that names its unit once ("(萬元)") also holds its bare numbers in that unit. */
export function noteAmounts(detail: string): Set<string> {
  const out = new Set<string>();
  let scales: number[] = [];
  for (const line of noteProse(detail).split("\n")) {
    const units = [...line.normalize("NFKC").matchAll(HEAD_UNIT)].map(match => scaleOf(match[1]));
    if (/^[\s>]*\|/.test(line)) scales.push(...units);
    else if (line.trim()) scales = units;
    for (const amount of amountsIn(line)) {
      out.add(amount);
      if (/^[\s>]*\|/.test(line)) for (const scale of scales) out.add(written(Number(amount) * scale));
    }
  }
  return out;
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** URLs, wikilink targets (alias and heading dropped) and local link or image targets, in a comparable form. */
export function linksOf(texts: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const add = (kind: string, raw: string): void => {
    const shown = raw.trim().replace(/(?<![.,;:!?*_'"])[.,;:!?*_'"]+$/, "");
    const key = decoded(shown)
      .toLowerCase()
      .replace(/(?<!\/)\/+$/, "")
      .replace(/\.md$/, "");
    if (key) out.set(`${kind}${key}`, shown);
  };
  for (const text of texts) {
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)) add("", match[0]);
    for (const match of text.matchAll(/(?:(?<!\[\[)!|(?<![![]))\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g))
      add("wiki:", match[1]);
    for (const match of text.matchAll(/\]\(\s*<?([^)\s>]+)/g)) {
      const target = match[1];
      if (/^(?:https?:|mailto:|#)/i.test(target)) continue;
      add("link:", target);
    }
  }
  return out;
}
