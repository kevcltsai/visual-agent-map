/** What a drawn diagram looks like in a rendered note. */
export const MERMAID_UNIT = ".mermaid-wrapper, .mermaid";

/**
 * Since 1.15 Obsidian draws a diagram with a library of its own (Pele) that never calls Mermaid's `render` and gives the
 * SVG no id. It does put the drawing in the place of the code block, and one mutation record holds both: that pairs each
 * drawing with its source, by element. `into` gets what the records say.
 */
export function pairDrawnDiagrams(
  records: readonly Pick<MutationRecord, "addedNodes" | "removedNodes">[],
  into: Map<Element, string>
): void {
  for (const { addedNodes, removedNodes } of records) {
    if (addedNodes.length !== 1 || removedNodes.length !== 1) continue;
    const unit = addedNodes[0] as Element;
    const code = (removedNodes[0] as Element).querySelector?.("code.language-mermaid");
    if (code?.textContent && unit.matches?.(MERMAID_UNIT)) into.set(unit, code.textContent);
  }
}

/** Notes the source of every diagram drawn inside `host` until `stop()`. */
export function watchDrawnDiagrams(host: HTMLElement): { sourceOf(unit: Element): string | undefined; stop(): void } {
  const sources = new Map<Element, string>();
  const observer = new MutationObserver(records => pairDrawnDiagrams(records, sources));
  observer.observe(host, { childList: true, subtree: true });
  return {
    sourceOf: unit => {
      pairDrawnDiagrams(observer.takeRecords(), sources);
      return sources.get(unit);
    },
    stop: () => observer.disconnect()
  };
}
