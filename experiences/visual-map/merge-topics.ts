import { plainErrorText } from "../../ui/error-notice-log";
import { App, Modal } from "obsidian";
import { t } from "../../i18n";
import { descendants, type MapNode } from "../../map-model";
import { actionStatus, modalActions } from "../../ui/modals/action-bar";
import { titleProblemText } from "../../ui/modals/title-check";
import { sanitizeGeneratedTitle, sanitizeModelTitle } from "../../core/title-safety";
import { bodyStateRaw, readBodyRecord, stampDetail, stampRaw } from "../../core/book-pipeline/body-integrity";
import type { Status } from "../../core/repository-note-types";
import type { TopicColor, TopicStyle } from "../../topic-colors";
import type { TopicMarker } from "../../topic-markers";

/** Why the selection cannot be merged; the first condition that fails, as the i18n key that explains it. */
export type MergeBlock =
  | "ui.merge_needs_two"
  | "ui.merge_ancestor_selected"
  | "ui.merge_parent_direct_only"
  | "ui.merge_needs_same_parent"
  | "ui.merge_missing_note"
  | "ui.merge_busy";

export type MergeEligibility =
  /**
   * `targetId` is the parent topic that keeps its identity and receives the merge (parent mode); null for sibling
   * mode, where a new topic replaces the sources. In parent mode `sources` lists the parent first, then its selected
   * direct subtopics in reading order, and `parentId` is the parent topic's own parent.
   */
  | { ok: true; sources: MapNode[]; parentId: string | null; targetId: string | null }
  | { ok: false; reason: MergeBlock };

/** Cards in reading order (top to bottom, then left to right). */
export function readingOrder(nodes: MapNode[]): MapNode[] {
  return [...nodes].sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Checks the selected ids against the map in the order users can fix them: enough cards, no card with its own
 * subtopic, one shared parent (or all roots), every note loaded, nothing running. The ancestor check comes before the
 * parent check because a topic and its subtopic never share a parent, so the parent message would hide the real cause.
 */
export function mergeEligibility(input: {
  ids: Iterable<string>;
  nodes: MapNode[];
  hasNote: (id: string) => boolean;
  busy: (node: MapNode) => boolean;
}): MergeEligibility {
  const wanted = new Set(input.ids);
  const picked = input.nodes.filter(node => wanted.has(node.id));
  if (wanted.size < 2 || picked.length < 2 || picked.length !== wanted.size)
    return { ok: false, reason: "ui.merge_needs_two" };
  // A selection that includes a topic with its own subtopic is only allowed as one parent plus its direct subtopics.
  const related = picked.filter(node => {
    const below = descendants(input.nodes, node.id);
    return below.size && picked.some(other => below.has(other.id));
  });
  let target: MapNode | null = null;
  if (related.length) {
    const tops = picked.filter(node => !picked.some(other => descendants(input.nodes, other.id).has(node.id)));
    if (tops.length !== 1) return { ok: false, reason: "ui.merge_ancestor_selected" };
    if (picked.some(node => node !== tops[0] && node.parentId !== tops[0].id))
      return { ok: false, reason: "ui.merge_parent_direct_only" };
    target = tops[0];
  }
  if (target) {
    const children = picked.filter(node => node !== target);
    if (children.some(node => !input.hasNote(node.id)) || !input.hasNote(target.id))
      return { ok: false, reason: "ui.merge_missing_note" };
    if (picked.some(node => input.busy(node))) return { ok: false, reason: "ui.merge_busy" };
    return { ok: true, sources: [target, ...readingOrder(children)], parentId: target.parentId, targetId: target.id };
  }
  const parentId = picked[0].parentId;
  if (picked.some(node => node.parentId !== parentId)) return { ok: false, reason: "ui.merge_needs_same_parent" };
  if (picked.some(node => !input.hasNote(node.id))) return { ok: false, reason: "ui.merge_missing_note" };
  if (picked.some(node => input.busy(node))) return { ok: false, reason: "ui.merge_busy" };
  return { ok: true, sources: readingOrder(picked), parentId, targetId: null };
}

/** The new note's Detail: each source with content, in order, under `### <title>`; empty sources are skipped. */
export function mergedDetail(sources: { title: string; detail: string }[]): string {
  const detail = sources
    .filter(source => source.detail.trim())
    .map(source => `### ${source.title}\n\n${source.detail.trim()}`)
    .join("\n\n");
  // Book chapters carry their hidden work records along, the fingerprint of each source's text among them. The merged text is the
  // program's own write: its record holds the merged text's fingerprint, so a book rerun does not read the merged card as hand-edited.
  return readBodyRecord(detail) ? stampDetail(detail) : detail;
}

/**
 * A merge in a book map is a program write (re-verify item 5: merged cards are not hand edits): the merged note's whole raw text gets a
 * fresh body record, so a book rerun may rewrite it even when no source carried a record. An empty merge is left without one.
 */
export const bookMergeStampRaw = (raw: string): string => (bodyStateRaw(raw) === "empty" ? raw : stampRaw(raw));

/**
 * A merged note is completed (counted as researched) only when it has content and every source with content was: joining the texts of
 * cards nobody researched is no research.
 */
export function mergedStatus(sources: readonly { detail: string; status: Status }[]): "completed" | "idea" {
  const filled = sources.filter(source => source.detail.trim());
  return filled.length && filled.every(source => source.status === "completed") ? "completed" : "idea";
}

/** The new card's summary after a merge by hand: the sources' own ones, one per line, so none is left behind in a parked note. */
export function mergedSummary(
  sources: readonly { summary: string }[],
  isPlaceholderSummary: (summary: string) => boolean
): string {
  const summaries = sources.map(source => source.summary.trim());
  return [...new Set(summaries.filter(text => text && !isPlaceholderSummary(text)))].join("\n");
}

/**
 * Whether any source has content for an AI merge: Detail text, or a summary that is not the "no conclusion yet"
 * placeholder (`isPlaceholderSummary`). A card that only has a summary (as after an expand) is content too, so its merge
 * does not end as a blank card.
 */
export function hasMergeContent(
  notes: ({ detail?: string; summary?: string } | undefined)[],
  isPlaceholderSummary: (summary: string) => boolean
): boolean {
  return notes.some(note => {
    const summary = (note?.summary ?? "").trim();
    return (note?.detail ?? "").trim() !== "" || (summary !== "" && !isPlaceholderSummary(summary));
  });
}

/**
 * The appearance a merged card keeps: the colour when every source has that same colour, and the markers and text styles
 * every source has. Undefined when the sources share nothing (a merge of differently styled cards starts plain).
 */
export function sharedMergeAppearance(
  notes: ({ color?: TopicColor; markers?: readonly TopicMarker[]; style?: readonly TopicStyle[] } | undefined)[]
): { color?: TopicColor; addMarkers?: TopicMarker[]; addStyles?: TopicStyle[] } | undefined {
  if (!notes.length || notes.some(note => !note)) return undefined;
  const all = notes as { color?: TopicColor; markers?: readonly TopicMarker[]; style?: readonly TopicStyle[] }[];
  const color = all[0].color && all.every(note => note.color === all[0].color) ? all[0].color : undefined;
  const markers = (all[0].markers ?? []).filter(marker => all.every(note => (note.markers ?? []).includes(marker)));
  const styles = (all[0].style ?? []).filter(style => all.every(note => (note.style ?? []).includes(style)));
  if (!color && !markers.length && !styles.length) return undefined;
  return {
    ...(color ? { color } : {}),
    ...(markers.length ? { addMarkers: markers } : {}),
    ...(styles.length ? { addStyles: styles } : {})
  };
}

/** The AI lock is protective: a merged card is locked when any source is, so a merge never silently lifts it. */
export function mergedAiLocked(notes: ({ aiLocked?: boolean } | undefined)[]): boolean {
  return notes.some(note => note?.aiLocked === true);
}

/** The longest merged-topic name the AI may choose; a longer one is not a name, so the first source's title is used. */
export const MERGE_TITLE_MAX = 60;

/**
 * The merged topic's name from the same AI reply as the merge: the title of its first suggestion, one line and without
 * wrapping quotes. A missing, blank or over-long title falls back to `fallback` (the first source card's title).
 */
export function mergeTitleFromResult(result: { suggestions?: { title?: string }[] }, fallback: string): string {
  const raw = sanitizeModelTitle(result.suggestions?.[0]?.title ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const name = raw.replace(/^["'“”‘’「」『』]+|["'“”‘’「」『』]+$/g, "").trim();
  return name && name.length <= MERGE_TITLE_MAX ? name : sanitizeGeneratedTitle(fallback);
}

/** What the dialog needs to start an AI merge; the host owns the usage notice and the background task. */
export interface MergeAiHost {
  /**
   * Starts the AI merge; `title` is only the fallback name (the AI names the topic, the user can rename it on review).
   * `started` runs once the usage notice is accepted: the dialog hides itself there (detach rule,
   * see ui/background-run.ts). Resolves false when AI did not start, so the dialog stays open.
   */
  start: (title: string, started: () => void, signal: AbortSignal) => Promise<boolean>;
}

/** Asks for the merged topic's name and confirms what will happen before any file is touched. */
export class MergeTopicsModal extends Modal {
  private submitted = false;
  private detached = false;
  private readonly controller = new AbortController();
  constructor(
    app: App,
    private count: number,
    private value: string,
    private submit: (title: string) => void,
    private cancelled: () => void = () => {},
    /** Present when a source has content: the dialog then offers an AI merge, on by default. */
    private ai?: MergeAiHost,
    /** Parent mode: the parent topic that keeps its identity; `count` then includes it. */
    private parentName?: string
  ) {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(t("ui.merge_title_label"));
    const input = this.contentEl.createEl("input", { type: "text", value: this.value, cls: "vam-name-input" });
    input.setAttr("aria-label", t("ui.merge_title_label"));
    const description = this.contentEl.createEl("p", {
      text:
        this.parentName !== undefined
          ? t("ui.merge_into_parent_desc", this.parentName, this.count - 1)
          : t("ui.merge_confirm_desc", this.count),
      cls: "vam-merge-desc"
    });
    let skipAi: HTMLInputElement | undefined;
    let aiDescription: HTMLElement | undefined;
    if (this.ai) {
      aiDescription = this.contentEl.createEl("p", {
        text:
          this.parentName !== undefined
            ? t("ui.merge_into_parent_ai_desc", this.parentName, this.count - 1)
            : t("ui.merge_ai_desc", this.count),
        cls: "vam-merge-desc"
      });
      const label = this.contentEl.createEl("label", { cls: "vam-merge-skip-ai" });
      skipAi = label.createEl("input", { type: "checkbox" });
      label.createSpan({ text: t("ui.merge_no_ai") });
    }
    const actions = modalActions(this);
    const status = actionStatus(actions);
    actions.createEl("button", { text: t("ui.cancel") }).addEventListener("click", () => this.close());
    const useAi = (): boolean => !!this.ai && !skipAi?.checked;
    // With AI the name comes from the AI and is edited on the review screen, so the field is only for the plain merge.
    const showName = (): void => {
      input.hidden = useAi();
      description.hidden = useAi();
      if (aiDescription) aiDescription.hidden = !useAi();
      this.titleEl.setText(useAi() ? t("ui.merge_topics_history") : t("ui.merge_title_label"));
    };
    const confirm = actions.createEl("button", {
      text: useAi() ? t("ui.merge_with_ai") : t("ui.merge_confirm"),
      cls: useAi() ? "mod-cta" : "mod-warning"
    });
    let pending = false;
    const save = (): void => {
      const value = input.value.trim();
      if ((!value && !useAi()) || pending) return;
      if (!useAi() && titleProblemText(value)) return;
      if (useAi() && this.ai) {
        pending = true;
        confirm.disabled = true;
        this.ai
          .start(
            value || this.value.trim(),
            () => {
              // Detach rule: from here the dialog no longer cancels anything; Stop lives on the status bar.
              this.detached = true;
              this.close();
            },
            this.controller.signal
          )
          .catch((error: unknown) => status.setText(plainErrorText(error)))
          .finally(() => {
            pending = false;
            if (!this.detached) check();
          });
        return;
      }
      this.submitted = true;
      this.close();
      this.submit(value);
    };
    const check = (): void => {
      const empty = !useAi() && !input.value.trim();
      const problem = !useAi() && !empty ? titleProblemText(input.value) : "";
      confirm.disabled = empty || !!problem || pending;
      if (!pending) status.setText(empty ? t("ui.name_required") : problem);
    };
    skipAi?.addEventListener("change", () => {
      confirm.setText(useAi() ? t("ui.merge_with_ai") : t("ui.merge_confirm"));
      confirm.toggleClass("mod-cta", useAi());
      confirm.toggleClass("mod-warning", !useAi());
      showName();
      check();
    });
    input.addEventListener("input", check);
    input.addEventListener("keydown", event => {
      // Enter while an input method is composing only confirms the characters.
      // preventDefault: the close moves focus back to the Merge button, and this same key press must not click it.
      if (event.key === "Enter" && !event.isComposing) {
        event.preventDefault();
        save();
      }
    });
    confirm.addEventListener("click", save);
    showName();
    check();
    if (!useAi()) {
      input.focus();
      input.select();
    }
  }
  onClose(): void {
    if (this.detached) return;
    // Closing before AI starts cancels, including a usage notice still waiting for an answer.
    this.controller.abort();
    if (!this.submitted) this.cancelled();
  }
}
