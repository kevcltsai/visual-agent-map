import type { GuideSettings } from "../../../core/feature-guide";
import type { TranslationKey } from "../../../i18n";
import type { HelpPageId } from "../map-help-pages";

/**
 * Where a feature is found and where its explanation stands:
 * window: its button opens a window or a menu, the explanation is on top of what opened (`window` finds the window);
 * press: its button changes the map or uses AI at once, so the first press only explains, with a button that starts it;
 * chat: the message field of the AI chat; help: the basics in 說明; reading: a card opened for reading.
 */
type Place =
  | { readonly kind: "window"; readonly button: string; readonly window?: string }
  | { readonly kind: "press"; readonly button: string }
  /** Only in a menu; `button` opens it (⋮ when left out). */
  | { readonly kind: "menu"; readonly button?: string }
  | { readonly kind: "chat" | "help" | "reading"; readonly button?: undefined };

export interface GuideItem {
  /** Fixed for good: what was seen is remembered by it, so other words or another language do not light it again. */
  readonly id: string;
  readonly name: TranslationKey;
  readonly place: Place;
  /** Its entry in a menu: where a narrow window folds its button into ⋮, or the only place it has. */
  readonly menu?: TranslationKey;
  /** One sentence for the pointer and the keyboard on its button. */
  readonly tip: TranslationKey;
  /** The explanation: at most three sentences. */
  readonly text: TranslationKey;
  /** Its page in 說明. */
  readonly help: HelpPageId;
}

/**
 * New features that light a yellow dot for somebody who updated. Only for a major one that everybody should know of (Kevin 2026-12-27);
 * one entry is all it takes. `tip` says that it is new. Empty: nothing lights.
 */
export const NEW_FEATURES: readonly GuideItem[] = [];

/** The first task: ticked as soon as the map has a card, so it has no place to go to. */
export const FIRST_MAP = { id: "task-map", name: "ui.guide_map" } as const;
/** The other first tasks, in the order they are offered in. Change one here and nowhere else; its texts are the `ui.guide_` keys. */
export const FIRST_TASKS: readonly GuideItem[] = [
  {
    id: "task-read",
    name: "ui.guide_read",
    place: { kind: "reading" },
    tip: "ui.guide_read_tip",
    text: "ui.guide_read_text",
    help: "read"
  },
  {
    id: "task-ask",
    name: "ui.guide_ask",
    place: { kind: "chat" },
    tip: "ui.guide_ask_tip",
    text: "ui.guide_ask_text",
    help: "talk"
  },
  {
    id: "task-research",
    name: "ui.guide_research",
    place: { kind: "window", button: ".vam-research-all", window: ".vam-research-pick" },
    menu: "ui.research_all",
    tip: "ui.guide_research_tip",
    text: "ui.guide_research_text",
    help: "one"
  },
  {
    id: "task-book",
    name: "ui.guide_book",
    place: { kind: "window", button: ".vam-book-button", window: ".vam-book-start-top" },
    menu: "ui.book_button",
    tip: "ui.guide_book_tip",
    text: "ui.guide_book_text",
    help: "book"
  },
  {
    id: "task-basics",
    name: "ui.guide_basics",
    place: { kind: "help" },
    tip: "ui.guide_basics_tip",
    text: "ui.guide_basics_text",
    help: "talk"
  }
];
export const TASK_IDS: readonly string[] = [FIRST_MAP.id, ...FIRST_TASKS.map(task => task.id)];

/** VAM is installed for the first time: the tasks begin, and what is new to an old user (`features`) is not marked as new. */
export function startFirstTasks(
  settings: GuideSettings & { workspaceInitialized: boolean },
  features: readonly { id: string }[] = NEW_FEATURES
): void {
  settings.workspaceInitialized = true;
  settings.firstTasks = "on";
  settings.guideSeen = features.map(item => item.id);
}
