import type { ModelChoice } from "../../ai/model-resolution";
import { untilAborted } from "../../core/abort";
import { trustLevel } from "../../core/card-trust";
import { neutralizeText } from "../../core/book-pipeline/note-sections";
import {
  askedKey,
  checkedAs,
  clearsUnsourced,
  doneBy,
  editedMeanwhile,
  fixTargets,
  isOpen,
  itemKeys,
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
  why?: ProofSkipReason;
  /** Its note could not be read the last time: moved away or deleted. */
  gone?: true;
  /** The one before it, while this one came to nothing. */
  previous?: NoteCheck;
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

/** A better sentence was asked for and did not come, because the check ended: 「把剩下的做完」 compares it once more. */
const waitsForFix = (item: CheckItem): boolean =>
  isOpen(item) && item.state !== "unfound" && !item.lost && item.places.some(place => place.fix === undefined);

const proseOf = (note: Pick<Note, "summary" | "detail">): string => unsourcedHash(note);

/** The checks of the user's cards against the web: they run on the plugin, so closing a map does not stop one. */
export class NoteChecks {
  private readonly checks = new Map<string, NoteCheck>();
  private readonly controllers = new Map<string, AbortController>();
  /** The texts a check or its buttons left, by their hash: only those may carry what the check found. */
  private readonly known = new WeakMap<NoteCheck, Set<string>>();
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
  /** The result there is to look at: of the last check, or of the one before it when that one came to nothing. */
  result(id: string): NoteCheck | undefined {
    const check = this.checks.get(id);
    return check && !check.running && !check.items.length && check.previous ? check.previous : check;
  }
  /** The result is opened: from here on it is the check of the card. */
  look(id: string): NoteCheck | undefined {
    const check = this.result(id);
    if (!check || check.running) return check;
    this.checks.set(id, check);
    this.see(id);
    return check;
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
    const last = this.checks.get(card.id);
    // Nothing of it was compared: it begins again.
    const before = rest && (last?.items.length || last?.left.length) ? last : undefined;
    // Stop: goes on, the check belongs to the plugin and changes no word of the note; closing Obsidian ends it
    const controller = new AbortController();
    this.controllers.set(card.id, controller);
    const check: NoteCheck = {
      card,
      running: true,
      items: before?.items ?? [],
      left: before?.left ?? [],
      language: before?.language ?? "zh-TW",
      seen: false,
      locked: false,
      high: before?.high ?? false,
      texts: { summary: "", detail: "", preview: "" }
    };
    const previous = before?.items.length ? undefined : this.result(card.id);
    if (previous?.items.length) check.previous = previous;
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
        if (check.items.length || !check.why) delete check.previous;
        this.changed(check);
      }
    }
    return check;
  }

  private async run(check: NoteCheck, signal: AbortSignal, before: NoteCheck | undefined): Promise<void> {
    const { card } = check;
    const map = await this.mapOf(card);
    const repo = this.host.repository();
    let saved: Note;
    try {
      saved = await repo.readNote(card.path, map);
    } catch {
      check.gone = true;
      return;
    }
    const texts = (check.texts = textsOf(saved));
    check.locked = saved.aiLocked === true;
    check.high = before ? before.high : trustLevel(saved) === 3;
    const known = (before && this.known.get(before)) ?? new Set<string>();
    if (!before) known.add(proseOf(saved));
    this.known.set(check, known);
    // A check that goes on where one stopped adds to a text that is still the same, else it says nothing of the whole.
    const whole = !before || known.has(proseOf(saved));
    const waiting = before?.why ? before.items.filter(waitsForFix) : [];
    const only = before ? new Set([...before.left.map(item => item.key), ...waiting.flatMap(itemKeys)]) : undefined;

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
    /** What is left when only `sentences` of the note were not compared. One that is still shown as an item is not named twice. */
    const leave = (sentences: readonly AskedSentence[], shown: readonly CheckItem[]): void => {
      const keys = new Set(shown.flatMap(itemKeys));
      check.left = sentences
        .map(item => ({ key: askedKey(item), text: item.sentence.text }))
        .filter(item => !keys.has(item.key));
    };
    if (!compared) {
      // Not one page is open yet: what the card says is known without them.
      const offline = await pagesAndSentences({
        ...reading,
        allowed: [],
        notes: sourced,
        lookup: sourced,
        everySentence: true
      });
      leave(sentencesToAsk(offline, texts, only), check.items);
      return;
    }
    const all = sentencesToAsk(compared, texts, only);
    // Cut: says ui.note_check_part_0_1
    const asked = all.slice(0, CITED_MAX);
    const attached = compared.sources;
    const attachedIds = new Set(attached.map(source => source.id));

    const answers = new Map<string, { answer: SourceAnswer; sources: ProofSource[]; searched: boolean }>();
    /** Compares the sentences with `sources` and gives back which were answered; what fails is left for later. */
    const compare = async (
      of: readonly AskedSentence[],
      sources: ProofSource[],
      searched: boolean
    ): Promise<Set<string>> => {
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
        const said = answers.get(answer.id);
        // What was said of the card's own pages stands when the new ones say nothing.
        if (said && answer.verdict === "absent" && !answer.says) said.searched = searched;
        // The card's own pages stay with it: whether they were read is part of what is said of the sentence.
        else answers.set(answer.id, { answer, sources: searched ? [...attached, ...sources] : sources, searched });
      }
      return new Set(reply?.answers.map(answer => answer.id));
    };
    const first = asked.length && attached.some(wasRead) ? await compare(asked, attached, false) : undefined;
    const itemsNow = (): CheckItem[] =>
      asked.map(item => {
        const said = answers.get(item.sentence.id);
        return itemOf(item, said?.answer, said?.sources ?? attached, attachedIds, said?.searched ?? false);
      });
    const failed = (): boolean => check.why !== undefined;
    /** The sentences the search is through with. */
    const searched = new Set<string>();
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
          const second = found.some(wasRead) ? await compare(missing, found, true) : undefined;
          for (const { sentence } of failed() ? [] : missing) {
            // One the AI said nothing of is not one that no page has.
            if (second && !second.has(sentence.id)) continue;
            searched.add(sentence.id);
            const said = answers.get(sentence.id);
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
    // 查不到 is only said of a sentence every step was through with; the others wait.
    const settled = new Set(
      now
        .filter(({ id, state }) => state !== "unfound" || (searched.has(id) && (!first || first.has(id))))
        .map(item => item.id)
    );
    const judged = now.filter(item => settled.has(item.id));
    let items = placed(joinSameMistake(judged), texts);
    const again = new Set(all.filter(item => settled.has(item.sentence.id)).map(askedKey));
    const there = new Set(all.map(askedKey));
    const earlier = (before?.items ?? []).filter(
      item => !waiting.includes(item) || !itemKeys(item).some(key => again.has(key))
    );
    const redone = waiting.filter(item => !earlier.includes(item));
    const reasked = redone.flatMap(item => itemKeys(item).map((key, at) => ({ key, text: item.places[at].core })));
    for (const item of [...(before?.left ?? []), ...reasked])
      if (!there.has(item.key)) earlier.push(editedMeanwhile(item, `${earlier.length}-edited`));
    const show = (): void => {
      check.items = [...earlier, ...items.map(item => ({ ...item, id: `${earlier.length}-${item.id}` }))];
    };
    show();
    leave(
      all.filter(item => !settled.has(item.sentence.id)),
      earlier
    );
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
  /** The check is through: the items as the note is now, and what the card's record says of it. */
  private async finish(check: NoteCheck, map: MapDocument | undefined, whole: boolean): Promise<void> {
    const { card } = check;
    const repo = this.host.repository();
    let now: Note;
    let raw: string;
    try {
      // First the file, then what it says: when it changes between the two, the record is not written.
      raw = await this.host.readRaw(card.path);
      now = await repo.readNote(card.path, map);
    } catch {
      check.gone = true;
      return;
    }
    this.hold(check, now);
    const as = whole && !check.locked ? this.record(check, now, check.items) : undefined;
    if (!as) return;
    try {
      await repo.markOwnCheck(card.path, as, raw, clearsUnsourced(check.items, as));
    } catch (error) {
      this.host.recordFailure(error);
    }
  }
  private hold(check: NoteCheck, now: Note): void {
    delete check.gone;
    check.locked = now.aiLocked === true;
    check.texts = textsOf(now);
    check.items = refreshed(check.items, check.texts);
  }
  /** What the card's record says with these items: only of a check that is through, and of the text that was compared. */
  private record(check: NoteCheck, note: Note, items: readonly CheckItem[]): "own" | "own-part" | undefined {
    if (check.why || check.left.length || !this.known.get(check)?.has(proseOf(note))) return undefined;
    return checkedAs(items, { high: check.high });
  }

  /** The items as the note is now; the window that shows them asks before it draws. */
  async refresh(id: string): Promise<NoteCheck | undefined> {
    const check = this.checks.get(id);
    if (!check || check.running) return check;
    try {
      this.hold(check, await this.host.repository().readNote(check.card.path, await this.mapOf(check.card)));
    } catch {
      check.gone = true;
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
    const said = (): string => JSON.stringify([before?.items, before?.gone]);
    const was = said();
    const check = await this.refresh(id);
    if (check && check === before && !check.running && said() !== was) this.changed(check);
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
    const done = (): CheckItem[] =>
      check.items.map(item => (wanted.has(item.id) ? { ...item, done: doneBy(action) } : item));
    // The record goes along only when the rest of the text is the one that was compared.
    const known = this.known.get(check);
    const compared = !!known?.has(proseOf(saved));
    const as = this.record(check, saved, done());
    const record = as && {
      researchChecked: as,
      ...(clearsUnsourced(done(), as) ? { researchUnsourced: null } : {})
    };
    const signal = new AbortController().signal; // Stop: nothing lost, it is one write and nothing ends it
    const write = followUpWrite({
      path: card.path,
      saved,
      patch: { ...this.patchOf(saved, texts, next, chosen, action), ...record },
      options: { map, origin: how.origin },
      signal,
      busy: () => this.host.busy(card.path),
      written: ({ before, after }) => {
        // A text with sentences nobody compared stays one.
        if (compared) known?.add(proseOf(after));
        how.record(card.path, before, after, {
          bytes: this.host.readRaw(card.path).then(
            now => ({ before: raw, after: now }),
            () => undefined
          )
        });
      }
    });
    const answer = await this.host
      .writer()
      .write(write)
      .catch((error: unknown) => {
        this.host.recordFailure(error);
        return { answer: "failed" as const };
      });
    if (answer.answer !== "written") {
      await this.refresh(id);
      this.changed(check);
      return answer.answer === "locked" ? "locked" : answer.answer === "edited" ? "edited" : "failed";
    }
    // The user may have left another one as it is meanwhile.
    check.items = done();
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
