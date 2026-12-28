import { translate } from "../../i18n";
import { LEVEL_WORDS, type ShareViewerUi, type ShareViewerUiExtras } from "./share-viewer-ui";
import type { ShareLanguage } from "./share-format";
import { SHARE_VIEWER_UI_EXTRA, type ShareExtraUiLanguage } from "./share-viewer-dictionaries";
import { LANGUAGES, OUTPUT_LANGUAGES } from "../../i18n/languages";

/** The viewer's interface text in `language` (the exporter's interface language), from the plugin dictionaries. */
export function shareViewerUiFor(language: ShareLanguage): ShareViewerUi {
  const text = (key: Parameters<typeof translate>[1]): string => translate(language, key);
  return {
    lang: language,
    readOnly: text("share.viewer_read_only"),
    madeWithVam: text("share.viewer_made_with"),
    install: text("share.viewer_install"),
    hint: text("share.viewer_hint"),
    layout: text("ui.layout"),
    collapseAll: text("ui.collapse_all"),
    expandAll: text("ui.expand_all"),
    expandToLevel: text("ui.expand_to_level_0"),
    autoLayout: text("ui.auto_layout"),
    zoomIn: text("ui.zoom_in"),
    zoomOut: text("ui.zoom_out"),
    zoomReset: text("ui.zoom_level_0_reset"),
    showAll: text("ui.show_all"),
    toResearch: text("ui.to_research"),
    topicDetails: text("share.viewer_topic_details"),
    detailsButton: text("share.viewer_details_button"),
    close: text("ui.close"),
    collapse: text("ui.collapse"),
    expandCount: text("share.viewer_expand_0"),
    subtopics: text("share.viewer_subtopics"),
    noContent: text("share.viewer_no_content"),
    imageOmitted: text("share.viewer_image_omitted"),
    imageSource: text("share.viewer_image_source_0"),
    attachmentDownload: text("share.viewer_attachment_download_0"),
    attachmentNotIncluded: text("share.viewer_attachment_not_included"),
    refLabel: text("share.viewer_ref_label"),
    refUnavailable: text("ui.knowledge_ref_unavailable"),
    resizePanel: text("share.viewer_resize_panel"),
    outline: text("share.viewer_outline"),
    untitledMap: text("share.viewer_untitled"),
    language: text("share.viewer_language"),
    aiTranslated: text("share.viewer_ai_translated_0"),
    aiTranslatedUnknown: text("share.viewer_ai_translated_unknown"),
    originalText: text("share.viewer_original_text"),
    imageTextUntranslated: text("share.viewer_image_text_untranslated"),
    markerLabel: text("share.viewer_markers_0"),
    linksLabel: text("share.viewer_links_0"),
    linkOpen: text("share.viewer_link_open_0"),
    annotatedImage: text("share.viewer_annotated_image"),
    annotatedAnchors: text("share.viewer_annotated_anchors_0"),
    anchorNamed: text("share.viewer_anchor_named_0"),
    anchorUnnamed: text("share.viewer_anchor_unnamed"),
    anchorLinks: text("ui.anchor_links"),
    anchorClickToHide: text("ui.anchor_click_to_hide"),
    anchorTopicsHidden: text("ui.anchor_topics_hidden"),
    anchorShowAll: text("ui.anchor_show_all"),
    markerNames: {
      done: text("share.viewer_marker_done"),
      warning: text("share.viewer_marker_warning"),
      star: text("share.viewer_marker_star")
    },
    colorLabel: text("share.viewer_color_0"),
    colorNames: {
      red: text("share.viewer_color_red"),
      orange: text("share.viewer_color_orange"),
      yellow: text("share.viewer_color_yellow"),
      green: text("share.viewer_color_green"),
      blue: text("share.viewer_color_blue"),
      purple: text("share.viewer_color_purple")
    },
    kindLabel: text("share.viewer_kind_0"),
    kindNames: {
      action: text("ui.topic_kind_action"),
      atomic: text("ui.topic_kind_atomic"),
      hypothesis: text("ui.topic_kind_hypothesis"),
      evidence: text("ui.topic_kind_evidence"),
      conclusion: text("ui.topic_kind_conclusion")
    },
    relationNames: {
      supports: text("ui.relation_name_supports"),
      contradicts: text("ui.relation_name_contradicts"),
      verifies: text("ui.relation_name_verifies"),
      derives_from: text("ui.relation_name_derives_from"),
      related: text("ui.relation_name_related"),
      prerequisite: text("ui.relation_name_prerequisite")
    },
    imageRelations: text("ui.card_image_relations_0"),
    hypothesisTag: text("ui.hypothesis_tag_0_1"),
    hypothesisUndecided: text("ui.hypothesis_tag_undecided"),
    leaningNames: {
      supported: text("ui.hypothesis_supported"),
      undecided: text("ui.hypothesis_undecided"),
      refuted: text("ui.hypothesis_refuted")
    },
    strengthNames: {
      none: text("ui.hypothesis_none"),
      weak: text("ui.hypothesis_weak"),
      medium: text("ui.hypothesis_medium"),
      strong: text("ui.hypothesis_strong")
    },
    treeKindNames: {
      issue: text("ui.tree_kind_analysis"),
      knowledge: text("ui.tree_kind_topdown"),
      book: text("ui.tree_kind_book")
    },
    levels: {
      ...(Object.fromEntries(LEVEL_WORDS.map(word => [word, text(`ui.${word}`)])) as ShareViewerUi["levels"]),
      level_view_all: text("share.viewer_all_cards"),
      level_nothing: text("share.viewer_no_content"),
      card_cover_missing_0: text("share.viewer_image_omitted"),
      anchor_label_empty: text("share.viewer_anchor_unnamed")
    },
    tonesLabel: text("ui.plain_tabs_label"),
    toneOriginal: text("ui.plain_tab_original"),
    pageBar: text("share.viewer_page_bar"),
    pageBefore: text("share.viewer_page_before"),
    pageUp: text("share.viewer_page_up"),
    pageAfter: text("share.viewer_page_after"),
    legend: text("ui.legend"),
    legendDepth: text("ui.legend_depth"),
    legendDepthSummary: text("ui.legend_depth_summary"),
    legendDepthText: text("ui.legend_depth_text"),
    legendDepthFull: text("ui.legend_depth_full"),
    legendTrust: text("ui.trust_title"),
    trustLow: text("ui.trust_low"),
    trustMid: text("ui.trust_mid"),
    trustHigh: text("ui.trust_high"),
    legendTrustLow: text("ui.legend_trust_low"),
    legendTrustMid: text("ui.legend_trust_mid"),
    legendTrustHigh: text("ui.legend_trust_high"),
    unsourced: text("ui.unsourced_tag"),
    unsourcedCount: text("ui.proof_unverified_0"),
    unsourcedUnread: text("ui.unsourced_no_sources"),
    relationsHeading: text("share.viewer_relations"),
    frameLabel: text("share.viewer_frame"),
    frameNamed: text("share.viewer_frame_named_0"),
    videoPlay: text("share.viewer_video_play"),
    videoNote: text("share.viewer_video_note"),
    videoNoteLocal: text("share.viewer_video_note_local"),
    videoOpen: text("share.viewer_video_open"),
    videoPlaySite: text("share.viewer_video_play_site"),
    videoNoteSite: text("share.viewer_video_note_site"),
    videoOpenSite: text("share.viewer_video_open_site"),
    reading: text("share.viewer_reading"),
    mindMap: text("share.viewer_mind_map"),
    backToReading: text("share.viewer_back_to_reading"),
    nextChapter: text("share.viewer_next_chapter"),
    chapterLabel: text("share.viewer_chapter_0"),
    chapterCount: text("share.viewer_chapters_0"),
    continueReading: text("share.viewer_continue_0"),
    fontSize: text("share.viewer_font_size"),
    sizeSmall: text("share.viewer_size_small"),
    sizeStandard: text("share.viewer_size_standard"),
    sizeLarge: text("share.viewer_size_large"),
    sizeXLarge: text("share.viewer_size_xlarge"),
    sourcesCount: text("share.viewer_sources_0"),
    enlargeImage: text("share.viewer_enlarge_image")
  };
}

// Which dictionary a language has comes from the registry and the dictionary table, not from ids written here.
const PLUGIN_LANGUAGE_IDS: readonly string[] = LANGUAGES.map(item => item.id);
const EXTRA_LANGUAGE_IDS: readonly string[] = Object.keys(SHARE_VIEWER_UI_EXTRA);
const isPluginLanguage = (value: string): value is ShareLanguage => PLUGIN_LANGUAGE_IDS.includes(value);
const isExtraLanguage = (value: string): value is ShareExtraUiLanguage => EXTRA_LANGUAGE_IDS.includes(value);

/** A language's own name: the table first, then the platform's, then the tag itself. */
function nativeNameOf(language: string): string {
  const known = [...LANGUAGES, ...OUTPUT_LANGUAGES].find(item => item.id === language);
  if (known) return known.label;
  try {
    const display: string | undefined = new Intl.DisplayNames([language], { type: "language" }).of(language);
    return display ?? language;
  } catch {
    return language;
  }
}

/**
 * The viewer text of every language a translated file carries (zh-TW, zh-CN and en from the plugin dictionaries, ja, ko
 * and es from share-viewer-dictionaries.ts, anything else shows English) and each language's own name, so the viewer
 * switches the whole page without a dictionary of its own.
 */
export function shareViewerUiExtras(languages: readonly string[]): ShareViewerUiExtras {
  const uiByLanguage: Record<string, ShareViewerUi> = {};
  const languageNames: Record<string, string> = {};
  for (const language of languages) {
    uiByLanguage[language] = isPluginLanguage(language)
      ? shareViewerUiFor(language)
      : isExtraLanguage(language)
        ? { ...SHARE_VIEWER_UI_EXTRA[language] }
        : { ...shareViewerUiFor("en"), lang: language };
    languageNames[language] = nativeNameOf(language);
  }
  return { uiByLanguage, languageNames };
}
