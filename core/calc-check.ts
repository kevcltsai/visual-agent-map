/**
 * A calculation a model states ("12萬+36萬=48萬") checked by this program, never by the model and never with `eval`. Only numbers (with
 * a unit such as 萬, 億, k or %), `+ - × ÷`, brackets and `=` are understood; anything else is not a calculation and is refused.
 * A range ("20.2–25.4萬", also with `~`, `至`, `到`) is an interval, and `+ - × ÷` work on intervals. A hyphen is always a minus.
 * A side that is written as one number may be rounded to the digits it shows: "20.2萬 = 202,469" holds.
 */

/** Operands a calculation may use without a source: months, days of a month, per cent, days of a year. */
export const CALC_CONSTANTS: readonly number[] = [12, 30, 100, 365];

/** A number the calculation starts from: the ways it can be read (60% is 60 and 0.6), each with the digits it shows. */
export type CalcOperand = Array<{ n: number; tol: number }>;
export interface CheckedCalc {
  ok: boolean;
  /** Each one needs a source (see {@link verifyCalcs}); a range gives its two ends. */
  operands: CalcOperand[];
  /** What the calculation proves: every side as plain amounts (48萬 is 480000), and as per cent (0.667 is also 66.7). */
  values: number[];
}

interface Span {
  lo: number;
  hi: number;
  tolLo: number;
  tolHi: number;
}
interface Quantity {
  /** As written, unit applied, per cent not yet divided. */
  shown: number;
  tol: number;
  scale: number;
  /** Written in two parts or more, each with its own unit: "3萬7,616". */
  compound: boolean;
  percent: boolean;
}

const NUMBER = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const UNIT = String.raw`(?:[百千]?[萬万億亿]|千|百|thousand|million|billion|k|M)`;
const SCALES: Record<string, number> = {
  ...{ 百: 1e2, 千: 1e3, 萬: 1e4, 万: 1e4, 億: 1e8, 亿: 1e8 },
  ...{ thousand: 1e3, k: 1e3, million: 1e6, M: 1e6, billion: 1e9 }
};
const scaleOf = (unit: string): number =>
  SCALES[unit] ?? [...unit].reduce((product, char) => product * SCALES[char], 1);
const PART = new RegExp(`^(${NUMBER})(${UNIT})?`);
const PREFIX = /^(?:NT\$|US\$|NTD|TWD|\$)/;
const TRAILING = /^(?:(?![至到])[\p{Script=Han}A-Za-z]){1,6}/u;
const EPS = 1e-9;
/** Twelve digits: 20.3 times 10,000 is 203,000. */
const clean = (value: number): number => Number(value.toPrecision(12));

/** How far a shown number may be from the exact one: half of its last digit; from ten thousand up, the zeros at its end may be rounding ("20萬", "202,000"). */
export function shownTolerance(shown: number): number {
  if (!Number.isInteger(shown)) return 0.5 * 10 ** -(String(Math.abs(shown)).split(".")[1] ?? "").length;
  if (Math.abs(shown) < 10_000) return 0.5;
  let place = 1;
  while (shown % (place * 10) === 0 && Math.abs(shown) / (place * 10) >= 10) place *= 10;
  return place / 2;
}
/** `shown` is `exact` written to the digits it has ("202,000" for 202,469, "67" for 66.67). */
export const roundsTo = (shown: number, exact: number): boolean =>
  Math.abs(shown - exact) <= shownTolerance(shown) + EPS * Math.max(1, Math.abs(exact));

/** A worked-out figure written as a round one: "7,500" for 7,509, never more than 2% off. From 1,000 up; from ten thousand up {@link roundsTo} knows it. */
export const roundsToHundred = (shown: number, exact: number): boolean =>
  shown >= 1000 &&
  shown < 10_000 &&
  shown % 100 === 0 &&
  Math.abs(shown - exact) <= Math.min(50, exact * 0.02) + EPS * exact;

class Reader {
  at = 0;
  /** The numbers read since the last {@link takeNumbers}. */
  numbers: CalcOperand[] = [];
  ops = 0;
  constructor(readonly text: string) {}
  get rest(): string {
    return this.text.slice(this.at);
  }
  eat(pattern: RegExp): string | undefined {
    const match = pattern.exec(this.rest);
    if (!match) return undefined;
    this.at += match[0].length;
    return match[0];
  }
  /** "36萬", "1億2,000萬", "60%". */
  quantity(): Quantity | undefined {
    this.eat(PREFIX);
    let part: RegExpExecArray | null = PART.exec(this.rest);
    if (!part) return undefined;
    let shown = 0;
    let tol = 0;
    let scale = 1;
    let compound = false;
    for (;;) {
      this.at += part[0].length;
      scale = part[2] ? scaleOf(part[2]) : 1;
      shown += Number(part[1].replace(/,/g, "")) * scale;
      tol = 0.5 * 10 ** -(part[1].split(".")[1] ?? "").length * scale;
      // "3萬7,616": a number that follows a unit at once goes on.
      const next: RegExpExecArray | null = part[2] ? PART.exec(this.rest) : null;
      if (!next) break;
      part = next;
      compound = true;
    }
    return { shown: clean(shown), tol, scale, compound, percent: !!this.eat(/^%/) };
  }
  private record(quantity: Quantity): { value: number; tol: number } {
    const value = quantity.percent ? clean(quantity.shown / 100) : quantity.shown;
    const tol = quantity.percent ? quantity.tol / 100 : quantity.tol;
    const alternatives = [{ n: quantity.shown, tol: quantity.tol }];
    if (quantity.percent) alternatives.push({ n: value, tol });
    this.numbers.push(alternatives);
    return { value, tol };
  }
  literal(): Span | undefined {
    const low = this.quantity();
    if (!low) return undefined;
    this.eat(TRAILING);
    const mark = this.at;
    if (this.eat(/^[~–—至到]/)) {
      const high = this.quantity();
      if (high) {
        this.eat(TRAILING);
        // "3–4萬" and "20–30%": the lower end has the unit of the upper one.
        // Not when it is written out itself: "3萬7,616~4萬" and "37,616~4萬" start at 37,616.
        const writtenOut =
          low.compound || (!high.percent && low.shown >= high.scale && low.shown * high.scale > high.shown);
        if (low.scale === 1 && !low.percent && !writtenOut && (high.scale !== 1 || high.percent)) {
          low.shown = clean(low.shown * high.scale);
          low.tol *= high.scale;
          low.percent = high.percent;
        }
        const [a, b] = [this.record(low), this.record(high)];
        return a.value <= b.value ? { lo: a.value, hi: b.value, tolLo: a.tol, tolHi: b.tol } : undefined;
      }
      this.at = mark;
    }
    const one = this.record(low);
    return { lo: one.value, hi: one.value, tolLo: one.tol, tolHi: one.tol };
  }
}

const span = (lo: number, hi: number): Span => ({ lo: clean(lo), hi: clean(hi), tolLo: 0, tolHi: 0 });
const combine = (a: Span, b: Span, op: string): Span | undefined => {
  if (op === "+") return span(a.lo + b.lo, a.hi + b.hi);
  if (op === "-") return span(a.lo - b.hi, a.hi - b.lo);
  if (op === "÷" && b.lo <= 0 && b.hi >= 0) return undefined;
  const corners =
    op === "×"
      ? [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi]
      : [a.lo / b.lo, a.lo / b.hi, a.hi / b.lo, a.hi / b.hi];
  return span(Math.min(...corners), Math.max(...corners));
};

const normalized = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[*·⋅]/g, "×")
    .replace(/\//g, "÷")
    .replace(/≈/g, "=")
    .replace(/−/g, "-");

const close = (a: number, b: number, tol: number): boolean =>
  Math.abs(a - b) <= tol + EPS * Math.max(1, Math.abs(a), Math.abs(b));

/** 26 for 25.25: 25 would not be enough. */
const nextWhole = (exact: number): number => Math.ceil(clean(exact));

/**
 * Checks one calculation: every side is understood, at least one side calculates, and all the sides are equal (to the digits a side shows).
 * The numbers of the sides that calculate are the operands; a side that is one number is a result.
 * `counts`: whole things that are needed (26 cups for 25.25): such a result may be the next whole number.
 */
export function checkCalc(calc: string, counts: readonly number[] = []): CheckedCalc {
  const reader = new Reader(normalized(calc));
  const bad: CheckedCalc = { ok: false, operands: [], values: [] };
  const expr = (): Span | undefined => {
    let left = term();
    while (left && /^[+-]/.test(reader.rest)) {
      const op = reader.rest[0];
      reader.at++;
      reader.ops++;
      const right = term();
      left = right && combine(left, right, op);
    }
    return left;
  };
  const term = (): Span | undefined => {
    let left = factor();
    while (left && /^[×÷]/.test(reader.rest)) {
      const op = reader.rest[0];
      reader.at++;
      reader.ops++;
      const right = factor();
      left = right && combine(left, right, op);
    }
    return left;
  };
  const factor = (): Span | undefined => {
    // A sign is not a calculation: "=-7.5萬" is a result.
    if (reader.eat(/^-/)) {
      const inner = factor();
      return inner && { lo: -inner.hi, hi: -inner.lo, tolLo: inner.tolHi, tolHi: inner.tolLo };
    }
    if (reader.eat(/^\(/)) {
      reader.ops++;
      const inner = expr();
      return reader.eat(/^\)/) ? inner : undefined;
    }
    return reader.literal();
  };
  const sides: Array<Span & { calculates: boolean }> = [];
  const operands: CalcOperand[] = [];
  let calculates = false;
  for (;;) {
    reader.ops = 0;
    reader.numbers = [];
    const value = expr();
    if (!value) return bad;
    sides.push({ ...value, calculates: reader.ops > 0 });
    if (reader.ops) {
      calculates = true;
      operands.push(...reader.numbers);
    }
    if (!reader.eat(/^=/)) break;
  }
  if (reader.rest || sides.length < 2 || !calculates) return bad;
  for (let at = 1; at < sides.length; at++) {
    const [a, b] = [sides[at - 1], sides[at]];
    const worked = a.calculates && !b.calculates;
    const same = (exact: number, shown: number, tol: number): boolean =>
      close(exact, shown, tol) || (worked && counts.includes(shown) && shown === nextWhole(exact));
    if (!same(a.lo, b.lo, Math.max(a.tolLo, b.tolLo)) || !same(a.hi, b.hi, Math.max(a.tolHi, b.tolHi))) return bad;
  }
  // A share ("12÷36=33%") is written as its per cent; an amount never is a hundred times itself.
  const share = calc.normalize("NFKC").includes("%");
  const values = [
    ...new Set(
      sides
        .flatMap(side => [side.lo, side.hi])
        // A loss of 7.5萬 is written without its sign.
        .flatMap(value => (value < 0 ? [value, -value] : [value]))
        .flatMap(value => [value, ...counts.filter(count => count === nextWhole(value))])
        .flatMap(value => (share && Math.abs(value) <= 10 ? [value, clean(value * 100)] : [value]))
    )
  ];
  return { ok: true, operands, values };
}

/** What one calculation proves from `held`, or null. */
function proves(
  calc: string,
  held: readonly number[],
  proved: readonly number[],
  counts: readonly number[]
): number[] | null {
  const checked = checkCalc(calc, counts);
  if (!checked.ok) return null;
  let sourced = false;
  for (const operand of checked.operands) {
    const fromHeld = operand.some(
      ({ n, tol }) => held.some(item => close(n, item, tol)) || proved.some(item => roundsToHundred(n, item))
    );
    if (!fromHeld && !operand.some(({ n }) => CALC_CONSTANTS.includes(n))) return null;
    sourced ||= fromHeld;
  }
  return sourced ? checked.values : null;
}

/** A sum of bare numbers: "15+36+10=61", with ranges and brackets, no unit and no product. */
const BARE_SUM = /^[\d.,+\-=()~–—]+$/;

const IN_TEXT = new RegExp(
  String.raw`[-−]?${NUMBER}\s*[萬万億亿%]?\s*元?(?:\s*[-−+＋－×÷*/=＝≈]\s*[-−]?${NUMBER}\s*[萬万億亿%]?\s*元?)+`,
  "g"
);
/** What may stand before a calculation, so that it is a whole one: no operand or bracket it goes on from. */
const STARTS = /(?:^|[^\s\d.,)）\]%+＋\-−－×xX·⋅乘÷*/=＝≈~～–—])\s*$/;
const STARTS_SIGNED = /(?:^|[（(，,。；;：:、])\s*$/;
/** What may stand after it: the end or a punctuation mark, never a unit or a further step. */
const ENDS = /^\s*(?:$|[\n）)，,。；;、.！!？?](?!\d))/;
/** The text without the calculations written in it ("54 − 45 = 9") that {@link verifyCalcs} finds right and sourced. */
export const withoutProvedCalcs = (text: string, held: readonly number[]): string =>
  [...text.matchAll(IN_TEXT)].reduceRight((rest, match) => {
    const [calc] = match;
    const end = match.index + calc.length;
    const whole =
      (/^[-−]/.test(calc) ? STARTS_SIGNED : STARTS).test(text.slice(0, match.index)) && ENDS.test(text.slice(end));
    return whole && /[=＝≈]/.test(calc) && verifyCalcs([calc], held)
      ? `${rest.slice(0, match.index)} ${rest.slice(end)}`
      : rest;
  }, text);

/**
 * What the calculations prove, or null when one of them is wrong, is not a calculation, or starts from a number that has no source:
 * every operand is a constant ({@link CALC_CONSTANTS}), one of `held` (to the digits the operand shows) or what a calculation before it
 * proves (also as the round figure a text shows of it), and at least one is no constant.
 * A sum of bare numbers without a source may leave out the one unit all its numbers share ("15+36=51" for 15萬 and 36萬); it then
 * proves the amounts with the unit.
 */
export function verifyCalcs(
  calcs: readonly string[],
  held: readonly number[],
  counts: readonly number[] = []
): number[] | null {
  const proved: number[] = [];
  for (const calc of calcs) {
    const known = [...held, ...proved];
    let values = proves(calc, known, proved, counts);
    const plain = normalized(calc);
    if (!values && BARE_SUM.test(plain))
      for (const unit of ["萬", "億", "k", "M", "billion"])
        values ??= proves(
          plain.replace(new RegExp(NUMBER, "g"), number => number + unit),
          known,
          proved,
          counts
        );
    if (!values) return null;
    proved.push(...values);
  }
  return proved;
}
