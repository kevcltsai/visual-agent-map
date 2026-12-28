import type { ModelChoice } from "../../ai/model-resolution";
import { untilAborted } from "../../core/abort";
import { trustLevel } from "../../core/card-trust";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import {
  askedKey,
  checkedAs,
  doneBy,
  fixTargets,
  isOpen,
  itemOf,
  joinSameMistake,
  partsOf,
  passagesOf,
  placed,
  pressed,
  refreshed,
  sentencesToAsk,
  soundFix,
  textsOf,
  type AskedSentence,
  type CheckAction,
  type CheckItem,
  type CheckTexts
} from "../../core/note-check";
import { editedPreview } from "../../core/repository-note-body";
import { unsourcedHash } from "../../core/research-unsourced";
import { CITED_MAX, wasRead, type SourceAnswer } from "../../core/source-check";
import { pagesAndSentences } from "../../core/steps/research-proof/compare";
import { runFindPages } from "../../core/steps/research-proof/find-pages";
import type { ProofSkipReason } from "../../core/steps/research-proof/outcome";
import { runRecheck } from "../../core/steps/research-proof/recheck";
import { fetchProofSources, PROOF_MAX_PAGES, type ProofSource } from "../../core/steps/research-proof/sources";
import { noteSourceText, runNoteCheck, runNoteFix } from "../../core/steps/research-proof/step";
import { webUrlKey } from "../../core/web-sources";
import type { ContentLanguage } from "../../i18n";
import type { MapDocument } from "../../map-model";
import type { Note, NotePatch } from "../../repository";
import type { AiNoteWriter, GuardedNoteStore } from "./ai-note-write";
import type { ExactBytes } from "./note-undo";
import { followUpWrite, stepReason } from "./research-guard";
import type { ProofPorts } from "./research-proof";

/** The card that is checked. */
export interface CheckedCard {
  /** The card's id on its map: a card that is renamed keeps its result. */
  id: string;
  path: string;
  title: string;
  mapId: string;
  mapPath: string;
}
/** One 核對 of one card. In memory only: it goes when Obsidian is closed. */
export interface NoteCheck {
  card: CheckedCard;
  running: boolean;
  items: CheckItem[];
  /** The sentences nobody compared yet: it was stopped, something failed, or they are more than one check takes. */
  left: { key: string; text: string }[];
  /** What its marks and new sentences are written in. */
  language: ContentLanguage;
  /** Why it ended before it was through. */
  why?: ProofSkipReason | "gone";
  /** Whether the program opened any page. */
  read: boolean;
  /** The user put the line in the header away. */
  seen: boolean;
  /** The card is locked against the AI: nothing of it is written, its trust level neither. */
  locked: boolean;
  /** The card was 高 when the check began. */
  high: boolean;
  /** The card as the items were last held against it. */
  texts: CheckTexts;
}
/** What the checks need from the plugin; read on every use. */
export interface NoteCheckHost {
  proof(): ProofPorts;
  repository(): GuardedNoteStore & {
    readMap(path: string): Promise<MapDocument>;
    markOwnCheck(path: string, as: "own" | "own-part", expected: string, clean: boolean): Promise<void>;
  };
  writer(): AiNoteWriter;
  /** Another AI run is on the note. */
  busy(path: string): boolean;
  model(): ModelChoice;
  language(note: Note): ContentLanguage;
  readRaw(path: string): Promise<string>;
  recordFailure(error: unknown): void;
}
/** Where the undo step of a press goes. */
export interface CheckPress {
  origin: unknown;
  record(path: string, before: Note, after: Note, exact: ExactBytes): void;
}

const proseOf = (note: Pick<Note, "summary" | "detail">): string => unsourcedHash(note);

/** The checks of the user's cards against the web: they run on the plugin, so closing a map does not stop one. */
export class NoteChecks {
  private readonly checks = new Map<string, NoteCheck>();
  private readonly controllers = new Map<string, AbortController>();
  /** The texts a check or its buttons left, by their hash: only those may carry what the check found. */
  private readonly known = new Map<string, Set<string>>();
  private readonly watchers = new Set<(check: NoteCheck) => void>();
  constructor(private readonly host: NoteCheckHost) {}

  /** Told of every change of a check until the answer is called. */
  watch(told: (check: NoteCheck) => void): () => void {
    this.watchers.add(told);
    return () => void this.watchers.delete(told);
  }
  private changed(check: NoteCheck): void {
    for (const told of [...this.watchers]) told(check);
  }

  of(id: string): NoteCheck | undefined {
    return this.checks.get(id);
  }
  isRunning(id: string): boolean {
    return this.controllers.has(id);
  }
  /** The checks of a map, the newest last. */
  onMap(mapId: string): NoteCheck[] {
    return [...this.checks.values()].filter(check => check.card.mapId === mapId);
  }
  stop(id: string): void {
    this.controllers.get(id)?.abort();
  }
  running(): NoteCheck[] {
    return [...this.checks.values()].filter(check => check.running);
  }
  /** The line in the header is put away; the result stays. */
  see(id: string): void {
    const check = this.checks.get(id);
    if (check && !check.seen) this.tell(check, { seen: true });
  }
  dispose(): void {
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.checks.clear();
    this.watchers.clear();
  }

  /** Compares the card. `rest`: only what the last check of it did not come to. Settles when it ended; never throws. */
  async start(card: CheckedCard, rest = false): Promise<NoteCheck | undefined> {
    if (this.controllers.has(card.id)) return undefined;
    const before = rest ? this.checks.get(card.id) : undefined;
    // Stop: goes on, the check belongs to the plugin and changes no word of the note; closing Obsidian ends it
    const controller = new AbortController();
    this.controllers.set(card.id, controller);
    const check: NoteCheck = {
      card,
      running: true,
      items: before?.items ?? [],
      left: [],
      language: before?.language ?? "zh-TW",
      read: before?.read ?? false,
      seen: false,
      locked: false,
      high: before?.high ?? false,
      texts: { summary: "", detail: "", preview: "" }
    };
    // The newest last.
    this.checks.delete(card.id);
    this.checks.set(card.id, check);
    this.changed(check);
    try {
      await this.run(check, controller.signal, before);
    } catch (error) {
      check.why ??= "failed";
      this.host.recordFailure(error);
    } finally {
      // Obsidian closed meanwhile, or the plugin did: nobody is there to be told.
      if (this.controllers.get(card.id) === controller) {
        this.controllers.delete(card.id);
        check.running = false;
        this.changed(check);
      }
    }
    return check;
  }

  private async run(check: NoteCheck, signal: AbortSignal, before: NoteCheck | undefined): Promise<void> {
    const { card } = check;
    const map = await this.mapOf(card);
    const repo = this.host.repository();
    const saved = await repo.readNote(card.path, map);
    const texts = (check.texts = textsOf(saved));
    check.locked = saved.aiLocked === true;
    check.high = before ? before.high : trustLevel(saved) === 3;
    const known = before ? (this.known.get(card.id) ?? new Set<string>()) : new Set<string>();
    if (!before) known.add(proseOf(saved));
    this.known.set(card.id, known);
    // A check that goes on where one stopped adds to a text that is still the same, else it says nothing of the whole.
    const whole = !before || known.has(proseOf(saved));
    const only = before ? new Set(before.left.map(item => item.key)) : undefined;

    const ports = this.host.proof();
    const aiCalls = ports.aiCalls();
    const limit = ports.timeoutMs();
    const { model, reasoning } = this.host.model();
    const language = (check.language = this.host.language(saved));
    const request = { usageMapPath: card.mapPath, language, model, reasoning };
    const run = { signal, timeoutMs: limit };
    const parts = partsOf(texts);
    const reading = {
      parts,
      fetch: ports.pageFetch(signal),
      parseHtml: (html: string) => ports.parseHtml(html),
      signal,
      timeoutMs: limit
    };
    /** One step, ended by Stop at once; undefined and the reason kept when it brought nothing. */
    const step = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
      if (signal.aborted) return void (check.why = "stopped");
      try {
        return await untilAborted(signal, work());
      } catch (error) {
        this.failed(check, signal, error);
        return undefined;
      }
    };

    const sourced = [texts.summary, texts.detail, texts.preview].map(noteSourceText);
    const compared = await step(() =>
      pagesAndSentences({ ...reading, notes: sourced, lookup: sourced, everySentence: true })
    );
    const all = compared ? sentencesToAsk(compared, texts, only) : [];
    if (!compared) {
      // Not one page is open yet: what the card says is known without them.
      const offline = await pagesAndSentences({
        ...reading,
        allowed: [],
        notes: sourced,
        lookup: sourced,
        everySentence: true
      });
      check.left = this.named(sentencesToAsk(offline, texts, only));
      return;
    }
    // Cut: says ui.note_check_left_0
    const asked = all.slice(0, CITED_MAX);
    const attached = compared.sources;
    const attachedIds = new Set(attached.map(source => source.id));
    check.read ||= attached.some(wasRead);

    const answers = new Map<string, { answer: SourceAnswer; sources: ProofSource[]; searched: boolean }>();
    /** Compared against the pages, or there was none to compare with. */
    const settled = new Set<string>();
    /** `work` of the sentences against `sources`; what fails is left for later. */
    const compare = async (of: readonly AskedSentence[], sources: ProofSource[], searched: boolean): Promise<void> => {
      const reply = await step(async () => {
        const done = await runNoteCheck(
          aiCalls,
          { ...request, parts, sources, citations: compared.citations, cited: of.map(item => item.sentence) },
          run
        );
        if (done.error !== undefined) this.failed(check, signal, done.error);
        return done;
      });
      for (const answer of reply?.answers ?? []) {
        const known = answers.get(answer.id);
        settled.add(answer.id);
        // What was said of the card's own pages stands when the new ones say nothing.
        if (known && answer.verdict === "absent" && !answer.says) known.searched = searched;
        else answers.set(answer.id, { answer, sources, searched });
      }
    };
    if (asked.length && attached.some(wasRead)) await compare(asked, attached, false);
    const itemsNow = (): CheckItem[] =>
      asked.map(item => {
        const said = answers.get(item.sentence.id);
        return itemOf(item, said?.answer, said?.sources ?? attached, attachedIds, said?.searched ?? false);
      });
    const failed = (): boolean => check.why !== undefined;
    const missing = itemsNow().flatMap((item, at) => (item.state === "unfound" ? [asked[at]] : []));
    if (missing.length && !failed()) {
      const urls = await step(() =>
        runFindPages(
          aiCalls,
          { ...request, title: card.title, sentences: missing.map(item => item.sentence.text) },
          run
        )
      );
      if (urls && !failed()) {
        const had = new Set(attached.filter(wasRead).map(source => webUrlKey(source.url ?? "")));
        const fresh = urls.filter(url => !had.has(webUrlKey(url)));
        const found = await step(async () =>
          (
            await fetchProofSources({
              ...reading,
              // Cut: inside, the search is asked for no more pages than this; a sentence none of them has says so
              citations: { ...compared.citations, urls: fresh.slice(0, PROOF_MAX_PAGES), docs: [] },
              allowed: urls
            })
          ).map((source, at) => ({ ...source, id: `S${attached.length + at + 1}` }))
        );
        if (found && !failed()) {
          if (found.some(wasRead)) {
            check.read = true;
            await compare(missing, found, true);
            // The pages said nothing new: searched all the same.
          }
          if (!failed())
            for (const { sentence } of missing) {
              const said = answers.get(sentence.id);
              settled.add(sentence.id);
              if (said) said.searched = true;
              else
                answers.set(sentence.id, {
                  answer: { id: sentence.id, verdict: "absent", proofs: [], year: "" },
                  sources: attached,
                  searched: true
                });
            }
        }
      }
    }
    // Two pages that disagree may be one the card cites and one that was found: both are looked at.
    const pagesOf = [...attached, ...[...answers.values()].flatMap(said => said.sources)];
    const now = itemsNow();
    const judged = now.filter((_item, at) => settled.has(asked[at].sentence.id));
    check.left = this.named(all.filter(item => !settled.has(item.sentence.id)));
    let items = placed(joinSameMistake(judged), texts);
    const earlier = before?.items ?? [];
    const show = (): void => {
      check.items = [...earlier, ...items.map(item => ({ ...item, id: `${earlier.length}-${item.id}` }))];
    };
    show();
    this.changed(check);

    const targets = failed() ? [] : fixTargets(items, language);
    if (targets.length) {
      const edits = await step(() =>
        runNoteFix(aiCalls, { ...request, parts, targets: targets.map(item => item.target) }, run)
      );
      const written = targets.flatMap(({ target, place, item }) => {
        const fix = soundFix(
          target,
          edits?.find(edit => edit.id === target.id)
        );
        return fix === undefined ? [] : [{ id: target.id, fix, core: place.core, item }];
      });
      // Better sentences nobody compared with the page are not offered.
      const same = written.length
        ? await step(() =>
            runRecheck(
              aiCalls,
              {
                ...request,
                items: written.map(({ id, fix, item }) => ({ id, text: fix, passages: passagesOf(item, pagesOf) }))
              },
              run
            )
          )
        : undefined;
      const good = written.filter(({ id }) => same?.has(id));
      items = items.map(item => {
        const fixes = new Map(good.filter(entry => entry.item === item).map(entry => [entry.core, entry.fix]));
        if (!item.places.every(place => fixes.has(place.core))) return item;
        return { ...item, places: item.places.map(place => ({ ...place, fix: fixes.get(place.core)! })) };
      });
      show();
    }
    await this.finish(check, map, whole);
  }

  private failed(check: NoteCheck, signal: AbortSignal, error: unknown): void {
    check.why ??= stepReason(signal, error);
    if (!signal.aborted) this.host.recordFailure(error);
  }
  private named(sentences: readonly AskedSentence[]): NoteCheck["left"] {
    return sentences.map(item => ({ key: askedKey(item), text: item.sentence.text }));
  }

  /** The check is through: the items as the note is now, and what the card's record says of it. */
  private async finish(check: NoteCheck, map: MapDocument | undefined, whole: boolean): Promise<void> {
    const { card } = check;
    const repo = this.host.repository();
    let now: Note;
    let raw: string;
    try {
      now = await repo.readNote(card.path, map);
      raw = await this.host.readRaw(card.path);
    } catch {
      check.why = "gone";
      return;
    }
    check.locked = now.aiLocked === true;
    check.texts = textsOf(now);
    check.items = refreshed(check.items, check.texts);
    const same = whole && !!this.known.get(card.id)?.has(proseOf(now));
    const as = same && !check.locked && !check.left.length ? this.record(check) : undefined;
    if (as) await repo.markOwnCheck(card.path, as, raw, this.clean(check));
  }
  private record(check: NoteCheck): "own" | "own-part" | undefined {
    return checkedAs(check.items, { high: check.high });
  }
  /** Every sentence was found: an old 查不到來源 of this text no longer holds. */
  private clean(check: NoteCheck): boolean {
    return !check.items.some(item => item.state === "unfound" && item.done !== "removed");
  }

  /** The items as the note is now; the window that shows them asks before it draws. */
  async refresh(id: string): Promise<NoteCheck | undefined> {
    const check = this.checks.get(id);
    if (!check || check.running) return check;
    try {
      const now = await this.host.repository().readNote(check.card.path, await this.mapOf(check.card));
      check.locked = now.aiLocked === true;
      check.texts = textsOf(now);
      check.items = refreshed(check.items, check.texts);
    } catch {
      check.why = "gone";
    }
    return check;
  }

  /** The cards with a finished check whose note this is. */
  ofNote(path: string): string[] {
    return [...this.checks.values()]
      .filter(check => !check.running && check.card.path === path)
      .map(({ card }) => card.id);
  }
  /** The note changed: who shows the check is told when that changes what it says. */
  async follow(id: string): Promise<void> {
    const before = this.checks.get(id);
    const items = JSON.stringify(before?.items);
    const check = await this.refresh(id);
    if (check && check === before && !check.running && JSON.stringify(check.items) !== items) this.changed(check);
  }

  /** The user leaves these as they are. */
  keep(id: string, items: readonly string[]): void {
    const check = this.checks.get(id);
    if (!check) return;
    const wanted = new Set(items);
    this.tell(check, {
      items: check.items.map(item => (wanted.has(item.id) && isOpen(item) ? { ...item, done: "kept" as const } : item))
    });
  }

  /** Whether a press could do this to the card as it was last read. */
  can(check: NoteCheck, item: CheckItem, action: CheckAction): boolean {
    return !!pressed(check.texts, [item], action, check.language);
  }

  /** One press: every place of these items in one write and one undo step, or nothing at all. */
  async press(
    id: string,
    items: readonly string[],
    action: CheckAction,
    how: CheckPress
  ): Promise<"written" | "edited" | "locked" | "failed"> {
    const check = this.checks.get(id);
    if (!check || check.running) return "failed";
    const { card } = check;
    const map = await this.mapOf(card);
    let saved: Note;
    let raw: string;
    try {
      raw = await this.host.readRaw(card.path);
      saved = await this.host.repository().readNote(card.path, map);
    } catch {
      return "failed";
    }
    if (saved.aiLocked === true) return "locked";
    const texts = textsOf(saved);
    const wanted = new Set(items);
    const chosen = check.items.filter(item => wanted.has(item.id));
    const next = pressed(texts, chosen, action, check.language);
    if (!next) {
      await this.refresh(id);
      this.changed(check);
      return "edited";
    }
    const done = check.items.map(item => (wanted.has(item.id) ? { ...item, done: doneBy(action) } : item));
    // The record goes along only when the rest of the text is the one that was compared.
    const known = this.known.get(id);
    const as = known?.has(proseOf(saved)) && !check.left.length ? this.record({ ...check, items: done }) : undefined;
    const signal = new AbortController().signal; // Stop: nothing lost, it is one write and nothing ends it
    const answer = await this.host.writer().write(
      followUpWrite({
        path: card.path,
        saved,
        patch: { ...this.patchOf(saved, texts, next, chosen, action), ...(as ? { researchChecked: as } : {}) },
        options: { map, origin: how.origin },
        signal,
        busy: () => this.host.busy(card.path),
        written: ({ before, after }) => {
          known?.add(proseOf(after));
          how.record(card.path, before, after, {
            bytes: this.host.readRaw(card.path).then(
              now => ({ before: raw, after: now }),
              () => undefined
            )
          });
        }
      })
    );
    if (answer.answer !== "written") {
      await this.refresh(id);
      this.changed(check);
      return answer.answer === "locked" ? "locked" : answer.answer === "edited" ? "edited" : "failed";
    }
    check.items = done;
    check.texts = textsOf(answer.after);
    this.changed(check);
    return "written";
  }

  private patchOf(
    saved: Note,
    texts: CheckTexts,
    next: CheckTexts,
    items: readonly CheckItem[],
    action: CheckAction
  ): Pick<NotePatch, "summary" | "detail" | "previewSection" | "previewAutoHash" | "previewEdits" | "letGo"> {
    const preview =
      next.preview === texts.preview
        ? undefined
        : editedPreview(texts.preview, saved.previewAutoHash ?? "", () => next.preview);
    return {
      // The user pressed for exactly this: a sentence of theirs that goes is not put back.
      letGo: true,
      ...(next.summary === texts.summary ? {} : { summary: neutralizeText(next.summary) }),
      ...(next.detail === texts.detail ? {} : { detail: neutralizeText(next.detail) }),
      // Unchanged, it is said so: a new summary would else be put in its place.
      previewSection: preview?.text ?? saved.previewSection,
      ...(preview ? { previewAutoHash: preview.hash } : {}),
      ...(action === "fix"
        ? {
            previewEdits: items.flatMap(item =>
              item.places.flatMap(place => (place.fix === undefined ? [] : [{ old: place.core, new: place.fix }]))
            )
          }
        : {})
    };
  }

  private async mapOf(card: CheckedCard): Promise<MapDocument | undefined> {
    try {
      const map = await this.host.repository().readMap(card.mapPath);
      const node = map.nodes.find(item => item.id === card.id);
      if (node) card.path = node.path;
      return map;
    } catch {
      return undefined;
    }
  }
  private tell(check: NoteCheck, change: Partial<NoteCheck>): void {
    Object.assign(check, change);
    this.changed(check);
  }
}
