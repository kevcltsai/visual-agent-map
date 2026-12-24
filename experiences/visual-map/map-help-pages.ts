import { SUPPORTED_LANGUAGES, t, translate, type TranslationKey, type UiLanguage } from "../../i18n";
import { foldSearchText, foldSearchTextCached } from "../../i18n/han-fold";
import type { HelpFigure } from "./map-help-figures";

/** A name of the interface inside a text of 說明: read from its own key, so that a renamed button is renamed here too. */
type Name = TranslationKey | readonly [TranslationKey, ...unknown[]];
type Block =
  | {
      readonly kind: "lead" | "text" | "small" | "title";
      readonly key: TranslationKey;
      readonly names?: readonly Name[];
    }
  | {
      readonly kind: "term";
      readonly term: TranslationKey;
      readonly key: TranslationKey;
      readonly names?: readonly Name[];
    }
  | { readonly kind: "figure"; readonly figure: HelpFigure }
  /** From here to the end of the page: folded behind this title. */
  | { readonly kind: "more"; readonly key: TranslationKey };
export type HelpPageId = "line" | "tone" | "hyp" | "tree";
export interface HelpPage {
  readonly id: HelpPageId;
  readonly title: TranslationKey;
  /** Other words people look for, never shown. */
  readonly words: TranslationKey;
  /** Finds on the canvas what the page explains. */
  readonly mark: string;
  readonly blocks: readonly Block[];
}
/** What 說明 finds besides its pages: it stands elsewhere already. */
export type HelpPlace = "trust" | "depth";
export type HelpHit = { readonly id: HelpPageId | HelpPlace; readonly block: number | null };

const lead = (key: TranslationKey, ...names: Name[]): Block => ({ kind: "lead", key, names });
const text = (key: TranslationKey, ...names: Name[]): Block => ({ kind: "text", key, names });
const small = (key: TranslationKey, ...names: Name[]): Block => ({ kind: "small", key, names });
const title = (key: TranslationKey, ...names: Name[]): Block => ({ kind: "title", key, names });
const term = (name: TranslationKey, key: TranslationKey, ...names: Name[]): Block => ({
  kind: "term",
  term: name,
  key,
  names
});
const figure = (name: HelpFigure): Block => ({ kind: "figure", figure: name });

/** The pages, in the order of the contents. A new kind of mark on the map gets its page here. */
export const HELP_PAGES: readonly HelpPage[] = [
  {
    id: "line",
    title: "ui.maphelp_line",
    words: "ui.maphelp_line_words",
    mark: ".vam-relation",
    blocks: [
      lead("ui.maphelp_line_lead_0", "ui.relation_name_supports"),
      figure("line"),
      text("ui.maphelp_line_example_0", "ui.relation_name_supports"),
      small("ui.maphelp_line_tree"),
      title("ui.maphelp_line_why"),
      text("ui.maphelp_line_why_0_1", "ui.relation_name_supports", "ui.relation_name_derives_from"),
      title("ui.maphelp_line_use"),
      figure("affected"),
      text("ui.maphelp_line_use_0", "ui.tree_change_affected"),
      text("ui.maphelp_line_hot_0_1_2", "ui.tree_change_affected", "ui.synthesize", "ui.unsourced_close"),
      small("ui.maphelp_line_only_0_1", "ui.relation_name_supports", "ui.relation_name_derives_from"),
      title("ui.maphelp_line_edit"),
      text("ui.maphelp_line_edit_0", "ui.undo"),
      title("ui.maphelp_line_add"),
      text("ui.maphelp_line_add_0_1", "ui.card_settings", "ui.relations_heading"),
      title("ui.maphelp_line_unseen"),
      text("ui.maphelp_line_unseen_0_1", "ui.level_view_all", "ui.level_view"),
      { kind: "more", key: "ui.maphelp_line_kinds" },
      figure("kinds"),
      term("ui.relation_name_supports", "ui.maphelp_line_supports"),
      term("ui.relation_name_contradicts", "ui.maphelp_line_contradicts"),
      term("ui.relation_name_verifies", "ui.maphelp_line_verifies"),
      term("ui.relation_name_derives_from", "ui.maphelp_line_derives"),
      term("ui.relation_name_related", "ui.maphelp_line_related"),
      term("ui.relation_name_prerequisite", "ui.maphelp_line_before")
    ]
  },
  {
    id: "tone",
    title: "ui.maphelp_tone",
    words: "ui.maphelp_tone_words",
    mark: ".vam-plain-bar",
    blocks: [
      lead("ui.maphelp_tone_lead_0", "ui.plain_tab_original"),
      figure("original"),
      small("ui.maphelp_tone_skip"),
      title("ui.maphelp_tone_when"),
      text("ui.maphelp_tone_when_0_1", "ui.plain_template_friend", "ui.plain_tab_original"),
      title("ui.maphelp_tone_add"),
      text("ui.maphelp_tone_add_0_1", "ui.plain_first_add", "ui.plain_dialog_add"),
      figure("tab"),
      text("ui.maphelp_tone_empty_0", ["ui.plain_write_0", 5]),
      title("ui.maphelp_tone_change"),
      text("ui.maphelp_tone_change_0", ["ui.plain_update_0", 1]),
      title("ui.maphelp_tone_drop"),
      text("ui.maphelp_tone_drop_0_1", "ui.plain_menu_delete", "ui.undo"),
      small("ui.maphelp_tone_max")
    ]
  },
  {
    id: "hyp",
    title: "ui.maphelp_hyp",
    words: "ui.maphelp_hyp_words",
    mark: '.vam-stage [data-topic-kind="hypothesis"]',
    blocks: [
      lead("ui.maphelp_hyp_lead"),
      figure("hypothesis"),
      text("ui.maphelp_hyp_example_0", ["ui.hypothesis_tag_0_1", "ui.hypothesis_supported", "ui.hypothesis_weak"]),
      title("ui.maphelp_hyp_when"),
      text("ui.maphelp_hyp_when_text"),
      title("ui.maphelp_hyp_read"),
      term(
        "ui.hypothesis_leaning",
        "ui.maphelp_hyp_leaning_0_1_2",
        "ui.hypothesis_supported",
        "ui.hypothesis_undecided",
        "ui.hypothesis_refuted"
      ),
      term(
        "ui.hypothesis_strength",
        "ui.maphelp_hyp_strength_0_1_2",
        "ui.hypothesis_weak",
        "ui.hypothesis_medium",
        "ui.hypothesis_strong"
      ),
      title("ui.maphelp_hyp_who"),
      text("ui.maphelp_hyp_who_0", "ui.hypothesis_refuted"),
      title("ui.maphelp_hyp_edit"),
      text("ui.maphelp_hyp_edit_0_1_2", "ui.card_settings", "ui.hypothesis_leaning", "ui.hypothesis_strength"),
      title("ui.maphelp_hyp_drop"),
      text("ui.maphelp_hyp_drop_0_1_2", "ui.topic_type", "ui.topic_kind_topic", "ui.topic_kind_hypothesis")
    ]
  },
  {
    id: "tree",
    title: "ui.maphelp_tree",
    words: "ui.maphelp_tree_words",
    mark: ".vam-tree-zone.is-knowledge, .vam-tree-zone.is-issue",
    blocks: [
      lead("ui.maphelp_tree_lead"),
      text("ui.maphelp_tree_pick"),
      title("ui.tree_kind_topdown"),
      figure("knowledge"),
      text("ui.maphelp_tree_know"),
      text("ui.maphelp_tree_know_0_1", "ui.new_map", "ui.card_edge_add"),
      title("ui.tree_kind_analysis"),
      figure("question"),
      text("ui.maphelp_tree_ask"),
      text("ui.maphelp_tree_ask_0_1", "ui.analysis_build_title", "ui.analysis_build_generate"),
      title("ui.maphelp_tree_run_0", "ui.research_all"),
      text("ui.maphelp_tree_run"),
      small("ui.maphelp_tree_swap")
    ]
  }
];
/** The two things of the first level, as the contents name them. */
export const HELP_PLACES: readonly { id: HelpPlace; title: TranslationKey; words: TranslationKey }[] = [
  { id: "trust", title: "ui.trust_title", words: "ui.maphelp_trust_words" },
  { id: "depth", title: "ui.legend_depth", words: "ui.maphelp_depth_words" }
];

export function helpText(key: TranslationKey, names: readonly Name[] = [], language?: UiLanguage): string {
  const say = (name: TranslationKey, ...values: unknown[]): string =>
    language ? translate(language, name, ...values) : t(name, ...values);
  const spell = (name: unknown): unknown =>
    typeof name === "string" && name.startsWith("ui.") ? say(name as TranslationKey) : name;
  return say(
    key,
    ...names.map(name => (typeof name === "string" ? say(name) : say(name[0], ...name.slice(1).map(spell))))
  );
}
function blockText(block: Block): string {
  if (block.kind === "figure") return "";
  const body = helpText(block.key, "names" in block ? block.names : []);
  return block.kind === "term" ? `${t(block.term)} ${body}` : body;
}

/** Words that only make a question of it. Longer ones first. */
const FILLERS =
  /為什麼|为什么|什麼是|什么是|是什麼|是什么|怎麼樣|怎么样|怎麼|怎么|如何|卡片|什麼|什么|可以|請問|请问|[的了嗎吗呢是要我把]|\b(?:how|what|why|do|does|did|is|are|the|a|an|to|i|can|my|of|this|that|it|cards?)\b/gi;
const words = (value: string): string[] => value.split(/[\s,，、。？?！!「」"'：:]+/).filter(Boolean);
const WHAT = /是什麼|是什么|什麼是|什么是|\bwhat(?:'s| is| are)\b/i;
const WHY = /為什麼|为什么|為何|为何|\bwhy\b/i;
const HOW = /怎麼|怎么|如何|\bhow\b/i;
/** One character that stands in too many words to say anything inside a question. */
const GRADES = /^[低中高弱強强]$/u;
const HAN = /\p{Script=Han}/u;

/**
 * What a search of 說明 finds, best first: every word in the name or the other words of a page, then in its text (`block`: where). When no
 * page has the words as typed, a question such as 「這條線是什麼」 finds the page whose own words stand in it, or most of whose characters do.
 * Any interface language finds a page, and Traditional and Simplified characters are the same.
 */
export function searchHelp(typedQuery: string): HelpHit[] {
  const query = typedQuery.replace(/\bremove\b/gi, "delete");
  const typed = words(foldSearchText(query));
  if (!typed.length) return [];
  const kept = words(foldSearchText(query.replace(FILLERS, " ")));
  const asked = kept.length ? kept : typed;
  const entries = [
    ...HELP_PAGES.map(page => ({ ...page, page })),
    ...HELP_PLACES.map(place => ({ ...place, page: null }))
  ];
  const named = entries.map(entry => ({
    entry,
    names: foldSearchTextCached(
      SUPPORTED_LANGUAGES.map(({ id }) => `${translate(id, entry.title)} ${translate(id, entry.words)}`).join(" ")
    )
  }));
  const letters = [...new Set(asked.join(""))].filter(letter => HAN.test(letter));
  const question = words(foldSearchText(query));
  /** The page's own words that stand in what was typed. */
  const spokenIn = (names: string): string[] =>
    [...new Set(words(names))].filter(name =>
      HAN.test(name)
        ? !GRADES.test(name) && question.some(part => part.includes(name))
        : name.length > 2 && question.some(part => part.startsWith(name))
    );
  const weight = (word: string): number => (HAN.test(word) ? word.length : 2) * (letters.length + 1);
  const sum = (list: string[], body: string): number =>
    list.reduce((total, word) => total + (body.includes(word) ? weight(word) : 0), 0);
  /** Where a page answers it; null for its first sentence, which says what the thing is. */
  const placeIn = (page: HelpPage, names: string): number | null => {
    if (WHAT.test(query)) return null;
    const why = WHY.test(query),
      how = HOW.test(query),
      spoken = spokenIn(names);
    const score = page.blocks.map((block, at) => {
      if (how && !at) return 0;
      const body = foldSearchTextCached(blockText(block));
      return (
        sum(asked, body) +
        sum(spoken, body) +
        letters.filter(letter => body.includes(letter)).length +
        (why && block.kind === "title" && WHY.test(body) ? letters.length * 2 + 1 : 0)
      );
    });
    const best = score.indexOf(Math.max(...score));
    // A title only asks; the answer is under it.
    const answer = (at: number): number =>
      ["title", "figure"].includes(page.blocks[at]?.kind) && at + 1 < page.blocks.length ? answer(at + 1) : at;
    return best > 0 ? answer(best) : null;
  };
  const hits: HelpHit[] = [];
  for (const { entry, names } of named)
    if (asked.every(word => names.includes(word)))
      hits.push({ id: entry.id, block: entry.page && placeIn(entry.page, names) });
  for (const { entry, names } of named) {
    if (!entry.page || hits.some(hit => hit.id === entry.id)) continue;
    const all = [names, ...entry.page.blocks.map(block => foldSearchTextCached(blockText(block)))].join("\n");
    if (asked.every(word => all.includes(word))) hits.push({ id: entry.id, block: placeIn(entry.page, names) });
  }
  if (hits.length) return hits;
  // A whole question: which page's own words stand in it, the longer the better.
  const spoken = named.map(({ entry, names }) => ({
    entry,
    names,
    n: spokenIn(names).reduce((total, name) => total + name.length, 0)
  }));
  const most = Math.max(...spoken.map(item => item.n));
  if (most)
    return spoken
      .filter(item => item.n * 2 > most)
      .sort((a, b) => b.n - a.n)
      .map(({ entry, names }) => ({ id: entry.id, block: entry.page && placeIn(entry.page, names) }));
  if (!letters.length) return hits;
  const scored = named.map(({ entry, names }) => ({
    entry,
    names,
    n: letters.filter(letter => names.includes(letter)).length
  }));
  const best = Math.max(...scored.map(item => item.n));
  // More than two thirds of what was typed: a few common characters say nothing.
  if (best * 3 <= letters.length * 2) return [];
  return scored
    .filter(item => item.n === best)
    .map(({ entry, names }) => ({ id: entry.id, block: entry.page && placeIn(entry.page, names) }));
}

/** The first words of a text, for the line under a hit. */
export function helpSnippet(page: HelpPage, block: number | null): string {
  const shown = block === null ? page.blocks[0] : page.blocks[block];
  return blockText(shown);
}
