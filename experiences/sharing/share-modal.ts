import { Modal, Notice, Setting, type App, type DropdownComponent, type ToggleComponent } from "obsidian";
import type { ReasoningLevel } from "../../ai/types";
import { isFollowInputLanguage, supportedLanguageLabel, t } from "../../i18n";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { detectContentLanguage } from "../../core/content-language";
import { mapContentLanguage } from "../visual-map/map-text-language";
import {
  BuildController,
  type AttachTranslationsOptions,
  formatBytes,
  isStaleBuild,
  pause,
  shareFileName,
  sizeAdvice,
  type BuildTicket
} from "./share-build";
import {
  ShareExporter,
  type ShareLayout,
  type ShareBuildResult,
  type ShareProgress,
  type ShareSource
} from "./share-exporter";
import { sharedAsBook, shareTitleOf } from "./share-book";
import {
  SHARE_DEFAULT_INCLUDE_DETAIL,
  SHARE_SIZE_SUGGEST_NO_IMAGES_BYTES,
  SHARE_SIZE_WARN_BYTES,
  SHARE_TRANSLATION_LANGUAGES,
  SHARE_UNKNOWN_LANGUAGE,
  type ShareLanguage,
  type ShareOriginalLanguage,
  type ShareTranslationLanguage
} from "./share-format";
import type { ForbiddenString } from "./share-leak-scan";
import { publishInstructions } from "./share-publish";
import { figuresOf, type FigureProblem } from "./share-image-check";
import { shareNoteMarkdown } from "./share-embeds";
import { browserSaveEnvironment, placeName, saveShareFile, type SaveEnvironment, type SaveOutcome } from "./share-save";
import { RunClock } from "../visual-map/cards-progress";
import { showRunTime } from "../visual-map/run-line";
import type { ShareTranslationCache } from "./share-translate-plan";
import type { PictureFetch } from "../../core/steps/book-pipeline/image-fit-check";
import type {
  ShareLanguageResult,
  ShareTranslateDom,
  ShareTranslateEstimate,
  ShareTranslateProgress,
  ShareTranslateResult,
  ShareTranslateService,
  ShareTranslateSource
} from "./share-translate-service";

export { startShareFlow, type ShareOpener } from "./share-tree-pick";

/** What the dialog needs from the exporter (a test double stands in for the Obsidian-bound one). */
export interface ShareExporterLike {
  ensureRendered(ticket: BuildTicket, onProgress: (progress: ShareProgress) => void): Promise<void>;
  ensureImages(ticket: BuildTicket, onProgress: (progress: ShareProgress) => void): Promise<void>;
  assemble(
    options: { includeDetail: boolean; includeImages: boolean; layout?: ShareLayout; allowModelNames?: boolean },
    translation?: AttachTranslationsOptions
  ): ShareBuildResult;
  dispose(): void;
  /** Leaves the chosen pictures (topic id -> picture indexes) out of the file; the notes are never changed. */
  /** Licence problems of the pictures inside embedded notes, known after ensureRendered; their indexes continue the card's own. */
  embeddedFigureProblems?(): {
    id: string;
    index: number;
    alt: string;
    host: string;
    problem: FigureProblem;
    note: string;
  }[];
  dropFigures?(choice: ReadonlyMap<string, ReadonlySet<number>>): void;
  /** Translation only: what the service translates, a diagram drawer, and the strings every translated language is scanned for. */
  translationSource?(
    options: { includeDetail: boolean; includeImages: boolean },
    sourceLanguage: ShareOriginalLanguage
  ): ShareTranslateSource;
  renderDiagram?(source: string, signal: AbortSignal): Promise<Element | null>;
  forbiddenStrings?(): ForbiddenString[];
}

/** What the dialog needs from the plugin to offer translated versions (a test double stands in for the AI side). */
export interface ShareTranslationHost {
  service: Pick<ShareTranslateService, "estimate" | "translate">;
  /** Session cache; the plugin owns it, so closing the dialog keeps what was translated. */
  cache: ShareTranslationCache;
  dom: ShareTranslateDom;
  modelLabel(model: string): string;
  /** The model picked in the chat box; translation has no choice of its own. */
  currentModel(): string;
  reasoning(): ReasoningLevel;
  /** Checks the AI is ready and the usage notice was seen, then runs `run`; false when it did not run. */
  confirmAiUsage?(model: string, run: () => Promise<void>): Promise<boolean>;
}

const errorMessage = (error: unknown): string => {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : "";
};

/**
 * The language the shared text is written in. A map with a language of its own says it. The "same as the input" row is
 * not a language, so the map's own words decide, in this order and with no later step overriding an earlier one:
 * 1. the map title, when it has any letter, decides. A script or plain English names the
 *    language; Latin text nothing recognises (German, French...) is unknown, and a note never overrules it;
 * 2. only when it has no letter, the topic titles and summaries: they must all agree on one language, otherwise
 *    (any unrecognised text, or two different languages) it is unknown.
 * Unknown is {@link SHARE_UNKNOWN_LANGUAGE}: it takes none of the six boxes, so all six can be added and the viewer names
 * no wrong source language.
 */
export function originalLanguage(source: ShareSource, uiLanguage: ShareLanguage): ShareOriginalLanguage {
  const language = mapContentLanguage(source.map, uiLanguage);
  if (!isFollowInputLanguage(language)) return language;
  const hasLetter = (text: unknown): text is string => typeof text === "string" && /\p{L}/u.test(text);
  const named = (text: string): ShareOriginalLanguage => {
    const detected = detectContentLanguage(text);
    return detected === undefined || isFollowInputLanguage(detected) ? SHARE_UNKNOWN_LANGUAGE : detected;
  };
  if (hasLetter(source.map.title)) return named(source.map.title);
  const found = new Set<string>();
  for (const note of Array.from(source.notes.values()).slice(0, 30))
    for (const text of [note.title, note.summary]) if (hasLetter(text)) found.add(named(text));
  return found.size === 1 ? ([...found][0] as ShareOriginalLanguage) : SHARE_UNKNOWN_LANGUAGE;
}

type TranslatePhase = "idle" | "translating" | "done";
const UNVERIFIED_LANGUAGES: readonly string[] = ["ja", "ko", "es"];
const AUTO_LANGUAGE = "auto";

export interface ShareModalOptions {
  source: ShareSource;
  vamVersion: string;
  language: ShareLanguage;
  /** Tests inject small thresholds to trigger the size warnings. */
  sizeThresholds?: { warn: number; large: number };
  mermaidTimeoutMs?: number;
  /** Vault-relative folders VAM keeps its own files in; a path under one blocks the file. */
  internalFolders?: readonly string[];
  saveEnvironment?: SaveEnvironment;
  /** Tests inject a clipboard; default is the system clipboard. */
  writeClipboard?: (text: string) => Promise<void>;
  createExporter?: (app: App, source: ShareSource) => ShareExporterLike;
  /** Absent: the dialog offers no translated versions. */
  translation?: ShareTranslationHost;
  /** Illustrated book only: the layout chosen last time (absent: ebook). */
  layout?: ShareLayout;
  /** Called when the reader picks a layout; the plugin remembers it per book. */
  onLayoutChange?: (value: ShareLayout) => void;
  /** A finished book's "Save as HTML": the full ebook file with pictures, only its save button (no layout, translation or publish choice). */
  saveOnly?: boolean;
  /** The picture transport web pictures are downloaded with (absent: they stay links). */
  fetchWebImage?: PictureFetch;
  /** A map with several trees: what the file carries ("title・kind" for a book), and the way back to the first step. */
  treeLabel?: string;
  onChangeTree?: () => void;
}

/** Leftovers named in one line; from the next on they stand in a list that opens. */
const LEFTOVERS_IN_LINE = 5;
type LeftoverWord =
  | "card"
  | "body"
  | "diagram"
  | "text"
  | "bracket"
  | "frame"
  | "relation"
  | "image"
  | "anchor"
  | "anchor_relation"
  | "reference";
/** A text of the map has no name: how it starts says which one it is. */
const shortName = (text: string): string => {
  const letters = Array.from(text.replace(/\s+/g, " ").trim());
  // Cut: inside, only says which text is meant; the text itself stays whole on the map
  return letters.length > 20 ? `${letters.slice(0, 20).join("")}…` : letters.join("");
};

/**
 * Preview and save dialog for sharing a map. It owns one BuildController: opening it and flipping a switch each start a
 * new build; closing it cancels, removes the hidden render container and writes nothing.
 */
export class ShareModal extends Modal {
  private readonly controller = new BuildController();
  private readonly exporter: ShareExporterLike;
  private includeDetail = SHARE_DEFAULT_INCLUDE_DETAIL;
  private includeImages = true;
  private layout: ShareLayout = "ebook";
  private layoutSetting: Setting | null = null;
  private fullToggle!: ToggleComponent;
  private readonly sourceLanguage: ShareOriginalLanguage;
  private picked = new Set<ShareTranslationLanguage>();
  private defaultChoice = AUTO_LANGUAGE;
  private includeIncomplete = new Set<string>();
  private phase: TranslatePhase = "idle";
  private translation: ShareTranslateResult | null = null;
  private translateAbort: AbortController | null = null;
  private translateProgress = "";
  private translateClock: RunClock | null = null;
  private translateNote = "";
  private translateSource: ShareTranslateSource | null = null;
  private estimateMemo: { key: string; value: ShareTranslateEstimate | null } | null = null;
  private readonly languageToggles = new Map<ShareTranslationLanguage, { setting: Setting; toggle: ToggleComponent }>();
  private translateInfoEl: HTMLElement | null = null;
  private openLangEl: HTMLElement | null = null;
  private openLangSetting: Setting | null = null;
  private openLangDropdown: DropdownComponent | null = null;
  private result: ShareBuildResult | null = null;
  private busy = false;
  private saving = false;
  private dropImages = false;
  /** The user saw the places that name an AI model and shares them; asked again whenever the content of the file changes. */
  private allowModelNames = false;
  /** The places that were listed when the user ticked the box. */
  private seenModelNames: ReadonlySet<string> = new Set();
  /** The drop box had keyboard focus when it was toggled: the rebuild empties the warnings, so the new box takes the focus back. */
  private restoreDropFocus = false;
  private closed = false;
  private failed = false;
  private holdsEl: HTMLElement | null = null;
  /** 「更多選項」: everything the user can choose. */
  private moreEl!: HTMLElement;
  private detailsEl!: HTMLElement;
  private warningsEl!: HTMLElement;
  private publishEl!: HTMLElement;
  private publishFallback = false;
  private statusEl!: HTMLElement;
  private fullSetting!: Setting;
  private imagesSetting!: Setting;
  private imagesToggle!: ToggleComponent;
  private saveButton!: HTMLButtonElement;
  private cancelButton!: HTMLButtonElement;
  private progressText = "";
  private savedText = "";
  /** Where the file goes, asked before a translation starts and used once, when the file is ready. */
  private place: string | null = null;
  /** The translation is done, but something in it is the user's to see before the file is written. */
  private waitsForUser = false;
  /** The last save did not work: said beside the button until the next step, because nobody may have been watching. */
  private saveFailed = false;

  constructor(
    app: App,
    private readonly options: ShareModalOptions
  ) {
    super(app);
    this.layout = options.layout === "map" ? "map" : "ebook";
    this.sourceLanguage = options.translation ? originalLanguage(options.source, options.language) : options.language;
    this.exporter =
      options.createExporter?.(app, options.source) ??
      new ShareExporter(app, options.source, {
        vamVersion: options.vamVersion,
        language: options.language,
        mermaidTimeoutMs: options.mermaidTimeoutMs,
        internalFolders: options.internalFolders,
        fetchWebImage: options.fetchWebImage
      });
  }

  onOpen(): void {
    const saveOnly = this.options.saveOnly === true;
    const book = sharedAsBook(this.options.source);
    this.titleEl.setText(t(saveOnly ? "ui.book_bar_save_html" : book ? "share.title_book" : "share.title"));
    // One sentence says what the file holds; every choice is in 「更多選項」 below it.
    if (!saveOnly) this.holdsEl = this.contentEl.createEl("p", { cls: "vam-modal-intro" });
    if (this.options.treeLabel !== undefined) {
      const line = this.contentEl.createDiv({ cls: "vam-share-tree-current" });
      line.createSpan({ text: t("share.tree_current_0", this.options.treeLabel) });
      if (this.options.onChangeTree)
        line.createEl("button", { text: t("share.tree_change") }).addEventListener("click", () => {
          this.close();
          this.options.onChangeTree?.();
        });
    }
    this.detailsEl = this.contentEl.createDiv({ cls: "vam-share-preview", attr: { "aria-live": "polite" } });
    this.warningsEl = this.contentEl.createDiv({ cls: "vam-share-warnings" });
    const more = this.contentEl.createEl("details", { cls: "vam-share-more" });
    more.hidden = saveOnly;
    more.createEl("summary", { text: t("share.more") });
    this.moreEl = more.createDiv();
    this.moreEl.createEl("p", { text: t("share.intro"), cls: "vam-modal-intro" });
    this.fullSetting = new Setting(this.moreEl)
      .setName(t("share.option_full_name"))
      .setDesc(t(this.includeDetail ? "share.option_full_desc_on" : "share.option_full_desc"))
      .addToggle(toggle => {
        this.fullToggle = toggle;
        toggle.setValue(this.includeDetail).onChange(value => {
          this.includeDetail = value;
          this.fullSetting.setDesc(t(value ? "share.option_full_desc_on" : "share.option_full_desc"));
          this.restart();
        });
      });
    this.imagesSetting = new Setting(this.moreEl)
      .setName(t("share.option_images_name"))
      .setDesc(t(this.includeImages ? "share.option_images_desc_on" : "share.option_images_desc"))
      .addToggle(toggle => {
        this.imagesToggle = toggle;
        toggle.setValue(this.includeImages).onChange(value => {
          this.includeImages = value;
          this.imagesSetting.setDesc(t(value ? "share.option_images_desc_on" : "share.option_images_desc"));
          this.restart();
        });
      });
    if (book && !saveOnly) {
      this.layoutSetting = new Setting(this.moreEl)
        .setName(t("share.option_book_open_name"))
        .setDesc(t("share.option_book_open_desc"))
        .addDropdown(dropdown => {
          dropdown
            .addOption("map", t("share.option_book_open_map"))
            .addOption("ebook", t("share.option_book_layout_ebook"))
            .setValue(this.layout)
            .onChange(value => {
              this.layout = value === "map" ? "map" : "ebook";
              this.options.onLayoutChange?.(this.layout);
              this.layoutChanged();
            });
        });
    }
    if (this.options.translation && this.exporter.translationSource && !saveOnly) this.openTranslationSection();
    this.moreEl.createDiv({ text: t("share.email_hint"), cls: "vam-share-note" });
    this.publishEl = this.moreEl.createDiv({ cls: "vam-share-publish" });
    const actions = modalActions(this);
    this.statusEl = actionStatus(actions);
    this.cancelButton = actions.createEl("button", { text: t("ui.cancel") });
    this.cancelButton.addEventListener("click", () => {
      // While AI translates, Cancel stops the translation and keeps the dialog open; the parts done stay cached.
      if (this.phase === "translating") this.translateAbort?.abort();
      else this.close();
    });
    this.saveButton = actions.createEl("button", { text: t("share.save"), cls: "mod-cta" });
    this.saveButton.addEventListener("click", () => void this.primary());
    this.render();
    this.restart();
  }

  onClose(): void {
    this.closed = true;
    // Stops the translation at once; what it finished stays in the plugin's cache.
    this.translateAbort?.abort();
    this.controller.cancel();
    this.exporter.dispose();
    this.result = null;
    this.contentEl.empty();
  }

  private restart(): void {
    if (this.saving || this.closed || this.phase === "translating") return;
    this.savedText = "";
    this.forgetPlace();
    this.publishFallback = false;
    this.applyDrop();
    this.allowModelNames = false;
    // The notes or images in the file changed: translated text no longer fits it (what the cache holds of it still does).
    this.phase = "idle";
    this.translation = null;
    this.translateSource = null;
    this.translateNote = "";
    this.estimateMemo = null;
    void this.build(this.controller.begin());
  }

  // ---- translated versions (D-2026-10-116) ----

  private get translating(): boolean {
    return this.phase === "translating";
  }
  /** The languages to add, in menu order. The original language is never among them. */
  private selected(): ShareTranslationLanguage[] {
    return SHARE_TRANSLATION_LANGUAGES.filter(
      language => this.picked.has(language) && language !== this.sourceLanguage
    );
  }
  private get wantsTranslation(): boolean {
    return !!this.options.translation && this.selected().length > 0;
  }
  private resolvedModel(): string {
    return this.options.translation?.currentModel() ?? "";
  }
  private languageLabel(language: string): string {
    return language === SHARE_UNKNOWN_LANGUAGE ? t("share.viewer_original_text") : supportedLanguageLabel(language);
  }

  private openTranslationSection(): void {
    const host = this.options.translation;
    if (!host) return;
    new Setting(this.moreEl).setName(t("share.translate_section")).setHeading();
    this.moreEl.createEl("p", { text: t("share.translate_intro"), cls: "vam-modal-intro" });
    for (const language of SHARE_TRANSLATION_LANGUAGES) {
      const original = language === this.sourceLanguage;
      const setting = new Setting(this.moreEl).setName(
        original ? t("share.translate_original_0", this.languageLabel(language)) : this.languageLabel(language)
      );
      if (!original && UNVERIFIED_LANGUAGES.includes(language))
        setting.setDesc(t("share.translate_unverified_0", this.languageLabel(language)));
      setting.addToggle(toggle => {
        toggle.setValue(original);
        if (!original)
          toggle.onChange(value => {
            if (value) this.picked.add(language);
            else this.picked.delete(language);
            if (!value && this.defaultChoice === language) {
              this.defaultChoice = AUTO_LANGUAGE;
              new Notice(t("share.translate_open_reset_0", this.languageLabel(language)));
            }
            this.renderOpenLanguage();
            this.selectionChanged();
          });
        this.languageToggles.set(language, { setting, toggle });
      });
    }
    this.openLangEl = this.moreEl.createDiv("vam-share-open-language");
    this.renderOpenLanguage();
    this.translateInfoEl = this.moreEl.createDiv({ cls: "vam-share-translate", attr: { "aria-live": "polite" } });
  }

  /**
   * "Opens in": which language a reader sees first. It is there before anything is translated and follows the ticked
   * languages. With none ticked the file only has the original, so the menu stays visible but disabled.
   */
  private renderOpenLanguage(): void {
    const container = this.openLangEl;
    if (!container) return;
    container.empty();
    const ids = [String(this.sourceLanguage), ...this.selected()];
    this.openLangSetting = new Setting(container)
      .setName(t("share.translate_open_language"))
      .setDesc(t("share.translate_default_desc"))
      .addDropdown(dropdown => {
        this.openLangDropdown = dropdown;
        dropdown.addOption(AUTO_LANGUAGE, t("share.translate_default_auto"));
        for (const id of ids) dropdown.addOption(id, this.languageLabel(id));
        dropdown.setValue(ids.includes(this.defaultChoice) ? this.defaultChoice : AUTO_LANGUAGE);
        dropdown.onChange(value => {
          this.defaultChoice = value;
          if (this.phase === "done") {
            this.savedText = "";
            this.applyTranslation();
            this.render();
          }
        });
      });
    const locked = this.saving || this.translating || !this.selected().length;
    this.openLangSetting.setDisabled(locked);
    this.openLangDropdown!.selectEl.disabled = locked;
  }

  /** Languages changed: a finished translation no longer matches, so the file goes back to the original until it is translated again. */
  private selectionChanged(): void {
    if (this.closed || this.translating) return;
    this.translateNote = "";
    this.forgetPlace();
    this.estimateMemo = null;
    if (this.phase === "done") {
      this.phase = "idle";
      this.translation = null;
      this.refreshOriginal();
    }
    this.render();
  }
  private exportOptions(): {
    includeDetail: boolean;
    includeImages: boolean;
    layout?: ShareLayout;
    allowModelNames?: boolean;
  } {
    return {
      includeDetail: this.includeDetail,
      includeImages: this.includeImages,
      ...(this.allowModelNames ? { allowModelNames: true } : {}),
      ...((this.layoutSetting || (this.options.saveOnly && sharedAsBook(this.options.source))) && this.includeDetail
        ? { layout: this.layout }
        : {})
    };
  }

  /** Only the opening page changed: assemble again from what is cached; the translation and the build stay. */
  private reassemble(): void {
    if (this.busy || this.closed) return;
    this.savedText = "";
    if (this.phase === "done") this.applyTranslation();
    else this.refreshOriginal();
    this.render();
  }

  /** A map shows texts that a book has not, so the book's translation does not hold them: only those are asked for. */
  private layoutChanged(): void {
    const known = this.translateSource?.texts?.length;
    this.translateSource = null;
    this.estimateMemo = null;
    if (this.phase === "done" && !known && this.sourceForTranslation()?.texts?.length) {
      this.phase = "idle";
      this.translation = null;
      this.forgetPlace();
    }
    this.reassemble();
  }

  private refreshOriginal(): void {
    try {
      this.result = this.exporter.assemble(this.exportOptions());
    } catch {
      this.result = null;
      this.failed = true;
    }
  }

  private sourceForTranslation(): ShareTranslateSource | null {
    if (!this.exporter.translationSource) return null;
    const { includeDetail, includeImages, layout } = this.exportOptions();
    this.translateSource ??= this.exporter.translationSource(
      { includeDetail, includeImages, ...(layout ? { layout } : {}) },
      this.sourceLanguage
    );
    return this.translateSource;
  }

  private estimate(): ShareTranslateEstimate | null {
    const host = this.options.translation;
    const languages = this.selected();
    if (!host || !languages.length || !this.result) return null;
    const key = `${languages.join(",")}|${this.resolvedModel()}|${this.includeDetail}|${this.includeImages}|${this.layout}|${host.cache.size}`;
    if (this.estimateMemo?.key === key) return this.estimateMemo.value;
    let value: ShareTranslateEstimate | null = null;
    try {
      const source = this.sourceForTranslation();
      if (source)
        value = host.service.estimate(source, languages, {
          dom: host.dom,
          cache: host.cache,
          model: this.resolvedModel(),
          // Never called while estimating; its presence makes the estimate count the diagram label calls.
          renderMermaid: () => Promise.resolve(null)
        });
    } catch {
      value = null;
    }
    this.estimateMemo = { key, value };
    return value;
  }

  private async primary(): Promise<void> {
    if (this.wantsTranslation && this.phase !== "done") await this.startTranslation();
    else await this.save();
  }

  /**
   * One press translates and saves: the place is asked for first, because the system's save window opens only right
   * after a press and a translation takes minutes. False: the user closed that window, so nothing starts.
   */
  private async pickPlace(): Promise<boolean> {
    const env = this.saveEnvironment();
    this.forgetPlace();
    if (!env.pickPlace || !env.writeAt) return true;
    this.saving = true;
    this.render();
    let picked = true;
    try {
      this.place = await env.pickPlace(this.fileName());
      picked = this.place !== null;
    } catch (error) {
      // No such window here: the next press asks, when the file is ready.
      console.warn("VAM: the save window did not open before translating", error);
    }
    this.saving = false;
    this.render();
    return picked && !this.closed;
  }
  private forgetPlace(): void {
    this.place = null;
    this.waitsForUser = false;
    this.saveFailed = false;
  }
  private saveEnvironment(): SaveEnvironment {
    return this.options.saveEnvironment ?? browserSaveEnvironment();
  }
  private fileName(): string {
    return shareFileName(shareTitleOf(this.options.source));
  }

  private async startTranslation(): Promise<void> {
    const host = this.options.translation;
    if (!host || this.translating || this.busy || this.saving || !this.result?.html) return;
    const languages = this.selected();
    if (!languages.length) return;
    const model = this.resolvedModel();
    this.translateNote = "";
    this.savedText = "";
    const run = async (): Promise<void> => {
      if (await this.pickPlace()) await this.runTranslation(host, languages, model);
    };
    if (host.confirmAiUsage) await host.confirmAiUsage(model, run);
    else await run();
  }

  private async runTranslation(
    host: ShareTranslationHost,
    languages: ShareTranslationLanguage[],
    model: string
  ): Promise<void> {
    const source = this.sourceForTranslation();
    if (!source || this.closed) return;
    const abort = new AbortController();
    this.translateAbort = abort;
    this.phase = "translating";
    this.translateProgress = "";
    const clock = (this.translateClock = new RunClock("group"));
    let last: ShareTranslateProgress | null = null;
    this.render();
    this.translateInfoEl?.scrollIntoView?.({ block: "nearest" });
    try {
      const outcome = await host.service.translate(source, languages, {
        dom: host.dom,
        signal: abort.signal,
        cache: host.cache,
        model,
        reasoning: host.reasoning(),
        forbidden: (this.exporter.forbiddenStrings?.() ?? []).filter(
          item => !this.allowModelNames || item.category !== "model-name"
        ),
        renderMermaid: diagram => this.exporter.renderDiagram?.(diagram, abort.signal) ?? Promise.resolve(null),
        nextTurn: () => new Promise(done => window.setTimeout(done, 0)),
        onProgress: progress => {
          if (this.closed || abort.signal.aborted) return;
          const total = Math.max(progress.batchTotal, 1);
          if (total > 1 || progress.languageCount > 1) clock.kind = "groups";
          if (last && (progress.batchDone > last.batchDone || progress.languageIndex > last.languageIndex))
            clock.moved();
          last = progress;
          this.translateProgress = t(
            "share.translate_progress_0_1_2_3_4",
            this.languageLabel(progress.language),
            progress.languageIndex,
            progress.languageCount,
            Math.min(progress.batchDone + (progress.phase === "assemble" ? 0 : 1), total),
            total
          );
          this.render();
        }
      });
      if (this.closed) return;
      this.translation = outcome;
      this.includeIncomplete = new Set();
      this.phase = "done";
      this.estimateMemo = null;
      this.applyTranslation();
      // Saved at once only when nothing is left to look at or to choose: every part of the text translated, the file passed
      // its checks, and the place is known (the browser's own save window opens only right after a press). A diagram of a
      // kind VAM cannot translate does not stop it: the user can change nothing about it, and the results say how many.
      this.waitsForUser =
        !this.place ||
        !this.result?.html ||
        outcome.languages.some(item => item.status !== "complete" || item.failedSegments > 0);
      this.render();
      (this.result?.html ? this.translateInfoEl : this.warningsEl)?.scrollIntoView?.({ block: "nearest" });
      if (!this.waitsForUser) await this.save();
      else if (this.result?.html || this.result?.modelNames) new Notice(t("share.translate_done"));
      if (!this.closed) this.saveButton.focus();
    } catch (error) {
      if (this.closed) return;
      this.phase = "idle";
      this.forgetPlace();
      this.estimateMemo = null;
      const stopped = abort.signal.aborted || (error as { code?: unknown } | null)?.code === "stopped";
      this.translateNote = stopped
        ? t("share.translate_stopped")
        : t("share.translate_failed_0", errorMessage(error).slice(0, 200));
      this.render();
      this.translateInfoEl?.scrollIntoView?.({ block: "nearest" });
    } finally {
      if (this.translateAbort === abort) this.translateAbort = null;
    }
  }

  private isIncluded(result: ShareLanguageResult): boolean {
    if (!result.top || !result.nodes) return false;
    return (
      result.status === "complete" || (result.status === "incomplete" && this.includeIncomplete.has(result.language))
    );
  }

  /** The translated languages that go into the file, or undefined when there are none. */
  private translationArg(): AttachTranslationsOptions | undefined {
    const pieces = (this.translation?.languages ?? [])
      .filter(item => this.isIncluded(item))
      .map(item => ({ language: item.language, piece: { top: item.top!, nodes: item.nodes! } }));
    if (!pieces.length) return undefined;
    const carried = [String(this.sourceLanguage), ...pieces.map(item => item.language)];
    return {
      contentLanguage: String(this.sourceLanguage),
      pieces,
      ...this.effectiveDefault(carried)
    };
  }

  /** The chosen opening language when the file carries it; one that was not written falls back to the original (also "und": the file always carries it and the viewer finds it). */
  private effectiveDefault(carried: string[]): { defaultLanguage?: string } {
    if (this.defaultChoice === AUTO_LANGUAGE) return {};
    if (carried.includes(this.defaultChoice)) return { defaultLanguage: this.defaultChoice };
    return { defaultLanguage: String(this.sourceLanguage) };
  }

  /** Before saving: the chosen opening language did not make it into the file, so say that readers get the original. */
  private warnDroppedOpenLanguage(): void {
    const choice = this.defaultChoice;
    if (choice === AUTO_LANGUAGE || choice === String(this.sourceLanguage)) return;
    const carried = (this.translationArg()?.pieces ?? []).map(item => item.language);
    if (carried.includes(choice)) return;
    new Notice(
      t("share.translate_open_dropped_0_1", this.languageLabel(choice), this.languageLabel(String(this.sourceLanguage)))
    );
  }

  /** Builds the file with the chosen translated languages and scans all of it again (fail closed). */
  private applyTranslation(): void {
    try {
      this.result = this.exporter.assemble(this.exportOptions(), this.translationArg());
      // A translation can name a model in places the user has not seen yet: the box is empty again.
      if (
        this.allowModelNames &&
        this.result.modelNames?.some(place => !this.seenModelNames.has(JSON.stringify(place)))
      ) {
        this.allowModelNames = false;
        this.result = this.exporter.assemble(this.exportOptions(), this.translationArg());
      }
      this.failed = false;
    } catch {
      this.result = null;
      this.failed = true;
    }
  }

  private statusText(item: ShareLanguageResult): string {
    switch (item.status) {
      case "complete": {
        const count = this.leftoverLines(item).length;
        if (count && !item.failedSegments)
          return count === 1 ? t("share.translate_status_leftover_one") : t("share.translate_status_leftover_0", count);
        // A few parts may stay in the original and the language still counts as complete: say how many.
        return item.failedSegments > 0
          ? t("share.translate_status_incomplete_0_1", item.failedSegments, item.totalSegments)
          : t("share.translate_status_complete");
      }
      case "incomplete":
        return t("share.translate_status_incomplete_0_1", item.failedSegments, item.totalSegments);
      case "failed":
        return t("share.translate_status_failed");
      default:
        return t(
          "share.translate_status_blocked_0",
          item.leakCategories.map(category => t(`share.leak_category_${category}`)).join(t("ui.list_separator"))
        );
    }
  }

  private showsPictures(): boolean {
    const counts = this.result?.counts;
    return !!counts && counts.images + (counts.webImages ?? 0) > 0;
  }

  private renderTranslation(): void {
    const container = this.translateInfoEl;
    const host = this.options.translation;
    if (!container || !host) return;
    // Rebuilding the list must not drop keyboard focus from the control the user just used.
    const focusIndex = this.focusedIndex(container);
    container.empty();
    container.toggleClass("is-translating", this.translating);
    const note = (text: string, cls = ""): void =>
      void container.createDiv({ text, cls: `vam-share-note ${cls}`.trim() });
    if (this.translating) {
      const text = this.translateProgress || t("share.progress_start");
      const line = container.createDiv({ text, cls: "vam-share-progress" });
      if (this.translateClock) showRunTime(line, this.translateClock, true);
    } else if (this.phase === "done" && this.translation) {
      container.createDiv({ text: t("share.translate_results"), cls: "vam-share-translate-heading" });
      for (const item of this.translation.languages) this.renderLanguageResult(container, item, host, note);
      const pieces = this.translationArg()?.pieces ?? [];
      // Also when none of them goes in: the file would then hold the original alone.
      note(
        t(
          "share.translate_languages_included_0",
          [String(this.sourceLanguage), ...pieces.map(piece => piece.language)]
            .map(id => this.languageLabel(id))
            .join(t("ui.list_separator"))
        )
      );
      if (pieces.length && this.result?.html) note(t("share.translate_total_size_0", formatBytes(this.result.bytes)));
      if (this.showsPictures()) note(t("share.translate_images_note"));
    } else if (this.wantsTranslation) {
      const estimate = this.estimate();
      if (estimate)
        note(
          estimate.calls === 0
            ? t("share.translate_estimate_cached")
            : t(
                "share.translate_estimate_0_1_2",
                estimate.calls === 1 ? t("share.translate_calls_one") : t("share.translate_calls_0", estimate.calls),
                estimate.minutes === 1
                  ? t("share.translate_minutes_one")
                  : t("share.translate_minutes_0", estimate.minutes),
                host.modelLabel(this.resolvedModel())
              )
        );
      if (this.showsPictures()) note(t("share.translate_images_note"));
      if (this.translateNote) note(this.translateNote, "vam-share-warning");
    } else if (this.translateNote) {
      note(this.translateNote, "vam-share-warning");
    }
    this.restoreFocus(container, focusIndex);
  }

  private renderLanguageResult(
    container: HTMLElement,
    item: ShareLanguageResult,
    host: ShareTranslationHost,
    note: (text: string, cls?: string) => void
  ): void {
    const label = this.languageLabel(item.language);
    const row = container.createDiv({ cls: "vam-share-translate-row" });
    row.createDiv({ text: `${label}: ${this.statusText(item)}`, cls: "vam-share-note" });
    row.createDiv({ text: t("share.translate_result_model_0", host.modelLabel(item.model)), cls: "vam-share-note" });
    if (item.status === "complete" || item.status === "incomplete") this.renderLeftovers(row, item);
    if (item.status === "complete" || item.status === "incomplete")
      if (UNVERIFIED_LANGUAGES.includes(item.language))
        row.createDiv({ text: t("share.translate_unverified_0", label), cls: "vam-share-note" });
    if (item.status === "incomplete")
      new Setting(row).setName(`${label}: ${t("share.translate_include_incomplete")}`).addToggle(toggle =>
        toggle.setValue(this.includeIncomplete.has(item.language)).onChange(value => {
          if (value) this.includeIncomplete.add(item.language);
          else this.includeIncomplete.delete(item.language);
          this.savedText = "";
          this.applyTranslation();
          this.render();
        })
      );
    void note;
  }

  /** Each place where the original language may still show, named so that the user finds it. */
  private leftoverLines(item: ShareLanguageResult): string[] {
    const book = this.exportOptions().layout === "ebook";
    return item.leftovers.flatMap(({ kind, name }) => {
      const inCard = kind === "card" || kind === "body" || kind === "diagram";
      if (book && !inCard) return [];
      const word = t(`share.translate_leftover_${kind.replace("-", "_") as LeftoverWord}`);
      return [t("share.translate_leftover_0_1", inCard ? name : shortName(name), word)];
    });
  }

  /** A few in a line, more in a list that opens; none is left out. */
  private renderLeftovers(row: HTMLElement, item: ShareLanguageResult): void {
    const lines = this.leftoverLines(item);
    if (!lines.length) return;
    if (lines.length <= LEFTOVERS_IN_LINE) {
      const text = t("share.translate_leftovers_0", lines.join(t("ui.list_separator")));
      row.createDiv({ text, cls: "vam-share-note" });
      return;
    }
    const list = row.createEl("details", { cls: "vam-share-note" });
    list.createEl("summary", { text: t("share.translate_leftovers_many_0", lines.length) });
    const items = list.createEl("ul");
    for (const text of lines) items.createEl("li", { text });
  }

  private focusedIndex(container: HTMLElement): number {
    if (typeof activeDocument === "undefined") return -1;
    const active = activeDocument.activeElement;
    if (!active || !container.contains?.(active)) return -1;
    return Array.from(container.querySelectorAll("input, select, button")).indexOf(active);
  }
  private restoreFocus(container: HTMLElement, index: number): void {
    if (index < 0) return;
    const target = Array.from(container.querySelectorAll<HTMLElement>("input, select, button"))[index];
    target?.focus();
  }

  private lockToggle(setting: Setting | null, toggle: ToggleComponent | undefined, disabled: boolean): void {
    if (!setting || !toggle) return;
    setting.setDisabled(disabled);
    // The class alone leaves the checkbox focusable and switchable by keyboard; disable the real input too.
    toggle.setDisabled(disabled);
    const input = toggle.toggleEl.querySelector("input");
    if (input) input.disabled = disabled;
    // Obsidian's switch label is tabindex=0 on its own: take it out of the Tab order while disabled.
    toggle.toggleEl.setAttribute("tabindex", disabled ? "-1" : "0");
  }

  private async build(ticket: BuildTicket): Promise<void> {
    this.busy = true;
    this.failed = false;
    this.result = null;
    this.progressText = t("share.progress_start");
    this.render();
    const progress = (value: ShareProgress): void => {
      if (!ticket.isCurrent()) return;
      this.progressText =
        value.phase === "render"
          ? t("share.progress_render_0_1", value.done, value.total)
          : t("share.progress_images_0_1", value.done, value.total);
      this.render();
    };
    try {
      // What was translated before Obsidian was closed counts in the first estimate already.
      await this.options.translation?.cache.load(this.options.source.map.id);
      if (this.includeDetail) {
        await this.exporter.ensureRendered(ticket, progress);
        if (this.includeImages) await this.exporter.ensureImages(ticket, progress);
      }
      if (ticket.isCurrent()) {
        this.progressText = t("share.progress_check");
        this.render();
      }
      // Let the dialog paint the last progress line before the synchronous assembly and scans.
      await pause(ticket, 0);
      const result = this.exporter.assemble(this.exportOptions());
      if (!ticket.isCurrent()) return;
      this.result = result;
      this.busy = false;
    } catch (error) {
      if (isStaleBuild(error) || !ticket.isCurrent()) return;
      console.error("VAM: building the share file failed", error);
      this.failed = true;
      this.busy = false;
    }
    this.render();
  }

  private render(): void {
    if (this.closed) return;
    const result = this.result;
    this.holdsEl?.setText(
      t(!this.includeDetail ? "share.holds_short" : this.includeImages ? "share.holds_all" : "share.holds_notes")
    );
    this.detailsEl.empty();
    this.warningsEl.empty();
    this.renderPublish();
    if (this.busy) {
      this.detailsEl.createDiv({ text: this.progressText, cls: "vam-share-progress" });
    } else if (this.failed) {
      this.detailsEl.createDiv({ text: t("share.build_failed"), cls: "vam-share-error" });
    } else if (result) {
      const { counts } = result;
      if (counts.webImages)
        this.detailsEl.createDiv({
          text:
            counts.webImages === 1
              ? t("share.preview_web_images_one")
              : t("share.preview_web_images_0", counts.webImages)
        });
    }
    if (!this.busy && result) this.renderWarnings(result);
    if (!this.busy) this.restoreDropFocus = false;
    const locked = this.saving || this.translating;
    this.lockToggle(this.fullSetting, this.fullToggle, locked);
    if (this.layoutSetting) {
      this.layoutSetting.settingEl.hidden = !this.includeDetail;
      this.layoutSetting.setDisabled(locked);
    }
    this.lockToggle(this.imagesSetting, this.imagesToggle, locked || !this.includeDetail);
    for (const [language, { setting, toggle }] of this.languageToggles)
      this.lockToggle(setting, toggle, locked || language === this.sourceLanguage);
    this.openLangSetting?.setDisabled(locked || !this.selected().length);
    if (this.openLangDropdown) this.openLangDropdown.selectEl.disabled = locked || !this.selected().length;
    this.renderTranslation();
    this.statusEl.setText(
      this.savedText ||
        (this.saveFailed
          ? t("share.save_failed")
          : this.waitsForUser && !this.saving && (result?.html || result?.modelNames)
            ? t("share.translate_done")
            : "")
    );
    this.saveButton.disabled = this.busy || this.saving || this.translating || this.failed || !result?.html;
    this.saveButton.setText(
      this.saving
        ? t("share.saving")
        : this.wantsTranslation
          ? t(this.phase === "done" ? "share.translate_save_file" : "share.translate_button")
          : t("share.save")
    );
    this.cancelButton.setText(
      this.translating ? t("share.translate_cancel") : this.savedText ? t("ui.close") : t("ui.cancel")
    );
  }

  /** After a save: a button that copies the "publish to GitHub" instructions. VAM sends nothing anywhere. */
  private renderPublish(): void {
    this.publishEl.empty();
    if (!this.savedText) return;
    this.publishEl.createDiv({ text: t("share.publish_note"), cls: "vam-share-note" });
    const button = this.publishEl.createEl("button", { text: t("share.publish_copy") });
    button.addEventListener("click", () => void this.copyPublish());
    if (this.publishFallback)
      this.publishEl.createEl("textarea", {
        text: publishInstructions(),
        cls: "vam-share-publish-text",
        attr: { readonly: "true", rows: "10", "aria-label": t("share.publish_copy") }
      });
  }

  private async copyPublish(): Promise<void> {
    try {
      const write = this.options.writeClipboard ?? ((text: string) => navigator.clipboard.writeText(text));
      // The saved file's full path is known only when it was asked for before translating, so the placeholder stays.
      await write(publishInstructions());
      new Notice(t("share.publish_done"));
    } catch {
      new Notice(t("share.publish_fail"));
      this.publishFallback = true;
      if (!this.closed) this.render();
    }
  }

  private renderWarnings(result: ShareBuildResult): void {
    const add = (text: string, cls = ""): void =>
      void this.warningsEl.createDiv({ text, cls: `vam-share-note ${cls}`.trim() });
    if (result.modelNames) this.renderModelNames(result.modelNames);
    if (result.leakCategories.length) {
      if (result.modelNames) return;
      add(
        t(
          "share.leak_blocked_0",
          result.leakCategories.map(category => t(`share.leak_category_${category}`)).join(", ")
        ),
        "vam-share-error"
      );
      for (const { title, excerpt } of result.leakTopics)
        add(excerpt ? t("share.leak_at_0_1", title, excerpt) : t("share.leak_at_0", title), "vam-share-error");
      return;
    }
    const thresholds = this.options.sizeThresholds ?? {
      warn: SHARE_SIZE_WARN_BYTES,
      large: SHARE_SIZE_SUGGEST_NO_IMAGES_BYTES
    };
    const advice = sizeAdvice(result.bytes, this.includeImages && this.includeDetail, thresholds);
    if (advice.level !== "ok") add(t("share.size_warn_0", formatBytes(thresholds.warn)), "vam-share-warning");
    if (advice.suggestNoImages) add(t("share.size_large_0", formatBytes(thresholds.large)), "vam-share-warning");
    if (result.bookKindUnreadable) add(t("share.book_kind_unreadable"), "vam-share-warning");
    if (result.failedImages) add(t("share.images_failed_0", result.failedImages), "vam-share-warning");
    this.renderImageCheck();
    if (result.mermaidBlocked) add(t("share.mermaid_blocked_warning_0", result.mermaidBlocked), "vam-share-warning");
    if (result.mermaidUndrawn) add(t("share.mermaid_undrawn_warning_0", result.mermaidUndrawn), "vam-share-warning");
  }

  /** The pictures whose licence is unknown or restricted (read from each picture's own source line); empty unless the file carries notes and images. */
  private licenceProblems(): {
    topic: string;
    id: string;
    index: number;
    alt: string;
    host: string;
    problem: FigureProblem;
  }[] {
    if (!this.includeDetail || !this.includeImages) return [];
    const embedded = (this.exporter.embeddedFigureProblems?.() ?? []).map(item => ({
      topic: this.options.source.notes.get(item.id)?.title ?? "",
      id: item.id,
      index: item.index,
      alt: item.alt || item.note,
      host: item.host,
      problem: item.problem
    }));
    const own = this.options.source.map.nodes.flatMap(node => {
      const note = this.options.source.notes.get(node.id);
      return figuresOf(shareNoteMarkdown(note)).flatMap(figure =>
        figure.problem
          ? [
              {
                topic: note?.title ?? "",
                id: node.id,
                index: figure.index,
                alt: figure.alt,
                host: figure.host,
                problem: figure.problem
              }
            ]
          : []
      );
    });
    return [...own, ...embedded];
  }

  /** The names of AI models are the one thing the user may share all the same, after seeing every place. */
  private renderModelNames(places: NonNullable<ShareBuildResult["modelNames"]>): void {
    const box = this.warningsEl.createDiv({ cls: "vam-share-note vam-share-warning vam-share-model-names" });
    box.createEl("p", { text: t("share.model_names_title_0", places.length), cls: "vam-share-image-check-title" });
    const list = box.createEl("ul", { cls: "vam-share-model-names-list" });
    for (const { title, excerpt, map } of places)
      list.createEl("li", {
        text: excerpt
          ? t(map ? "share.leak_map_0_1" : "share.leak_at_0_1", title, excerpt)
          : t(map ? "share.leak_map_0" : "share.leak_at_0", title)
      });
    const label = box.createEl("label", { cls: "vam-share-image-drop" });
    const check = label.createEl("input", { type: "checkbox" });
    check.checked = this.allowModelNames;
    check.disabled = this.saving || this.translating;
    label.createSpan({ text: t("share.model_names_allow") });
    check.addEventListener("change", () => {
      this.allowModelNames = check.checked;
      this.seenModelNames = new Set(places.map(place => JSON.stringify(place)));
      const focused = typeof activeDocument !== "undefined" && activeDocument.activeElement === check;
      this.reassemble();
      if (focused) this.warningsEl.querySelector<HTMLElement>(".vam-share-model-names input")?.focus();
    });
  }

  private renderImageCheck(): void {
    const problems = this.licenceProblems();
    if (!problems.length) return;
    const box = this.warningsEl.createDiv({ cls: "vam-share-note vam-share-warning vam-share-image-check" });
    box.createEl("p", { text: t("share.image_check_title_0", problems.length), cls: "vam-share-image-check-title" });
    const list = box.createEl("ul", { cls: "vam-share-image-check-list" });
    for (const item of problems) {
      const row = list.createEl("li");
      row.createSpan({ text: [item.topic, item.alt, item.host].filter(Boolean).join(" · ") });
      row.createSpan({ text: t(`share.image_chip_${item.problem}`), cls: "vam-share-image-chip" });
    }
    const label = box.createEl("label", { cls: "vam-share-image-drop" });
    const check = label.createEl("input", { type: "checkbox" });
    check.checked = this.dropImages;
    check.disabled = this.saving || this.translating;
    label.createSpan({ text: t("share.image_check_drop_0", problems.length) });
    if (this.restoreDropFocus) {
      this.restoreDropFocus = false;
      check.focus();
    }
    check.addEventListener("change", () => {
      this.dropImages = check.checked;
      this.restoreDropFocus = typeof activeDocument !== "undefined" && activeDocument.activeElement === check;
      this.restart();
    });
  }

  private applyDrop(): void {
    const choice = new Map<string, Set<number>>();
    if (this.dropImages)
      for (const item of this.licenceProblems())
        choice.set(item.id, (choice.get(item.id) ?? new Set()).add(item.index));
    this.exporter.dropFigures?.(choice);
  }

  private async save(): Promise<void> {
    const result = this.result;
    if (!result?.html || this.saving || this.busy || result.leakCategories.length) return;
    const html = result.html;
    this.warnDroppedOpenLanguage();
    this.saving = true;
    this.render();
    const env = this.saveEnvironment();
    const place = this.place;
    this.forgetPlace();
    const name = place ? placeName(place) : this.fileName();
    try {
      let outcome: SaveOutcome = "saved";
      if (place && env.writeAt) await env.writeAt(place, html);
      else
        outcome = await saveShareFile(
          html,
          name,
          // The dialog may have been closed while the system file dialog was open: then nothing is written.
          () => !this.closed && this.result === result,
          env
        );
      if (this.closed) return;
      if (outcome === "cancelled") this.savedText = "";
      else {
        const size = formatBytes(result.bytes);
        this.savedText = t(outcome === "saved" ? "share.saved_0_1" : "share.downloaded_0_1", name, size);
        new Notice(this.savedText);
      }
    } catch {
      if (!this.closed) {
        this.savedText = "";
        this.saveFailed = true;
        new Notice(t("share.save_failed"));
      }
    }
    this.saving = false;
    this.render();
  }
}
