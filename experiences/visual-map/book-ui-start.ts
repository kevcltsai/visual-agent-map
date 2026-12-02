import { App, Modal, displayTooltip, setTooltip } from "obsidian";
import { t, type TranslationKey } from "../../i18n";
import { modalActions } from "../../ui/modals/action-bar";
import { syncModelSelect } from "../../core/model-discovery";
import {
  BOOK_SETTING_FIELDS,
  DEFAULT_BUDGET_LIMIT,
  MAX_WRITERS,
  type BookSettingField,
  type BookSettings,
  type BookSettingsPatch,
  type SettingsSuggestion
} from "../../core/book/types";

/**
 * The card shown when "Picture book" is pressed: with the chief editor, a box on top to say in plain words what book is wanted (it
 * fills the settings the owner left empty); what will happen, about how long and how many AI calls; the model of each step (four
 * dropdowns) and the seven whole-book settings (a grey italic suggestion shows in an empty field and is used when the field stays
 * empty), folded into a closed "Advanced settings" with the chief editor and always open without. The only decisions are Start and Cancel.
 */

/** The start card's talk with the chief editor: one earlier exchange, and what one turn gives back (the settings that really change). */
export interface EditSettingsTurn {
  owner: string;
  editor: string;
}
export interface EditSettingsResult {
  reply: string;
  changes: SettingsSuggestion[];
}
/** The calls the start card makes before a book exists (no run, no budget): the grey suggestions and one turn of the request box. Supplied by the host. */
export interface BookSettingsCalls {
  suggest(
    input: { title: string; summary: string; chapters: string[] },
    signal: AbortSignal
  ): Promise<SettingsSuggestion[] | null>;
  edit(
    input: { message: string; settings: BookSettings; turns: EditSettingsTurn[]; model: string },
    signal: AbortSignal
  ): Promise<EditSettingsResult>;
}
const EDIT_MESSAGE_CHARS = 500;
const EDIT_REPLY_CHARS = 300;
/** The longest a whole-book setting typed in the card may be (characters). */
export const BOOK_SETTING_INPUT_MAX = 200;
/** One field as it is saved: a single line of at most {@link BOOK_SETTING_INPUT_MAX} characters, or undefined when nothing is left. */
function cleanSetting(value: string | undefined): string | undefined {
  const line = (value ?? "")
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return line ? line.slice(0, BOOK_SETTING_INPUT_MAX) : undefined;
}
/** The suggestion list a step returns, as the field -> text map the card shows. */
export const suggestionsToSettings = (list: readonly SettingsSuggestion[] | null | undefined): BookSettings | null =>
  list ? Object.fromEntries(list.map(s => [s.field, s.value])) : null;

/** How long the start card waits for its grey suggestions before it stays blank. */
export const BOOK_SUGGEST_TIMEOUT_MS = 20_000;

/** How long one turn with the chief editor waits before it is dropped as failed. */
export const BOOK_EDIT_TIMEOUT_MS = 60_000;

/**
 * One AI call of each step, measured in a live full run (2026-11-20, 15 chapters; the 75th percentile of each step's call time) with the
 * model it was measured on. Another model scales the time by {@link bookModelSpeed}. Research and revise are timed like a write, the editor
 * pass like a plan (assumptions, not measurements).
 */
export const BOOK_STEP_SECONDS: Record<"global" | keyof BookStartModels, { seconds: number; model: string }> = {
  global: { seconds: 20, model: "opus" },
  plan: { seconds: 20, model: "opus" },
  write: { seconds: 63, model: "sonnet" },
  images: { seconds: 55, model: "haiku" },
  proof: { seconds: 19, model: "sonnet" }
};
/** Picture calls of one chapter at most: two searches, each with its caption-language retry. */
export const BOOK_IMAGE_CALLS_PER_CHAPTER = 4;

/**
 * The AI calls of the whole book at most, with no failed step: the plan (1), then per chapter its research, first draft, rewrite, picture
 * calls and proofread, then the one editor pass over the whole book. Failed-step retries are not in it.
 */
export function bookCalls(cards: number): number {
  const n = Math.max(0, Math.floor(cards));
  return 1 + n * (1 + 1 + 1 + BOOK_IMAGE_CALLS_PER_CHAPTER + 1) + 1;
}

export interface BookStartEstimate {
  cards: number;
  /** An upper bound of a run with no failed step ({@link bookCalls}). */
  calls: number;
  /** The run's call budget: it pauses there whatever happens (failed-step retries included). */
  limit: number;
  /** The plan, the research of all chapters, then the drafts, rewrites, pictures and proofreads {@link MAX_WRITERS} at a time, then the editor pass. */
  seconds: number;
}
/** Time relative to a Sonnet-class model (an assumption, not a measurement): Haiku is about twice as fast, Opus slower. Calls do not change with the model. */
export function bookModelSpeed(model: string): number {
  const id = model.toLowerCase();
  return id.includes("haiku") ? 0.5 : id.includes("opus") ? 1.8 : 1;
}
export function bookStartEstimate(cards: number, models?: BookStartModels): BookStartEstimate {
  const n = Math.max(0, Math.floor(cards));
  const time = (step: keyof typeof BOOK_STEP_SECONDS): number => {
    const measured = BOOK_STEP_SECONDS[step];
    const model = step === "global" ? models?.plan : models?.[step];
    return measured.seconds * (model ? bookModelSpeed(model) / bookModelSpeed(measured.model) : 1);
  };
  const perChapter = time("write") * 3 + time("images") * (BOOK_IMAGE_CALLS_PER_CHAPTER / 2) + time("proof");
  return {
    cards: n,
    calls: bookCalls(n),
    limit: DEFAULT_BUDGET_LIMIT,
    seconds: time("global") + Math.ceil(n / MAX_WRITERS) * perChapter + time("plan")
  };
}
/** The one cost line: cards, about how long, about how many AI calls (the breakdown, the retry note and the pause limit are not shown). */
export function bookStartEstimateText(estimate: BookStartEstimate): string {
  const minutes = Math.round(estimate.seconds / 60);
  const time = minutes < 1 ? t("ui.book_start_under_minute") : t("ui.book_start_minutes_0", minutes);
  return t("ui.book_start_estimate_0_1_2", estimate.cards, time, estimate.calls);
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
      const suggested = cleanSetting(suggestions[field]);
      if (suggested) patch[field] = suggested;
      continue;
    }
    if (squash(raw) === (current[field] ?? "")) continue;
    patch[field] = cleanSetting(raw) ?? null;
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
  /** The model ids the four steps use (from the settings). */
  models: BookStartModels;
  /** Lists and labels for the four dropdowns, and where a pick is saved. */
  modelChoice: Omit<BookModelChoiceInput, "models">;
  /** The root topic's current whole-book settings, shown in the fields. */
  settings: BookSettings;
  /** Titles of chapters that were in the book and are no longer on the map: a field that names one gets a warning line (never blocks). */
  deletedChapterTitles?: readonly string[];
  /** Titles of the chapters still on the map (a mention of one is not a mention of a deleted chapter inside it). */
  chapterTitles?: readonly string[];
  /**
   * One turn with the chief editor (the request box on top of the card; no box, and no folded settings, without it). `settings` is what the fields show (typed text, else the grey
   * suggestion). The call is dropped by `signal` when the card closes, Start is pressed or {@link BOOK_EDIT_TIMEOUT_MS} passes.
   */
  editSettings?: BookSettingsCalls["edit"];
  /** Called once, after the card closed, with what the owner changed and the suggestions to take (possibly nothing), and the four models picked in the card (saved only now, never by a Cancel). */
  onStart: (patch: BookSettingsPatch, models: BookStartModels) => void;
  /** Called when the card closes for any reason: a suggestion still being made is dropped. */
  onClose?: () => void;
  /**
   * Asks the host for the grey suggestions (an AI call): once, when the fields are first shown (Advanced settings opened; at
   * once on a card without the fold), never when the card opens. The answer comes back through {@link BookStartModal.setSuggestions}.
   */
  requestSuggestions?: () => void;
}

const FIELD_LABEL: Record<BookSettingField, TranslationKey> = {
  reader: "ui.book_setting_reader",
  goal: "ui.book_setting_goal",
  angle: "ui.book_setting_angle",
  tone: "ui.book_setting_tone",
  length: "ui.book_setting_length",
  style: "ui.book_setting_style",
  structure: "ui.book_setting_structure"
};

/** A read-only look at a book's seven settings (the bar's "Book settings"): a field with no value shows the empty-field line. */
export class BookSettingsViewModal extends Modal {
  constructor(
    app: App,
    private values: BookSettings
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
    contentEl.createEl("p", { cls: "vam-modal-intro", text: t("ui.book_settings_view_hint") });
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
/** The seven whole-book fields, always open, prefilled with `current`. Shared with the trial-confirmation screen. */
export function renderBookSettingsFields(
  parent: HTMLElement,
  current: BookSettings,
  deletedTitles: readonly string[] = [],
  chapterTitles: readonly string[] = []
): BookSettingsFields {
  const areas = new Map<BookSettingField, HTMLTextAreaElement>();
  const labels = new Map<BookSettingField, HTMLElement>();
  for (const field of BOOK_SETTING_FIELDS) {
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
    // The book's structure is a free text with a list of the usual choices under it (a muted note, not the warning line below).
    if (field === "structure") {
      parent.createEl("p", {
        cls: "vam-book-start-field-note",
        text: t("ui.book_setting_structure_hint"),
        attr: { id: `${id}-note` }
      });
      area.setAttr("aria-describedby", `${id}-note`);
    }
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
      area.setAttr("aria-describedby", field === "structure" ? `${id}-note ${id}-hint` : `${id}-hint`);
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
  private suggestionsAsked = false;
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
    // With the chief editor: the owner's own words come first and the models and seven settings fold into "Advanced settings" (closed);
    // without it the card stays as it was (everything open).
    const ask = this.input.editSettings ? contentEl.createDiv({ cls: "vam-book-start-ask" }) : null;
    if (ask) this.renderChat(ask);
    contentEl.createEl("p", {
      cls: "vam-modal-intro",
      text: t(ask ? "ui.book_start_intro_ask" : "ui.book_start_intro")
    });
    this.estimateEl = contentEl.createEl("p", { cls: "vam-book-start-estimate" });
    this.estimateEl.setAttr("role", "status");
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
    const settings = body.createDiv({ cls: "vam-book-start-settings" });
    settings.setAttr("role", "group");
    settings.setAttr("aria-label", t("ui.book_start_settings"));
    settings.createEl("strong", { text: t("ui.book_start_settings") });
    this.settingsEl = settings;
    // The grey suggestions cost an AI call: asked when the fields are first shown, never on open (B5: every open spent one).
    const askSuggestions = (): void => {
      if (this.suggestionsAsked || !this.input.requestSuggestions || this.started) return;
      this.suggestionsAsked = true;
      // While the suggestions are being made: a spinner beside the line and a shimmer in each empty field (CSS, .is-loading). With the
      // chief editor the line sits under the request box, where it says why Send waits.
      this.suggestingEl = (ask ?? settings).createEl("p", { cls: "vam-book-start-suggesting" });
      this.suggestingEl.createSpan({ cls: "vam-book-start-spinner", attr: { "aria-hidden": "true" } });
      this.suggestingEl.createSpan({ text: t(ask ? "ui.book_start_suggesting_ask" : "ui.book_start_suggesting") });
      this.suggestingEl.setAttr("role", "status");
      settings.addClass("is-loading");
      this.refreshSend();
      this.input.requestSuggestions();
    };
    this.fields = renderBookSettingsFields(
      settings,
      this.input.settings,
      this.input.deletedChapterTitles,
      this.input.chapterTitles
    );
    // After the fields exist: a suggestion that comes back at once still shows in them.
    if (advanced) advanced.addEventListener("toggle", () => advanced.open && askSuggestions());
    else askSuggestions();
    for (const [field, area] of this.fields.areas) area.addEventListener("input", () => this.refreshMark(field));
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
    const changes = suggestionsToSettings(result.changes) ?? {};
    const kept: string[] = [];
    for (const field of BOOK_SETTING_FIELDS) {
      const text = changes[field];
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
    const bubble = this.chatLog?.createDiv({ cls: "vam-book-chat-ed" });
    bubble?.createEl("b", { text: t("ui.book_chat_editor") });
    bubble?.createSpan({ cls: "vam-book-chat-reply", text: result.reply });
    if (kept.length)
      bubble?.createEl("p", {
        cls: "vam-book-chat-kept",
        text: t("ui.book_chat_kept_0", kept.join(t("ui.list_separator")))
      });
    if (bubble && undo.length) {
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
    this.estimateEl?.setText(bookStartEstimateText(bookStartEstimate(this.input.cards, this.input.models)));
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
    this.input.onStart(patch, { ...this.input.models });
  }
}
