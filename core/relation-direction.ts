/**
 * The two ends of a relation in the order it is drawn and read ("A name B", the arrow points at B). Every kind is read the way it
 * is stored except `derives_from`: the map keeps conclusion -> basis, and people read an arrow as "this leads to that", so
 * it is shown from the basis to the conclusion, the same way round as `supports`. The swap is its own inverse: what the user picks in
 * reading order goes through it once more to be stored.
 */
export function shownEnds<T>(kind: string, from: T, to: T): { from: T; to: T } {
  return kind === "derives_from" ? { from: to, to: from } : { from, to };
}
