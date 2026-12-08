import { App, Modal, displayTooltip, setTooltip } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { modalActions } from "../../ui/modals/action-bar";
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
  bookWholeCalls
} from "../../core/book-pipeline/estimate";
import {
  BOOK_KINDS,
  bookKindOf,
  kindTextCeiling,
  bookKindProfile,
  type BookKind
} from "../../core/book-pipeline/book-kind";
import { syncModelSelect } from "../../core/model-discovery";
import { BOOK_POOL } from "./book-pipeline-run";
import { TOKENS_PER_WAN, bookTokensNumber } from "./book-tokens-text";
import {
  EDIT_MESSAGE_CHARS,
  EDIT_REPLY_CHARS,
  type EditSettingsResult,
  type EditSettingsTurn
} from "../../core/steps/book-pipeline/edit-settings";

/**
 * The card shown when "Picture book" is pressed: with the chief editor, a box on top to say in plain words what book is wanted (it
 * fills the settings the owner left empty); what will happen, about how long and how many AI calls; the model of each step (four
 * dropdowns) and the six whole-book settings (a grey italic suggestion shows in an empty field and is used when the field stays
 * empty), folded into a closed "Advanced settings" with the chief editor and always open without. The only decisions are Start and Cancel.
 */

/** How long the start card waits for its grey suggestions before it stays blank. */
export const BOOK_SUGGEST_TIMEOUT_MS = 20_000;

/** How long one turn with the chief editor waits before it is dropped as failed. */
export const BOOK_EDIT_TIMEOUT_MS = 60_000;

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

/** The three ready choices of the reading time (minutes); anything else is "Custom". */
export const READING_CHOICES = [30, 60, 180] as const;
const READING_KEY: Record<(typeof READING_CHOICES)[number], TranslationKey> = {
  30: "ui.book_reading_30",
  60: "ui.book_reading_60",
  180: "ui.book_reading_180"
};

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
  const select = (kind: BookKind): void => {
    for (const [key, { radio, option }] of radios) {
      radio.checked = key === kind;
      option.toggleClass("is-on", radio.checked);
    }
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
  /** `calls` in tokens ({@link bookEstimatedTokens}): the number the card shows. */
  tokens: number;
  /** The run's one token limit: the owner's number, else {@link bookAutoTokenLimit} (the estimate, retries included). */
  limit: number;
  /** True when the limit is the owner's number and is below `tokens` (the run may stop early). */
  mayExceed: boolean;
  /** True when the limit is the owner's number (the card shows it); else the card shows `tokens`, not the 10 million floor. */
  ownerLimit: boolean;
  /** The plan, then the trial cards and the rest {@link BOOK_POOL} at a time, each card with its redo and both searches (no language retry). */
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
  /** The chosen reading time: it no longer changes the count, since every card of the outline stays in the book (owner 2026-12-09). */
  _length?: { minutes: number; unit: ReadingUnit },
  /** The chosen kind of book: its extra calls are in the calls, tokens, limit and time; absent = illustrated (today's numbers). */
  kind?: BookKind
): BookStartEstimate {
  const n = Math.max(0, Math.floor(cards));
  const time = (step: keyof typeof BOOK_STEP_SECONDS): number => {
    const measured = BOOK_STEP_SECONDS[step];
    const model = step === "global" ? models?.plan : models?.[step];
    return measured.seconds * (model ? bookModelSpeed(model) / bookModelSpeed(measured.model) : 1);
  };
  const writes = 1 + MAX_AUTO_FIXES;
  // The AI proofread of a chapter (and of the whole book): one check, then per fix round one fix (the author) and one more check.
  // Not measured: each check is timed like one author's check and each fix like one write (an assumption).
  const aiProof = time("proof") + MAX_AI_FIX_ROUNDS * (time("write") + time("proof"));
  const perCard =
    time("plan") +
    writes * (time("write") + time("proof")) +
    BOOK_IMAGE_SEARCHES * time("images") +
    LOOKS_PER_CHAPTER * time("images") +
    aiProof +
    // The kind's extra calls per card, timed like the step they resemble (an assumption, not measured): the atlas's contact sheet and cover search look at pictures, the figures' compose call and its re-ask write.
    bookKindProfile(bookKindOf(kind)).extraCalls * time(bookKindOf(kind) === "atlas" ? "images" : "write");
  // The trial cards run first, the rest follow, BOOK_POOL at a time (nothing waits for the owner any more).
  const trial = Math.min(n, Math.max(0, Math.floor(trialCards)));
  const rounds = Math.ceil(trial / BOOK_POOL) + Math.ceil((n - trial) / BOOK_POOL);
  return {
    cards: n,
    // The whole-book plan and proofread, and every chapter's calls: an upper bound.
    calls: bookEstimatedCalls(n, kind),
    tokens: bookEstimatedTokens(n, kind),
    limit: tokenLimit ?? bookAutoTokenLimit(n, kind),
    mayExceed: tokenLimit !== undefined && tokenLimit < bookEstimatedTokens(n, kind),
    ownerLimit: tokenLimit !== undefined,
    seconds: time("global") + (n >= PLAN_EDIT_MIN_CARDS ? time("plan") : 0) + rounds * perCard + (n >= 2 ? aiProof : 0)
  };
}
/** The one cost line: cards, about how long and the one token number (the limit, retries included; no call count, no breakdown). */
export function bookStartEstimateText(estimate: BookStartEstimate): string {
  const minutes = Math.round(estimate.seconds / 60);
  const time = minutes < 1 ? t("ui.book_start_under_minute") : t("ui.book_start_minutes_0", minutes);
  return t(
    "ui.book_start_estimate_0_1_2",
    estimate.cards,
    time,
    bookTokensNumber(estimate.ownerLimit ? estimate.limit : estimate.tokens)
  );
}

/**
 * What to write to the root topic: a field whose text differs from the current value is written; a field cleared by the owner is
 * removed (null); a field that is empty now and was empty before and has a suggestion takes the suggestion. A field left alone is
 * not in the patch, so nothing the owner did not touch is rewritten, and typed text is never replaced by a suggestion.
 */
export function bookSettingsPatch(
  current: BookSettings,
  typed: Partial<Record<BookSettingField, string>>,
  suggestions: BookSettings = {}
): BookSettingsPatch {
  const patch: BookSettingsPatch = {};
  const squash = (value: string): string => value.replace(/\s+/g, " ").trim();
  for (const field of BOOK_SETTING_FIELDS) {
    const raw = typed[field];
    if (raw === undefined) continue;
    if (!squash(raw) && !current[field] && suggestions[field]) {
      const suggested = cleanBookSettingsInput({ [field]: suggestions[field] })[field];
      if (suggested) patch[field] = suggested;
      continue;
    }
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
/** The settings key of each step's model (the settings page uses the same keys). */
export type BookModelKey = "bookPlanModel" | "bookWriteModel" | "bookImageModel" | "bookProofModel";
const MODEL_ROWS: { key: BookModelKey; step: keyof BookStartModels; label: TranslationKey; tip: TranslationKey }[] = [
  { key: "bookPlanModel", step: "plan", label: "ui.book_step_plan", tip: "ui.book_start_tip_plan" },
  { key: "bookWriteModel", step: "write", label: "ui.book_step_write", tip: "ui.book_start_tip_write" },
  { key: "bookImageModel", step: "images", label: "ui.book_progress_step_images", tip: "ui.book_start_tip_images" },
  { key: "bookProofModel", step: "proof", label: "ui.book_step_ai_proof", tip: "ui.book_start_tip_proof" }
];
export interface BookModelChoiceInput {
  /** The model id each step uses now. */
  models: BookStartModels;
  /** The same list and labels as the AI model dropdown. */
  options: () => string[];
  label: (model: string) => string;
  /** The owner picked a model for a step: save it (the settings page keeps the same values). */
  onChange: (key: BookModelKey, model: string) => void;
}

export interface BookStartInput {
  cards: number;
  /** How many of the cards the trial covers (`bookStructure().trialOf()`). */
  trialCards: number;
  /** The preface + chapters + sections (`bookStructure()`); no longer shown: the cost line names the card count only. */
  structure?: { chapters: number; sections: number };
  /** The model ids the four steps use (from the settings). */
  models: BookStartModels;
  /** Lists and labels for the four dropdowns, and where a pick is saved. */
  modelChoice: Omit<BookModelChoiceInput, "models">;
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
  /** The unit of the book's language (字 or words); absent = 字. */
  unit?: ReadingUnit;
  /** Reader and reading time already answered (the chat's question before the outline): they win over the saved ones. */
  prefill?: { reader?: string; minutes?: number };
  /** Titles of chapters that were in the book and are no longer on the map: a field that names one gets a warning line (never blocks). */
  deletedChapterTitles?: readonly string[];
  /** Titles of the chapters still on the map (a mention of one is not a mention of a deleted chapter inside it). */
  chapterTitles?: readonly string[];
  /**
   * One turn with the chief editor (the request box on top of the card; no box, and no folded settings, without it). `settings` is what the fields show (typed text, else the grey
   * suggestion). The call is dropped by `signal` when the card closes, Start is pressed or {@link BOOK_EDIT_TIMEOUT_MS} passes.
   */
  editSettings?: (
    request: {
      message: string;
      settings: BookSettings;
      sourceCheck: BookSourceCheck;
      /** The limit the card holds now, in tokens; absent = automatic. */
      tokenLimit?: number;
      /** The reading time the card holds now, in minutes. */
      readingMinutes: number;
      /** The kind the card holds now (read-only context for the editor). */
      kind: BookKind;
      turns: EditSettingsTurn[];
      model: string;
    },
    signal: AbortSignal
  ) => Promise<EditSettingsResult>;
  /** Called once, after the card closed, with what the owner changed and the suggestions to take (possibly nothing), and the four models picked in the card (saved only now, never by a Cancel). */
  /** `minutes`: the reading time chosen in the card (10-600); the caller saves it on the root before the run starts. */
  /** `tokenLimit`: the tokens the owner left in the field (typed in 10-thousands, held to 1 million..500 million), undefined when it is empty (automatic). */
  onStart: (
    patch: BookSettingsPatch,
    models: BookStartModels,
    sourceCheck: BookSourceCheck,
    tokenLimit: number | undefined,
    minutes: number,
    /** The kind chosen in the card; the caller saves it on the root (illustrated removes the key) before the run starts. */
    kind: BookKind
  ) => void;
  /** Called when the card closes for any reason: a suggestion still being made is dropped. */
  onClose?: () => void;
}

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
    private kind?: BookKind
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
      list.createEl("dd", { text: t(KIND_KEY[bookKindOf(this.kind)].name) });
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
  /** Each field's label (the start card hangs its "chief editor changed this" mark on it). */
  labels: Map<BookSettingField, HTMLElement>;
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
  const labels = new Map<BookSettingField, HTMLElement>();
  for (const field of BOOK_SETTING_FIELDS) {
    const parent = parentOf?.(field) ?? parentAll;
    const label = t(FIELD_LABEL[field]);
    const id = `vam-book-start-${field}`;
    labels.set(field, parent.createEl("label", { text: label, attr: { for: id } }));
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
    labels,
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

/** The four model dropdowns (plan, author, pictures, proofread). Shared with the trial-confirmation screen. */
export function renderBookModelChoice(parent: HTMLElement, input: BookModelChoiceInput): void {
  let warning: HTMLElement | null = null;
  // The AI proofread works best with a model other than the author's: a reminder (never a block) while they are the same.
  const refreshWarning = (): void => {
    warning?.setText(input.models.proof === input.models.write ? t("ui.book_start_proof_same_as_author") : "");
  };
  for (const row of MODEL_ROWS) {
    const id = `vam-book-start-model-${row.step}`;
    const name = t(row.label);
    // The label and an ⓘ that says what the step does (hover, or keyboard focus).
    const head = parent.createDiv({ cls: "vam-book-start-model-label" });
    head.createEl("label", { text: name, attr: { for: id } });
    const tip = t(row.tip);
    const info = head.createSpan({
      cls: "vam-book-start-info",
      text: "ⓘ",
      attr: { tabindex: "0", role: "img", "aria-label": tip }
    });
    setTooltip(info, tip);
    info.addEventListener("focus", () => displayTooltip(info, tip));
    const select = parent.createEl("select", {
      cls: "dropdown vam-book-start-model",
      attr: { id, "aria-label": name }
    });
    const selected = input.models[row.step];
    select.add(new Option(selected, selected));
    select.value = selected;
    syncModelSelect(select, input.options(), input.label, t("ui.current_model_is_unavailable"));
    select.addEventListener("change", () => {
      if (!select.value) return;
      input.models[row.step] = select.value;
      refreshWarning();
      input.onChange(row.key, select.value);
    });
    if (row.step === "proof") {
      warning = parent.createSpan({ cls: "vam-book-start-model-warning" });
      warning.setAttr("role", "status");
    }
  }
  refreshWarning();
}

export class BookStartModal extends Modal {
  private started = false;
  private opened = false;
  private focusTimer: number | null = null;
  private fields: BookSettingsFields | null = null;
  private suggested: BookSettings = {};
  private suggestingEl: HTMLElement | null = null;
  private settingsEl: HTMLElement | null = null;
  private estimateEl: HTMLElement | null = null;
  /** The chat with the chief editor (only with `editSettings`): the turn in flight, the finished turns, and what each field was set to by the editor. */
  private pending: AbortController | null = null;
  private pendingTimer: number | null = null;
  private turns: EditSettingsTurn[] = [];
  private marks = new Map<BookSettingField, { written: string; chip: HTMLElement | null }>();
  private chatLog: HTMLElement | null = null;
  private chatInput: HTMLInputElement | null = null;
  private chatSend: HTMLButtonElement | null = null;
  private chatBusy: HTMLElement | null = null;
  /** The source check the card shows now, its radios, and the "chief editor changed this" chip (shown while the value is what the editor set). */
  private sourceCheck: BookSourceCheck = "summary";
  private sourceRadios = new Map<BookSourceCheck, HTMLInputElement>();
  private sourceLabel: HTMLElement | null = null;
  private sourceWritten: BookSourceCheck | null = null;
  private sourceChip: HTMLElement | null = null;
  /** The token-limit field (empty = automatic), its label and the editor's chip (shown while the field holds what the editor set). */
  private limitInput: HTMLInputElement | null = null;
  private limitLabel: HTMLElement | null = null;
  private limitHint: HTMLElement | null = null;
  private limitWarn: HTMLElement | null = null;
  private limitWritten: string | null = null;
  private limitChip: HTMLElement | null = null;
  /** The kind of book the card holds now (illustrated unless the root saved another or the owner picked one). */
  private kind: BookKind = "illustrated";
  /** The reading time (always 10-600), its radios, the custom field, the lines under it and the editor's chip. */
  private minutes = DEFAULT_READING_MINUTES;
  private reading: ReadingChoice | null = null;
  private readingLabel: HTMLElement | null = null;
  private fitEl: HTMLElement | null = null;
  private smallerEl: HTMLElement | null = null;
  private readingWritten: number | null = null;
  private readingChip: HTMLElement | null = null;
  constructor(
    app: App,
    private input: BookStartInput
  ) {
    super(app);
  }
  /** True from open to close (the screen opens one card at a time). Not named isOpen: Obsidian's Modal writes that property itself. */
  get isShown(): boolean {
    return this.opened;
  }
  /** The suggestion arrived (or did not): the fields show it in grey; a card already started or closed ignores it. */
  setSuggestions(suggestions: BookSettings | null): void {
    if (!this.opened || this.started) return;
    this.settingsEl?.removeClass("is-loading");
    this.suggestingEl?.remove();
    this.suggestingEl = null;
    this.refreshSend();
    if (!suggestions) return;
    for (const field of BOOK_SETTING_FIELDS) {
      const text = suggestions[field];
      // Only a field that really shows the suggestion as its placeholder: a prefilled field or one typed in before the answer is not recorded.
      const typedNow = this.fields?.areas.get(field)?.value.trim();
      if (text && !this.input.settings[field]?.trim() && !typedNow) this.suggested[field] = text;
    }
    this.fields?.suggest(this.suggested);
    this.refreshSend();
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
    // The kind of book comes first, then reader and reading time (they decide the book), then the owner's own words.
    const top = contentEl.createDiv({ cls: "vam-book-start-top" });
    renderKindChoice(top, this.kind, kind => {
      this.kind = kind;
      this.refreshReading();
    });
    const readerBox = top.createDiv({ cls: "vam-book-start-reader" });
    this.renderReading(top);
    // With the chief editor: the owner's own words come first and the models and six settings fold into "Advanced settings" (closed);
    // without it the card stays as it was (everything open).
    const ask = this.input.editSettings ? contentEl.createDiv({ cls: "vam-book-start-ask" }) : null;
    if (ask) this.renderChat(ask);
    contentEl.createEl("p", {
      cls: "vam-modal-intro",
      text: t(ask ? "ui.book_start_intro_ask" : "ui.book_start_intro")
    });
    this.estimateEl = contentEl.createEl("p", { cls: "vam-book-start-estimate" });
    this.estimateEl.setAttr("role", "status");
    this.limitWarn = contentEl.createEl("p", { cls: "vam-book-start-limit-over is-empty" });
    const advanced = ask ? contentEl.createEl("details", { cls: "vam-book-start-advanced" }) : null;
    advanced?.createEl("summary", { text: t("ui.book_start_advanced") });
    const body = advanced ?? contentEl;
    const choice = body.createDiv({ cls: "vam-book-start-model-choice" });
    renderBookModelChoice(choice, {
      ...this.input.modelChoice,
      models: this.input.models,
      // A pick only changes this card's copy; it is saved when Start is pressed.
      onChange: () => this.refreshEstimate()
    });
    this.sourceCheck = this.input.sourceCheck === "open" ? "open" : "summary";
    this.renderSourceCheck(body);
    this.renderTokenLimit(body);
    const settings = body.createDiv({ cls: "vam-book-start-settings" });
    settings.setAttr("role", "group");
    settings.setAttr("aria-label", t("ui.book_start_settings"));
    settings.createEl("strong", { text: t("ui.book_start_settings") });
    // While the suggestions are being made: a spinner beside the line and a shimmer in each empty field (CSS, .is-loading). With the
    // chief editor the line sits under the request box, where it says why Send waits.
    this.suggestingEl = (ask ?? settings).createEl("p", { cls: "vam-book-start-suggesting" });
    this.suggestingEl.createSpan({ cls: "vam-book-start-spinner", attr: { "aria-hidden": "true" } });
    this.suggestingEl.createSpan({ text: t(ask ? "ui.book_start_suggesting_ask" : "ui.book_start_suggesting") });
    this.suggestingEl.setAttr("role", "status");
    settings.addClass("is-loading");
    this.settingsEl = settings;
    const prefillReader = this.input.prefill?.reader?.trim();
    this.fields = renderBookSettingsFields(
      settings,
      prefillReader ? { ...this.input.settings, reader: prefillReader } : this.input.settings,
      this.input.deletedChapterTitles,
      this.input.chapterTitles,
      field => (field === "reader" ? readerBox : settings)
    );
    for (const [field, area] of this.fields.areas) area.addEventListener("input", () => this.refreshMark(field));
    this.fields.areas.get("length")?.addEventListener("input", () => this.refreshReading());
    this.refreshEstimate();
    const actions = modalActions(this);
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
  /** The reading time: the shared choice (30 min, 1 hour, 3 hours, custom), then what it holds of the map and the "smaller wins" line. */
  private renderReading(parent: HTMLElement): void {
    const choice = renderReadingChoice(parent, this.minutes, minutes => {
      this.minutes = minutes;
      this.refreshReading();
    });
    this.reading = choice;
    this.readingLabel = choice.label;
    this.fitEl = choice.group.createEl("p", { cls: "vam-book-start-fit", attr: { role: "status" } });
    this.smallerEl = choice.group.createEl("p", {
      cls: "vam-book-start-hint vam-book-start-length-smaller is-empty"
    });
    this.setMinutes(this.minutes);
  }
  /** Select a reading time: a ready choice's radio, else Custom with the number in its field. `custom` forces Custom (the radio was pressed). */
  private setMinutes(value: number, custom = false): void {
    this.minutes = clampReadingMinutes(value);
    this.reading?.select(this.minutes, custom);
    this.refreshReading();
  }
  /** The reading time changed (or the per-chapter ceiling did): what it holds, the "smaller wins" line, the editor's chip, the estimate. */
  private refreshReading(): void {
    const unit = this.input.unit ?? "字";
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
    const ceiling = lengthRange(this.fields?.areas.get("length")?.value.trim() || this.suggested.length || "");
    this.smallerEl?.setText(ceiling ? t("ui.book_start_length_smaller") : "");
    this.smallerEl?.toggleClass("is-empty", !ceiling);
    const on = this.readingWritten !== null && this.readingWritten === this.minutes;
    if (on && !this.readingChip && this.readingLabel)
      this.readingChip = this.readingLabel.createSpan({ cls: "vam-book-start-edited", text: t("ui.book_chat_edited") });
    if (!on && this.readingChip) {
      this.readingChip.remove();
      this.readingChip = null;
    }
    this.refreshEstimate();
  }
  private renderSourceCheck(parent: HTMLElement): void {
    const group = parent.createDiv({ cls: "vam-book-start-source-check", attr: { role: "radiogroup" } });
    const label = group.createEl("strong", {
      text: t("ui.book_source_check"),
      attr: { id: "vam-book-source-check-label" }
    });
    group.setAttr("aria-labelledby", "vam-book-source-check-label");
    this.sourceLabel = label;
    for (const mode of ["summary", "open"] as const) {
      const row = group.createEl("label", { cls: "vam-book-start-source-option" });
      const radio = row.createEl("input", { attr: { type: "radio", name: "vam-book-source-check", value: mode } });
      radio.checked = this.sourceCheck === mode;
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        this.sourceCheck = mode;
        this.refreshSourceMark();
      });
      const text = row.createSpan();
      text.createSpan({ text: t(mode === "open" ? "ui.book_source_check_open" : "ui.book_source_check_summary") });
      text.createEl("small", {
        cls: "vam-book-start-source-hint",
        text: t(mode === "open" ? "ui.book_source_check_open_hint" : "ui.book_source_check_summary_hint")
      });
      this.sourceRadios.set(mode, radio);
    }
  }
  private renderTokenLimit(parent: HTMLElement): void {
    const group = parent.createDiv({ cls: "vam-book-start-call-limit" });
    this.limitLabel = group.createEl("strong", { text: t("ui.book_token_limit") });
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
    input.addEventListener("input", () => {
      this.refreshLimitMark();
      this.refreshEstimate();
    });
    this.limitInput = input;
  }
  /** The field's number (10-thousands) as tokens held to 1 million..500 million; undefined when empty or not a number (automatic). */
  private currentTokenLimit(): number | undefined {
    const text = this.limitInput?.value.trim() ?? "";
    if (!text) return undefined;
    const value = Number(text);
    return Number.isFinite(value) ? clampBookTokenLimit(value * TOKENS_PER_WAN) : undefined;
  }
  private setTokenLimitText(text: string): void {
    if (this.limitInput) this.limitInput.value = text;
    this.refreshLimitMark();
    this.refreshEstimate();
  }
  private refreshLimitMark(): void {
    const on = this.limitWritten !== null && this.limitWritten === this.limitInput?.value;
    if (on && !this.limitChip && this.limitLabel)
      this.limitChip = this.limitLabel.createSpan({ cls: "vam-book-start-edited", text: t("ui.book_chat_edited") });
    if (!on && this.limitChip) {
      this.limitChip.remove();
      this.limitChip = null;
    }
  }
  private setSourceCheck(mode: BookSourceCheck): void {
    this.sourceCheck = mode;
    for (const [value, radio] of this.sourceRadios) radio.checked = value === mode;
    this.refreshSourceMark();
  }
  private refreshSourceMark(): void {
    const on = this.sourceWritten !== null && this.sourceWritten === this.sourceCheck;
    if (on && !this.sourceChip && this.sourceLabel)
      this.sourceChip = this.sourceLabel.createSpan({ cls: "vam-book-start-edited", text: t("ui.book_chat_edited") });
    if (!on && this.sourceChip) {
      this.sourceChip.remove();
      this.sourceChip = null;
    }
  }
  /** What the fields show now: typed text, else the grey suggestion, else nothing. This is what the chief editor is told. */
  private visibleSettings(): BookSettings {
    const out: BookSettings = {};
    for (const [field, area] of this.fields?.areas ?? []) {
      const value = area.value.trim() || this.suggested[field] || "";
      if (value) out[field] = value;
    }
    return out;
  }
  /** The "chief editor changed this" mark follows the field: it stays while the text is still what the editor wrote and goes with a hand edit or an undo. */
  private refreshMark(field: BookSettingField): void {
    const mark = this.marks.get(field);
    const label = this.fields?.labels.get(field);
    if (!mark || !label) return;
    const on = !!mark.written && this.fields?.areas.get(field)?.value === mark.written;
    if (on && !mark.chip)
      mark.chip = label.createSpan({ cls: "vam-book-start-edited", text: t("ui.book_chat_edited") });
    if (!on && mark.chip) {
      mark.chip.remove();
      mark.chip = null;
    }
  }
  private renderChat(parent: HTMLElement): void {
    parent.createEl("label", { text: t("ui.book_chat_label"), attr: { for: "vam-book-chat-input" } });
    const log = parent.createDiv({ cls: "vam-book-chat-log", attr: { role: "log", "aria-live": "polite" } });
    this.chatLog = log;
    this.chatBusy = parent.createEl("p", { cls: "vam-book-chat-busy is-empty", attr: { role: "status" } });
    const row = parent.createDiv({ cls: "vam-book-chat-row" });
    const box = row.createEl("input", {
      cls: "vam-book-chat-input",
      attr: {
        id: "vam-book-chat-input",
        type: "text",
        maxlength: String(EDIT_MESSAGE_CHARS),
        placeholder: t("ui.book_chat_placeholder")
      }
    });
    const send = row.createEl("button", { cls: "mod-cta vam-book-chat-send", text: t("ui.book_chat_send") });
    this.chatInput = box;
    this.chatSend = send;
    box.addEventListener("input", () => this.refreshSend());
    box.addEventListener("keydown", event => {
      // Enter sends; a key that confirms an IME composition is not a send.
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      this.sendChat();
    });
    send.addEventListener("click", () => this.sendChat());
    this.refreshSend();
  }
  /** One sentence at a time: the send button waits while a turn is in flight or the grey suggestions are still loading. */
  private refreshSend(): void {
    if (!this.chatSend || !this.chatInput) return;
    this.chatSend.disabled = !!this.pending || !!this.suggestingEl || !this.chatInput.value.trim();
  }
  private sendChat(): void {
    const edit = this.input.editSettings;
    const box = this.chatInput;
    if (!edit || !box || this.pending || this.suggestingEl || this.started || !this.opened) return;
    const message = box.value.trim().slice(0, EDIT_MESSAGE_CHARS);
    if (!message) return;
    box.value = "";
    this.chatLog?.createDiv({ cls: "vam-book-chat-me", text: message });
    const run = new AbortController();
    this.pending = run;
    this.chatBusy?.setText(t("ui.book_chat_thinking"));
    this.chatBusy?.removeClass("is-empty");
    this.refreshSend();
    this.pendingTimer = window.setTimeout(() => run.abort(), BOOK_EDIT_TIMEOUT_MS);
    const asked = {
      message,
      settings: this.visibleSettings(),
      sourceCheck: this.sourceCheck,
      readingMinutes: this.minutes,
      kind: this.kind,
      ...(this.currentTokenLimit() !== undefined ? { tokenLimit: this.currentTokenLimit() } : {}),
      turns: this.turns.slice(),
      model: this.input.models.plan
    };
    let call: Promise<EditSettingsResult>;
    try {
      call = edit(asked, run.signal);
    } catch (error) {
      call = Promise.reject(error instanceof Error ? error : new Error("edit failed"));
    }
    const aborted = new Promise<never>((_, reject) =>
      run.signal.addEventListener("abort", () => reject(new Error("edit dropped")), { once: true })
    );
    Promise.race([call, aborted]).then(
      result => {
        // A card that closed, started or moved to another turn ignores a late answer.
        if (this.pending !== run) return;
        this.finishTurn();
        this.applyEdit(message, result);
      },
      () => {
        if (this.pending !== run) return;
        this.finishTurn();
        this.chatLog?.createDiv({ cls: "vam-book-chat-failed", text: t("ui.book_chat_failed") });
      }
    );
    call.catch(() => undefined);
  }
  private finishTurn(): void {
    if (this.pendingTimer !== null) window.clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    this.pending = null;
    this.chatBusy?.setText("");
    this.chatBusy?.addClass("is-empty");
    this.refreshSend();
  }
  /** Stop any turn in flight: its answer, early or late, is dropped. */
  private dropPending(): void {
    const run = this.pending;
    this.pending = null;
    if (this.pendingTimer !== null) window.clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    run?.abort();
  }
  private applyEdit(message: string, result: EditSettingsResult): void {
    // `beforeWritten`: what the editor had written in the field before this turn (undo hands the field back to that turn).
    const undo: { field: BookSettingField; before: string; beforeWritten: string; written: string }[] = [];
    const kept: string[] = [];
    for (const field of BOOK_SETTING_FIELDS) {
      const text = result.changes[field];
      const area = this.fields?.areas.get(field);
      if (!text || !area) continue;
      // Only a field the owner has not filled: an empty one (grey suggestion or none) or one still holding what the editor wrote.
      // Typed or prefilled text is the owner's and stays; the reply says which were kept.
      if (area.value.trim() && area.value !== this.marks.get(field)?.written) {
        kept.push(t(FIELD_LABEL[field]));
        continue;
      }
      undo.push({ field, before: area.value, beforeWritten: this.marks.get(field)?.written ?? "", written: text });
      area.value = text;
      area.removeClass("vam-book-start-suggested");
      this.marks.set(field, { written: text, chip: this.marks.get(field)?.chip ?? null });
      this.refreshMark(field);
    }
    // The source check is a radio, not typed text: the editor's value is applied at once and one undo hands it back.
    const sourceUndo =
      result.sourceCheck && result.sourceCheck !== this.sourceCheck
        ? { before: this.sourceCheck, beforeWritten: this.sourceWritten, written: result.sourceCheck }
        : null;
    if (sourceUndo) {
      this.sourceWritten = sourceUndo.written;
      this.setSourceCheck(sourceUndo.written);
    }
    // The token limit is a number field like the radio: applied at once, one undo hands the old text back. The field counts 10-thousands.
    const limitNow = this.currentTokenLimit();
    const wan = (tokens: number): string => String(Math.round(tokens / TOKENS_PER_WAN));
    const limitText =
      result.tokenLimit === undefined ? undefined : result.tokenLimit === "auto" ? "" : wan(result.tokenLimit);
    const limitUndo =
      limitText !== undefined && limitText !== (limitNow === undefined ? "" : wan(limitNow))
        ? { before: this.limitInput?.value ?? "", beforeWritten: this.limitWritten, written: limitText }
        : null;
    if (limitUndo) {
      this.limitWritten = limitUndo.written;
      this.setTokenLimitText(limitUndo.written);
    }
    // The reading time is applied at once like the radio; one undo hands the old time back.
    const readingUndo =
      result.readingMinutes !== undefined && result.readingMinutes !== this.minutes
        ? { before: this.minutes, beforeWritten: this.readingWritten, written: result.readingMinutes }
        : null;
    if (readingUndo) {
      this.readingWritten = readingUndo.written;
      this.setMinutes(readingUndo.written);
    }
    const bubble = this.chatLog?.createDiv({ cls: "vam-book-chat-ed" });
    bubble?.createEl("b", { text: t("ui.book_chat_editor") });
    bubble?.createSpan({ cls: "vam-book-chat-reply", text: result.reply });
    if (kept.length)
      bubble?.createEl("p", {
        cls: "vam-book-chat-kept",
        text: t("ui.book_chat_kept_0", kept.join(t("ui.list_separator")))
      });
    if (bubble && (undo.length || sourceUndo || limitUndo || readingUndo)) {
      const button = bubble.createEl("button", { cls: "vam-book-chat-undo", text: t("ui.book_chat_undo") });
      button.addEventListener("click", () => {
        // Only a field still holding what this turn wrote goes back; a field edited by hand since keeps the hand edit.
        for (const item of undo) {
          const area = this.fields?.areas.get(item.field);
          if (!area || area.value !== item.written) continue;
          area.value = item.before;
          const mark = this.marks.get(item.field);
          if (mark) mark.written = item.beforeWritten;
          if (!item.before.trim() && this.suggested[item.field]) area.addClass("vam-book-start-suggested");
          this.refreshMark(item.field);
        }
        if (sourceUndo && this.sourceCheck === sourceUndo.written) {
          this.sourceWritten = sourceUndo.beforeWritten;
          this.setSourceCheck(sourceUndo.before);
        }
        if (readingUndo && this.minutes === readingUndo.written) {
          this.readingWritten = readingUndo.beforeWritten;
          this.setMinutes(readingUndo.before);
        }
        if (limitUndo && this.limitInput?.value === limitUndo.written) {
          this.limitWritten = limitUndo.beforeWritten;
          this.setTokenLimitText(limitUndo.before);
        }
        button.remove();
      });
    }
    // The next turn's history says which fields stayed, so the editor does not believe its change landed (the note is never cut off).
    const note = kept.length ? t("ui.book_chat_kept_turn_0", kept.join(t("ui.list_separator"))) : "";
    const editor = note
      ? `${result.reply.slice(0, Math.max(0, EDIT_REPLY_CHARS - note.length - 1))} ${note}`
      : result.reply;
    this.turns.push({ owner: message, editor });
  }
  /** The estimate follows the models in the dropdowns. */
  private refreshEstimate(): void {
    const length = { minutes: this.minutes, unit: this.input.unit ?? ("字" as const) };
    const estimate = bookStartEstimate(
      this.input.cards,
      this.input.trialCards,
      this.input.models,
      this.currentTokenLimit(),
      length,
      this.kind
    );
    this.estimateEl?.setText(bookStartEstimateText(estimate));
    // The empty field shows the automatic limit it stands for (the approved mockup: "1,710" beside 萬 token).
    this.limitInput?.setAttr(
      "placeholder",
      bookTokensNumber(
        bookAutoTokenLimit(
          this.input.cards,
          this.kind
        )
      )
    );
    this.limitHint?.setText(t("ui.book_token_limit_hint"));
    this.limitWarn?.setText(estimate.mayExceed ? t("ui.book_token_limit_over") : "");
    this.limitWarn?.toggleClass("is-empty", !estimate.mayExceed);
  }
  onClose(): void {
    this.opened = false;
    this.dropPending();
    if (this.focusTimer !== null) window.clearTimeout(this.focusTimer);
    this.focusTimer = null;
    this.contentEl.empty();
    this.input.onClose?.();
  }
  private start(): void {
    if (this.started) return;
    this.started = true;
    this.dropPending();
    const typed: Partial<Record<BookSettingField, string>> = {};
    for (const [field, area] of this.fields?.areas ?? []) typed[field] = area.value;
    const patch = bookSettingsPatch(this.input.settings, typed, this.suggested);
    this.close();
    this.input.onStart(
      patch,
      { ...this.input.models },
      this.sourceCheck,
      this.currentTokenLimit(),
      this.minutes,
      this.kind
    );
  }
}
