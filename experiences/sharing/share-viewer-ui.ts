import type { TopicColor } from "../../topic-colors";
import type { TopicMarker } from "../../topic-markers";
import type { HypothesisLeaning, HypothesisStrength } from "../../note-values";
import type { ShareNodeKind, ShareRelationKind } from "./share-format";

/** What the view 「閱讀」 (experiences/visual-map/levels/) says on the page; a test finds a word it uses that is not here. */
export const LEVEL_WORDS = [
  "level_view",
  "level_view_all",
  "level_fold_third",
  "level_unfold_third",
  "level_cards_0",
  "level_below_0",
  "level_text",
  "level_nothing",
  "level_read_text",
  "level_no_text",
  "level_path",
  "level_back_whole",
  "level_up",
  "level_read_below",
  "level_next",
  "level_next_block",
  "level_sources_0",
  "level_points_more_0",
  "points_unchecked",
  "points_unchecked_why",
  "points_unchecked_close",
  "level_sentence_gap",
  "related_back_0",
  "picture_ring",
  "card_cover_missing_0",
  "anchor_label_empty",
  "list_separator"
] as const;
export type LevelWord = (typeof LEVEL_WORDS)[number];

/**
 * Interface text of the share viewer. The exporter fills it in its own interface language and it travels inside the file
 * (`<script type="application/json" id="vam-ui">`), so the viewer needs no dictionary. `{0}` is replaced by the viewer.
 * No imports: the viewer bundle shares this type.
 */
export interface ShareViewerUi {
  /** BCP 47 tag of this text (the file's own page language follows the content language, see the viewer). */
  lang: string;
  readOnly: string;
  madeWithVam: string;
  install: string;
  hint: string;
  layout: string;
  collapseAll: string;
  expandAll: string;
  /** `{0}` is the level number. */
  expandToLevel: string;
  autoLayout: string;
  zoomIn: string;
  zoomOut: string;
  /** `{0}` is the zoom percentage, e.g. "100%". */
  zoomReset: string;
  showAll: string;
  toResearch: string;
  topicDetails: string;
  detailsButton: string;
  close: string;
  collapse: string;
  /** `{0}` is the number of hidden subtopics. */
  expandCount: string;
  subtopics: string;
  noContent: string;
  imageOmitted: string;
  /** `{0}` is the web address the image came from (shown as a link under the image). */
  imageSource: string;
  /** `{0}` is the file size (for example `412 KB`): the label of an attached file's download button. */
  attachmentDownload: string;
  /** Shown on a file card whose file is not in the shared file (too big, images off, or not found). */
  attachmentNotIncluded: string;
  /** Mark on a card that points at a card of another map (the card shows its title only). */
  refLabel: string;
  /** Shown in place of a reference whose original card could not be used. */
  refUnavailable: string;
  resizePanel: string;
  /** Label of the outline (the topic tree on the left) and of its toggle button. */
  outline: string;
  untitledMap: string;
  /** Label of the language menu in the toolbar. */
  language: string;
  /** `{0}` is the name of the original language. Shown while a translated version is open. */
  aiTranslated: string;
  /** Same notice when the original language is unknown (no `{0}`). */
  aiTranslatedUnknown: string;
  /** Menu name of the original text when its language is unknown. */
  originalText: string;
  /** Shown beside the AI notice: pictures keep their original text. */
  imageTextUntranslated: string;
  /** Accessible-name part of a topic that has markers; `{0}` is the marker names joined (ticket 33). */
  markerLabel: string;
  /** Accessible name of the topic's link row; `{0}` is the link hosts joined. */
  linksLabel: string;
  /** Accessible name of one link; `{0}` is its host. */
  linkOpen: string;
  /** Pill and accessible name of an annotated image on the canvas. */
  annotatedImage: string;
  /** `{0}` is the number of anchors on the picture. */
  annotatedAnchors: string;
  /** `{0}` is the anchor's note. */
  anchorNamed: string;
  /** Accessible name of an anchor without a note. */
  anchorUnnamed: string;
  /** What an anchor links to; `{0}` is the number of cards. */
  anchorLinks: string;
  /** Follows `anchorLinks`: what a click does. */
  anchorClickToHide: string;
  /** An anchor whose cards are hidden; `{0}` is how many. */
  anchorTopicsHidden: string;
  /** The button that shows the cards a picture's anchors hide; `{0}` is how many. */
  anchorShowAll: string;
  /** The name of each topic marker, read by screen readers instead of the symbol. */
  markerNames: Record<TopicMarker, string>;
  /** Accessible-name part of a topic that has a colour; `{0}` is the colour name (ticket 37). */
  colorLabel: string;
  /** The name of each topic colour, so colour is never the only cue. */
  colorNames: Record<TopicColor, string>;
  /** Accessible-name part of a topic that has a type; `{0}` is the type name (share-complete). */
  kindLabel: string;
  /** The name of each topic type, shown on the card and in the side panel. */
  kindNames: Record<ShareNodeKind, string>;
  /** The name of each relation kind, shown on the line and in the side panel's list. */
  relationNames: Record<ShareRelationKind, string>;
  /** The tag of a hypothesis: `{0}` its leaning, `{1}` its strength; and the one of a hypothesis with neither. */
  /** `{0}` is the number of pictures' anchors joined to the card. */
  imageRelations: string;
  hypothesisTag: string;
  hypothesisUndecided: string;
  leaningNames: Record<HypothesisLeaning, string>;
  strengthNames: Record<HypothesisStrength, string>;
  /** The names the map writes on the area behind each kind of tree. */
  treeKindNames: Record<"issue" | "knowledge" | "book", string>;
  /** The words of 「閱讀」, by the map's own keys (`ui.<name>`); 「編輯」 is called 「全部卡片」 here, since nothing can be edited. */
  levels: Record<LevelWord, string>;
  /** The tone tabs beside a tree: their name, and the first one, which is the tree as it was written. */
  tonesLabel: string;
  toneOriginal: string;
  /** The buttons at the lower edge of a phone while a card is read: their row, the page before, one level up, the next page. */
  pageBar: string;
  pageBefore: string;
  pageUp: string;
  pageAfter: string;
  /** The map's legend: its name, its two groups, what each number of sheets and each frame colour means. */
  legend: string;
  legendDepth: string;
  legendDepthSummary: string;
  legendDepthText: string;
  legendDepthFull: string;
  legendTrust: string;
  trustLow: string;
  trustMid: string;
  trustHigh: string;
  legendTrustLow: string;
  legendTrustMid: string;
  legendTrustHigh: string;
  /** The tag of a card whose text has claims without a source, `{0}` how many, and what it says when no cited source could be opened. */
  unsourced: string;
  unsourcedCount: string;
  unsourcedUnread: string;
  /** Heading of the side panel's relation list. */
  relationsHeading: string;
  /** Accessible name of a frame around cards, and `{0}` the frame's own name. */
  frameLabel: string;
  frameNamed: string;
  /** Click-to-play YouTube card: the play button label, the note under it, and the link that opens the video on YouTube. */
  videoPlay: string;
  videoNote: string;
  /** The note under the play card when the file is opened from disk: play opens YouTube in a new tab. */
  videoNoteLocal: string;
  videoOpen: string;
  /** The same three texts for a Facebook or Instagram video, `{0}` the site's name. */
  videoPlaySite: string;
  videoNoteSite: string;
  videoOpenSite: string;
  /** Illustrated book reading page: the two modes, the way back, the end-of-chapter link, and the chapter labels (`{0}` is the number). */
  reading: string;
  mindMap: string;
  backToReading: string;
  nextChapter: string;
  chapterLabel: string;
  chapterCount: string;
  /** The resume line on the cover (`{0}` is the chapter title) and the text-size menu. */
  continueReading: string;
  fontSize: string;
  sizeSmall: string;
  sizeStandard: string;
  sizeLarge: string;
  sizeXLarge: string;
  /** The folded Sources section (`{0}` is the number of entries) and the name of a picture that opens full screen. */
  sourcesCount: string;
  enlargeImage: string;
}

/**
 * What a translated file adds next to the plain interface text (inside the same `vam-ui` block, so a file without
 * translations is unchanged): the interface text per language of the file, and each language's own name.
 */
export interface ShareViewerUiExtras {
  uiByLanguage?: Record<string, ShareViewerUi>;
  languageNames?: Record<string, string>;
}

/** English text, the fallback when a field is missing or not a string in a hand-edited file (a test keeps it equal to the en dictionary). */
export const SHARE_VIEWER_UI_DEFAULT: Readonly<ShareViewerUi> = {
  lang: "en",
  readOnly: "Shared map · read-only",
  madeWithVam: "Made with VAM",
  install: "Install VAM",
  hint: "Drag empty space to pan · Scroll to zoom · Click a card to read it",
  layout: "Layout",
  collapseAll: "Collapse all",
  expandAll: "Expand all",
  expandToLevel: "Expand to level {0}",
  autoLayout: "Auto layout",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomReset: "Zoom {0}, reset to 100%",
  showAll: "Show all",
  toResearch: "To research",
  topicDetails: "Card details",
  detailsButton: "Details",
  close: "Close",
  collapse: "Collapse",
  expandCount: "Expand {0}",
  subtopics: "Subcards",
  noContent: "This card has no notes in the shared file.",
  imageOmitted: "[image not included]",
  imageSource: "Source: {0}",
  attachmentDownload: "Download ({0})",
  attachmentNotIncluded: "Not included",
  refLabel: "Reference",
  refUnavailable: "⚠ Original card unavailable",
  resizePanel: "Resize the side panel",
  outline: "Outline",
  untitledMap: "Untitled map",
  language: "Language",
  aiTranslated: "Translated by AI from {0}.",
  aiTranslatedUnknown: "Translated by AI.",
  originalText: "Original",
  imageTextUntranslated: "Text inside images is not translated.",
  markerLabel: "Markers: {0}",
  linksLabel: "Links: {0}",
  linkOpen: "Open link: {0}",
  annotatedImage: "Image",
  annotatedAnchors: "{0} anchors",
  anchorNamed: "Anchor: {0}",
  anchorUnnamed: "Anchor (no note)",
  anchorLinks: "Linked to {0} card(s)",
  anchorClickToHide: " · click to hide them",
  anchorTopicsHidden: "{0} card(s) hidden · click to show",
  anchorShowAll: "Show all ({0} hidden)",
  markerNames: {
    done: "Done",
    warning: "Warning",
    star: "Star"
  },
  colorLabel: "Color: {0}",
  colorNames: { red: "Red", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple" },
  kindLabel: "Type: {0}",
  kindNames: {
    action: "Action",
    atomic: "Atomic knowledge",
    hypothesis: "Hypothesis",
    evidence: "Evidence",
    conclusion: "Conclusion"
  },
  relationNames: {
    supports: "Supports",
    contradicts: "Contradicts",
    verifies: "Verifies",
    derives_from: "Leads to",
    related: "Related",
    prerequisite: "Prerequisite"
  },
  imageRelations: "{0} image relation(s)",
  hypothesisTag: "Hypothesis · {0} · {1}",
  hypothesisUndecided: "Hypothesis · Undecided",
  leaningNames: { supported: "Supported", undecided: "Undecided", refuted: "Refuted" },
  strengthNames: { none: "None", weak: "Weak", medium: "Medium", strong: "Strong" },
  treeKindNames: { issue: "Issue tree", knowledge: "Knowledge tree", book: "Book tree" },
  levels: {
    level_view: "Read",
    level_view_all: "All cards",
    level_fold_third: "Fold third level",
    level_unfold_third: "Unfold third level",
    level_cards_0: "{0} cards",
    level_below_0: "{0} cards below",
    level_text: "Text",
    level_nothing: "This card has no notes in the shared file.",
    level_read_text: "Read text",
    level_no_text: "No text yet",
    level_path: "Cards above",
    level_back_whole: "Whole map",
    level_up: "One level up",
    level_read_below: "Start with the first card below",
    level_next: "Next card",
    level_next_block: "This part is read. Next part",
    level_sources_0: "Sources ({0})",
    level_points_more_0: "{0} more points",
    points_unchecked: "Unresearched cards: points not looked up",
    points_unchecked_why: "The AI wrote these points from what it knows, without going online. A few can be wrong.",
    points_unchecked_close: "Don't show this on this map again",
    level_sentence_gap: ". ",
    related_back_0: "Back to “{0}”",
    picture_ring: "Picture and cards",
    card_cover_missing_0: "[image not included]",
    anchor_label_empty: "Anchor (no note)",
    list_separator: ", "
  },
  tonesLabel: "Original and tabs of this tree",
  toneOriginal: "Original",
  pageBar: "Turn pages",
  pageBefore: "Previous",
  pageUp: "Up",
  pageAfter: "Next",
  legend: "Legend",
  legendDepth: "Inside the card",
  legendDepthSummary: "Summary only",
  legendDepthText: "Has text",
  legendDepthFull: "Full research",
  legendTrust: "Trust",
  trustLow: "Low",
  trustMid: "Medium",
  trustHigh: "High",
  legendTrustLow: "Confirm numbers before you use them",
  legendTrustMid: "Some numbers have a source",
  legendTrustHigh: "Every number has a source",
  unsourced: "No source found",
  unsourcedCount: "{0} not verified",
  unsourcedUnread: "none of the cited sources could be opened",
  relationsHeading: "Relations",
  frameLabel: "Frame",
  frameNamed: "Frame: {0}",
  videoPlay: "Click to play the YouTube video",
  videoNote: "The video only connects to YouTube when you play it (the no-cookie version)",
  videoNoteLocal: "Opened from a file, the video plays on YouTube in a new tab",
  videoOpen: "Open on YouTube",
  videoPlaySite: "Click to play the {0} video",
  videoNoteSite: "The video only connects to {0} when you play it",
  videoOpenSite: "Open on {0}",
  reading: "Read",
  mindMap: "Mind map",
  backToReading: "Back to reading",
  nextChapter: "Next chapter",
  chapterLabel: "Chapter {0}",
  chapterCount: "{0} chapters",
  continueReading: "Continue reading: {0}",
  fontSize: "Text size",
  sizeSmall: "Small",
  sizeStandard: "Standard",
  sizeLarge: "Large",
  sizeXLarge: "Extra large",
  sourcesCount: "Sources ({0})",
  enlargeImage: "Enlarge image"
};
