import type { Notice } from "obsidian";
import { getUiLanguage, LANGUAGES, OUTPUT_LANGUAGES, t, type ContentLanguage } from "../i18n";
import { upgradeNotice } from "./background-run";

/** The open notices by language, so a run of many cards adds its names to one notice. */
const open = new Map<ContentLanguage, { notice: Notice; titles: Set<string> }>();

/** A language's name in the interface language ("英文" for English in a Chinese interface), or its own name when there is none. */
function languageName(id: ContentLanguage): string {
  const own = [...LANGUAGES, ...OUTPUT_LANGUAGES].find(row => row.id === id)?.label ?? id;
  try {
    // A regional id is named by its script: "Traditional Chinese", not "Chinese (Taiwan)".
    const locale = new Intl.Locale(id);
    const tag = locale.region ? `${locale.language}-${locale.maximize().script}` : id;
    return new Intl.DisplayNames([getUiLanguage()], { type: "language", fallback: "none" }).of(tag) ?? own;
  } catch {
    return own;
  }
}

/** Tells the user that the AI did not write a topic in the language asked for. It stays until it is clicked away. */
export function otherLanguageNotice(title: string, wanted: ContentLanguage): void {
  const label = languageName(wanted);
  const shown = open.get(wanted);
  const titles = shown?.notice.containerEl?.isConnected ? shown.titles : new Set<string>();
  titles.add(title);
  const message = t(
    "ui.other_language_0_1",
    label,
    [...titles].map(name => t("ui.book_quote_0", name)).join(t("ui.list_separator"))
  );
  if (shown && titles === shown.titles) shown.notice.setMessage(message);
  else open.set(wanted, { notice: upgradeNotice(message), titles });
}
