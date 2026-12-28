// Where a summary bracket stands and where its text goes: one description for the map and for the exported page.
// It touches no DOM and no Obsidian. `summaries.ts` turns it into the map's elements, `sharing/viewer/brackets.ts` into the page's.
import {
  avoidBracketObstacles,
  bracketLeads,
  type BracketGeometry,
  type BracketRect,
  type BracketResult
} from "./summary-bracket-geometry";
import { wrapText } from "./wrap-text";

/** The cards a bracket goes around, as they are drawn. */
interface BracketRun {
  /** The topics of the run and everything under them, drawn or not. */
  topics: Set<string>;
  /** The drawn cards of the run itself. */
  own: BracketRect[];
  /** Those and the drawn cards under them: the brace follows their outer edge. */
  all: BracketRect[];
}
function bracketRun(
  range: readonly string[],
  kids: ReadonlyMap<string, readonly { id: string }[]>,
  rectOf: (id: string) => BracketRect | null
): BracketRun {
  const run: BracketRun = { topics: new Set(), own: [], all: [] };
  for (const id of range) {
    const own = rectOf(id);
    if (own) run.own.push(own);
    const pending = [id];
    const seen = new Set<string>();
    while (pending.length) {
      const topic = pending.pop()!;
      if (seen.has(topic)) continue;
      seen.add(topic);
      run.topics.add(topic);
      const rect = rectOf(topic);
      if (rect) run.all.push(rect);
      for (const kid of kids.get(topic) ?? []) pending.push(kid.id);
    }
  }
  return run;
}

/** The width the text is broken at, and the height of one line. */
const TEXT_WIDTH = 200;
const TEXT_PADDING = 12;
const LINE_HEIGHT = 18;

/** Where the text goes: the layout does not make room for a bracket, so it steps outward past the cards that are not part of the run. */
function bracketTextAt(
  { side, label }: Pick<BracketGeometry, "side" | "label">,
  text: string,
  others: readonly BracketRect[]
): { x: number; y: number } {
  const lines = wrapText(text, TEXT_WIDTH - TEXT_PADDING).length || 1;
  return avoidBracketObstacles(side, label, { w: TEXT_WIDTH, h: lines * LINE_HEIGHT + 4 }, others);
}

/** The bracket around a run; `shape` draws the brace, which the map does by its layout and the page by the side in the file. Null when no card of it is drawn. */
export function summaryBracket(
  range: readonly string[],
  /** Without a text only the brace is asked for. */
  text: string | undefined,
  kids: ReadonlyMap<string, readonly { id: string }[]>,
  drawn: Iterable<string>,
  rectOf: (id: string) => BracketRect | null,
  shape: (run: BracketRun, others: readonly BracketRect[]) => BracketResult
): BracketResult | null {
  const run = bracketRun(range, kids, rectOf);
  if (!run.all.length) return null;
  const others = [...drawn].flatMap(id => (run.topics.has(id) ? [] : (rectOf(id) ?? [])));
  const bracket = shape(run, others);
  if (!bracket.ok || text === undefined) return bracket;
  const label = bracketTextAt(bracket, text, others);
  // The words may have stepped out past other cards: their lines start where they stand now.
  const { side, leadsTo, path } = bracket;
  return { ...bracket, label, path: leadsTo ? bracketLeads(side, label, leadsTo) : path };
}
