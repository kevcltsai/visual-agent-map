declare const __VAM_HIDE_AI_CARDS__: boolean | undefined;
/**
 * The AI card feature is hidden in the shipped build (owner 2026-12-03): no entry to make, set up or run one, and a saved
 * AI card draws as an ordinary card. Its note data is read and protected as before.
 * A build with VAM_SHOW_AI_CARDS=1 shows it again (the scripts/scenarios/kf-* runs need that).
 */
export const aiCardsHidden = (): boolean => typeof __VAM_HIDE_AI_CARDS__ !== "undefined" && __VAM_HIDE_AI_CARDS__;
