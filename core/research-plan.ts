import { instructionLanguageOf, noteLanguageOf, type ContentLanguage } from "../i18n";
import { findUrls } from "./find-urls";
import { mentionsFullText } from "./full-text";
import {
  compact,
  existingPlanOf,
  mergePlanBlock,
  parsePlanBlock,
  planFromBlocks,
  planIsComplete,
  settingEntries,
  usableFigures,
  type BlockTreeInput,
  type ParsedPlanBlock,
  type PlanBlockNames,
  type PlanSetting
} from "./research-plan-block";
import type { PlanBlockRead } from "./research-plan-region";
import {
  buildResearchPlanNodes,
  cleanPlanField,
  ResearchPlanError,
  type PlanCard,
  type ResearchPlan,
  type ResearchPlanRequest,
  planLinks,
  type PlanLink
} from "./steps/research-plan/step";

/** A figure as its owner card reported it. */
export interface PlanReport {
  value: string;
  note: string;
}

/** A figure settled by the figures step: what the card reports, with the one-line calculation behind it. */
export interface SettledReport extends PlanReport {
  working: string;
}

const LABELS = {
  zh: {
    shared: "這篇筆記採用的條件（照用，不得更改）：",
    premise: (name: string, value: string) => `${name}：以${value}計算（假設）`,
    given: (name: string, value: string) => `${name}：${value}`,
    common: "共同要求：",
    card: "這篇筆記：",
    links: "要讀的連結（請打開並閱讀這些網址）：",
    orCut: (url: string) => `（若網址後面的中文其實是句子，網址是 ${url}）`,
    question: "要回答的問題：",
    point: "要點：",
    each: "要點逐一上網查證，打開來源頁核對；查不到的寫明查不到。",
    ask: "額外要求：",
    own: "這篇筆記涵蓋的數字：",
    ownSettled: "這篇筆記涵蓋的數字（已定案的值照用，不得重算或改寫；沒有值的自行依本文研究）：",
    working: (text: string) => `；算式：${text}`,
    others:
      "其他筆記已涵蓋的數字（不得在這篇筆記計算、估算或另查一個值，也不寫出會得到這些數字的算式；用其中的範圍計算時，照該範圍的下限與上限，不縮小、不放寬、不改取該筆記文字中的其他數字；已有值就照引並寫成「（見 [[X]]）」，值是條件式結果就連同條件一起引用、不寫成固定數字，上層可據此寫條件式結論；只有連結時，需要就連過去，不寫數字，也不說它有沒有數字）：",
    see: (link: string) => `（見 ${link}）`,
    seeOutside: (link: string, summary: string) =>
      summary
        ? `（見 ${link}；該筆記已寫明：「${summary}」；只引用這段文字，不自行補數字；這只是該筆記的一部分，沒寫到的細節只連過去，不要說該筆記沒有或不清楚）`
        : `（見 ${link}；只連過去，不自行補數字）`,
    noted: (note: string) => `（${note}）`,
    glue: "",
    gap: (link: string) => `${link} 尚未有數字，不得自行估算，請在成果中寫明這個缺口`,
    incomplete: "目前還沒有最新數字的相關筆記（不得自行補寫它們的內容，請在成果中寫明缺哪一篇）：",
    failed: "尚未有最新數字",
    skipped: "這次沒有重新研究",
    stopped: "研究中途停止，尚未有最新數字",
    oldContent: "來源中若有它的內容，那是舊內容，不是這次的結果",
    staleNote: "以下是舊內容",
    sep: "；",
    open: "【",
    close: "】"
  },
  en: {
    shared: "Conditions this note is based on (use as given, do not change):",
    premise: (name: string, value: string) => `${name}: based on ${value} (assumption)`,
    given: (name: string, value: string) => `${name}: ${value}`,
    common: "Common requirements:",
    card: "This note:",
    links: "Links to read (open and read these addresses):",
    orCut: (url: string) => ` (if the Chinese text after the address is really a sentence, the address is ${url})`,
    question: "Question to answer:",
    point: "Point to cover:",
    each: "Look up each point on the web and check it on the source page; say which ones you could not find.",
    ask: "Extra request:",
    own: "Figures covered in this note:",
    ownSettled:
      "Figures covered in this note (use a settled value as given, do not recalculate or reword it; one with no value is yours to research from the text):",
    working: (text: string) => `; working: ${text}`,
    others:
      'Figures covered in other notes (do not compute, estimate or look up a value for them in this note, and do not write the working that produces them; when you calculate with a range given here, use its lower and upper end as given, without narrowing, widening or taking another number from the text of that note; when a value is given, quote it as given and write "(see [[X]])"; when the value is a conditional result, quote it together with its condition and never as a fixed number, and a parent may draw a conditional conclusion from it; when only a link is given, link it if useful and write no number, and do not say whether it has a figure):',
    see: (link: string) => `(see ${link})`,
    seeOutside: (link: string, summary: string) =>
      summary
        ? `(see ${link}; that note states: "${summary}"; quote only this text and add no number of your own; it is only part of that note, so for anything else just link it and never say that the note lacks it or leaves it unclear)`
        : `(see ${link}; only link it and add no number of your own)`,
    noted: (note: string) => `(${note})`,
    glue: " ",
    gap: (link: string) => `${link} has no figure yet; do not estimate, and say in the result that it is missing`,
    incomplete:
      "Related notes with no up-to-date figure yet (do not write their content yourself; say in the result which note is missing):",
    failed: "no up-to-date figure yet",
    skipped: "not researched again this time",
    stopped: "research stopped partway, so no up-to-date figure yet",
    oldContent: "any content of it in the sources is old content, not a result of this run",
    staleNote: "the text below is old content",
    sep: "; ",
    open: "[",
    close: "]"
  }
} as const;

/** How a batch card came out in this run. */
export type CardOutcome = "written" | "failed" | "skipped" | "stopped";

/** The line put before a source document of a card that was not updated in this run (its text is from an earlier run). */
export function staleSourceNote(outcome: Exclude<CardOutcome, "written">, language: ContentLanguage): string {
  const label = LABELS[instructionLanguageOf(language)];
  return `${label.open}${label[outcome]}${label.sep}${label.staleNote}${label.close}`;
}

type Edges = Map<string, string[]>;
const reaches = (edges: Edges, from: string, to: string): boolean => {
  const seen = new Set<string>();
  const pending = [from];
  while (pending.length) {
    const id = pending.pop() as string;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...(edges.get(id) ?? []));
  }
  return false;
};

/**
 * What each batch card waits for: its descendants in the batch (an integrating parent runs after everything below it)
 * plus its `needs`. A `needs` edge that would close a cycle is dropped, as is one on the card itself, on a card outside
 * the batch or on a card that is not researched alone. Descendant edges are always kept. Keys follow `batchIds` order.
 */
export function planPrerequisites(
  plan: ResearchPlan,
  tree: ReadonlyArray<{ id: string; parentId: string | null }>,
  batchIds: readonly string[],
  modes: ReadonlyMap<string, "research" | "integrate">
): Record<string, string[]> {
  const inBatch = new Set(batchIds);
  const children = new Map<string, string[]>();
  for (const node of tree)
    if (node.parentId !== null) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  const edges: Edges = new Map(batchIds.map(id => [id, [] as string[]]));
  for (const id of batchIds) {
    const seen = new Set<string>([id]);
    const pending = [...(children.get(id) ?? [])];
    while (pending.length) {
      const next = pending.shift() as string;
      if (seen.has(next)) continue;
      seen.add(next);
      if (inBatch.has(next)) (edges.get(id) as string[]).push(next);
      pending.push(...(children.get(next) ?? []));
    }
  }
  for (const id of batchIds) {
    const needs = plan.cards.find(card => card.id === id)?.needs ?? [];
    for (const need of needs) {
      const list = edges.get(id) as string[];
      if (need === id || !inBatch.has(need) || modes.get(need) !== "research" || list.includes(need)) continue;
      if (reaches(edges, need, id)) continue;
      list.push(need);
    }
  }
  return Object.fromEntries(edges);
}

/** A parent goes through integration when a direct child is in this batch or already researched; otherwise it is researched alone. */
export function planParentMode(
  childIds: readonly string[],
  batch: ReadonlySet<string>,
  researched: ReadonlySet<string>
): "research" | "integrate" {
  return childIds.some(id => batch.has(id) || researched.has(id)) ? "integrate" : "research";
}

/**
 * The part of the original requirements that belongs to one planned card, decided by the card's `links` (codes the program gave
 * out), never by what the card's ask says: the addresses it was given, each line that holds one (other addresses taken out), the
 * lines with no address that sit beside them, and the other reading of an address whose cut is ambiguous. An address the model wrote
 * in a text field is nowhere in the requirements, so it vouches for nothing; a card with no link gets "" unless its own ask and
 * the requirements are both a full-text request (then that line alone is its share). A card that is given a link gets the user's
 * lines as written (a full-text request on or beside its link included), whatever its ask says; only a full-text request in a
 * requirements text with no address at all needs the card's own ask to ask for it too. Sent beside the brief, never into the prompt: it only vouches for a pasted video, a known
 * source and a full-text request.
 */
export function trustedPlanText(requirements: string, card: { ask: string; links?: readonly string[] }): string {
  const links = planLinks(requirements);
  const assigned = new Set(links.filter(link => card.links?.includes(link.code)).map(link => link.readings[0]));
  const askFull = mentionsFullText(card.ask);
  const out: string[] = [];
  for (const line of requirements.split(/\r?\n/)) {
    const found = findUrls(line);
    const fullLine = mentionsFullText(line);
    if (!found.length) {
      if (assigned.size || (fullLine && askFull)) out.push(line.trim());
      continue;
    }
    const mine = found.filter(match => assigned.has(match.readings[0]));
    if (!mine.length) continue;
    let kept = line;
    for (const match of [...found].reverse())
      if (!assigned.has(match.readings[0]))
        kept = `${kept.slice(0, match.index)}${kept.slice(match.index + match.raw.length)}`;
    out.push(kept.replace(/[ \t]{2,}/g, " ").trim());
  }
  for (const link of links) if (assigned.has(link.readings[0]) && link.readings[1]) out.push(link.readings[1]);
  return out.filter(Boolean).join("\n");
}

/** About 8 000 characters of the user's own words go to the planner: enough for a long conversation, far below the budget. */
export const USER_WORDS_LIMIT = 8000;

/** The user's words for a plan: empty and repeated entries gone (the latest copy stays), then the most recent ones within the limit. */
export function limitUserWords(words: readonly string[], limit: number = USER_WORDS_LIMIT): string[] {
  const unique = words.filter((word, index) => word && words.lastIndexOf(word) === index);
  const kept: string[] = [];
  let total = 0;
  for (let index = unique.length - 1; index >= 0; index--) {
    const characters = [...unique[index]];
    if (total + characters.length > limit) {
      if (!kept.length) kept.unshift(characters.slice(0, limit).join(""));
      break;
    }
    kept.unshift(unique[index]);
    total += characters.length;
  }
  return kept;
}

const linkTitle = (title: string): string =>
  cleanPlanField(title, 120)
    .replace(/[|#^[\]\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface CardBriefInput {
  plan: ResearchPlan;
  cardId: string;
  titleOf: (id: string) => string;
  /** The cards this card waited for; only their reported figures are passed on. */
  prerequisites: readonly string[];
  /** Figure name to what its owner reported; a failed or silent owner has no entry. */
  reported: ReadonlyMap<string, PlanReport>;
  /** How each card of the run came out; a prerequisite that failed, was skipped or stopped is named in the brief whatever it owns. */
  outcomes?: ReadonlyMap<string, CardOutcome>;
  language: ContentLanguage;
  /** The requirement links by code; a card lists the ones it reads by code and the brief names the real address. */
  links?: readonly PlanLink[];
  /** The summaries of the cards outside the batch, as they were when the plan was made. */
  outsideSummaries?: ReadonlyMap<string, string>;
  /**
   * The new flow only: the card's own figures as settled (name to value with its calculation). A figure with no entry
   * (never settled, or withdrawn because its owner was not written with it) stays a plain name. Absent: the brief is unchanged.
   */
  settled?: ReadonlyMap<string, SettledReport>;
  /** 「先做企劃再查」 for a researched card: "each" asks for every point to be looked up, "omit" leaves the points out. */
  points?: "each" | "omit";
}

/** A card's brief for a writing call that gets the looked-up material: without the line that tells it to search. */
export const briefWithoutSearch = (brief: string): string =>
  brief
    .split("\n")
    .filter(line => !Object.values(LABELS).some(label => line.trim() === `- ${label.each}`))
    .join("\n");

/**
 * The brief text for one card (what it covers, which figures are its own, which come from other cards). Every model-written value is cleaned and placed in a bullet with a fixed prefix,
 * so it cannot become a heading, quote, comment or block boundary. A figure owned by a prerequisite card is shown with its
 * reported value, or with the gap text when that owner failed or reported nothing. Empty when the card is not in the plan.
 */
export function buildCardBrief(input: CardBriefInput): string {
  const card: PlanCard | undefined = input.plan.cards.find(item => item.id === input.cardId);
  if (!card) return "";
  const label = LABELS[instructionLanguageOf(input.language)];
  const lines: string[] = [];
  const bullet = (text: string): void => void lines.push(`- ${text}`);
  const section = (title: string, bullets: string[]): void => {
    if (!bullets.length) return;
    if (lines.length) lines.push("");
    lines.push(title);
    bullets.forEach(bullet);
  };
  section(
    label.shared,
    input.plan.assumptions.map(item =>
      (item.from === "editor" ? label.premise : label.given)(cleanPlanField(item.name), cleanPlanField(item.value))
    )
  );
  section(label.common, [
    ...(input.plan.common ? [cleanPlanField(input.plan.common)] : []),
    ...(input.plan.userCommon ?? []).map(line => cleanPlanField(line)).filter(Boolean)
  ]);
  section(label.card, [
    ...(card.question ? [`${label.question}${cleanPlanField(card.question)}`] : []),
    ...(input.points === "omit" ? [] : card.points).map(point => `${label.point}${cleanPlanField(point)}`),
    ...(input.points === "each" && card.points.length ? [label.each] : []),
    ...(card.ask ? [`${label.ask}${cleanPlanField(card.ask)}`] : [])
  ]);
  section(
    label.links,
    (card.links ?? []).flatMap(code => {
      const link = input.links?.find(item => item.code === code);
      return link ? [`${link.readings[0]}${link.readings[1] ? label.orCut(link.readings[1]) : ""}`] : [];
    })
  );
  section(
    input.settled ? label.ownSettled : label.own,
    input.plan.figures
      .filter(figure => figure.owner === card.id)
      .map(figure => {
        const name = cleanPlanField(figure.name);
        const settled = input.settled?.get(figure.name);
        if (!settled) return name;
        const note = cleanPlanField(settled.note);
        const working = cleanPlanField(settled.working);
        return `${name} — ${cleanPlanField(settled.value)}${note ? label.noted(note) : ""}${working ? label.working(working) : ""}`;
      })
  );
  const waited = new Set(input.prerequisites);
  // A figure whose owner is no card of the plan lives on a card outside this batch: it is only pointed to, never waited for.
  const planned = new Set(input.plan.cards.map(item => item.id));
  section(
    label.others,
    input.plan.figures
      .filter(figure => figure.owner !== card.id)
      .map(figure => {
        const name = cleanPlanField(figure.name);
        const link = `[[${linkTitle(input.titleOf(figure.owner))}]]`;
        if (!planned.has(figure.owner))
          return `${name} — ${label.seeOutside(link, cleanPlanField(input.outsideSummaries?.get(figure.owner) ?? ""))}`;
        const report = input.reported.get(figure.name);
        const value = report ? cleanPlanField(report.value) : "";
        if (!waited.has(figure.owner) && !value) return `${name} — ${label.see(link)}`;
        if (!value) return `${name} — ${label.gap(link)}`;
        const note = report ? cleanPlanField(report.note) : "";
        return `${name} — ${[value, note ? label.noted(note) : "", label.see(link)].filter(Boolean).join(label.glue)}`;
      })
  );
  section(
    label.incomplete,
    input.prerequisites.flatMap(id => {
      const outcome = input.outcomes?.get(id);
      return outcome && outcome !== "written"
        ? [`[[${linkTitle(input.titleOf(id))}]] — ${label[outcome]}${label.sep}${label.oldContent}`]
        : [];
    })
  );
  return lines.join("\n");
}

export type PlanMode = "research" | "integrate";
type TreeNode = { id: string; parentId: string | null };

/** How each batch card takes part: a parent integrates when a direct child is in the batch or already researched. */
export function batchPlanModes(
  nodes: readonly TreeNode[],
  batchIds: readonly string[],
  researched: ReadonlySet<string>
): Map<string, PlanMode> {
  const batch = new Set(batchIds);
  return new Map(
    batchIds.map(id => [
      id,
      planParentMode(
        nodes.filter(node => node.parentId === id).map(node => node.id),
        batch,
        researched
      )
    ])
  );
}

/** The plan of one tree and what the cards of it reported. It lives only in memory, for one run. */
interface SessionTree {
  rootId: string;
  plan: ResearchPlan;
  modes: ReadonlyMap<string, PlanMode>;
  prerequisites: Record<string, string[]>;
  reported: Map<string, PlanReport>;
  /** The batch requirements the plan was made from: the links and the card's trusted text come from them. */
  requirements?: string;
  /** The summaries of the tree's cards that are not in the batch; a figure may live on one of them. */
  outsideSummaries?: ReadonlyMap<string, string>;
}

/** Whether the run uses the value the planner wanted (the stored line holds it cleaned, so the wanted value is cleaned too). */
export const settingTaken = (entry: { wanted: string; used: string }): boolean =>
  compact(entry.wanted) === compact(entry.used);

export type { PlanSetting };

/**
 * The plans and reported figures of ONE run (a batch or one "research all"). Held by the run's closure, never by the plugin,
 * a map or a module, so two runs and two maps cannot read each other. `end` drops everything; after it no card is in a plan.
 */
export class ResearchPlanSession {
  private readonly trees = new Map<string, SessionTree>();
  private readonly cards = new Map<string, SessionTree>();
  private readonly outcomes = new Map<string, CardOutcome>();
  private ended = false;
  /** 「先做企劃再查」 as the run started; absent: every brief holds its points as they are. */
  pointByPoint?: boolean;
  /** The cards whose plan block could not be saved this run (the plan still holds for the run). */
  readonly unsaved: string[] = [];
  /** Each stored setting this run's plan wanted to give another value: what it wanted, what was stored, what the run uses. */
  readonly settings: PlanSetting[] = [];
  /** How many planning calls this run made (0 when every stored plan was reused). */
  planCalls = 0;

  add(tree: Omit<SessionTree, "reported">): void {
    if (this.ended) return;
    const entry: SessionTree = { ...tree, reported: new Map() };
    this.trees.set(tree.rootId, entry);
    for (const id of tree.modes.keys()) this.cards.set(id, entry);
  }
  /** Whether this card is planned (it then gets a brief and no raw requirements). */
  has(id: string): boolean {
    return !this.ended && this.cards.has(id);
  }
  get size(): number {
    return this.ended ? 0 : this.cards.size;
  }
  modeOf(id: string): PlanMode | undefined {
    return this.ended ? undefined : this.cards.get(id)?.modes.get(id);
  }
  /** The cards this card waits for (its batch descendants and its needs). */
  prerequisitesOf(id: string): string[] {
    return this.ended ? [] : [...(this.cards.get(id)?.prerequisites[id] ?? [])];
  }
  /** The card's own share of the requirements (see {@link trustedPlanText}); empty when it is not planned. */
  userTextOf(id: string): string {
    const tree = this.ended ? undefined : this.cards.get(id);
    const card = tree?.plan.cards.find(item => item.id === id);
    return tree && card ? trustedPlanText(tree.requirements ?? "", card) : "";
  }
  /** The figure names this card owns. */
  figureNamesOf(id: string): string[] {
    const tree = this.ended ? undefined : this.cards.get(id);
    return tree ? tree.plan.figures.filter(figure => figure.owner === id).map(figure => figure.name) : [];
  }
  /** The plan of the card's tree and how its cards take part; undefined when the card is not planned. */
  planOf(id: string): { plan: ResearchPlan; modes: ReadonlyMap<string, PlanMode> } | undefined {
    return this.ended ? undefined : this.cards.get(id);
  }
  /** What the look-up of one card is about: the card's own part of the brief, and the figures other cards hold. */
  lookupScope(
    id: string,
    titleOf: (id: string) => string,
    language: ContentLanguage
  ): { scope: string; known: string } {
    const tree = this.ended ? undefined : this.cards.get(id);
    if (!tree) return { scope: "", known: "" };
    return {
      scope: buildCardBrief({
        plan: { ...tree.plan, figures: tree.plan.figures.filter(figure => figure.owner === id) },
        cardId: id,
        titleOf,
        prerequisites: [],
        reported: new Map(),
        language,
        links: planLinks(tree.requirements ?? "")
      }),
      known: tree.plan.figures
        .filter(figure => figure.owner !== id)
        .map(figure => cleanPlanField(figure.name))
        .join("\n")
    };
  }
  /** The notes outside the batch that hold a figure of the card's plan, as they were when the plan was made; one entry per note. */
  outsideNotes(id: string, titleOf: (id: string) => string): Array<{ title: string; summary: string }> {
    const tree = this.ended ? undefined : this.cards.get(id);
    if (!tree) return [];
    const owners = new Set(tree.plan.figures.map(figure => figure.owner));
    for (const card of tree.plan.cards) owners.delete(card.id);
    return [...owners].map(owner => ({ title: titleOf(owner), summary: tree.outsideSummaries?.get(owner) ?? "" }));
  }
  /**
   * The brief of one card as of now: call it when the card really starts, so the prerequisites' reports are in. `settled`: the
   * figures the fast flow settled (its cards write before the prerequisites have reported).
   */
  brief(
    id: string,
    titleOf: (id: string) => string,
    language: ContentLanguage,
    settled?: ReadonlyMap<string, SettledReport>
  ): string {
    const tree = this.ended ? undefined : this.cards.get(id);
    if (!tree) return "";
    return buildCardBrief({
      plan: tree.plan,
      cardId: id,
      titleOf,
      prerequisites: tree.prerequisites[id] ?? [],
      reported: settled ? new Map<string, PlanReport>([...tree.reported, ...settled]) : tree.reported,
      outcomes: this.outcomes,
      language,
      links: planLinks(tree.requirements ?? ""),
      outsideSummaries: tree.outsideSummaries,
      ...(settled ? { settled } : {}),
      ...this.pointsOf(tree.modes.get(id), !!settled)
    });
  }
  /** A card that only combines the cards below searches nothing; a card of the fast flow already has its look-up. */
  private pointsOf(mode: PlanMode | undefined, looked: boolean): { points?: "each" | "omit" } {
    if (this.pointByPoint === undefined || mode !== "research") return {};
    return this.pointByPoint ? (looked ? {} : { points: "each" }) : { points: "omit" };
  }
  /** Records what a card reported after its note was written; names the card does not own are dropped. */
  report(id: string, figures: ReadonlyArray<{ name: string; value: string; note: string }> | undefined): void {
    const tree = this.ended ? undefined : this.cards.get(id);
    if (!tree || !figures) return;
    for (const figure of figures)
      if (figure.value && tree.plan.figures.some(item => item.name === figure.name && item.owner === id))
        tree.reported.set(figure.name, { value: figure.value, note: figure.note });
  }
  /** Each figure a written card reported that another written card of the plan needs (`needs`): the card it came from, the card that needs it, the name and the value. */
  neededFigures(): Array<{ from: string; to: string; name: string; value: string }> {
    const out: Array<{ from: string; to: string; name: string; value: string }> = [];
    if (this.ended) return out;
    for (const tree of this.trees.values())
      for (const card of tree.plan.cards) {
        if (this.outcomes.get(card.id) !== "written") continue;
        for (const need of card.needs) {
          if (need === card.id || this.outcomes.get(need) !== "written") continue;
          for (const figure of tree.plan.figures) {
            const value = figure.owner === need ? tree.reported.get(figure.name)?.value : undefined;
            if (value) out.push({ from: need, to: card.id, name: figure.name, value });
          }
        }
      }
    return out;
  }
  /** Records how a card of the run came out (the brief of a card that waited for it names it when it was not written). */
  settle(id: string, outcome: CardOutcome): void {
    if (!this.ended && this.cards.has(id)) this.outcomes.set(id, outcome);
  }
  outcomeOf(id: string): CardOutcome | undefined {
    return this.ended ? undefined : this.outcomes.get(id);
  }
  /** Drops every plan and report (the run ended, stopped, or the view went away). */
  end(): void {
    this.ended = true;
    this.trees.clear();
    this.cards.clear();
    this.outcomes.clear();
  }
}

/** The cards grouped by the root of their tree, in the order given. */
export function groupByRoot(nodes: readonly TreeNode[], ids: readonly string[]): Map<string, string[]> {
  const parentOf = new Map(nodes.map(node => [node.id, node.parentId]));
  const rootOf = (id: string): string => {
    const seen = new Set<string>();
    let current = id;
    for (; !seen.has(current);) {
      seen.add(current);
      const parent = parentOf.get(current);
      if (parent === null || parent === undefined || !parentOf.has(parent)) break;
      current = parent;
    }
    return current;
  };
  const groups = new Map<string, string[]>();
  for (const id of ids) groups.set(rootOf(id), [...(groups.get(rootOf(id)) ?? []), id]);
  return groups;
}

/** How many of these cards a plan covers: those in a tree with two or more of them. */
export function plannedCardCount(nodes: readonly TreeNode[], ids: readonly string[], fewest = 2): number {
  let count = 0;
  for (const group of groupByRoot(nodes, ids).values()) if (group.length >= fewest) count += group.length;
  return count;
}

/** The note blocks of the cards, read and written by the caller; the lines are the raw lines between the plan markers. */
export interface PlanBlockPorts {
  read(id: string): PlanBlockRead | Promise<PlanBlockRead>;
  /** Gets the lines as they are in the note now and returns the lines to keep; false (or a throw) means the block was not saved. */
  write(id: string, edit: (lines: string[]) => string[]): boolean | void | Promise<boolean | void>;
  names: PlanBlockNames;
}

export interface PlanTreesInput {
  /** Every card of the map. */
  nodes: readonly TreeNode[];
  describe: (id: string) => { title: string; summary: string } | undefined;
  /** The batch cards in run order, each with how it takes part. */
  modes: ReadonlyMap<string, PlanMode>;
  requirements: string;
  userWords: readonly string[];
  base: Pick<ResearchPlanRequest, "usageMapPath" | "language" | "contentLanguage" | "model" | "reasoning">;
  /** With ports a stored plan is read, reused or completed, and a new plan is added to the blocks; without, nothing is stored. */
  blocks?: PlanBlockPorts;
  /** 「先做企劃再查」: on, a tree with one batch card is planned too; off, the briefs of researched cards hold no points. */
  pointByPoint?: boolean;
}

const sameLines = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((line, index) => line === b[index]);

/**
 * One plan per tree that has two or more batch cards, one after another (the first failure ends it: the batch must not start
 * half planned). A tree with one batch card is not planned. The original requirements go only into these requests. A stop
 * throws a `stopped` error; the service already retried a failed plan once.
 *
 * With `blocks`, every block of the planned trees is read first: two blocks in one note throw an `ambiguous` error (detail =
 * the card) before any call. A tree whose stored plan is complete and with no new requirements is used as stored, with no call;
 * otherwise one call is made with the stored plan as fixed input and the new plan is added to the blocks (the user's lines
 * win) after every tree is planned and before this returns.
 */
export async function planBatchTrees(
  service: { plan(request: ResearchPlanRequest, signal: AbortSignal): Promise<ResearchPlan> },
  input: PlanTreesInput,
  signal: AbortSignal
): Promise<ResearchPlanSession> {
  const groups = groupByRoot(input.nodes, [...input.modes.keys()]);
  const session = new ResearchPlanSession();
  session.pointByPoint = input.pointByPoint;
  const ports = input.blocks;
  const language = noteLanguageOf(input.base.contentLanguage ?? input.base.language);
  const notSaved = new Set<PlanSetting>();
  try {
    const jobs: Array<{
      rootId: string;
      ids: string[];
      modes: Map<string, PlanMode>;
      planNodes: ReturnType<typeof buildResearchPlanNodes>;
      reads: Map<string, PlanBlockRead>;
    }> = [];
    for (const [rootId, ids] of groups) {
      if (ids.length < (input.pointByPoint ? 1 : 2)) continue;
      const modes = new Map(ids.map(id => [id, input.modes.get(id) as PlanMode]));
      const planNodes = buildResearchPlanNodes(input.nodes, input.describe, modes, rootId);
      const reads = new Map<string, PlanBlockRead>();
      for (const id of new Set([rootId, ...ids])) {
        if (!ports) break;
        const read = await ports.read(id);
        if (read.kind === "ambiguous")
          throw new ResearchPlanError(
            "ambiguous",
            `Two research plans in one note: ${input.describe(id)?.title ?? id}`,
            id
          );
        reads.set(id, read);
      }
      jobs.push({ rootId, ids, modes, planNodes, reads });
    }
    const planned: Array<{ job: (typeof jobs)[number]; plan: ResearchPlan; tree: BlockTreeInput | undefined }> = [];
    for (const job of jobs) {
      const { rootId, ids, modes, planNodes, reads } = job;
      if (signal.aborted) throw new ResearchPlanError("stopped", "Research plan stopped");
      const inTree = new Set(planNodes.map(node => node.id));
      const names = ports?.names;
      const parse = (id: string): ParsedPlanBlock | undefined => {
        const read = reads.get(id);
        return read?.kind === "one" && names ? parsePlanBlock(read.lines, names.resolve) : undefined;
      };
      const stored: BlockTreeInput = {
        root: parse(rootId),
        cards: new Map(ids.flatMap(id => (parse(id) ? [[id, parse(id) as ParsedPlanBlock] as const] : []))),
        rootId,
        modes,
        usable: id => inTree.has(id)
      };
      if (ports && !input.requirements.trim() && planIsComplete(stored)) {
        planned.push({ job, plan: planFromBlocks(stored), tree: undefined });
        continue;
      }
      const existing = ports ? existingPlanOf(stored) : undefined;
      session.planCalls++;
      const plan = await service.plan(
        {
          ...input.base,
          rootQuestion: input.describe(rootId)?.title ?? "",
          nodes: planNodes,
          requirements: input.requirements,
          userWords: limitUserWords(input.userWords),
          ...(existing ? { existing } : {})
        },
        signal
      );
      if (signal.aborted) throw new ResearchPlanError("stopped", "Research plan stopped");
      planned.push({ job, plan, tree: ports ? stored : undefined });
    }
    for (const { job, plan, tree } of planned) {
      const { rootId, ids, modes, planNodes, reads } = job;
      let final = plan;
      if (ports && tree) {
        const inTree = new Set(planNodes.map(node => node.id));
        const finals = new Map<string, string[]>();
        const treeTitle = jobs.length > 1 ? { tree: input.describe(rootId)?.title ?? rootId } : {};
        // Every claimed change, refusal or addition of a setting, read from the root block as it stands (written before the next block).
        const recordSettings = (rootLines: readonly string[], saved: boolean): void => {
          const entries = settingEntries(
            plan.assumptions,
            tree.root?.assumptions ?? [],
            parsePlanBlock(rootLines, ports.names.resolve).assumptions,
            treeTitle.tree
          );
          session.settings.push(...entries);
          if (!saved) for (const entry of entries) notSaved.add(entry);
        };
        for (const id of new Set([rootId, ...ids])) {
          const read = reads.get(id);
          const before = read?.kind === "one" ? read.lines : [];
          const merge = (lines: readonly string[]): string[] =>
            mergePlanBlock(lines, plan, id, {
              isRoot: id === rootId,
              names: ports.names,
              language,
              usable: card => inTree.has(card),
              requirements: input.requirements,
              before
            });
          // The lines as they are in the note now: the user may have edited the block while the plan was being made.
          const now = await ports.read(id);
          const current = now.kind === "one" ? now.lines : now.kind === "none" ? [] : before;
          let lines = merge(current);
          const finish = (done: string[], saved: boolean): void => {
            finals.set(id, done);
            if (id === rootId) recordSettings(done, saved);
          };
          if (sameLines(lines, current)) {
            finish(lines, true);
            continue;
          }
          if (signal.aborted) throw new ResearchPlanError("stopped", "Research plan stopped");
          let saved = false;
          try {
            saved = (await ports.write(id, current => (lines = merge(current)))) !== false;
          } catch {
            saved = false;
          }
          if (!saved && signal.aborted) throw new ResearchPlanError("stopped", "Research plan stopped");
          if (!saved) {
            // The first read after planning, so a line the user edited meanwhile counts for this run.
            // A note that did not read as exactly one block then (none, two blocks, moved or busy) keeps the block it had before planning, never an empty one.
            lines = merge(now.kind === "one" ? now.lines : before);
            session.unsaved.push(id);
          }
          finish(lines, saved);
        }
        if (signal.aborted) throw new ResearchPlanError("stopped", "Research plan stopped");
        const parse = (id: string): ParsedPlanBlock => parsePlanBlock(finals.get(id) ?? [], ports.names.resolve);
        final = planFromBlocks(
          {
            root: parse(rootId),
            cards: new Map(ids.map(id => [id, parse(id)])),
            rootId,
            modes,
            usable: id => inTree.has(id)
          },
          plan
        );
      }
      session.add({
        rootId,
        plan: final,
        modes,
        prerequisites: planPrerequisites(final, planNodes, ids, modes),
        requirements: input.requirements,
        outsideSummaries: new Map(
          planNodes.filter(node => node.role === "outside").map(node => [node.id, node.summary])
        )
      });
    }
  } catch (error) {
    session.end();
    // A stop may come after a setting was already written to a note: the caller still shows those whose root was really saved.
    const carried = session.settings.filter(entry => !notSaved.has(entry));
    if (carried.length && error && typeof error === "object") Object.assign(error, { settings: carried });
    throw error;
  }
  return session;
}

export type SingleCardBrief =
  { kind: "none" } | { kind: "ambiguous"; id: string } | { kind: "brief"; text: string; figureNames: string[] };

/**
 * The brief of one card researched alone (rule 4): never planned; its own outline plus the root's shared part (assumptions,
 * the figures and who owns them, the root's own lines). The caller still sends the raw requirements. `none` when the card
 * has no outline and the root no shared part: the request then goes as it is today.
 */
export function singleCardBrief(input: {
  cardId: string;
  rootId: string;
  own: PlanBlockRead;
  /** The root's block; ignored when the card is the root. */
  root: PlanBlockRead;
  names: PlanBlockNames;
  titleOf: (id: string) => string;
  language: ContentLanguage;
  /** Whether a card is in the card's tree; a figure whose owner is not is left out. Defaults to every card. */
  inTree?: (id: string) => boolean;
  points?: "each" | "omit";
}): SingleCardBrief {
  const isRoot = input.cardId === input.rootId;
  const rootRead = isRoot ? input.own : input.root;
  if (input.own.kind === "ambiguous") return { kind: "ambiguous", id: input.cardId };
  if (rootRead.kind === "ambiguous") return { kind: "ambiguous", id: input.rootId };
  const read = (value: PlanBlockRead): ParsedPlanBlock | undefined =>
    value.kind === "one" ? parsePlanBlock(value.lines, input.names.resolve) : undefined;
  const own = read(input.own);
  const root = isRoot ? own : read(input.root);
  const outline = !!own && !!(own.question || own.points.length || (!isRoot && own.extra.length));
  if (!outline && !root?.shared) return { kind: "none" };
  const figures = root?.shared ? usableFigures(root, id => input.inTree?.(id) ?? true) : [];
  const plan: ResearchPlan = {
    assumptions: root?.shared ? root.assumptions : [],
    figures,
    common: "",
    ...(root?.shared && root.extra.length ? { userCommon: root.extra } : {}),
    cards: [
      {
        id: input.cardId,
        question: own?.question ?? "",
        points: own ? (isRoot ? own.points : [...own.points, ...own.extra]) : [],
        needs: [],
        ask: "",
        links: []
      }
    ]
  };
  const text = buildCardBrief({
    plan,
    cardId: input.cardId,
    titleOf: input.titleOf,
    prerequisites: [],
    reported: new Map(),
    language: input.language,
    ...(input.points ? { points: input.points } : {})
  });
  return text
    ? {
        kind: "brief",
        text,
        figureNames: figures.filter(figure => figure.owner === input.cardId).map(figure => figure.name)
      }
    : { kind: "none" };
}
