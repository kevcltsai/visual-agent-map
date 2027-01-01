import { NOTE_LANGUAGES, translateNote, type NoteLanguage, type TranslationKey } from "../i18n";
import { cleanPlanField, type ExistingPlan, type PlanAssumption, type ResearchPlan } from "./steps/research-plan/step";

/**
 * The stored research plan as lines of a note block (the raw lines between the plan markers; the markers belong to the note
 * code). The lines are the user's as much as the program's: the program only adds lines, it never changes or removes one
 * (the single exception is {@link mergePlanBlock}'s new value of an assumption), and a line it does not understand is kept
 * and followed. Labels are recognised in every note language, so a note written in one language reads in any other.
 */
/** How a card is written inside a wikilink and how a wikilink finds its card again. */
export interface PlanBlockNames {
  /** The text between `[[` and `]]` for the card, for example `Folder/Note|Title`. */
  link: (id: string) => string;
  /** The card of that link text, or undefined when no card of the map answers to it. */
  resolve: (target: string) => string | undefined;
}

type Kind = "shared" | "figures" | "question" | "points" | "needs";
const LABEL_KEYS: Record<Kind | "title" | "assumed", TranslationKey> = {
  title: "note.research_plan_title",
  assumed: "note.research_plan_assumed",
  shared: "note.research_plan_shared",
  figures: "note.research_plan_figures",
  question: "note.research_plan_question",
  points: "note.research_plan_points",
  needs: "note.research_plan_needs"
};
/** The label as a note of that language writes it. */
const labelIn = (language: NoteLanguage, key: keyof typeof LABEL_KEYS): string =>
  translateNote(language, LABEL_KEYS[key]);
const KINDS: Kind[] = ["shared", "figures", "question", "points", "needs"];
const normalized = (text: string): string =>
  text
    .replace(/[:：]\s*$/, "")
    .trim()
    .toLowerCase();
const kindOfLabel = (text: string): Kind | undefined =>
  KINDS.find(kind => NOTE_LANGUAGES.some(language => normalized(labelIn(language, kind)) === normalized(text)));

const BULLET = /^[-*+]\s+/;
const SUFFIX = /(?<!\s)\s*[（(](?:假設|assumption)[）)]\s*$/i;
const FIGURE = /^(.*)→\s*\[\[([^\]]+)\]\]\s*$/;
const LINK = /(?<!\[)\[\[([^\]]+)\]\]/;

interface Item {
  index: number;
  /** The section the line sits in; "top" before any label, "unknown" under a bold label this code does not know. */
  section: Kind | "top" | "unknown";
  header: boolean;
  text: string;
}
/** A link definition (`[name]: address`) can give a picture elsewhere in the note its address: the program writes every `]:` as `]\:`. */
const breakDefinition = (text: string): string => text.replace(/\]:/g, "]\\:");
/** The text of a line as it was meant: a `]\:` the program wrote reads as `]:` again. */
const unbroken = (text: string): string => text.replace(/\]\\:/g, "]:");

/** Each non-empty line with the section it belongs to: the quote mark is dropped, the first callout title line is skipped. */
function scan(lines: readonly string[]): Item[] {
  const items: Item[] = [];
  let section: Item["section"] = "top";
  let first = true;
  lines.forEach((raw, index) => {
    const text = unbroken(raw.replace(/^\s*>\s?/, "").trim());
    if (!text) return;
    if (first) {
      first = false;
      if (/^\[!\w+\][+-]?/.test(text)) return;
    }
    const bold = /^\*\*(.+?)\*\*\s*$/.exec(text);
    if (bold) {
      section = kindOfLabel(bold[1]) ?? "unknown";
      items.push({ index, section, header: true, text: bold[1] });
      return;
    }
    items.push({ index, section, header: false, text });
  });
  return items;
}

export interface PlanBlockFigure {
  name: string;
  /** Null when the line's link reaches no card. */
  owner: string | null;
}
export interface ParsedPlanBlock {
  /** The block has a shared-assumptions or a figure-owner label: it is the block of a root. */
  shared: boolean;
  assumptions: PlanAssumption[];
  figures: PlanBlockFigure[];
  question: string;
  points: string[];
  needs: string[];
  /** Lines no label owns (or that do not fit their label): a root reads them as common requirements, a card as points. */
  extra: string[];
}

const colon = /[:：]/;
/** A name with the colon inside the emphasis: `**Rate:** 5%` or `__Rate：__ 5%`. */
const EMPHASISED = /^(\*\*|__)((?:(?!\1)[^:：])*?[^:：*_\s])[:：]\1\s*(?!\s)(.*)$/;
/** The start of a written assumption line up to where its value begins (bullet, name, colon and the spaces after). */
const LINE_HEAD =
  /^(?=[^:：]*[:：])(\s*>?\s*(?:[-*+]\s+)?(?:(\*\*|__)(?:(?!\2)[^:：])*?[^:：*_\s][:：]\2|[^:：]*?[:：])\s*)/;
function parseAssumption(text: string): PlanAssumption | undefined {
  const emphasised = EMPHASISED.exec(text);
  const at = text.search(colon);
  if (!emphasised && at < 0) return undefined;
  const editor = SUFFIX.test(text);
  const rawName = emphasised ? emphasised[2] : text.slice(0, at);
  const rawValue = emphasised ? emphasised[3] : text.slice(at + 1);
  const name = cleanPlanField(rawName, 80);
  const value = cleanPlanField(rawValue.replace(SUFFIX, ""));
  return name && value ? { name, value, from: editor ? "editor" : "user" } : undefined;
}

/** Reads the lines of one block. Every text comes out cleaned, so nothing in it can open a heading, quote, comment or link. */
export function parsePlanBlock(lines: readonly string[], resolve: PlanBlockNames["resolve"]): ParsedPlanBlock {
  const block: ParsedPlanBlock = {
    shared: false,
    assumptions: [],
    figures: [],
    question: "",
    points: [],
    needs: [],
    extra: []
  };
  const question: string[] = [];
  const keep = (text: string): void => void (cleanPlanField(text) && block.extra.push(cleanPlanField(text)));
  for (const item of scan(lines)) {
    if (item.header) {
      if (item.section === "shared" || item.section === "figures") block.shared = true;
      if (item.section === "unknown") keep(item.text);
      continue;
    }
    const text = item.text.replace(BULLET, "");
    if (item.section === "shared") {
      const assumption = parseAssumption(text);
      if (!assumption) keep(text);
      else if (!block.assumptions.some(existing => existing.name === assumption.name))
        block.assumptions.push(assumption);
    } else if (item.section === "figures") {
      const found = FIGURE.exec(text);
      const name = found ? figureName(found[1]) : "";
      if (found && name) block.figures.push({ name, owner: resolve(found[2]) ?? null });
      else keep(text);
    } else if (item.section === "needs") {
      const found = LINK.exec(text);
      const id = found ? resolve(found[1]) : undefined;
      if (!found) keep(text);
      else if (id && !block.needs.includes(id)) block.needs.push(id);
    } else if (item.section === "question") {
      if (cleanPlanField(text)) question.push(cleanPlanField(text));
    } else if (item.section === "points") {
      if (cleanPlanField(text)) block.points.push(cleanPlanField(text));
    } else keep(text);
  }
  block.question = question.join(" ");
  return block;
}

/** The mode a card takes part in; a figure owner must still be a card of the tree, nothing more. */
type Mode = "research" | "integrate";

/** A card has an outline when it has a question or a point; a root's unknown lines are common requirements, not points. */
export const hasOutline = (block: ParsedPlanBlock | undefined, isRoot: boolean): boolean =>
  !!block && !!(block.question || block.points.length || (!isRoot && block.extra.length));

/** The figures of a root block as they count: the first usable line of a name wins, the rest (old or broken) are ignored. */
export function usableFigures(
  block: ParsedPlanBlock,
  usable: (id: string) => boolean
): Array<{ name: string; owner: string }> {
  const figures: Array<{ name: string; owner: string }> = [];
  for (const figure of block.figures)
    if (figure.owner !== null && usable(figure.owner) && !figures.some(item => item.name === figure.name))
      figures.push({ name: figure.name, owner: figure.owner });
  return figures;
}

export interface BlockTreeInput {
  /** The block of the tree's root (undefined or empty when the root has none). */
  root: ParsedPlanBlock | undefined;
  /** The block of every batch card. */
  cards: ReadonlyMap<string, ParsedPlanBlock>;
  rootId: string;
  /** The batch cards in run order and how each takes part. */
  modes: ReadonlyMap<string, Mode>;
  /** Whether a card is part of this tree: only then can a figure owner be used. */
  usable: (id: string) => boolean;
}

/** Rule 1: the stored plan is complete, so no planning call is needed (a new requirement text is checked by the caller). */
export function planIsComplete(input: BlockTreeInput): boolean {
  if (!input.root?.shared) return false;
  if ([...input.modes.keys()].some(id => !hasOutline(input.cards.get(id), id === input.rootId))) return false;
  const usable = new Set(usableFigures(input.root, input.usable).map(figure => figure.name));
  return input.root.figures.every(figure => usable.has(figure.name));
}

/** What the planner is given as fixed input; undefined when no card of the tree holds any plan text. */
export function existingPlanOf(input: BlockTreeInput): ExistingPlan | undefined {
  const root = input.root;
  const any = !!root || input.cards.size > 0;
  if (!any) return undefined;
  const cards = [...input.modes.keys()].flatMap(id => {
    const block = input.cards.get(id);
    return block && hasOutline(block, id === input.rootId)
      ? [
          {
            id,
            question: block.question,
            points: id === input.rootId ? block.points : [...block.points, ...block.extra],
            needs: block.needs
          }
        ]
      : [];
  });
  const figures = (root?.figures ?? []).map(figure => ({
    name: figure.name,
    owner: figure.owner !== null && input.usable(figure.owner) ? figure.owner : null
  }));
  const assumptions = root?.assumptions ?? [];
  if (!cards.length && !figures.length && !assumptions.length && !root?.extra.length) return undefined;
  return { assumptions, figures, userCommon: root?.extra ?? [], cards };
}

/**
 * The plan the blocks hold now: assumptions, figure owners, questions, points and needs as stored (the user's lines included);
 * `fresh` only supplies what the blocks never hold (the ask, the links, the common requirement of this run).
 */
export function planFromBlocks(input: BlockTreeInput, fresh?: ResearchPlan): ResearchPlan {
  const root = input.root;
  const inBatch = (id: string): boolean => input.modes.get(id) === "research";
  return {
    assumptions: root?.assumptions ?? [],
    figures: root ? usableFigures(root, input.usable) : [],
    common: fresh?.common ?? "",
    ...(root?.extra.length ? { userCommon: root.extra } : {}),
    cards: [...input.modes.keys()].map(id => {
      const block = input.cards.get(id);
      const old = fresh?.cards.find(card => card.id === id);
      return {
        id,
        question: block?.question ?? "",
        points: block ? (id === input.rootId ? block.points : [...block.points, ...block.extra]) : [],
        needs: (block?.needs ?? []).filter(need => need !== id && inBatch(need)),
        ask: old?.ask ?? "",
        links: old?.links ?? []
      };
    })
  };
}

export interface BlockOptions {
  isRoot: boolean;
  names: PlanBlockNames;
  /** The language new labels are written in; existing lines are never rewritten into it. */
  language: NoteLanguage;
  usable: (id: string) => boolean;
  /** The text of this run's requirements: only a quote found in it lets a new value replace an assumption of the block. */
  requirements?: string;
  /** The lines as they were when the plan was sent: an assumption is replaced only if its line is still as it was then. */
  before?: readonly string[];
}

/** Whitespace and full-width versus half-width forms are the only differences a quote may have from the request. */
export const compact = (text: string): string => text.normalize("NFKC").replace(/\s+/g, "");

/**
 * Whether `quote` is the user's own words from this request: not empty and literally part of the requirements apart from
 * whitespace and width. Nothing else is compared: not its length, the value, the conversation or the block.
 */
export function quotedIn(requirements: string, quote: string | undefined): boolean {
  const wanted = compact(quote ?? "");
  return wanted !== "" && compact(requirements).includes(wanted);
}
/**
 * The key of a setting name: names are the same setting when their keys are equal (width, spaces, emphasis marks around the
 * name and letter case do not make a different setting). Used wherever a setting name is matched.
 */
export const settingKey = (name: string): string =>
  name
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/^[*_`~]+|(?<![*_`~])[*_`~]+$/g, "")
    .toLowerCase();

/** Text for one written line: cleaned, one line, and never the bare text of a label. */
const lineText = (text: string): string => {
  const clean = cleanPlanField(text);
  return /^\*\*.*\*\*$/.test(clean) ? clean.replace(/^\*+|(?<!\*)\*+$/g, "").trim() : clean;
};

/** The value of a setting as its written line reads back: written and read through the same functions as a stored line. */
export const settingValue = (value: string): string => parseAssumption(`x: ${lineText(value)}`)?.value ?? "";

/**
 * The key of a setting name as the writer writes it (a colon in a name becomes a space, then {@link settingKey}). Every lookup
 * of a setting by name, in stored, current or written lines and between the claims of one reply, goes through this.
 */
export const nameKey = (name: string): string => settingKey(lineText(name.replace(/[:：]/g, " ")));

/** The lines of that setting: those of its key; when there are several, the one with exactly that name, if there is one. */
export function settingLines(list: readonly PlanAssumption[], name: string): PlanAssumption[] {
  const same = list.filter(item => nameKey(item.name) === nameKey(name));
  const exact = same.filter(item => item.name === name);
  return same.length > 1 && exact.length === 1 ? exact : same;
}

/** One setting this run changed, refused or added; `wanted` is the value as the written line reads back. */
export interface PlanSetting {
  name: string;
  wanted: string;
  was: string;
  /** The value(s) the run uses, joined with " / "; empty when `missing`. */
  used: string;
  /** The planner added a setting the block did not have. */
  added?: true;
  /** No setting of that name is in the plan the run uses: the claim could not be applied. */
  missing?: true;
  /** The title of the tree's top card; only when the run plans more than one tree. */
  tree?: string;
}

/**
 * The entry of every claim the notice owes: each assumption of the reply with a quote, and each marked "user" whose setting
 * was stored, unless its value was the single stored one and is still in use. One entry per claim, no claim skipped silently.
 * `stored` are the lines before the run, `used` the lines the run uses; the entry's kind follows from the value in use.
 */
export function settingEntries(
  claims: readonly PlanAssumption[],
  stored: readonly PlanAssumption[],
  used: readonly PlanAssumption[],
  tree?: string
): PlanSetting[] {
  const join = (list: readonly PlanAssumption[]): string => list.map(item => item.value).join(" / ");
  return claims.flatMap(claim => {
    const was = settingLines(stored, claim.name);
    const now = settingLines(used, claim.name);
    if (compact(claim.quote ?? "") === "" && !(claim.from === "user" && was.length)) return [];
    const wanted = settingValue(claim.value) || cleanPlanField(claim.value);
    const same = (item: PlanAssumption): boolean => compact(item.value) === compact(wanted);
    // A restatement of the stored value with no quote, next to a quoted change of the same setting in this reply: only the change is shown.
    const restated = compact(claim.quote ?? "") === "" && was.some(same);
    if (
      restated &&
      claims.some(
        other =>
          other !== claim &&
          nameKey(other.name) === nameKey(claim.name) &&
          compact(other.quote ?? "") !== "" &&
          compact(settingValue(other.value) || other.value) !== compact(wanted)
      )
    )
      return [];
    if (was.length === 1 && same(was[0]) && now.some(same)) return [];
    const entry = {
      name: (now[0] ?? was[0])?.name ?? claim.name,
      wanted,
      was: join(was),
      used: join(now),
      ...(tree === undefined ? {} : { tree })
    };
    if (!now.length) return [{ ...entry, missing: true as const }];
    if (now.length === 1 && same(now[0])) return [was.length ? entry : { ...entry, added: true as const }];
    return [entry];
  });
}

/** A figure name as a line holds it and as it reads back: written and read through this one function, so they always match. */
const figureName = (text: string): string => {
  const clean = cleanPlanField(text, 80);
  return /^\*\*.*\*\*$/.test(clean) ? cleanPlanField(clean.replace(/^\*+|(?<!\*)\*+$/g, ""), 80) : clean;
};

/**
 * Adds to `current` what the plan has and the block lacks, never changing or removing a line: a missing label with its lines,
 * an assumption or figure the block does not have, a question, points or needs section that is empty. Only when this run's own
 * requirements hold the user's words that set a new value for an assumption (the plan marks it from "user" and quotes them, see
 * {@link quotedIn}) and the assumption's line is still what it was when the plan was sent, that value is replaced in its line
 * (the line is then the user's own, with no "assumption" mark).
 * With no block (`current` empty) it is the first writing of the block.
 */
export function mergePlanBlock(
  current: readonly string[],
  plan: ResearchPlan,
  cardId: string,
  options: BlockOptions
): string[] {
  const labels = (key: keyof typeof LABEL_KEYS): string => labelIn(options.language, key);
  const out = [...current];
  const resolve = options.names.resolve;
  const parsed = (): ParsedPlanBlock => parsePlanBlock(out, resolve);
  const insert = (kind: Kind, texts: string[], bullet: boolean): void => {
    const lines = texts.map(text => `> ${bullet ? "- " : ""}${breakDefinition(text)}`);
    const own = scan(out).filter(item => item.section === kind);
    if (own.length) return void out.splice(own[own.length - 1].index + 1, 0, ...lines);
    if (!out.length) out.push(`> [!note]- ${labels("title")}`);
    out.push(`> **${labels(kind)}**`, ...lines);
  };
  const has = (kind: Kind): boolean => scan(out).some(item => item.section === kind && item.header);
  const card = plan.cards.find(item => item.id === cardId);

  if (options.isRoot) {
    const before = options.before ? parsePlanBlock(options.before, resolve) : undefined;
    const requirements = options.requirements ?? "";
    for (const wanted of plan.assumptions) {
      const same = settingLines(parsed().assumptions, wanted.name);
      const now = same.length === 1 ? same[0] : undefined;
      const was = now ? before?.assumptions.find(item => item.name === now.name) : undefined;
      const value = settingValue(wanted.value);
      if (
        !now ||
        !was ||
        !value ||
        wanted.from !== "user" ||
        compact(now.value) === compact(value) ||
        now.value !== was.value ||
        now.from !== was.from ||
        !quotedIn(requirements, wanted.quote)
      )
        continue;
      const at = scan(out).find(item => {
        const found =
          item.section === "shared" && !item.header ? parseAssumption(item.text.replace(BULLET, "")) : undefined;
        return found?.name === now.name && found.value === now.value && found.from === now.from;
      });
      const edited = at && LINE_HEAD.exec(out[at.index]);
      if (at && edited) out[at.index] = `${edited[1]}${breakDefinition(value)}`;
    }
    if (!has("shared")) insert("shared", [], false);
    const known = new Set(parsed().assumptions.map(item => nameKey(item.name)));
    const added = plan.assumptions
      .filter(item => {
        const key = nameKey(item.name);
        if (known.has(key)) return false;
        // Listed more than once: the first claim from the user whose quote is in the requirements, else the first.
        const same = plan.assumptions.filter(other => nameKey(other.name) === key);
        const chosen = same.find(other => other.from === "user" && quotedIn(requirements, other.quote)) ?? same[0];
        if (chosen !== item) return false;
        known.add(key);
        return true;
      })
      .map(item => {
        const name = lineText(item.name.replace(/[:：]/g, " "));
        // The value as a line reads back: one assumption mark at most, written by the line itself.
        const value = settingValue(item.value) || lineText(item.value);
        return item.from === "editor"
          ? translateNote(options.language, "note.research_plan_line_assumed", name, value, labels("assumed"))
          : translateNote(options.language, "note.research_plan_line", name, value);
      })
      .filter(text => !text.startsWith(":") && !text.startsWith("："));
    if (added.length) insert("shared", added, true);
    if (!has("figures")) insert("figures", [], false);
    const owned = usableFigures(parsed(), options.usable);
    const figures = plan.figures
      .filter(figure => figureName(figure.name) && !owned.some(item => item.name === figureName(figure.name)))
      .map(figure => `${figureName(figure.name)} → [[${options.names.link(figure.owner)}]]`);
    if (figures.length) insert("figures", figures, true);
  }
  if (card) {
    const block = parsed();
    if (!block.question && lineText(card.question)) insert("question", [lineText(card.question)], false);
    if (!block.points.length && !(!options.isRoot && block.extra.length) && card.points.length)
      insert("points", card.points.map(lineText).filter(Boolean), true);
    if (!block.needs.length && card.needs.length)
      insert(
        "needs",
        card.needs.map(id => `[[${options.names.link(id)}]]`),
        true
      );
  }
  return out;
}

/** The lines of a new block for one card (the first writing of the block). */
export function planBlockLines(plan: ResearchPlan, cardId: string, options: BlockOptions): string[] {
  return mergePlanBlock([], plan, cardId, options);
}
