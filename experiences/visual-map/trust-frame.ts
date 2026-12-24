import type { TrustLevel } from "../../core/card-trust";

/**
 * 可信度: the card only carries its level as `data-trust`, which colours its frame (styles.css). Nothing is ever drawn on the card: a
 * card is for reading (Kevin, 2026-12-22, who turned down a digit in its corner). The map and the exported HTML both set it here.
 */
export function showTrust(card: HTMLElement, level: TrustLevel | undefined): void {
  if (level) card.dataset.trust = String(level);
  else delete card.dataset.trust;
}
