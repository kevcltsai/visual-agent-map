/** The one card whose title the message names. A shorter title inside that name does not count as a second card. */
export function cardNamedIn(message: string, cards: readonly { id: string; title: string }[]): string | null {
  const hits = cards
    .filter(card => card.title.trim().length >= 2 && message.includes(card.title.trim()))
    .sort((a, b) => b.title.length - a.title.length);
  const best = hits[0];
  if (!best) return null;
  if (hits.some(card => card.id !== best.id && !best.title.includes(card.title))) return null;
  return best.id;
}

/** A card the message names is the parent of every new child that does not already name a card made in this reply. */
export function aimAddChild<T extends { kind: string; parentId?: string }>(
  actions: readonly T[],
  named: string | null
): T[] {
  if (!named) return [...actions];
  return actions.map(action =>
    action.kind === "add_child" && !(action.parentId ?? "").startsWith("new:") && action.parentId !== named
      ? { ...action, parentId: named }
      : action
  );
}
