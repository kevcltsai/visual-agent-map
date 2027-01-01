import {
  FOLLOW_INPUT_ID,
  LANGUAGES,
  NOTE_LANGUAGES,
  OUTPUT_LANGUAGES,
  translate,
  type ContentLanguage,
  type OutputLanguageEntry
} from "../i18n";
import {
  LOCAL_NOTHING_NEW,
  localNothingNew,
  localPhrase,
  localSectionName,
  localSectionNames,
  type LocalNameLanguage
} from "../i18n/section-names";
import type { DetailTemplate } from "./detail-templates";
import { fencedLines } from "./markdown-blocks";

/**
 * Headings in the language of the text. A note in a language without an interface dictionary is asked for with the English
 * structure; what is written to the note gets the names of `i18n/section-names.ts`. The language is read from the text
 * itself, so a run that follows the input ("same as input") is covered too. Text that does not settle it keeps English.
 */

/** Frequent short words. The languages with no names here are only compared with: text in one of them is not taken for a relative. */
const COMMON_WORDS: Readonly<Record<string, string>> = {
  en: "the of and to in is that for it with as are on be this by from or an at not was can which",
  es: "el los las del una un y es en con se al lo su por más como para que de la son pero también muy entre",
  fr: "le les des du une un et est en dans pour par que qui de la au aux sur pas ce ces il sont plus avec ne",
  de: "der die das den dem des und ist ein eine einer in im mit von zu auf für nicht sich auch werden wird bei als sind oder",
  pt: "o os as do da dos das um uma e é em no na nos nas não com ao mais por para que de são pelo pela também",
  it: "il gli di che è una un per con del della dei delle non sono nel nella la le si da anche più e in i o",
  nl: "de het een van en is in op te dat voor met zijn niet aan er ook als bij door worden wordt of om",
  ca: "el els les i amb per una un és que dels al la de en no com més són es del pel seva també",
  gl: "o os as unha un non coa co é do da dos das e ao en que de por para máis son na no tamén",
  ro: "și în de la cu nu este un o pe din că sunt mai care pentru sau al ale se prin",
  sv: "och att det som en är på för av med till den inte om ett har de i kan eller vid",
  da: "og at det som en er på for af med til den ikke om et har de i kan eller ved",
  no: "og å det som en er på for av med til den ikke om et har de i kan eller ved",
  pl: "i w na z do się nie to jest że o jak dla od po przez są oraz lub przy",
  tr: "ve bir bu için ile da de olarak çok daha olan gibi en ne kadar sonra değil veya",
  id: "yang dan di dari untuk dengan ini pada tidak itu dalam adalah ke akan oleh atau juga dapat"
};
const WORDS = Object.entries(COMMON_WORDS).map(([id, list]) => ({ id, words: new Set(list.split(" ")) }));
/** A word counts less the more of the languages share it ("de", "que"). */
const WEIGHT = new Map<string, number>();
for (const { words } of WORDS) for (const word of words) WEIGHT.set(word, (WEIGHT.get(word) ?? 0) + 1);
/** A text needs this many words, this share of common ones, and this lead over the next language. */
const MIN_WORDS = 12;
/** In scripts read by their letters, this many letters. A few words do not settle the language. */
const MIN_LETTERS = 12;
const MIN_SHARE = 0.2;
const LEAD = 1.4;

const isLocalNameLanguage = (id: string): id is LocalNameLanguage =>
  localSectionName("Sources", id as never) !== undefined;

/** The text's prose: no headings, code, footnote definitions, links or addresses. */
function prose(text: string): string {
  const lines = text.split("\n");
  const code = fencedLines(lines);
  return lines
    .filter((line, index) => !code[index] && !/^#{1,6}[ \t]|^\[\^[^\]]+\]:/.test(line))
    .join("\n")
    .replace(
      /`[^`\n]*`|(?:(?<!\[\[)!|(?<![![]))\[\[[^\]\n]*\]\]|(?:(?<!\[)!|(?<![![]))\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/\S+/g,
      " "
    );
}

/** The language most of `text` is written in, when it is one of {@link LocalNameLanguage} and the text settles it. */
export function localLanguageOf(text: string): LocalNameLanguage | undefined {
  const written = writtenLanguageOf(text);
  return written !== undefined && isLocalNameLanguage(written) ? written : undefined;
}

/** The id of the language most of `text` is written in (all Chinese is "zh-TW"), when the text settles it. */
function writtenLanguageOf(text: string): string | undefined {
  const body = prose(text);
  const count = (pattern: RegExp): number => body.match(pattern)?.length ?? 0;
  const letters = count(/\p{L}/gu);
  if (letters < MIN_LETTERS) return undefined;
  const half = letters / 2;
  const kana = count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const han = count(/\p{Script=Han}/gu);
  if (kana + han > half) return kana >= 0.25 * (kana + han) ? "ja" : "zh-TW";
  if (count(/\p{Script=Cyrillic}/gu) > half)
    // Letters of the other Cyrillic languages; ы or э, which Bulgarian, Ukrainian and Serbian lack.
    return /[іїєґўјљњћџђѓќѕәғқңөұүһ]/i.test(body) || !/[ыэ]/i.test(body) ? undefined : "ru";
  if (count(/\p{Script=Hangul}/gu) > half) return "ko";
  if (count(/\p{Script=Thai}/gu) > half) return "th";
  // Persian and Urdu share the Arabic script; their own letters mean the text is not Arabic.
  if (count(/\p{Script=Arabic}/gu) > half) return /[پچژگکیٹڈڑںے]/u.test(body) ? undefined : "ar";
  const words = body.toLocaleLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  if (words.length < MIN_WORDS) return undefined;
  if (words.filter(word => /[ơư\u{1EA0}-\u{1EF9}]/u.test(word)).length >= words.length * 0.25) return "vi";
  const [first, second] = WORDS.map(({ id, words: common }) => {
    const hits = words.filter(word => common.has(word));
    return { id, share: hits.length / words.length, score: hits.reduce((sum, word) => sum + 1 / WEIGHT.get(word)!, 0) };
  }).sort((a, b) => b.score - a.score);
  return first.share >= MIN_SHARE && first.score >= second.score * LEAD ? first.id : undefined;
}

/** Below this many letters a reply is too short to say it is in the wrong language. */
const MIN_REPLY_LETTERS = 60;
/** A language with its own letters is missing from a text when fewer than this share of the letters are its own. */
const ABSENT_SHARE = 0.05;

/**
 * Whether the AI plainly did not write `reply` in `wanted`. Only a clear case counts: a text that mixes languages or does
 * not settle its own is not reported. `asked` is what the user wrote for this run (task, rules): when it names a language,
 * the AI may have followed that instead, so nothing is said.
 */
export function wroteOtherLanguage(reply: string, wanted: ContentLanguage, asked: string): boolean {
  const all: ReadonlyArray<Pick<OutputLanguageEntry, "id" | "label" | "name" | "prompt" | "detect">> = [
    ...LANGUAGES,
    ...OUTPUT_LANGUAGES
  ];
  const rows = all.filter(item => item.id !== FOLLOW_INPUT_ID);
  const row = rows.find(item => item.id === wanted);
  if (!row) return false;
  const words = asked.toLocaleLowerCase();
  const named = rows.flatMap(item => [item.label, item.name, item.prompt.zh.plain]);
  if ([...named, "中文", "英語", "日語", "語言", "language"].some(name => words.includes(name.toLocaleLowerCase())))
    return false;
  const letters = prose(reply).match(/\p{L}/gu) ?? [];
  if (letters.length < MIN_REPLY_LETTERS) return false;
  const script = row.detect?.script;
  if (script) return letters.filter(letter => script.test(letter)).length < letters.length * ABSENT_SHARE;
  const written = writtenLanguageOf(reply);
  const base = (id: string): string => id.split("-")[0];
  return written !== undefined && base(written) !== base(wanted);
}

/**
 * The template with its built-in English section names in the language of `text`; the English name stays an alias. A name
 * the program did not give (a section the user or the AI named) stays, and so does one that would repeat another.
 */
export function inTextLanguage(template: DetailTemplate, text: string): DetailTemplate {
  // A structure of the user's own file keeps every name as the user wrote it.
  if (template.id.startsWith("file:") || !template.sections.some(section => localSectionNames(section.name).length))
    return template;
  const language = localLanguageOf(text);
  if (!language) return template;
  const taken = new Set(template.sections.map(section => section.name.trim().toLocaleLowerCase()));
  return {
    ...template,
    sections: template.sections.map(section => {
      const name = localSectionName(section.name, language);
      if (!name || taken.has(name.toLocaleLowerCase())) return section;
      taken.add(name.toLocaleLowerCase());
      return { ...section, name, aliases: [section.name, ...section.aliases] };
    })
  };
}

/** The sentence of a section with nothing to say, in the language of `text` when it is one of the local ones. */
export function localNothingNewOf(text: string): string | undefined {
  const language = localLanguageOf(text);
  return language && localNothingNew(language);
}

/** Every sentence the program or its prompts put into an empty section, without the final full stop. */
export const nothingNewSentences = (): Set<string> =>
  new Set([
    ...[...NOTE_LANGUAGES.map(locale => translate(locale, "note.no_new_information")), ...LOCAL_NOTHING_NEW].map(line =>
      line.replace(/[.。]$/, "")
    ),
    "No new content this time",
    "本次無新增內容"
  ]);

const HAN_OR_KANA = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
/** Inline code, wikilinks and link targets: names, not prose. */
const NAMES = /(`[^`]*`|(?<!\[)\[\[[^\]]*\]\]|(?<!\]\()\]\([^)]*\))/;

/**
 * The fixed phrases the English prompts ask for ("To check:", "Insufficient information"), in the language `sample` is
 * written in: a run in Japanese and the like is asked in English, and the AI copies them into Japanese text. Text whose
 * language is not settled, code, links, and lines in `keepLines` (the user's own, as the note had them) keep them as written.
 */
export function inTextPhrases(text: string, sample: string, keepLines: ReadonlySet<string> = new Set()): string {
  const language = localLanguageOf(sample);
  if (!language) return text;
  const colon = localPhrase(":", language),
    colonMark = colon.trimEnd(),
    colonSpace = colon.slice(colonMark.length);
  // A phrase in Han or kana runs on into the Han or kana text around it; elsewhere spaces stay between words.
  const runOn = (phrase: string): boolean => HAN_OR_KANA.test(phrase);
  const prose = (part: string): string =>
    part.replace(
      /((?<=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])[ \t]+)?\b(To check|Insufficient information)\b(?:(:)([*_]*)[ \t]*|([ \t]+(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])))?/gu,
      (
        match: string,
        before: string | undefined,
        english: "To check" | "Insufficient information",
        mark?: string,
        markup?: string,
        space?: string,
        offset?: number
      ) => {
        if (english === "To check" && !mark) return match;
        const phrase = localPhrase(english, language);
        const end = (offset ?? 0) + match.length >= part.length;
        // The colon's space goes after closing emphasis (`**To check:** x`), and not at the end of the text.
        const tail = mark ? `${colonMark}${markup ?? ""}${end ? "" : colonSpace}` : runOn(phrase) ? "" : (space ?? "");
        return `${runOn(phrase) ? "" : (before ?? "")}${phrase}${tail}`;
      }
    );
  const lines = text.split("\n");
  const code = fencedLines(lines);
  return lines
    .map((line, index) =>
      code[index] || keepLines.has(line)
        ? line
        : line
            .split(NAMES)
            .map((part, at) => (at % 2 ? part : prose(part)))
            .join("")
    )
    .join("\n");
}
