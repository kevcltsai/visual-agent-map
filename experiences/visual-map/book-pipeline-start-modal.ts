import { App, Modal, displayTooltip, setTooltip } from "obsidian";
import { OUTPUT_LANGUAGE_CHOICES, SUPPORTED_LANGUAGES, t, type ContentLanguage, type TranslationKey } from "../../i18n";
import { modalActions } from "../../ui/modals/action-bar";
import { syncModelSelect } from "../../core/model-discovery";
import {
  BOOK_SETTING_FIELDS,
  MAX_AI_FIX_ROUNDS,
  MAX_AUTO_FIXES,
  type BookSettingField,
  type BookSettings,
  type BookSettingsPatch,
  BOOK_TOKEN_LIMIT_MAX,
  BOOK_TOKEN_LIMIT_MIN,
  clampBookTokenLimit,
  type BookSourceCheck
} from "../../core/book-pipeline/model";
import { BOOK_SETTING_INPUT_MAX, cleanBookSettingsInput, lengthRange } from "../../core/book-pipeline/settings";
import {
  DEFAULT_READING_MINUTES,
  READING_MINUTES_MAX,
  READING_MINUTES_MIN,
  cardFloor,
  cardTarget,
  clampReadingMinutes,
  lengthTotal,
  unitForLanguage,
  type ReadingUnit
} from "../../core/book-pipeline/length-plan";
import { PLAN_EDIT_MIN_CARDS } from "../../core/book-pipeline/machine";
import {
  BOOK_IMAGE_CALLS_PER_SEARCH,
  BOOK_IMAGE_SEARCHES,
  LOOKS_PER_CHAPTER,
  bookChapterCalls,
  bookAutoTokenLimit,
  bookEstimatedCalls,
  bookEstimatedTokens,
  bookExpectedTokens,
  bookLengthFactor,
  bookOptionalShare,
  bookWholeCalls
} from "../../core/book-pipeline/estimate";
import {
  BOOK_KINDS,
  bookKindOf,
  kindTextCeiling,
  bookKindProfile,
  type BookKind
} from "../../core/book-pipeline/book-kind";
import { BOOK_POOL } from "./book-pipeline-run";
import { KIND_PREVIEW_IMAGES } from "./book-kind-previews";
import { TOKENS_PER_WAN, bookTokensNumber } from "./book-tokens-text";

/**
 * The card shown when "Picture book" is pressed: the kind of book, what will happen, and about how long and how many tokens beside
 * Start. Everything else has a ready value and folds into "More settings" (owner 2026-12-22): reader, reading time, language, the other
 * whole-book settings (a grey italic suggestion shows in an empty field as a hint only: a field left empty stays empty and the global plan
 * decides it), source check, token limit and the model of each step (the settings page holds the same four).
 */

/** How long the start card waits for its grey suggestions before it stays blank. */
export const BOOK_SUGGEST_TIMEOUT_MS = 20_000;

/**
 * One AI call of each step, measured in a live full run (2026-11-20, 15 chapters; the 75th percentile of each step's call time) with the
 * model it was measured on. Another model scales the time by {@link bookModelSpeed}.
 */
export const BOOK_STEP_SECONDS: Record<"global" | keyof BookStartModels, { seconds: number; model: string }> = {
  global: { seconds: 20, model: "opus" },
  plan: { seconds: 20, model: "opus" },
  write: { seconds: 63, model: "sonnet" },
  images: { seconds: 55, model: "haiku" },
  proof: { seconds: 19, model: "sonnet" }
};
export { BOOK_IMAGE_SEARCHES, BOOK_IMAGE_CALLS_PER_SEARCH, bookChapterCalls, bookWholeCalls };
/**
 * The measured runs (BOOK_TIME_RUNS in core/book-pipeline/estimate.ts) took about half of what the model above gives (0.64 and 0.34 of it; the P75 call times,
 * the Opus speed and the length scaling are all on the slow side). 0.5 rounds their geometric mean (0.46) up, so the card leans to a
 * little more time rather than less: the two runs then read 0.8x and 1.5x of what they took. Two runs only: an estimate, not a promise.
 */
export const BOOK_TIME_CALIBRATION = 0.5;

/** The three ready choices of the reading time (minutes); anything else is "Custom". */
export const READING_CHOICES = [30, 60, 180] as const;
const READING_KEY: Record<(typeof READING_CHOICES)[number], TranslationKey> = {
  30: "ui.book_reading_30",
  60: "ui.book_reading_60",
  180: "ui.book_reading_180"
};

/** Every language a book can be written in. */
const BOOK_LANGUAGES = [...SUPPORTED_LANGUAGES, ...OUTPUT_LANGUAGE_CHOICES];

/** The words of each kind of book on the start card and the settings view. */
const KIND_KEY: Record<BookKind, { name: TranslationKey; desc: TranslationKey }> = {
  illustrated: { name: "ui.book_kind_illustrated", desc: "ui.book_kind_illustrated_desc" },
  figures: { name: "ui.book_kind_figures", desc: "ui.book_kind_figures_desc" },
  atlas: { name: "ui.book_kind_atlas", desc: "ui.book_kind_atlas_desc" }
};
/** The small drawing of each kind: boxes and lines in a 60 x 44 frame, placed by CSS (`.vam-book-kind-pic .is-*`), hidden from assistive technology. */
const KIND_DRAWING: Record<BookKind, readonly string[]> = {
  illustrated: ["line l1", "line l2", "line l3", "line l4", "line l5", "pic right"],
  figures: ["pic tl", "pic tr", "join", "line f1", "line f2", "line f3"],
  atlas: ["pic big", "line cap"]
};

/** A screenshot of a real finished book of each kind (fixed, no AI call, not the owner's map), so the kind can be judged before a book is made. */
function renderKindPreview(parent: HTMLElement, kind: BookKind): void {
  parent.empty();
  parent.createEl("small", { text: t("ui.book_kind_preview_label"), cls: "vam-book-kind-preview-label" });
  parent.createEl("img", {
    cls: "vam-book-kind-frame",
    attr: { src: KIND_PREVIEW_IMAGES[kind], alt: t("ui.book_kind_preview_label") }
  });
}

/** The kind choice drawn by {@link renderKindChoice}. */
export interface KindChoice {
  group: HTMLElement;
  /** Shows `kind`; does not call `onChange`. */
  select(kind: BookKind): void;
}
/** "Which kind of book?": a radio group of the three kinds, each with its small drawing, name and one line. Same pattern as the reading time. */
export function renderKindChoice(
  parent: HTMLElement,
  initial: BookKind,
  onChange: (kind: BookKind) => void,
  ids = "vam-book-kind"
): KindChoice {
  const radios = new Map<BookKind, { radio: HTMLInputElement; option: HTMLElement }>();
  const group = parent.createDiv({
    cls: "vam-book-kind",
    attr: { role: "radiogroup", "aria-labelledby": `${ids}-label` }
  });
  group.createEl("strong", { text: t("ui.book_kind_label"), attr: { id: `${ids}-label` } });
  const list = group.createDiv({ cls: "vam-book-kind-list" });
  const preview = group.createDiv({ cls: "vam-book-kind-preview" });
  const select = (kind: BookKind): void => {
    for (const [key, { radio, option }] of radios) {
      radio.checked = key === kind;
      option.toggleClass("is-on", radio.checked);
    }
    renderKindPreview(preview, kind);
  };
  for (const kind of BOOK_KINDS) {
    const option = list.createEl("label", { cls: "vam-book-kind-option" });
    const radio = option.createEl("input", {
      attr: {
        type: "radio",
        name: ids,
        value: kind,
        "aria-labelledby": `${ids}-${kind}-name`,
        "aria-describedby": `${ids}-${kind}-desc`
      }
    });
    const pic = option.createSpan({ cls: "vam-book-kind-pic", attr: { "aria-hidden": "true" } });
    for (const part of KIND_DRAWING[kind]) pic.createSpan({ cls: `is-${part.split(" ").join(" is-")}` });
    const words = option.createSpan({ cls: "vam-book-kind-words" });
    words.createEl("b", { text: t(KIND_KEY[kind].name), attr: { id: `${ids}-${kind}-name` } });
    words.createEl("small", { text: t(KIND_KEY[kind].desc), attr: { id: `${ids}-${kind}-desc` } });
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      select(kind);
      onChange(kind);
    });
    radios.set(kind, { radio, option });
  }
  select(initial);
  return { group, select };
}

/** The reading-time choice drawn by {@link renderReadingChoice}: its group (the caller may add lines under it), its label, and `select` to set it from outside. */
export interface ReadingChoice {
  group: HTMLElement;
  label: HTMLElement;
  /** Shows `value` (a ready choice's radio, else Custom with the number in its field); `custom` forces Custom. Does not call `onChange`. */
  select(value: number, custom?: boolean): void;
  /** The keyboard goes to the checked radio. */
  focus(): void;
}

/**
 * The reading time as a radio group (30 min, 1 hour, 3 hours, custom 10-600) with the custom field. The start card and the plan gate's
 * "change length" both use it. `onChange` gets the number held to the range, on a pick and while the custom field is typed.
 */
export function renderReadingChoice(
  parent: HTMLElement,
  initial: number,
  onChange: (minutes: number) => void,
  /** Prefix of the element ids and the radio name; another place that shows the choice at the same time passes its own. */
  ids = "vam-book-reading"
): ReadingChoice {
  let minutes = clampReadingMinutes(initial);
  const radios = new Map<string, { radio: HTMLInputElement; option: HTMLElement }>();
  const group = parent.createDiv({ cls: "vam-book-start-reading", attr: { role: "radiogroup" } });
  const label = group.createEl("strong", { text: t("ui.book_reading_label"), attr: { id: `${ids}-label` } });
  group.setAttr("aria-labelledby", `${ids}-label`);
  const options = group.createDiv({ cls: "vam-book-start-reading-options" });
  const choices: { value: string; text: string }[] = [
    ...READING_CHOICES.map(value => ({ value: String(value), text: t(READING_KEY[value]) })),
    { value: "custom", text: t("ui.book_reading_custom") }
  ];
  const custom = group.createDiv({ cls: "vam-book-start-reading-custom" });
  const input = custom.createEl("input", {
    attr: {
      type: "number",
      id: `${ids}-custom`,
      step: "1",
      min: String(READING_MINUTES_MIN),
      max: String(READING_MINUTES_MAX),
      "aria-label": t("ui.book_reading_custom_aria")
    }
  });
  const select = (value: number, forceCustom = false): void => {
    minutes = clampReadingMinutes(value);
    const preset = !forceCustom && (READING_CHOICES as readonly number[]).includes(minutes);
    for (const [key, { radio, option }] of radios) {
      radio.checked = preset ? key === String(minutes) : key === "custom";
      option.toggleClass("is-on", radio.checked);
    }
    input.disabled = preset;
    custom.hidden = preset;
    if (!preset) input.value = String(minutes);
  };
  for (const choice of choices) {
    const option = options.createEl("label", { cls: "vam-book-start-reading-option" });
    const radio = option.createEl("input", {
      attr: { type: "radio", name: ids, value: choice.value }
    });
    option.createSpan({ text: choice.text });
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      select(choice.value === "custom" ? minutes : Number(choice.value), choice.value === "custom");
      onChange(minutes);
    });
    radios.set(choice.value, { radio, option });
  }
  custom.createEl("label", { text: t("ui.book_reading_custom_unit"), attr: { for: `${ids}-custom` } });
  custom.createEl("small", { cls: "vam-book-start-reading-hint", text: t("ui.book_reading_range_hint") });
  // While typing the number is held to the range for the estimate; when the field is left the clamped number replaces the text.
  input.addEventListener("input", () => {
    const value = Number(input.value);
    if (input.value.trim() && Number.isFinite(value)) {
      minutes = clampReadingMinutes(value);
      onChange(minutes);
    }
  });
  input.addEventListener("change", () => {
    input.value = String(minutes);
  });
  select(minutes);
  return {
    group,
    label,
    select,
    focus: () => (Array.from(radios.values()).find(r => r.radio.checked)?.radio ?? input).focus()
  };
}

/** What a reading time holds of a map: the book's ceiling in the unit and about how many of the map's cards fit (usual card size {@link cardTarget}, at least 1, at most the map's). */
export function bookStartFit(minutes: number, cards: number, unit: ReadingUnit): { total: number; fit: number } {
  const total = lengthTotal(clampReadingMinutes(minutes), unit);
  return { total, fit: Math.max(0, Math.min(Math.floor(cards), Math.max(1, Math.floor(total / cardTarget(unit))))) };
}

/**
 * The reading time a book takes when the chosen time cannot give each of its cards {@link cardFloor}: every card stays in the book, so the
 * time rises with them (the chosen time scaled by how much the floor needs). Undefined when the chosen time holds every card.
 * `total` is the book's whole ceiling ({@link bookStartFit}); the floor holds each card's whole share, as the run's ceilings do.
 */
export function bookStartLonger(minutes: number, cards: number, unit: ReadingUnit, total: number): number | undefined {
  const need = Math.max(0, Math.floor(cards)) * cardFloor(unit);
  if (!need || need <= total || total <= 0) return undefined;
  return Math.ceil((clampReadingMinutes(minutes) * need) / total);
}

export interface BookStartEstimate {
  /** The map's cards: every one stays in the book, whatever the reading time. */
  cards: number;
  /** The whole-book plan, then {@link bookChapterCalls} for each card, failed-step retries included. */
  calls: number;
  /** What the run is expected to use, input + output ({@link bookExpectedTokens}, calibrated on a measured book): the secondary number the card shows. The upper bound `calls` x 35,000 is {@link bookEstimatedTokens}; it is not shown. */
  tokens: number;
  /** The run's one token limit: the owner's number, else {@link bookAutoTokenLimit} (the estimate, retries included). */
  limit: number;
  /** True when the limit is the owner's number and is below `tokens` (the run may stop early). */
  mayExceed: boolean;
  /** True when the limit is the owner's number (its own field shows it; the estimate line never shows a limit). */
  ownerLimit: boolean;
  /** The expected time: the plan, then the trial cards and the rest {@link BOOK_POOL} at a time, each card's optional calls at the measured share, times {@link BOOK_TIME_CALIBRATION}. */
  seconds: number;
}
/** Time relative to a Sonnet-class model (an assumption, not a measurement): Haiku is about twice as fast, Opus slower. Calls do not change with the model. */
export function bookModelSpeed(model: string): number {
  const id = model.toLowerCase();
  return id.includes("haiku") ? 0.5 : id.includes("opus") ? 1.8 : 1;
}
/** `trialCards`: how many of the cards the trial covers (the preface, chapter 1 and its sections). */
export function bookStartEstimate(
  cards: number,
  trialCards: number,
  models?: BookStartModels,
  tokenLimit?: number,
  /** The chosen reading time: it does not change the cards (every card of the outline stays, owner 2026-12-09), but it changes the words per card, so the cost, tokens and the writing time follow it. */
  _length?: { minutes: number; unit: ReadingUnit },
  /** The chosen kind of book: its extra calls are in the calls, tokens, limit and time; absent = illustrated (today's numbers). */
  kind?: BookKind
): BookStartEstimate {
  const n = Math.max(0, Math.floor(cards));
  const lengthFactor = bookLengthFactor(n, _length?.minutes);
  const time = (step: keyof typeof BOOK_STEP_SECONDS): number => {
    const measured = BOOK_STEP_SECONDS[step];
    const model = step === "global" ? models?.plan : models?.[step];
    // The author's time follows the words per card (an assumption: the write step is measured at one length only).
    return (
      measured.seconds *
      (model ? bookModelSpeed(model) / bookModelSpeed(measured.model) : 1) *
      (step === "write" ? lengthFactor : 1)
    );
  };
  // The EXPECTED time, on the same measured share as the cost (not the upper bound, which stays the token limit and the call cap).
  // A card's critical path: its plan, the author's write with the picture search started beside it, the author's check and the AI
  // check; then the optional calls (the redo, the AI fix rounds, the picture looks, the kind's extra calls) at the share a run makes.
  const share = bookOptionalShare(kind);
  const fixRound = time("write") + time("proof");
  const extra = bookKindProfile(bookKindOf(kind)).extraCalls;
  const perCard =
    time("plan") +
    Math.max(time("write"), BOOK_IMAGE_SEARCHES * time("images")) +
    2 * time("proof") +
    share *
      ((MAX_AUTO_FIXES + MAX_AI_FIX_ROUNDS) * fixRound +
        LOOKS_PER_CHAPTER * time("images") +
        // The kind's extra calls, timed like the step they resemble (an assumption): the atlas looks at pictures, the figures write.
        extra * time(bookKindOf(kind) === "atlas" ? "images" : "write"));
  // The writing runs BOOK_POOL cards at once: the trial cards first, then the rest.
  const trial = Math.min(n, Math.max(0, Math.floor(trialCards)));
  const waves = Math.ceil(trial / BOOK_POOL) + Math.ceil((n - trial) / BOOK_POOL);
  // The whole-book AI proofread (two chapters or more): one check and its expected fix rounds.
  const bookProof = n >= 2 ? time("proof") + share * MAX_AI_FIX_ROUNDS * fixRound : 0;
  const modelled = time("global") + (n >= PLAN_EDIT_MIN_CARDS ? time("plan") : 0) + waves * perCard + bookProof;
  return {
    cards: n,
    // The whole-book plan and proofread, and every chapter's calls: an upper bound.
    calls: bookEstimatedCalls(n, kind),
    tokens: bookExpectedTokens(n, kind, _length?.minutes),
    limit: tokenLimit ?? bookAutoTokenLimit(n, kind),
    mayExceed: tokenLimit !== undefined && tokenLimit < bookEstimatedTokens(n, kind),
    ownerLimit: tokenLimit !== undefined,
    seconds: modelled * BOOK_TIME_CALIBRATION
  };
}
/** The one cost line: cards, about how long, and the tokens (never a money amount: VAM runs on the owner's own subscription); it is an estimate, not a limit. */
export function bookStartEstimateText(estimate: BookStartEstimate): string {
  const minutes = Math.round(estimate.seconds / 60);
  const time = minutes < 1 ? t("ui.book_start_under_minute") : t("ui.book_start_minutes_0", minutes);
  return t("ui.book_start_estimate_0_1_2", estimate.cards, time, bookTokensNumber(estimate.tokens));
}

/**
 * What to write to the root topic: a field whose text differs from the current value is written; a field cleared by the owner is
 * removed (null). A field left alone is not in the patch, so nothing the owner did not touch is rewritten; an empty field stays empty
 * (the grey suggestion is never written: the global plan decides it).
 */
export function bookSettingsPatch(
  current: BookSettings,
  typed: Partial<Record<BookSettingField, string>>
): BookSettingsPatch {
  const patch: BookSettingsPatch = {};
  const squash = (value: string): string => value.replace(/\s+/g, " ").trim();
  for (const field of BOOK_SETTING_FIELDS) {
    const raw = typed[field];
    if (raw === undefined) continue;
    if (squash(raw) === (current[field] ?? "")) continue;
    patch[field] = cleanBookSettingsInput({ [field]: raw })[field] ?? null;
  }
  return patch;
}

export interface BookStartModels {
  plan: string;
  write: string;
  images: string;
  proof: string;
}
export interface BookStartInput {
  cards: number;
  /** How many of the cards the trial covers (`bookStructure().trialOf()`). */
  trialCards: number;
  /** The preface + chapters + sections (`bookStructure()`); no longer shown: the cost line names the card count only. */
  structure?: { chapters: number; sections: number };
  /** The model ids the four steps use (from the settings page): the estimate counts with them. The card changes its own copy only. */
  models: BookStartModels;
  /** The same list and labels as the AI model dropdown. */
  modelChoice: { options: () => string[]; label: (model: string) => string };
  /** Called once, when "More settings" is first open: the grey suggestions are asked for only then. */
  onMoreOpen?: () => void;
  /** The root topic's current whole-book settings, shown in the fields. */
  settings: BookSettings;
  /** The book's source check as stored (absent = summary). */
  sourceCheck?: BookSourceCheck;
  /** The book's own token limit as stored, in tokens (absent = automatic). */
  tokenLimit?: number;
  /** The reading time the root saved (`book-reading-minutes`); absent = one hour is preselected. */
  readingMinutes?: number;
  /** The kind the root saved (`book-kind`); absent = illustrated is preselected. */
  kind?: BookKind;
  /** The unit of the book's language (字 or words); absent = 字. Follows `language` once it is set. */
  unit?: ReadingUnit;
  /** The book's language the card shows first (the map's, else the titles', else the interface's); the owner may change it. */
  language?: ContentLanguage;
  /** Reader and reading time already answered (the chat's question before the outline): they win over the saved ones. */
  prefill?: { reader?: string; minutes?: number };
  /** Titles of chapters that were in the book and are no longer on the map: a field that names one gets a warning line (never blocks). */
  deletedChapterTitles?: readonly string[];
  /** Titles of the chapters still on the map (a mention of one is not a mention of a deleted chapter inside it). */
  chapterTitles?: readonly string[];
  /** Called once, after the card closed, with what the owner changed (possibly nothing). */
  /** `minutes`: the reading time chosen in the card (10-600); the caller saves it on the root before the run starts. */
  /** `tokenLimit`: the tokens the owner left in the field (typed in 10-thousands, held to 1 million..500 million), undefined when it is empty (automatic). */
  onStart: (
    patch: BookSettingsPatch,
    sourceCheck: BookSourceCheck,
    tokenLimit: number | undefined,
    minutes: number,
    /** The kind chosen in the card; the caller saves it on the root (illustrated removes the key) before the run starts. */
    kind: BookKind,
    /** The language shown in the card when Start was pressed (absent when the card was given none). */
    language: ContentLanguage | undefined,
    /** The models shown in the card when Start was pressed; the caller saves the changed ones before the run starts. */
    models: BookStartModels
  ) => void;
  /** Called when the card closes for any reason: a suggestion still being made is dropped. */
  onClose?: () => void;
}

/** The four steps in the order they run, each with what it does and how strong a model it needs. */
const MODEL_STEPS: readonly { step: keyof BookStartModels; label: TranslationKey; tip: TranslationKey }[] = [
  { step: "plan", label: "ui.book_step_plan", tip: "ui.book_start_tip_plan" },
  { step: "write", label: "ui.book_step_write", tip: "ui.book_start_tip_write" },
  { step: "images", label: "ui.book_step_images", tip: "ui.book_start_tip_images" },
  { step: "proof", label: "ui.book_step_proof", tip: "ui.book_start_tip_proof" }
];

const FIELD_LABEL: Record<BookSettingField, TranslationKey> = {
  reader: "ui.book_setting_reader",
  goal: "ui.book_setting_goal",
  angle: "ui.book_setting_angle",
  tone: "ui.book_setting_tone",
  length: "ui.book_setting_length",
  style: "ui.book_setting_style"
};

/** A read-only look at a book's six settings (the bar's "Book settings"): a field with no value shows the empty-field line. */
export class BookSettingsViewModal extends Modal {
  constructor(
    app: App,
    private values: BookSettings,
    private sourceCheck?: BookSourceCheck,
    /** The stored token limit; null = automatic; undefined = not shown. */
    private tokenLimit?: number | null,
    /** The run's reading time in minutes; undefined = a run without one (older books): nothing is shown. */
    private readingMinutes?: number,
    /** The run's own kind of book; undefined = no run to read it from: nothing is shown. */
    private kind?: BookKind | "unreadable"
  ) {
    super(app);
  }
  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("vam-tokens");
    this.titleEl.setText(t("ui.book_settings_view"));
    const list = contentEl.createEl("dl", { cls: "vam-book-settings-list" });
    for (const field of BOOK_SETTING_FIELDS) {
      list.createEl("dt", { text: t(FIELD_LABEL[field]) });
      const value = this.values[field]?.trim();
      list.createEl("dd", { text: value || t("ui.book_setting_empty"), cls: value ? "" : "is-empty" });
    }
    if (this.kind !== undefined) {
      list.createEl("dt", { text: t("ui.book_settings_view_kind") });
      if (this.kind === "unreadable") list.createEl("dd", { text: t("ui.book_kind_unreadable"), cls: "is-empty" });
      else list.createEl("dd", { text: t(KIND_KEY[bookKindOf(this.kind)].name) });
    }
    if (this.readingMinutes !== undefined) {
      list.createEl("dt", { text: t("ui.book_settings_view_reading") });
      list.createEl("dd", { text: t("ui.book_settings_view_reading_value_0", this.readingMinutes) });
    }
    if (this.sourceCheck !== undefined) {
      list.createEl("dt", { text: t("ui.book_source_check") });
      list.createEl("dd", {
        text: t(this.sourceCheck === "open" ? "ui.book_source_check_open" : "ui.book_source_check_summary")
      });
    }
    if (this.tokenLimit !== undefined) {
      list.createEl("dt", { text: t("ui.book_token_limit") });
      list.createEl("dd", {
        text:
          this.tokenLimit === null
            ? t("ui.book_token_limit_auto")
            : t("ui.book_token_limit_value_0", bookTokensNumber(this.tokenLimit))
      });
    }
    contentEl.createEl("p", {
      cls: "vam-modal-intro",
      text: t(this.readingMinutes !== undefined ? "ui.book_settings_view_hint_length" : "ui.book_settings_view_hint")
    });
    const actions = modalActions(this);
    const close = actions.createEl("button", { text: t("ui.close") });
    close.addEventListener("click", () => this.close());
    close.focus();
  }
  onClose(): void {
    this.contentEl.empty();
  }
}

export interface BookSettingsFields {
  areas: Map<BookSettingField, HTMLTextAreaElement>;
  /** Show these as grey italic suggestions in the fields that are empty; typed text is never touched. */
  suggest: (suggestions: BookSettings) => void;
}
/**
 * The deleted chapters' titles a field's text mentions (a title of one letter is too common to mean a chapter). The titles of the
 * chapters still on the map are taken out of the text first, longest first, so "研磨與萃取" does not count as a mention of a deleted "研磨".
 */
export function mentionedDeletedChapters(
  text: string,
  deletedTitles: readonly string[],
  existingTitles: readonly string[] = []
): string[] {
  let lower = text.toLowerCase();
  const present = existingTitles.map(title => title.trim().toLowerCase()).filter(Boolean);
  for (const title of present.sort((a, b) => b.length - a.length)) lower = lower.split(title).join(" ");
  return deletedTitles.filter(title => title.trim().length >= 2 && lower.includes(title.trim().toLowerCase()));
}
/** The deleted chapters' titles: in the book's snapshot, whose card is no longer on the map and whose title no chapter on the map has now. */
export function deletedChapterTitles(
  snapshot: Record<string, { title: string }> | undefined,
  currentTitles: ReadonlyMap<string, string>
): string[] {
  if (!snapshot) return [];
  const present = new Set([...currentTitles.values()].map(title => title.trim().toLowerCase()));
  const out: string[] = [];
  for (const [id, { title }] of Object.entries(snapshot)) {
    const clean = title.trim();
    if (currentTitles.has(id) || !clean || present.has(clean.toLowerCase()) || out.includes(clean)) continue;
    out.push(clean);
  }
  return out;
}
/** The six whole-book fields, always open, prefilled with `current`. Shared with the trial-confirmation screen. */
export function renderBookSettingsFields(
  parentAll: HTMLElement,
  current: BookSettings,
  deletedTitles: readonly string[] = [],
  chapterTitles: readonly string[] = [],
  /** Where a field is drawn (default: `parent`); the start card draws the reader on top. */
  parentOf?: (field: BookSettingField) => HTMLElement
): BookSettingsFields {
  const areas = new Map<BookSettingField, HTMLTextAreaElement>();
  for (const field of BOOK_SETTING_FIELDS) {
    const parent = parentOf?.(field) ?? parentAll;
    const label = t(FIELD_LABEL[field]);
    const id = `vam-book-start-${field}`;
    parent.createEl("label", { text: label, attr: { for: id } });
    // The shimmer after the field shows over it while loading and the field is empty (CSS only; typing hides it).
    const wrap = parent.createDiv({ cls: "vam-book-start-field-wrap" });
    const area = wrap.createEl("textarea", {
      cls: "vam-book-start-field",
      attr: {
        id,
        rows: "2",
        maxlength: String(BOOK_SETTING_INPUT_MAX),
        "aria-label": label,
        placeholder: t("ui.book_setting_empty")
      }
    });
    wrap.createSpan({ cls: "vam-book-start-shimmer", attr: { "aria-hidden": "true" } });
    area.value = current[field] ?? "";
    areas.set(field, area);
    // The warning line follows the text as it is edited; it only informs.
    const hint = parent.createEl("p", { cls: "vam-book-start-hint", attr: { id: `${id}-hint`, role: "status" } });
    const refresh = (): void => {
      const found = mentionedDeletedChapters(area.value, deletedTitles, chapterTitles);
      hint.setText(
        found.length
          ? `${t("ui.book_deleted_chapter_hint_0", found.join("、"))}\n${t("ui.book_deleted_chapter_hint_keep")}`
          : ""
      );
      hint.toggleClass("is-empty", !found.length);
    };
    if (deletedTitles.length) {
      area.setAttr("aria-describedby", `${id}-hint`);
      area.addEventListener("input", refresh);
    }
    refresh();
  }
  return {
    areas,
    suggest: suggestions => {
      for (const [field, area] of areas) {
        const text = suggestions[field];
        if (!text || area.value.trim()) continue;
        area.setAttr("placeholder", text);
        area.addClass("vam-book-start-suggested");
      }
    }
  };
}

export class BookStartModal extends Modal {
  private started = false;
  private opened = false;
  private focusTimer: number | null = null;
  private fields: BookSettingsFields | null = null;
  private suggested: BookSettings = {};
  private suggestingEl: HTMLElement | null = null;
  private moreOpened = false;
  private settingsEl: HTMLElement | null = null;
  private estimateEl: HTMLElement | null = null;
  /** The source check the card shows now. */
  private sourceCheck: BookSourceCheck = "summary";
  /** The token-limit field (empty = automatic) and the lines under it. */
  private limitInput: HTMLInputElement | null = null;
  private limitHint: HTMLElement | null = null;
  private limitWarn: HTMLElement | null = null;
  /** The two values that cannot change after Start, shown beside it; each opens its field. */
  private languageValue: HTMLButtonElement | null = null;
  private readingValue: HTMLButtonElement | null = null;
  /** The kind of book the card holds now (illustrated unless the root saved another or the owner picked one). */
  private kind: BookKind = "illustrated";
  /** The reading time (always 10-600), its radios and the lines under it. */
  private minutes = DEFAULT_READING_MINUTES;
  private reading: ReadingChoice | null = null;
  /** The language the card holds now (the book is written in it). */
  private language: ContentLanguage | undefined;
  /** The card's own copy of the models: Cancel leaves the settings as they were. */
  private readonly models: BookStartModels;
  private fitEl: HTMLElement | null = null;
  private smallerEl: HTMLElement | null = null;
  constructor(
    app: App,
    private input: BookStartInput
  ) {
    super(app);
    this.models = { ...input.models };
  }
  /** True from open to close (the screen opens one card at a time). Not named isOpen: Obsidian's Modal writes that property itself. */
  get isShown(): boolean {
    return this.opened;
  }
  /** The suggestion arrived (or did not): the empty fields show it as a grey hint only; a card already started or closed ignores it. */
  setSuggestions(suggestions: BookSettings | null): void {
    if (!this.opened || this.started) return;
    this.settingsEl?.removeClass("is-suggesting");
    this.suggestingEl?.remove();
    this.suggestingEl = null;
    if (!suggestions) return;
    for (const field of BOOK_SETTING_FIELDS) {
      const text = suggestions[field];
      const typedNow = this.fields?.areas.get(field)?.value.trim();
      if (text && !this.input.settings[field]?.trim() && !typedNow) this.suggested[field] = text;
    }
    this.fields?.suggest(this.suggested);
  }
  onOpen(): void {
    this.opened = true;
    const { contentEl } = this;
    contentEl.addClass("vam-tokens");
    this.titleEl.setText(t("ui.book_start_title"));
    this.minutes = clampReadingMinutes(
      this.input.prefill?.minutes ?? this.input.readingMinutes ?? DEFAULT_READING_MINUTES
    );
    this.kind = bookKindOf(this.input.kind);
    this.language = this.input.language;
    // The first screen asks for the kind of book only; everything with a ready value is under "More settings".
    const top = contentEl.createDiv({ cls: "vam-book-start-top" });
    renderKindChoice(top, this.kind, kind => {
      this.kind = kind;
      this.refreshReading();
    });
    const prefill = this.input.prefill;
    const asked = prefill ? top.createDiv({ cls: "vam-book-start-asked" }) : null;
    contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.book_start_intro") });
    this.sourceCheck = this.input.sourceCheck === "open" ? "open" : "summary";
    // Open from the start only when the book already holds a value of the owner's, so nothing they set is applied unseen.
    const more = contentEl.createEl("details", { cls: "vam-book-start-more" });
    more.addEventListener("toggle", () => {
      if (!more.open || this.moreOpened) return;
      this.moreOpened = true;
      this.input.onMoreOpen?.();
    });
    more.open =
      this.sourceCheck === "open" ||
      this.input.tokenLimit !== undefined ||
      (this.input.readingMinutes ?? DEFAULT_READING_MINUTES) !== DEFAULT_READING_MINUTES ||
      BOOK_SETTING_FIELDS.some(field => !!this.input.settings[field]?.trim());
    more.createEl("summary", { cls: "vam-book-start-more-summary", text: t("ui.book_start_more") });
    const readerBox = more.createDiv({ cls: "vam-book-start-reader" });
    this.renderReading(more);
    // Reader already answered in the map chat: one summary line; "Change" opens the fields. The time shows beside Start.
    if (asked && prefill) {
      asked.createSpan({
        cls: "vam-book-start-asked-text",
        text: t("ui.book_start_asked_0", prefill.reader?.trim() || t("ui.book_start_asked_reader_blank"))
      });
      const change = asked.createEl("button", {
        cls: "vam-book-start-asked-change",
        text: t("ui.book_start_asked_change")
      });
      change.addEventListener("click", () => {
        asked.remove();
        more.open = true;
        this.fields?.areas.get("reader")?.focus();
      });
    }
    const languageSelect = this.renderLanguage(more);
    const settings = more.createDiv({ cls: "vam-book-start-settings" });
    settings.setAttr("role", "group");
    settings.setAttr("aria-label", t("ui.book_start_settings"));
    settings.createEl("strong", { text: t("ui.book_start_settings") });
    // While the suggestions are being made: a spinner beside the line and a shimmer in each empty field (CSS, .is-suggesting).
    // Not named is-loading: Obsidian's own style for that class draws a progress line over the heading.
    this.suggestingEl = settings.createEl("p", { cls: "vam-book-start-suggesting" });
    this.suggestingEl.createSpan({ cls: "vam-book-start-spinner", attr: { "aria-hidden": "true" } });
    this.suggestingEl.createSpan({ text: t("ui.book_start_suggesting") });
    this.suggestingEl.setAttr("role", "status");
    settings.addClass("is-suggesting");
    this.settingsEl = settings;
    const prefillReader = prefill?.reader?.trim();
    this.fields = renderBookSettingsFields(
      settings,
      prefillReader ? { ...this.input.settings, reader: prefillReader } : this.input.settings,
      this.input.deletedChapterTitles,
      this.input.chapterTitles,
      field => (field === "reader" ? readerBox : settings)
    );
    this.fields.areas.get("length")?.addEventListener("input", () => this.refreshReading());
    this.renderSourceCheck(more);
    this.renderTokenLimit(more);
    this.renderModels(more);
    // Time and tokens sit in the fixed action bar, beside Start: they are on screen before the first scroll.
    const actions = modalActions(this);
    actions.addClass("vam-book-start-actions");
    this.estimateEl = actions.createEl("p", { cls: "vam-book-start-estimate" });
    this.estimateEl.setAttr("role", "status");
    this.limitWarn = actions.createEl("p", { cls: "vam-book-start-limit-over is-empty" });
    const values = actions.createDiv({ cls: "vam-book-start-values" });
    const value = (field: () => HTMLElement | null | undefined, focus: () => void): HTMLButtonElement => {
      const button = values.createEl("button", { cls: "vam-book-start-value", attr: { type: "button" } });
      button.addEventListener("click", () => {
        // The reader's own field is on screen now: the summary line would keep the old one.
        asked?.remove();
        more.open = true;
        focus();
        // The focus alone stops at the lower edge of the scrolling part, with the field cut off.
        field()?.scrollIntoView?.({ block: "center" });
      });
      return button;
    };
    if (languageSelect)
      this.languageValue = value(
        () => languageSelect.parentElement,
        () => languageSelect.focus()
      );
    this.readingValue = value(
      () => this.reading?.group,
      () => this.reading?.focus()
    );
    this.refreshEstimate();
    const cancel = actions.createEl("button", { text: t("ui.cancel") });
    cancel.addEventListener("click", () => this.close());
    const start = actions.createEl("button", { cls: "mod-cta vam-book-start-go", text: t("ui.book_start_go") });
    start.addEventListener("click", () => this.start());
    // The run costs AI calls: the keyboard starts on Cancel, so a stray Enter never starts it. Obsidian may move focus after onOpen.
    cancel.focus();
    this.focusTimer = window.setTimeout(() => {
      this.focusTimer = null;
      cancel.focus();
    }, 0);
  }
  /** The book's language: a list of every language the book can be written in, showing the one the card was given; a change moves the unit (字 or words). */
  private renderLanguage(parent: HTMLElement): HTMLSelectElement | null {
    if (!this.language) return null;
    const group = parent.createDiv({ cls: "vam-book-start-language" });
    const label = group.createEl("label", {
      text: t("ui.book_start_language"),
      attr: { for: "vam-book-start-language" }
    });
    label.addClass("vam-book-start-language-label");
    const select = group.createEl("select", { attr: { id: "vam-book-start-language" } });
    for (const option of BOOK_LANGUAGES) select.createEl("option", { value: option.id, text: option.label });
    select.value = this.language;
    select.addEventListener("change", () => {
      this.language = select.value as ContentLanguage;
      this.refreshReading();
    });
    group.createEl("small", { cls: "vam-book-start-language-hint", text: t("ui.book_start_language_hint") });
    return select;
  }
  /** The unit of the book's language as the card holds it now. */
  private unit(): ReadingUnit {
    return this.language ? unitForLanguage(this.language) : (this.input.unit ?? "字");
  }
  /** The reading time: the shared choice (30 min, 1 hour, 3 hours, custom), then what it holds of the map and the "smaller wins" line. */
  private renderReading(parent: HTMLElement): void {
    const choice = renderReadingChoice(parent, this.minutes, minutes => {
      this.minutes = minutes;
      this.refreshReading();
    });
    this.reading = choice;
    this.fitEl = choice.group.createEl("p", { cls: "vam-book-start-fit", attr: { role: "status" } });
    this.smallerEl = choice.group.createEl("p", {
      cls: "vam-book-start-hint vam-book-start-length-smaller is-empty"
    });
    this.reading.select(this.minutes);
    this.refreshReading();
  }
  /** The reading time changed (or the per-chapter ceiling did): what it holds, the "smaller wins" line, the estimate. */
  private refreshReading(): void {
    const unit = this.unit();
    const { total } = bookStartFit(this.minutes, this.input.cards, unit);
    const text = kindTextCeiling(this.kind, total);
    const number = text.toLocaleString("en-US");
    // Every card stays (the time shrinks the words per card); when even the floor per card is more than the time holds, the book is longer.
    const longer = bookStartLonger(this.minutes, this.input.cards, unit, total);
    const words = unit === "words";
    // Illustrated: the whole ceiling is text. Another kind: only its share is text, the rest of the time is for looking.
    const looking = this.kind !== "illustrated";
    this.fitEl?.setText(
      longer === undefined
        ? t(
            looking
              ? words
                ? "ui.book_start_fit_all_looking_words_0_1"
                : "ui.book_start_fit_all_looking_chars_0_1"
              : words
                ? "ui.book_start_fit_all_words_0_1"
                : "ui.book_start_fit_all_chars_0_1",
            number,
            this.input.cards
          )
        : t(
            looking
              ? words
                ? "ui.book_start_fit_looking_words_0_1_2"
                : "ui.book_start_fit_looking_chars_0_1_2"
              : words
                ? "ui.book_start_fit_words_0_1_2"
                : "ui.book_start_fit_chars_0_1_2",
            number,
            this.input.cards,
            longer
          )
    );
    // Only a length the owner typed is a ceiling: a grey suggestion is a hint, not a setting.
    const ceiling = lengthRange(this.fields?.areas.get("length")?.value.trim() || "");
    this.smallerEl?.setText(ceiling ? t("ui.book_start_length_smaller") : "");
    this.smallerEl?.toggleClass("is-empty", !ceiling);
    this.refreshEstimate();
  }
  private renderSourceCheck(parent: HTMLElement): void {
    const group = parent.createDiv({ cls: "vam-book-start-source-check", attr: { role: "radiogroup" } });
    group.createEl("strong", {
      text: t("ui.book_source_check"),
      attr: { id: "vam-book-source-check-label" }
    });
    group.setAttr("aria-labelledby", "vam-book-source-check-label");
    for (const mode of ["summary", "open"] as const) {
      const row = group.createEl("label", { cls: "vam-book-start-source-option" });
      const radio = row.createEl("input", { attr: { type: "radio", name: "vam-book-source-check", value: mode } });
      radio.checked = this.sourceCheck === mode;
      radio.addEventListener("change", () => {
        if (radio.checked) this.sourceCheck = mode;
      });
      const text = row.createSpan();
      text.createSpan({ text: t(mode === "open" ? "ui.book_source_check_open" : "ui.book_source_check_summary") });
      text.createEl("small", {
        cls: "vam-book-start-source-hint",
        text: t(mode === "open" ? "ui.book_source_check_open_hint" : "ui.book_source_check_summary_hint")
      });
    }
  }
  /** The model each step uses now, changed on the spot: leaving for the settings page would lose what is typed here. */
  private renderModels(parent: HTMLElement): void {
    const group = parent.createDiv({
      cls: "vam-book-start-models",
      attr: { role: "group", "aria-labelledby": "vam-book-start-models-label" }
    });
    group.createEl("strong", { text: t("ui.book_start_models"), attr: { id: "vam-book-start-models-label" } });
    const { options, label } = this.input.modelChoice;
    let same: HTMLElement | null = null;
    const refreshSame = (): void =>
      same?.setText(this.models.proof === this.models.write ? t("ui.book_start_models_same") : "");
    for (const { step, label: name, tip: tipKey } of MODEL_STEPS) {
      const id = `vam-book-start-model-${step}`;
      const head = group.createDiv({ cls: "vam-book-start-model-label" });
      head.createEl("label", { text: t(name), attr: { for: id } });
      const tip = t(tipKey);
      const info = head.createSpan({
        cls: "vam-book-start-info",
        text: "ⓘ",
        attr: { tabindex: "0", role: "img", "aria-label": tip }
      });
      setTooltip(info, tip);
      info.addEventListener("focus", () => displayTooltip(info, tip, { classes: ["vam-book-start-tip"] }));
      // Obsidian takes a tooltip away when the mouse leaves, not when the keyboard does: it would stay over the next lists.
      info.addEventListener("blur", () => {
        for (const shown of Array.from(info.ownerDocument.querySelectorAll(".vam-book-start-tip"))) shown.remove();
      });
      const select = group.createEl("select", { cls: "dropdown", attr: { id } });
      select.add(new Option(this.models[step], this.models[step]));
      select.value = this.models[step];
      syncModelSelect(select, options(), label, t("ui.current_model_is_unavailable"));
      select.addEventListener("change", () => {
        if (!select.value) return;
        this.models[step] = select.value;
        refreshSame();
        this.refreshEstimate();
        // The line is the last thing in the scrolling part: it would come up under the fixed action bar.
        if (same?.textContent) same.scrollIntoView?.({ block: "nearest" });
      });
    }
    same = group.createEl("small", { cls: "vam-book-start-models-same", attr: { role: "status" } });
    refreshSame();
  }
  private renderTokenLimit(parent: HTMLElement): void {
    const group = parent.createDiv({ cls: "vam-book-start-call-limit" });
    group.createEl("strong", { text: t("ui.book_token_limit") });
    const row = group.createDiv({ cls: "vam-book-start-call-limit-row" });
    const input = row.createEl("input", {
      attr: {
        type: "number",
        step: "100",
        min: String(BOOK_TOKEN_LIMIT_MIN / TOKENS_PER_WAN),
        max: String(BOOK_TOKEN_LIMIT_MAX / TOKENS_PER_WAN),
        "aria-label": t("ui.book_token_limit")
      }
    });
    input.value = this.input.tokenLimit === undefined ? "" : String(Math.round(this.input.tokenLimit / TOKENS_PER_WAN));
    row.createSpan({ text: t("ui.book_token_limit_unit") });
    this.limitHint = group.createEl("small", { cls: "vam-book-start-call-limit-hint" });
    input.addEventListener("input", () => this.refreshEstimate());
    this.limitInput = input;
  }
  /** The field's number (10-thousands) as tokens held to 1 million..500 million; undefined when empty or not a number (automatic). */
  private currentTokenLimit(): number | undefined {
    const text = this.limitInput?.value.trim() ?? "";
    if (!text) return undefined;
    const value = Number(text);
    return Number.isFinite(value) ? clampBookTokenLimit(value * TOKENS_PER_WAN) : undefined;
  }
  /** The language and the reading time beside Start, as the card holds them now. */
  private refreshValues(): void {
    const language = BOOK_LANGUAGES.find(option => option.id === this.language);
    this.languageValue?.setText(t("ui.book_start_value_language_0", language?.label ?? ""));
    const preset = READING_CHOICES.find(minutes => minutes === this.minutes);
    this.readingValue?.setText(
      t("ui.book_start_value_reading_0", preset ? t(READING_KEY[preset]) : t("ui.book_start_minutes_0", this.minutes))
    );
  }
  /** Time and tokens for the reading time, the kind and the models as they are now. */
  private refreshEstimate(): void {
    this.refreshValues();
    const length = { minutes: this.minutes, unit: this.unit() };
    const estimate = bookStartEstimate(
      this.input.cards,
      this.input.trialCards,
      this.models,
      this.currentTokenLimit(),
      length,
      this.kind
    );
    this.estimateEl?.setText(bookStartEstimateText(estimate));
    // The empty field shows the automatic limit it stands for (the approved mockup: "1,710" beside 萬 token).
    this.limitInput?.setAttr("placeholder", bookTokensNumber(bookAutoTokenLimit(this.input.cards, this.kind)));
    this.limitHint?.setText(t("ui.book_token_limit_hint"));
    this.limitWarn?.setText(estimate.mayExceed ? t("ui.book_token_limit_over") : "");
    this.limitWarn?.toggleClass("is-empty", !estimate.mayExceed);
  }
  onClose(): void {
    this.opened = false;
    if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
    this.focusTimer = null;
    this.contentEl.empty();
    this.input.onClose?.();
  }
  private start(): void {
    if (this.started) return;
    this.started = true;
    const typed: Partial<Record<BookSettingField, string>> = {};
    for (const [field, area] of this.fields?.areas ?? []) typed[field] = area.value;
    // An empty field stays empty: the global plan decides it (the grey suggestion was only a hint).
    const patch = bookSettingsPatch(this.input.settings, typed);
    const limit = this.currentTokenLimit();
    this.close();
    this.input.onStart(patch, this.sourceCheck, limit, this.minutes, this.kind, this.language, this.models);
  }
}
