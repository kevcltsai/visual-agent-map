/**
 * Who wrote which sentence of the card files: the one place that reads and writes the records (user-words-store.ts) for a write of the
 * repository, so where they are kept can change without the callers knowing.
 */
import { stringifyYaml } from "obsidian";
import type { ContentLanguage } from "../i18n";
import { programStampRaw } from "./book-pipeline/body-integrity";
import { detailBlockOf, replaceDetailBlock } from "./book-pipeline/note-sections";
import { keepsTheirPoints } from "./card-points-reply";
import {
  DETAIL_AI_HASH_KEY,
  patchSummaryHashes,
  readDetailAiHash,
  readSummaryHashes,
  SUMMARY_MANUAL,
  SUMMARY_TEXT_HASH_KEY
} from "./detail-ai-hash";
import { keepFrontmatterFormatting } from "./rename-link-guard";
import { frontmatter } from "./repository-frontmatter";
import { detailWithOpenItems, noteTitle, section } from "./repository-note-body";
import type { NotePatch } from "./repository-note-types";
import { readResearchMarks } from "./research-marks";
import { withoutReturned } from "./user-words";
import { UserWordsStore } from "./user-words-store";
import { followUserWords, putBackTaken, userWordsWrite, type KeptOfUser } from "./user-words-write";

export type { KeptOfUser };

export interface WordsOptions {
  structure?: ContentLanguage;
  /** Told what an AI write kept of the user's own sentences, each time the text to write is made. */
  kept?: (kept: KeptOfUser) => void;
  /** A `finalize` still changes the text, so who wrote it is settled after that. */
  finalized?: boolean;
}

/** What an AI's edit of a file answers: the user's message, or (`noted`) the reader's notes in the text. */
export interface AskedEdit {
  said: string;
  noted?: true;
  kept?: (kept: KeptOfUser) => void;
}

export class NoteUserWords {
  private readonly store = new UserWordsStore();
  readonly load = this.store.load.bind(this.store);

  constructor(
    /** The text of a note file as its sections are read. */
    private readonly readable: (raw: string) => string,
    private readonly languageOf: (raw: string, fm: Record<string, unknown>) => ContentLanguage
  ) {}

  get(hash: string | undefined): string | undefined {
    return this.store.get(hash);
  }

  detailIn(raw: string): string {
    return detailWithOpenItems(this.readable(raw));
  }

  /** `userWordsWrite` for a patch of the note `content`. */
  write(
    path: string,
    content: string,
    patch: NotePatch,
    options: WordsOptions,
    fm = frontmatter(content)
  ): ReturnType<typeof userWordsWrite> {
    const words = userWordsWrite(
      options.finalized && patch.aiDetail ? {} : patch,
      this.writtenIn(path, content, fm),
      options.structure ?? this.languageOf(content, fm),
      (hash, record) => this.store.put(hash, record)
    );
    if (words.kept) options.kept?.(words.kept);
    return words;
  }

  /**
   * The finished text `made` of a guarded write, with the user's words in it. `finalized`: a `finalize` made it, so they were not looked for
   * yet. `byAi`: an AI writer's step; one that does not say what it does to the Detail (drawings in the place of a section) takes nothing
   * of the user's away.
   */
  settled(
    path: string,
    content: string,
    made: string,
    patch: NotePatch,
    options: WordsOptions,
    how: { finalized: boolean; byAi: boolean }
  ): string {
    if (patch.aiDetail) return how.finalized ? this.keptIn(path, content, made, patch, options) : made;
    return how.byAi && patch.detail !== undefined ? this.step(path, content, made, false) : made;
  }

  /**
   * A step of an AI or the program that only changes a note, with what it took of the user's back in it. `sure`: a writer of the file
   * itself; it checks before that nobody touched the text, so one with no record of who wrote it is its own.
   */
  step(path: string, content: string, made: string, sure = true): string {
    const block = content === made ? undefined : detailBlockOf(made);
    if (block === undefined) return made;
    const language = this.languageOf(content, frontmatter(content));
    const { detail } = putBackTaken(this.writtenIn(path, content), block.trim(), language, sure);
    const final = detail === undefined ? made : withDetail(made, detail);
    this.follow(content, final);
    return final;
  }

  /** Notes down that the AI or the program wrote what `next` has and `content` had not. */
  private follow(content: string, next: string): void {
    const hash = readDetailAiHash(frontmatter(content)[DETAIL_AI_HASH_KEY]);
    if (!hash || content === next) return;
    followUserWords(
      { detail: this.detailIn(content), detailAiHash: hash, detailWords: this.get(hash) },
      this.detailIn(next),
      (key, record) => this.store.put(key, record)
    );
  }

  /** An AI's edit of a card's file text (`next`), with the user's words it took away put back; any other file as it is. */
  inEdit(path: string, content: string, next: string, asked: AskedEdit): string {
    if (!frontmatter(content)["agent-map-node"]) return next;
    const detail = this.detailIn(next);
    const summary = this.summaryIn(next);
    const newSummary = summary !== this.summaryIn(content);
    if (!newSummary && detail === this.detailIn(content)) return next;
    const patch: NotePatch = {
      aiDetail: "rewrite",
      detail,
      userSaid: asked.said,
      ...(asked.noted ? { userNoted: true as const } : {}),
      ...(newSummary ? { summary } : {})
    };
    return this.keptIn(path, content, next, patch, asked.kept ? { kept: asked.kept } : {}, newSummary);
  }

  /**
   * Notes down whose the conclusion is that `patch` wrote over the one of `content`. Every write of a note comes past here, so points the
   * user wrote stay theirs whichever way an AI changed the sentence over them and copied them.
   */
  stampSummary(fm: Record<string, unknown>, patch: NotePatch, content: string, saved: () => string): void {
    patchSummaryHashes(
      fm,
      patch,
      () => this.summaryIn(content),
      () => this.summaryIn(saved())
    );
    if (!patch.aiDetail || patch.summary === undefined || patch.summaryTextHash !== undefined) return;
    const was = this.writtenIn("", content);
    if (keepsTheirPoints(was, this.summaryIn(saved()))) fm[SUMMARY_TEXT_HASH_KEY] = SUMMARY_MANUAL;
  }

  private summaryIn(raw: string): string {
    return section(this.readable(raw), "Current Summary");
  }

  /** `write` on the finished text of a write: a book's chapter keeps its fingerprint over the words put back. */
  private keptIn(
    path: string,
    content: string,
    made: string,
    patch: NotePatch,
    options: WordsOptions,
    summaryHashes = false
  ): string {
    const block = detailBlockOf(made);
    if (block === undefined) return made;
    const words = this.write(path, content, { ...patch, detail: block.trim() }, options);
    const next = words.detail === undefined || words.detail === block.trim() ? made : withDetail(made, words.detail);
    const fm = frontmatter(next);
    words.stamp(fm, this.detailIn(next));
    if (summaryHashes) this.stampSummary(fm, patch, content, () => next);
    return `---\n${keepFrontmatterFormatting(next, stringifyYaml(fm))}---\n${next.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")}`;
  }

  /** The note as it was, for who wrote which part of it. */
  private writtenIn(path: string, content: string, fm = frontmatter(content)): Parameters<typeof userWordsWrite>[1] {
    const detailAiHash = readDetailAiHash(fm[DETAIL_AI_HASH_KEY]);
    return {
      title: noteTitle(content, fm, path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "")),
      summary: this.summaryIn(content),
      detail: this.detailIn(content),
      detailAiHash,
      detailWords: this.get(detailAiHash),
      ...readSummaryHashes(fm),
      ...readResearchMarks(fm),
      status: typeof fm.status === "string" ? fm.status : ""
    };
  }
}

const withDetail = (raw: string, detail: string): string =>
  programStampRaw(raw, replaceDetailBlock(raw, `\n${detail}\n`));

/** The file text `next` of an undo that put paragraphs back as they were: words kept in a box of `content` stand in the text again. */
export function undoneWords(content: string, next: string): string {
  const [was, now] = [detailBlockOf(content), detailBlockOf(next)];
  if (was === undefined || now === undefined) return next;
  const detail = withoutReturned(was, now);
  return detail === now ? next : replaceDetailBlock(next, detail);
}
