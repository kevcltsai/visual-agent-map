import { translate } from "../i18n";

/** Notes are written in Traditional Chinese or English; this spelling is in notes converted since. */
const SIMPLIFIED = "尚未形成结论";
/** Whether a summary is the "no conclusion yet" placeholder (any language). Lives apart from the repository so core and runner code can use it without Obsidian. */
export const isPlaceholder = (value: string): boolean =>
  value === translate("zh-TW", "detail.no_conclusion_yet") ||
  value === translate("en", "detail.no_conclusion_yet") ||
  value === SIMPLIFIED;
