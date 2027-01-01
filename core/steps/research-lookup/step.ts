import { quickSearches } from "./search-limit";
import { instructionLanguageOf, translate, type ContentLanguage } from "../../../i18n";
import type { TaskContext, WebSearchEvent } from "../../../ai/types";
import { openedUrlsFromEvents, searchedUrlsFromEvents } from "../../argument-map/source-proof";
import { parseSourceQuotes } from "../task/parse";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { youtubeVideoId } from "../../video-embeds";
import { webUrlKey } from "../../web-sources";
import { cleanPlanField } from "../research-plan/step";
import { LOOKUP_PAGES } from "./groups";
import askEn from "./ask.en.md";
import askZh from "./ask.zh.md";
import askOutlineEn from "./ask-outline.en.md";
import askOutlineZh from "./ask-outline.zh.md";
import lengthEn from "./length.en.md";
import lengthZh from "./length.zh.md";
import lengthOutlineEn from "./length-outline.en.md";
import lengthOutlineZh from "./length-outline.zh.md";
import mediaPicturesEn from "./media-pictures.en.md";
import mediaPicturesZh from "./media-pictures.zh.md";
import mediaVideosEn from "./media-videos.en.md";
import mediaVideosZh from "./media-videos.zh.md";
import mediaNoneEn from "./media-none.en.md";
import mediaNoneZh from "./media-none.zh.md";
import mediaVideosBriefEn from "./media-videos-brief.en.md";
import mediaVideosBriefZh from "./media-videos-brief.zh.md";
import outlineFirstEn from "./outline-first.en.md";
import outlineFirstZh from "./outline-first.zh.md";
import { allowExplaining, FOUND_ONLY, OUTLINE_POINTS } from "../card-question";
import outlineThinkEn from "./outline-think.en.md";
import outlineThinkZh from "./outline-think.zh.md";
import outlineValueEn from "./outline-value.en.md";
import outlineValueZh from "./outline-value.zh.md";
import outlineSettledEn from "./outline-settled.en.md";
import outlineSettledZh from "./outline-settled.zh.md";
import outlinePartEn from "./outline-part.en.md";
import outlinePartZh from "./outline-part.zh.md";
import paceDeepEn from "./pace-deep.en.md";
import paceDeepZh from "./pace-deep.zh.md";
import bothSidesEn from "./both-sides.en.md";
import bothSidesZh from "./both-sides.zh.md";
import { disputedText } from "./disputed";
import briefEn from "./prompt-brief.en.md";
import briefZh from "./prompt-brief.zh.md";
import outlineEn from "./prompt-outline.en.md";
import outlineZh from "./prompt-outline.zh.md";
import paceEn from "./pace.en.md";
import paceZh from "./pace.zh.md";
import draftEn from "./prompt-draft.en.md";
import draftZh from "./prompt-draft.zh.md";
import templateEn from "./prompt.en.md";
import templateZh from "./prompt.zh.md";
import valueEn from "./value.en.md";
import valueZh from "./value.zh.md";

/** One card's look-up: what to find out for a note. The scope and the known numbers are the user's map content (data in the prompt). */
export interface ResearchLookupRequest {
  /** Trusted: the map file for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  title: string;
  /** The card's own question and points. */
  scope: string;
  /** Numbers other notes already hold (not looked up). */
  known?: string;
  language: ContentLanguage;
  contentLanguage?: ContentLanguage;
  researchDepth?: TaskContext["researchDepth"];
  /** 淺研究: one round of searches, no page opened. */
  searchOnly?: boolean;
  /**
   * The card's sections are the AI's to decide, from the card's question. 淺研究: the look-up drafts them in its own reply. A research
   * that opens pages: `researchLookupDraftStep` settles them first, without the web, and the look-up gets them as `settled`.
   */
  outline?: boolean;
  /** The question and sections already settled (`outlineText`): this look-up looks up each and drafts none. */
  settled?: string;
  /** `settled` is a share of the sections: the names of the others, which other look-ups take at the same time. */
  others?: string[];
  /** `scope` holds what the cards next to this one say: a doubt they raise about the same thing is looked up from both sides. */
  nearCards?: boolean;
  /** Each thing the card's summary says gets a section of its own (`explainsCard`). */
  explains?: true;
  /** The pages it may open; absent: the whole card's. */
  pages?: number;
  /** The most web searches this call may make, held by the program. Absent: a quick research's own limit, none for a full one. */
  searches?: number;
  /** The web pages the user named for this card (`namedPages`); read by the way in which the program opens the pages. */
  named?: readonly string[];
  /** Ask for pictures only when picture finding is on, for videos only when the video mode is "on". */
  pictures?: boolean;
  videos?: boolean;
  today?: string;
  timeoutMs?: number;
  admission?: TaskContext["admission"];
  noContentLog?: boolean;
}

/** What a look-up returns: the cleaned material and the web events that vouch for its addresses (`TaskContext.lookup`). */
export interface ResearchLookup {
  text: string;
  webEvents: WebSearchEvent[];
  /** The page sentences the look-up handed in (candidates; see `lookupQuotes`). Absent when it gave none. */
  quotes?: { url: string; quote: string }[];
  /** `text` opens with the sections the look-up drafted from the card's question; the writing call follows them. */
  outlined?: true;
  /** A search-only look-up: the pages its facts named, listed by the program at the end of the note. */
  searchedPages?: { url: string; title: string }[];
}

export interface LookupFact {
  fact: string;
  value: string;
  date: string;
  url: string;
  title: string;
  opened: boolean;
  /** The one sentence of the page the fact rests on, as the model copied it; empty when it gave none. A candidate only (see {@link lookupQuotes}). */
  quote?: string;
}
export interface LookupMedia {
  kind: "picture" | "video";
  title: string;
  url: string;
  sourceUrl: string;
}
export type OutlineForm = "text" | "steps" | "table" | "figure";
/** One section the card needs for its question to be answered. */
export interface OutlineSection {
  section: string;
  shows: string;
  form: OutlineForm;
}
/** The model's reply as sent: nothing in it is trusted yet (see {@link lookupText}). */
export interface LookupReply {
  facts: LookupFact[];
  media: LookupMedia[];
  notFound: string[];
  /** Only when the request asked for an outline. */
  question?: string;
  /** What the card has to do, for whom: only for a card that is explained first ({@link explaining}). */
  purpose?: string;
  outline?: OutlineSection[];
}

const text = (extra: Record<string, unknown> = {}) => ({ type: "string", ...extra });
/** The reply format without the sentence field: the outline look-up reads search results only, so no page sentence exists there. */
export const RESEARCH_LOOKUP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          fact: text(),
          value: text(),
          date: text(),
          url: text(),
          title: text(),
          opened: { type: "boolean" }
        },
        required: ["fact", "value", "date", "url", "title", "opened"]
      }
    },
    media: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          kind: text({ enum: ["picture", "video"] }),
          title: text(),
          url: text(),
          sourceUrl: text()
        },
        required: ["kind", "title", "url", "sourceUrl"]
      }
    },
    notFound: { type: "array", items: text() }
  },
  required: ["facts", "media", "notFound"]
};

/** The card look-up's reply format: each fact also carries `quote`, the sentence of its page (empty when none). */
export const RESEARCH_LOOKUP_QUOTE_SCHEMA = {
  ...RESEARCH_LOOKUP_SCHEMA,
  properties: {
    ...RESEARCH_LOOKUP_SCHEMA.properties,
    facts: {
      type: "array",
      items: {
        ...RESEARCH_LOOKUP_SCHEMA.properties.facts.items,
        properties: { ...RESEARCH_LOOKUP_SCHEMA.properties.facts.items.properties, quote: text() },
        required: [...RESEARCH_LOOKUP_SCHEMA.properties.facts.items.required, "quote"]
      }
    }
  }
};

const OUTLINE_FORMS: readonly OutlineForm[] = ["text", "steps", "table", "figure"];

/** The reply format of a look-up that drafts the sections; `question` and `outline` come first, so they are settled before the facts. */
export const RESEARCH_LOOKUP_OUTLINE_SCHEMA = {
  ...RESEARCH_LOOKUP_QUOTE_SCHEMA,
  properties: {
    question: text(),
    outline: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { section: text(), shows: text(), form: text({ enum: [...OUTLINE_FORMS] }) },
        required: ["section", "shows", "form"]
      }
    },
    ...RESEARCH_LOOKUP_QUOTE_SCHEMA.properties
  },
  required: ["question", "outline", ...RESEARCH_LOOKUP_QUOTE_SCHEMA.required]
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function parseLookupReply(raw: string): LookupReply {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("The look-up reply is not JSON.");
  }
  if (!isRecord(value) || !Array.isArray(value.facts) || !Array.isArray(value.media) || !Array.isArray(value.notFound))
    throw new Error("The look-up reply has the wrong shape.");
  const str = (item: Record<string, unknown>, key: string): string => (typeof item[key] === "string" ? item[key] : "");
  return {
    facts: value.facts.filter(isRecord).map(item => ({
      fact: str(item, "fact"),
      value: str(item, "value"),
      date: str(item, "date"),
      url: str(item, "url"),
      title: str(item, "title"),
      opened: item.opened === true,
      quote: str(item, "quote")
    })),
    media: value.media.filter(isRecord).map(item => ({
      kind: item.kind === "video" ? "video" : "picture",
      title: str(item, "title"),
      url: str(item, "url"),
      sourceUrl: str(item, "sourceUrl")
    })),
    notFound: value.notFound.filter((item): item is string => typeof item === "string"),
    ...(Array.isArray(value.outline)
      ? {
          question: str(value, "question"),
          ...(str(value, "purpose") ? { purpose: str(value, "purpose") } : {}),
          outline: value.outline.filter(isRecord).map(item => ({
            section: str(item, "section"),
            shows: str(item, "shows"),
            form: OUTLINE_FORMS.find(form => form === item.form) ?? "text"
          }))
        }
      : {})
  };
}

const outlineThink = (request: ResearchLookupRequest, zh: boolean): string =>
  [(zh ? outlineThinkZh : outlineThinkEn).trimEnd(), request.explains ? OUTLINE_POINTS[zh ? "zh" : "en"] : ""]
    .filter(Boolean)
    .join("\n");

export const researchLookupStep: StepDefinition<ResearchLookupRequest, LookupReply> = {
  id: "research-lookup",
  version: 1,
  render: request => {
    const language = request.contentLanguage ?? request.language;
    const zh = instructionLanguageOf(language) === "zh";
    // Deep research keeps looking while it helps; a standard one stops once every point has a checked answer (淺研究 has its own prompt).
    const deep = request.researchDepth === "deep";
    const media = [
      request.pictures ? (zh ? mediaPicturesZh : mediaPicturesEn).trimEnd() : "",
      request.videos ? (zh ? mediaVideosZh : mediaVideosEn).trimEnd() : ""
    ]
      .filter(Boolean)
      .join("\n");
    const about = {
      today: request.today ?? new Date().toISOString().slice(0, 10),
      title: JSON.stringify(request.title),
      scope: JSON.stringify(request.scope),
      known: JSON.stringify(request.known?.trim() || "")
    };
    // `searches`: those for the points; the one for videos has its own words.
    const brief = {
      ...about,
      searches: String(quickSearches(false)),
      media: (request.videos
        ? zh
          ? mediaVideosBriefZh
          : mediaVideosBriefEn
        : zh
          ? mediaNoneZh
          : mediaNoneEn
      ).trimEnd()
    };
    const foundOnly = request.explains && request.searchOnly ? FOUND_ONLY[zh ? "zh" : "en"] : "";
    if (request.searchOnly && request.outline)
      return renderTemplate(zh ? outlineZh : outlineEn, {
        outline: renderTemplate(zh ? outlineFirstZh : outlineFirstEn, {
          think: outlineThink(request, zh),
          value: [(zh ? outlineValueZh : outlineValueEn).trimEnd(), foundOnly].filter(Boolean).join("\n")
        }).trimEnd(),
        ...brief
      });
    if (request.searchOnly)
      return renderTemplate(zh ? briefZh : briefEn, {
        ...brief,
        media: [foundOnly, brief.media].filter(Boolean).join(zh ? "" : " ")
      });
    const outline = request.settled
      ? renderTemplate(zh ? outlineSettledZh : outlineSettledEn, {
          outline: request.settled,
          value: (zh ? outlineValueZh : outlineValueEn).trimEnd()
        }).trimEnd() +
        (request.others?.length
          ? `\n${renderTemplate(zh ? outlinePartZh : outlinePartEn, { others: request.others.join(zh ? "、" : "; ") }).trimEnd()}`
          : "")
      : "";
    return renderTemplate(zh ? templateZh : templateEn, {
      ask: (outline ? (zh ? askOutlineZh : askOutlineEn) : zh ? askZh : askEn).trimEnd(),
      outline: outline ? `${outline}\n\n` : "",
      // With an outline, its own rule already says what `value` holds: a method or an arrangement, not only a number.
      value: outline ? "" : zh ? valueZh.trimEnd() : `${valueEn.trimEnd()} `,
      sides: `${renderTemplate(zh ? bothSidesZh : bothSidesEn, { disputed: disputedText(request, zh) }).trimEnd()}${zh ? "" : " "}`,
      pace: deep
        ? `${translate(language, "research.deep")} ${translate(language, "research.web")} ${(zh ? paceDeepZh : paceDeepEn).trimEnd()}`
        : renderTemplate(zh ? paceZh : paceEn, {
            pages: String(request.pages ?? LOOKUP_PAGES),
            length: (outline ? (zh ? lengthOutlineZh : lengthOutlineEn) : zh ? lengthZh : lengthEn).trimEnd()
          }).trimEnd(),
      media: media ? `${media}\n` : "",
      ...about
    });
  },
  schema: RESEARCH_LOOKUP_QUOTE_SCHEMA,
  parse: raw => parseLookupReply(raw)
};

/** The 淺研究 look-up that drafts the card's sections in the same reply. */
export const researchLookupOutlineStep: StepDefinition<ResearchLookupRequest, LookupReply> = {
  ...researchLookupStep,
  schema: RESEARCH_LOOKUP_OUTLINE_SCHEMA
};

/** Settles the card's question and sections before anything is looked up; no web. */
export const researchLookupDraftStep: StepDefinition<ResearchLookupRequest, LookupReply> = {
  id: "research-lookup-draft",
  version: 1,
  render: request => {
    const zh = instructionLanguageOf(request.contentLanguage ?? request.language) === "zh";
    return renderTemplate(zh ? draftZh : draftEn, {
      think: outlineThink(request, zh),
      title: JSON.stringify(request.title),
      scope: JSON.stringify(request.scope)
    });
  },
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      question: RESEARCH_LOOKUP_OUTLINE_SCHEMA.properties.question,
      outline: RESEARCH_LOOKUP_OUTLINE_SCHEMA.properties.outline
    },
    required: ["question", "outline"]
  },
  parse: raw => {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !Array.isArray(value.outline)) throw new Error("The outline reply has the wrong shape.");
    return parseLookupReply(JSON.stringify({ ...value, facts: [], media: [], notFound: [] }));
  }
};

/**
 * `step` for a card that is explained first: the model settles what the card has to do and for whom before it lists sections, in a field
 * of its own, so that it is thought through and the writer reads the same.
 */
export function explaining<Request, Reply>(step: StepDefinition<Request, Reply>): StepDefinition<Request, Reply> {
  const { question, ...others } = (step.schema as { properties: Record<string, unknown> }).properties;
  const { required } = step.schema as { required: string[] };
  return {
    ...step,
    schema: {
      ...(step.schema as object),
      properties: { question, purpose: text(), ...others },
      required: ["question", "purpose", ...required.filter(name => name !== "question")]
    }
  };
}

const LABELS = {
  zh: {
    question: "這張卡片的問題：",
    purpose: "這張卡要做到：",
    outline: "大綱（段名｜形式｜要讓讀者看到什麼）：",
    facts: "有來源網頁的事實（可附連結）：",
    leads: "線索（來源沒打開，不附連結）：",
    searched: "搜尋結果（沒打開核對，當作據報；可附這裡的連結）：",
    pictures: "可用的圖片（來源頁已打開）：",
    videos: "可用的影片（影片頁已打開）：",
    searchedVideos: "可用的影片（搜尋找到的）：",
    notFound: "沒查到：",
    imageAt: "圖片網址",
    sourcePage: "來源頁"
  },
  en: {
    question: "The question of this card:",
    purpose: "What this card has to do:",
    outline: "Outline (section | form | contents):",
    facts: "Facts from pages (cite with the link):",
    leads: "Leads, not opened (no link):",
    searched: "Search results, not opened or checked: treat as reported; these links may be cited:",
    pictures: "Usable pictures (source page opened):",
    videos: "Usable videos (video page opened):",
    searchedVideos: "Usable videos (found by the search):",
    notFound: "Not found:",
    imageAt: "image address",
    sourcePage: "source page"
  }
} as const;

/** A free text field made plain: no comment, embed, wiki link or tag survives, a markdown link keeps only its words and no address stays (addresses come from events only). */
const plain = (value: string, limit = 400): string =>
  cleanPlanField(value, limit)
    .replace(/(?<!\[)\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
/** Link text may not hold a bracket, or it could close the link early. */
const linkText = (value: string): string => plain(value, 200).replace(/[[\]()]/g, "");

/**
 * The page sentences the look-up handed in, for the proofread: only a fact whose page the program's own web events show opened
 * counts, and its sentence goes under the address of that event (never the model's text). A search-only look-up has no page text and
 * hands none. These are candidates, never shown as given: the proofread keeps one only when it finds it word for word in the page it
 * fetched itself, and a page summary is not the page.
 */
export function lookupQuotes(reply: LookupReply, events: readonly unknown[]): { url: string; quote: string }[] {
  const opened = new Map<string, string>();
  for (const url of openedUrlsFromEvents(events)) if (!opened.has(webUrlKey(url))) opened.set(webUrlKey(url), url);
  const items = reply.facts.flatMap(item => {
    const url = opened.get(webUrlKey(item.url));
    return url ? [{ url, quote: item.quote ?? "" }] : [];
  });
  return parseSourceQuotes(items);
}

/** The card's question and sections as the writing call reads them, cleaned as plain text; empty when the reply named no section. */
export function outlineText(reply: LookupReply, language: ContentLanguage): string {
  const labels = LABELS[instructionLanguageOf(language)];
  const lines = (reply.outline ?? [])
    .map(item => ({ ...item, section: plain(item.section, 80).replace(/[#|]/g, "").trim() }))
    .filter(item => item.section)
    // Cut: inside, a guard against a runaway list; a card that is explained first has a section for each thing its summary says
    .slice(0, reply.purpose ? 10 : 6)
    .map(item => `- ${item.section} | ${item.form} | ${plain(item.shows)}`);
  if (!lines.length) return "";
  const purpose = plain(reply.purpose ?? "", 800);
  return `${labels.question} ${plain(reply.question ?? "")}\n${purpose ? `${labels.purpose} ${purpose}\n` : ""}${labels.outline}\n${lines.join("\n")}`;
}

/** The pages a search-only look-up named for its facts, once each, in their order; only addresses its own search returned. */
export function lookupPages(reply: LookupReply, events: readonly unknown[]): { url: string; title: string }[] {
  const searched = new Map(searchedUrlsFromEvents(events).map(url => [webUrlKey(url), url]));
  const pages = new Map<string, { url: string; title: string }>();
  for (const item of reply.facts) {
    const key = webUrlKey(item.url);
    const url = searched.get(key);
    if (url && !pages.has(key)) pages.set(key, { url, title: linkText(item.title) });
  }
  return [...pages.values()];
}

/**
 * The look-up as the writing call reads it. Every address comes from the web events the program received, never from the
 * model's `opened` claim or its own text: a fact whose page was opened carries the opened address, one that only a search
 * returned is a lead without a link, and any other is listed as not found with no address. A video must have been opened and
 * a picture's source page must have been opened. Every text field is cleaned as plain text. `onlyFound` leaves out what was not
 * found: a summary would otherwise write about the look-up instead of its subject. `searchLinks` (淺研究, which opens no
 * page): a searched fact carries the address its search returned, under its own heading; the note marks it unverified. A video
 * its search returned may be used too: the program asks YouTube whether it plays before the note keeps it.
 */
export function lookupText(
  reply: LookupReply,
  events: readonly unknown[],
  language: ContentLanguage,
  onlyFound = false,
  searchLinks = false,
  /** For a card that is explained first: the note does not tell its reader that nothing was opened. */
  explains = false
): string {
  const labels = LABELS[instructionLanguageOf(language)];
  const searchedLabel = explains ? allowExplaining(labels.searched, language) : labels.searched;
  const opened = new Map<string, string>();
  for (const url of openedUrlsFromEvents(events)) if (!opened.has(webUrlKey(url))) opened.set(webUrlKey(url), url);
  const searched = new Map(searchedUrlsFromEvents(events).map(url => [webUrlKey(url), url]));
  const confirmed: string[] = [];
  const leads: string[] = [];
  const missing = reply.notFound.map(item => plain(item)).filter(Boolean);
  for (const item of reply.facts) {
    const key = webUrlKey(item.url);
    const body = `${plain(item.fact)}: ${plain(item.value)}${item.date ? ` (${plain(item.date, 80)})` : ""}`;
    const address = opened.get(key);
    if (address) confirmed.push(`- ${body} [${linkText(item.title)}](<${address}>)`);
    else if (searched.has(key))
      leads.push(searchLinks ? `- ${body} [${linkText(item.title)}](<${searched.get(key)}>)` : `- ${body}`);
    else if (item.fact.trim()) missing.push(plain(item.fact));
  }
  const pictures: string[] = [];
  const videos: string[] = [];
  for (const item of reply.media) {
    const title = linkText(item.title);
    if (item.kind === "video") {
      const key = webUrlKey(item.url);
      const address = opened.get(key) ?? (searchLinks && youtubeVideoId(item.url) ? searched.get(key) : undefined);
      if (address) videos.push(`- ${title}: ${address}`);
    } else {
      const page = opened.get(webUrlKey(item.sourceUrl));
      if (page && /^https?:\/\/\S+$/i.test(item.url))
        pictures.push(`- ${title}; ${labels.imageAt}: ${item.url.trim()}; ${labels.sourcePage}: ${page}`);
    }
  }
  const sections: Array<[string, string[]]> = [
    [labels.facts, confirmed],
    [searchLinks ? searchedLabel : labels.leads, leads],
    [labels.pictures, pictures],
    [searchLinks ? labels.searchedVideos : labels.videos, videos],
    [labels.notFound, onlyFound ? [] : missing.map(item => `- ${item}`)]
  ];
  return sections
    .filter(([, lines]) => lines.length)
    .map(([heading, lines]) => `${heading}\n${lines.join("\n")}`)
    .join("\n\n");
}
