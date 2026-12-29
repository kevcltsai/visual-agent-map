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
  /** A sentence for the AI chat: a press puts it in the message field; `slot` are the words to type over. */
  | {
      readonly kind: "say";
      readonly key: TranslationKey;
      readonly names?: readonly Name[];
      readonly slot?: TranslationKey;
    }
  /** Leads to another page. */
  | { readonly kind: "go"; readonly page: HelpPageId }
  /** From here to the end of the page: folded behind this title. */
  | { readonly kind: "more"; readonly key: TranslationKey };
export type HelpPageId =
  | "talk"
  | "parts"
  | "read"
  | "one"
  | "book"
  | "pic"
  | "back"
  | "hot"
  | "src"
  | "rel"
  | "line"
  | "tone"
  | "hyp"
  | "tree";
export interface HelpPage {
  readonly id: HelpPageId;
  readonly title: TranslationKey;
  /** Other words people look for, never shown. */
  readonly words: TranslationKey;
  /** Finds on the canvas what the page explains; none for something to do. */
  readonly mark?: string;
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
const say = (key: TranslationKey, slot?: TranslationKey): Block => ({ kind: "say", key, names: slot && [slot], slot });
const figure = (name: HelpFigure): Block => ({ kind: "figure", figure: name });

/**
 * The pages, in the order of the lists. A new kind of mark on the map gets its page here; one with a `mark` tells what a thing is, one
 * without how to do something. What needs the user to act stands before what only has to be understood.
 */
export const HELP_PAGES: readonly HelpPage[] = [
  {
    id: "talk",
    title: "ui.maphelp_talk",
    words: "ui.maphelp_talk_words",
    blocks: [
      lead("ui.maphelp_talk_lead"),
      title("ui.maphelp_talk_steps"),
      figure("chat"),
      text("ui.maphelp_talk_step_1"),
      text("ui.maphelp_talk_step_2"),
      text("ui.maphelp_talk_step_3_0", "ui.map_chat_send"),
      title("ui.maphelp_talk_try"),
      small("ui.maphelp_talk_try_text"),
      say("ui.maphelp_say_sub"),
      say("ui.maphelp_say_summary"),
      say("ui.maphelp_say_look"),
      say("ui.maphelp_say_branch_0", "ui.maphelp_slot_card"),
      say("ui.maphelp_say_order"),
      say("ui.maphelp_say_tidy"),
      say("ui.maphelp_say_delete"),
      title("ui.maphelp_talk_well"),
      text("ui.maphelp_talk_well_text"),
      term("ui.maphelp_talk_bad", "ui.maphelp_talk_bad_text"),
      term("ui.maphelp_talk_good", "ui.maphelp_talk_good_text"),
      { kind: "go", page: "parts" },
      title("ui.maphelp_talk_wait"),
      text("ui.maphelp_talk_wait_0", "ui.map_chat_plan_apply"),
      title("ui.maphelp_talk_undo"),
      text("ui.maphelp_talk_undo_0", "ui.undo"),
      title("ui.maphelp_talk_not"),
      text("ui.maphelp_talk_not_0", "ui.tree_change_locked")
    ]
  },
  {
    id: "parts",
    title: "ui.maphelp_parts",
    words: "ui.maphelp_parts_words",
    blocks: [
      lead("ui.maphelp_parts_lead"),
      small("ui.maphelp_parts_try"),
      title("ui.maphelp_parts_map"),
      figure("parts"),
      term("ui.maphelp_part_tree", "ui.maphelp_part_tree_text"),
      say("ui.maphelp_say_tree_0", "ui.maphelp_slot_topic"),
      term("ui.maphelp_part_top", "ui.maphelp_part_top_text"),
      say("ui.maphelp_say_top_0", "ui.maphelp_slot_name"),
      term("ui.maphelp_part_sub", "ui.maphelp_part_sub_text"),
      say("ui.maphelp_say_sub"),
      term("ui.maphelp_part_branch", "ui.maphelp_part_branch_text"),
      say("ui.maphelp_say_branch_0", "ui.maphelp_slot_card"),
      term("ui.maphelp_part_line", "ui.maphelp_part_line_text"),
      say("ui.maphelp_say_line_0", "ui.maphelp_slot_card"),
      title("ui.maphelp_parts_card"),
      figure("card"),
      term("ui.maphelp_part_title", "ui.maphelp_part_title_text"),
      say("ui.maphelp_say_title_0", "ui.maphelp_slot_name"),
      term("ui.maphelp_part_summary", "ui.maphelp_part_summary_text"),
      say("ui.maphelp_say_summary"),
      term("ui.maphelp_part_look", "ui.maphelp_part_look_text"),
      say("ui.maphelp_say_look"),
      term("ui.maphelp_part_note", "ui.maphelp_part_note_text_0", "ui.card_tool_note"),
      say("ui.maphelp_say_note"),
      small("ui.maphelp_part_own_0_1", "ui.more_mind_map_actions", "ui.record_out"),
      term("ui.topic_type", "ui.maphelp_part_kind_text_0_1", "ui.topic_kind_hypothesis", "ui.topic_kind_conclusion"),
      say("ui.maphelp_say_kind"),
      title("ui.maphelp_parts_more"),
      term("ui.maphelp_part_picture", "ui.maphelp_part_picture_text"),
      say("ui.maphelp_say_picture_0", "ui.maphelp_slot_topic"),
      term("ui.maphelp_part_anchor", "ui.maphelp_part_anchor_text"),
      term("ui.summaries_group", "ui.maphelp_part_bracket_text"),
      term("ui.maphelp_part_text", "ui.maphelp_part_text_text"),
      term("ui.maphelp_part_tab", "ui.maphelp_part_tab_text"),
      { kind: "go", page: "talk" }
    ]
  },
  {
    id: "read",
    title: "ui.maphelp_read",
    words: "ui.maphelp_read_words",
    blocks: [
      lead("ui.maphelp_read_lead"),
      title("ui.maphelp_read_when"),
      text("ui.maphelp_read_when_text"),
      title("ui.maphelp_read_how"),
      text("ui.maphelp_read_how_0", "ui.level_view"),
      text("ui.maphelp_read_next"),
      title("ui.maphelp_read_back"),
      text("ui.maphelp_read_back_0", "ui.level_back_whole"),
      title("ui.maphelp_read_empty"),
      text("ui.maphelp_read_empty_text"),
      { kind: "go", page: "one" }
    ]
  },
  {
    id: "one",
    title: "ui.maphelp_one",
    words: "ui.maphelp_one_words",
    blocks: [
      lead("ui.maphelp_one_lead"),
      title("ui.maphelp_one_when"),
      text("ui.maphelp_one_when_text"),
      title("ui.maphelp_one_how"),
      figure("ask"),
      text("ui.maphelp_one_how_0", "ui.card_tool_ai"),
      term("ui.card_menu_brief_research", "ui.maphelp_one_quick"),
      term("ui.research_all_notes", "ui.maphelp_one_full_0", "ui.topic_chat_send"),
      small("ui.maphelp_one_uses"),
      title("ui.maphelp_one_after"),
      text("ui.maphelp_one_after_0", "ui.card_tool_note"),
      title("ui.maphelp_one_drop"),
      text("ui.maphelp_one_drop_0", "ui.undo"),
      title("ui.maphelp_one_stop"),
      text("ui.maphelp_one_stop_0", "ui.map_chat_stop"),
      title("ui.maphelp_one_unseen"),
      text("ui.maphelp_one_unseen_0", "ui.level_view_all")
    ]
  },
  {
    id: "book",
    title: "ui.maphelp_book",
    words: "ui.maphelp_book_words",
    blocks: [
      lead("ui.maphelp_book_lead"),
      title("ui.maphelp_book_when"),
      text("ui.maphelp_book_when_text"),
      title("ui.maphelp_book_how"),
      text("ui.maphelp_book_how_0_1", "ui.book_button", "ui.book_start_go"),
      title("ui.maphelp_book_next"),
      text("ui.maphelp_book_next_text"),
      title("ui.maphelp_book_stop"),
      text("ui.maphelp_book_stop_0", "ui.book_stop"),
      title("ui.maphelp_book_undo"),
      text("ui.maphelp_book_undo_0", "ui.remove_from_map")
    ]
  },
  {
    id: "back",
    title: "ui.maphelp_back_page",
    words: "ui.maphelp_back_words",
    blocks: [
      lead("ui.maphelp_back_lead"),
      title("ui.maphelp_back_now"),
      text("ui.maphelp_back_now_0", "ui.undo"),
      title("ui.maphelp_back_later"),
      figure("removed"),
      text("ui.maphelp_back_later_0_1_2", "ui.undo", "ui.recently_removed", "ui.add_to_mind_map"),
      title("ui.maphelp_back_where"),
      text("ui.maphelp_back_where_text"),
      title("ui.maphelp_back_del"),
      text("ui.maphelp_back_del_0", "ui.remove_from_map"),
      title("ui.maphelp_back_only"),
      text("ui.maphelp_back_only_0", "ui.removed_branch_only_this"),
      small("ui.maphelp_back_file")
    ]
  },
  {
    id: "hot",
    title: "ui.maphelp_hot",
    words: "ui.maphelp_hot_words",
    mark: '[data-tree-change="affected"]',
    blocks: [
      lead("ui.maphelp_hot_lead"),
      figure("affected"),
      text("ui.maphelp_hot_example"),
      title("ui.maphelp_hot_do"),
      text("ui.maphelp_hot_do_0_1", "ui.tree_change_affected", "ui.card_ai_synthesize"),
      title("ui.maphelp_hot_keep"),
      text("ui.maphelp_hot_keep_0_1", "ui.tree_change_affected", "ui.unsourced_close"),
      title("ui.maphelp_hot_when"),
      text("ui.maphelp_hot_when_0_1", "ui.relation_name_supports", "ui.relation_name_derives_from")
    ]
  },
  {
    id: "src",
    title: "ui.maphelp_src",
    words: "ui.maphelp_src_words",
    mark: ".vam-proof-tag.is-unsourced",
    blocks: [
      lead("ui.maphelp_src_lead"),
      figure("unsourced"),
      text("ui.maphelp_src_mean"),
      title("ui.maphelp_src_do"),
      text("ui.maphelp_src_do_0_1", "ui.unsourced_tag", "ui.unsourced_again"),
      title("ui.maphelp_src_self"),
      text("ui.maphelp_src_self_0", "ui.card_tool_note"),
      title("ui.maphelp_src_close"),
      text("ui.maphelp_src_close_0_1", "ui.unsourced_tag", "ui.unsourced_close"),
      small("ui.maphelp_src_none")
    ]
  },
  {
    id: "rel",
    title: "ui.maphelp_rel",
    words: "ui.maphelp_rel_words",
    blocks: [
      lead("ui.maphelp_rel_lead"),
      figure("maps"),
      title("ui.maphelp_rel_when"),
      text("ui.maphelp_rel_when_text"),
      title("ui.maphelp_rel_how"),
      text("ui.maphelp_rel_how_0_1", "ui.related_cards", "ui.related_find"),
      text("ui.maphelp_rel_list"),
      title("ui.maphelp_rel_back"),
      text("ui.maphelp_rel_back_text"),
      title("ui.maphelp_rel_safe"),
      text("ui.maphelp_rel_safe_text"),
      title("ui.maphelp_rel_unseen"),
      text("ui.maphelp_rel_unseen_text")
    ]
  },
  {
    id: "pic",
    title: "ui.maphelp_pic",
    words: "ui.maphelp_pic_words",
    blocks: [
      lead("ui.maphelp_pic_lead"),
      title("ui.maphelp_talk_try"),
      small("ui.maphelp_pic_try"),
      say("ui.maphelp_say_pic_0", "ui.maphelp_slot_pic")
    ]
  },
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
      text("ui.maphelp_line_hot_0_1_2", "ui.tree_change_affected", "ui.card_ai_synthesize", "ui.unsourced_close"),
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
    mark: ".vam-tree-zone",
    blocks: [
      lead("ui.maphelp_tree_lead"),
      text("ui.maphelp_tree_pick"),
      text("ui.maphelp_tree_mix"),
      title("ui.tree_kind_topdown"),
      figure("knowledge"),
      text("ui.maphelp_tree_know"),
      text("ui.maphelp_tree_know_0", "ui.new_map"),
      text("ui.maphelp_tree_own_0_1", "ui.level_view_all", "ui.card_edge_add"),
      title("ui.tree_kind_analysis"),
      figure("question"),
      text("ui.maphelp_tree_ask"),
      text("ui.maphelp_tree_ask_0", "ui.analysis_build_title"),
      text("ui.maphelp_tree_fresh_0_1", "ui.more_options", "ui.analysis_build_mode_goal"),
      text("ui.maphelp_tree_outline_0", "ui.analysis_build_generate"),
      title("ui.tree_kind_book"),
      figure("book"),
      text("ui.maphelp_tree_book"),
      text("ui.maphelp_tree_book_0_1", "ui.book_button", "ui.book_start_go"),
      title("ui.maphelp_tree_change"),
      text("ui.maphelp_tree_change_text"),
      text("ui.maphelp_tree_change_0", "ui.analysis_build_title"),
      title("ui.maphelp_tree_run_0", "ui.research_all"),
      text("ui.maphelp_tree_run")
    ]
  }
];
/** What everybody needs first: the first group of 「其他說明」 on every map. */
export const HELP_BASICS: readonly HelpPageId[] = ["talk", "parts", "back"];
/** The two things of the legend, as the search names them. */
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
  // A sentence to click is no answer: the search does not look in it.
  if (block.kind === "figure" || block.kind === "go" || block.kind === "say") return "";
  const body = helpText(block.key, "names" in block ? block.names : []);
  return block.kind === "term" ? `${t(block.term)} ${body}` : body;
}

/** These two mention everything a map has, so a page about the thing itself goes first. */
const OVERVIEWS: readonly HelpPageId[] = ["talk", "parts"];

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
  const overview = (page: HelpPage): number => Number(OVERVIEWS.includes(page.id));
  const entries = [
    ...[...HELP_PAGES].sort((a, b) => overview(a) - overview(b)).map(page => ({ ...page, page })),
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
  const isAsked = (term: TranslationKey, spoken: string[]): boolean => {
    const name = foldSearchText(t(term).replace(/^[\u2460-\u2473]\s*/u, ""));
    return asked.join(" ") === name || (HAN.test(name) && spoken.includes(name));
  };
  const weight = (word: string): number => (HAN.test(word) ? word.length : 2) * (letters.length + 1);
  const sum = (list: string[], body: string): number =>
    list.reduce((total, word) => total + (body.includes(word) ? weight(word) : 0), 0);
  /** Where a page answers it; null for its first sentence, which says what the thing is. */
  const placeIn = (page: HelpPage, names: string): number | null => {
    const why = WHY.test(query),
      how = HOW.test(query),
      spoken = spokenIn(names);
    // The name itself was typed: what it means.
    const named =
      why || how ? -1 : page.blocks.findIndex(block => block.kind === "term" && isAsked(block.term, spoken));
    if (named >= 0) return named;
    if (WHAT.test(query)) return null;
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
      ["title", "figure", "go", "say"].includes(page.blocks[at]?.kind) && at + 1 < page.blocks.length
        ? answer(at + 1)
        : at;
    return best > 0 ? answer(best) : null;
  };
  const hits: HelpHit[] = [];
  const said = (names: string): number => spokenIn(names).join("").length;
  for (const { entry, names } of [...named].sort((a, b) => said(b.names) - said(a.names)))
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
    n: said(names)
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
