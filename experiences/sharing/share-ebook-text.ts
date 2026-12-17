import { translate } from "../../i18n";
import type { ShareLanguage } from "./share-format";
import { SHARE_EBOOK_UI_EXTRA } from "./share-ebook-dictionaries";
import type { ShareViewerUi } from "./share-viewer-ui";
import { shareViewerUiExtras, shareViewerUiFor } from "./share-viewer-text";

/**
 * Interface text of the ebook, beside {@link ShareViewerUi}. It travels in the ebook file's `vam-ui` block, so the
 * reader needs no dictionary. `{0}` is replaced by the reader. For `chapterName` and `chapterCount` the reader puts
 * the chapter number in `{0}`: Chinese numerals (一, 七, 十二) for zh-TW, zh-CN and ja, digits for the other languages.
 * No imports: the ebook bundle shares this type.
 */
export interface EbookUi {
  contents: string;
  prologue: string;
  endMatter: string;
  endMatterDesc: string;
  startReading: string;
  /** `{0}` is the chapter name (for example 第二章). */
  continueReading: string;
  /** `{0}` is the formatted chapter number. */
  chapterName: string;
  /** `{0}` is the formatted number of chapters. */
  chapterCount: string;
  previousChapter: string;
  nextChapter: string;
  /** `{0}` is the figure number (for example 2-1). */
  figure: string;
  /** `{0}` is the number of notes and sources of the chapter. */
  chapterNotes: string;
  notesAndSources: string;
  /** The end notes' own words for a Sources heading, a picture credit (`{0}` is its name, with and without "(cover)"), a link label and the way a link is wrapped (`{0}` is the label). */
  sourcesLabel: string;
  pictureEntry: string;
  pictureCoverEntry: string;
  linkLabel: string;
  linkWrap: string;
  /** The label of a picture credit line in the chapter text, and the marker of a source that was not checked. */
  sourceLabel: string;
  sourceUnverified: string;
  /** The small, quiet publisher mark on the title page. */
  imprint: string;
  /** The quiet line after the last chapter, with a link ({@link aboutVam}). */
  invite: string;
  aboutVam: string;
  madeWith: string;
  /** `{0}` is the formatted export date. */
  exportedOn: string;
  licenseLabel: string;
  /** Accessible name of the control that shows the toolbars. */
  showTools: string;
  /** 圖集: under the question a chapter opens with. */
  atlasChoose: string;
  /** 圖集: the question again, when the reader chose nothing at the start. */
  atlasNoChoice: string;
  /** `{0}` is the answer the reader chose at the start. */
  atlasChose: string;
  atlasSame: string;
  atlasChanged: string;
  /** 圖集: the switch from scrolling to pages, and back. */
  atlasPages: string;
  atlasScroll: string;
  atlasPrevious: string;
  atlasNext: string;
}

/**
 * The `vam-ui` block of an ebook: the viewer text plus the ebook text. Where both have a field of one name
 * (`nextChapter`, `chapterCount`, `continueReading`) the ebook text wins.
 */
export type EbookViewerUi = Omit<ShareViewerUi, keyof EbookUi | "install"> & EbookUi;

export interface EbookViewerUiExtras {
  uiByLanguage?: Record<string, EbookViewerUi>;
  languageNames?: Record<string, string>;
}

/** The ebook text in `language` (zh-TW, zh-CN and en from the plugin dictionaries). */
export function ebookUiFor(language: ShareLanguage): EbookUi {
  const text = (key: Parameters<typeof translate>[1]): string => translate(language, key);
  return {
    contents: text("share.ebook_contents"),
    prologue: text("share.ebook_prologue"),
    endMatter: text("share.ebook_end_matter"),
    endMatterDesc: text("share.ebook_end_matter_desc"),
    startReading: text("share.ebook_start_reading"),
    continueReading: text("share.ebook_continue_reading_0"),
    chapterName: text("share.ebook_chapter_name_0"),
    chapterCount: text("share.ebook_chapter_count_0"),
    previousChapter: text("share.ebook_previous_chapter"),
    nextChapter: text("share.ebook_next_chapter"),
    figure: text("share.ebook_figure_0"),
    chapterNotes: text("share.ebook_chapter_notes_0"),
    notesAndSources: text("share.ebook_notes_and_sources"),
    sourcesLabel: text("share.ebook_sources"),
    pictureEntry: text("share.ebook_picture_entry_0"),
    pictureCoverEntry: text("share.ebook_picture_cover_entry_0"),
    linkLabel: text("share.ebook_link"),
    linkWrap: text("share.ebook_link_wrap_0"),
    sourceLabel: text("share.ebook_source_label"),
    sourceUnverified: text("share.ebook_source_unverified"),
    imprint: text("share.ebook_imprint"),
    invite: text("share.ebook_invite"),
    aboutVam: text("share.ebook_about_vam"),
    madeWith: text("share.ebook_made_with"),
    exportedOn: text("share.ebook_exported_on_0"),
    licenseLabel: text("share.ebook_license_label"),
    showTools: text("share.ebook_show_tools"),
    atlasChoose: text("share.ebook_atlas_choose"),
    atlasNoChoice: text("share.ebook_atlas_no_choice"),
    atlasChose: text("share.ebook_atlas_chose_0"),
    atlasSame: text("share.ebook_atlas_same"),
    atlasChanged: text("share.ebook_atlas_changed"),
    atlasPages: text("share.ebook_atlas_pages"),
    atlasScroll: text("share.ebook_atlas_scroll"),
    atlasPrevious: text("share.ebook_atlas_previous"),
    atlasNext: text("share.ebook_atlas_next")
  };
}

const EXTRA_IDS: readonly string[] = Object.keys(SHARE_EBOOK_UI_EXTRA);
const PLUGIN_IDS: readonly string[] = ["en", "zh-TW", "zh-CN"];

/** The ebook has no install button, so the viewer's `install` text stays out of its file. */
const merge = (view: ShareViewerUi, book: EbookUi): EbookViewerUi => {
  const { install: _install, ...rest } = view;
  return { ...rest, ...book };
};

/** The ebook's whole interface text in the exporter's language: the viewer text plus the ebook text. */
export function ebookViewerUiFor(language: ShareLanguage): EbookViewerUi {
  return merge(shareViewerUiFor(language), ebookUiFor(language));
}

/**
 * What a translated ebook adds to its `vam-ui` block: the whole interface text per language and each language's own
 * name. ja, ko and es come from share-ebook-dictionaries.ts; any other language shows English.
 */
export function ebookViewerUiExtras(languages: readonly string[]): EbookViewerUiExtras {
  const { uiByLanguage, languageNames } = shareViewerUiExtras(languages);
  const merged: Record<string, EbookViewerUi> = {};
  for (const language of languages) {
    const view = uiByLanguage?.[language] as ShareViewerUi;
    const book = PLUGIN_IDS.includes(language)
      ? ebookUiFor(language as ShareLanguage)
      : EXTRA_IDS.includes(language)
        ? SHARE_EBOOK_UI_EXTRA[language as keyof typeof SHARE_EBOOK_UI_EXTRA]
        : ebookUiFor("en");
    merged[language] = merge(view, book);
  }
  return { uiByLanguage: merged, languageNames };
}
