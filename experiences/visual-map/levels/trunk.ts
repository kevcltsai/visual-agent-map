// One line from a card to all that is in it: a shared trunk with a short rounded branch to each. Pure geometry.

export interface Point {
  x: number;
  y: number;
}
const CORNER = 8;
/** A card this near to the level of the one above it is joined by a straight line: the smaller one moves, there is no small kink. */
export const NEARLY_LEVEL = 24;

/**
 * `ends`: where the line meets each card, all on the same side of `from`. `along`: the way the lines leave the card above, "x" for cards
 * beside it, "y" for cards over or under it. The trunk is drawn once, in the middle of the gap.
 */
export function trunkPath(from: Point, ends: readonly Point[], along: "x" | "y"): string {
  if (!ends.length) return "";
  const side = along === "x";
  // As if the cards stood beside it; turned back when written.
  const turn = ({ x, y }: Point): readonly [number, number] => (side ? [x, y] : [y, x]);
  const at = (a: number, b: number): string => (side ? `${a} ${b}` : `${b} ${a}`);
  const [a0, b0] = turn(from);
  const cards = ends.map(turn);
  const near = cards.reduce((best, [a]) => (Math.abs(a - a0) < Math.abs(best - a0) ? a : best), cards[0][0]);
  const way = Math.sign(near - a0) || 1;
  const trunk = (a0 + near) / 2;
  const before = Math.min(b0, ...cards.map(([, b]) => b)),
    after = Math.max(b0, ...cards.map(([, b]) => b));
  const parts: string[] = [];
  // The outermost branches turn into the trunk, so it ends where their corners start.
  const corner = (a: number, b: number): number => Math.min(CORNER, Math.abs(b - b0) / 2, Math.abs(a - trunk));
  const outer = (b: number): number => {
    const end = cards.find(card => card[1] === b);
    return b === b0 || !end ? b : b - Math.sign(b - b0) * corner(end[0], b);
  };
  parts.push(`M ${at(a0, b0)} L ${at(trunk, b0)}`);
  if (after - before > 1) parts.push(`M ${at(trunk, outer(before))} L ${at(trunk, outer(after))}`);
  for (const [a, b] of cards) {
    if (Math.abs(b - b0) <= 1) {
      parts.push(`M ${at(trunk, b0)} L ${at(a, b)}`);
      continue;
    }
    const r = corner(a, b);
    parts.push(`M ${at(trunk, b - Math.sign(b - b0) * r)} Q ${at(trunk, b)} ${at(trunk + way * r, b)} L ${at(a, b)}`);
  }
  return parts.join(" ");
}

/** The level of the card nearest to `middle`, when it is nearly there; else `middle` itself. */
export function levelWith(middle: number, cards: readonly number[]): number {
  const near = cards.reduce<number>((best, y) => (Math.abs(y - middle) < Math.abs(best - middle) ? y : best), Infinity);
  return Math.abs(near - middle) < NEARLY_LEVEL ? near : middle;
}
