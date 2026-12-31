/**
 * What VAM itself writes into a note or onto a card while it makes the file ("[image not included]", "Video: host"),
 * in the languages of a translated file. These words come from the dictionaries, never from the AI, and are recognised
 * by the sentence they were made from, so nothing has to be written down when they are made.
 */
import { translate } from "../../i18n";
import { LANGUAGES } from "../../i18n/languages";
import type { ShareLanguage } from "./share-format";
import type { ShareExtraUiLanguage } from "./share-viewer-dictionaries";

const NOTE_WORDS = [
  "share.viewer_image_omitted",
  "share.mermaid_blocked_note",
  "share.mermaid_undrawn_note",
  "share.media_video_0",
  "share.media_audio_0",
  "share.media_embed_0"
] as const;
const CARD_WORDS = ["ui.book_left_out", "ui.book_merged_into_0"] as const;
type ProgramWord = (typeof NOTE_WORDS)[number] | (typeof CARD_WORDS)[number];

/** The languages without an interface of their own (as share-viewer-dictionaries.ts); not reviewed by a native reader. */
const EXTRA: Readonly<Record<ShareExtraUiLanguage, Readonly<Record<ProgramWord, string>>>> = {
  ja: {
    "share.viewer_image_omitted": "[画像は含まれていません]",
    "share.mermaid_blocked_note":
      "［図は描画されていません：このファイルの作成時に Mermaid が許可されていなかったため、ソースを表示しています。］",
    "share.mermaid_undrawn_note": "［図の描画が完了しなかったため、ソースを表示しています。］",
    "share.media_video_0": "動画：{0}",
    "share.media_audio_0": "音声：{0}",
    "share.media_embed_0": "埋め込みコンテンツ：{0}",
    "ui.book_left_out": "この本には含まれていません",
    "ui.book_merged_into_0": "「{0}」に統合済み"
  },
  ko: {
    "share.viewer_image_omitted": "[이미지가 포함되지 않음]",
    "share.mermaid_blocked_note":
      "[다이어그램이 그려지지 않음: 이 파일을 만들 때 Mermaid가 허용되지 않아 소스를 표시합니다.]",
    "share.mermaid_undrawn_note": "[다이어그램을 다 그리지 못해 소스를 표시합니다.]",
    "share.media_video_0": "동영상: {0}",
    "share.media_audio_0": "오디오: {0}",
    "share.media_embed_0": "삽입된 콘텐츠: {0}",
    "ui.book_left_out": "이 책에 없음",
    "ui.book_merged_into_0": "“{0}”에 병합됨"
  },
  es: {
    "share.viewer_image_omitted": "[imagen no incluida]",
    "share.mermaid_blocked_note":
      "[Diagrama no dibujado: Mermaid no estaba permitido al crear este archivo. Se muestra el código fuente.]",
    "share.mermaid_undrawn_note": "[El diagrama no terminó de dibujarse. Se muestra el código fuente.]",
    "share.media_video_0": "Vídeo: {0}",
    "share.media_audio_0": "Audio: {0}",
    "share.media_embed_0": "Contenido incrustado: {0}",
    "ui.book_left_out": "No está en este libro",
    "ui.book_merged_into_0": "Integrado en «{0}»"
  }
};
const BLANK = "{0}";
const isPluginLanguage = (value: string): value is ShareLanguage => LANGUAGES.some(item => item.id === value);
function wordIn(language: string, key: ProgramWord): string {
  if (isPluginLanguage(language)) return translate(language, key);
  return language in EXTRA ? EXTRA[language as ShareExtraUiLanguage][key] : translate("en", key);
}
const withoutColon = (text: string): string => text.replace(/[:：]\s*$/, "");

/** `text`, made in `from`, as VAM would have written it in `to`; undefined when it is not one of these words. */
function reworded(
  text: string,
  keys: readonly ProgramWord[],
  from: string,
  to: string,
  inside: (value: string) => string
): string | undefined {
  for (const key of keys) {
    const pattern = wordIn(from, key);
    const [before, after] = pattern.split(BLANK);
    if (after === undefined) {
      if (text === pattern) return wordIn(to, key);
    } else if (text === withoutColon(pattern.replace(BLANK, "")))
      return withoutColon(wordIn(to, key).replace(BLANK, ""));
    else if (text.startsWith(before) && text.endsWith(after) && text.length > before.length + after.length) {
      const value = text.slice(before.length, text.length - after.length);
      return wordIn(to, key).replace(BLANK, () => inside(value));
    }
  }
  return undefined;
}

/** The words VAM put into a note. */
export const noteWordIn = (text: string, from: string, to: string): string | undefined =>
  reworded(text, NOTE_WORDS, from, to, value => value);
/** The words on a card a book leaves out; they can name another card, which `titleOf` gives in the new language. */
export const cardWordIn = (
  text: string,
  from: string,
  to: string,
  titleOf: (title: string) => string
): string | undefined => reworded(text, CARD_WORDS, from, to, titleOf);
