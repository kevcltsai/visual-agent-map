import type { ContentLanguage } from "../../../i18n";
import { inLanguageNaming } from "../_shared/fragments";
import languageEn from "./language.en.md";
import languageZh from "./language.zh.md";

export function languageInstruction(language: ContentLanguage, anchorText: string): string {
  return inLanguageNaming({ zh: languageZh, en: languageEn }, language, { language: "region" }, "en", {
    kind: "question",
    text: anchorText
  });
}
