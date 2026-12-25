import { instructionLanguageOf } from "../../../i18n";
import { CJK_CHARS } from "../../../ai/context-builder";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import { disputedText } from "../research-lookup/disputed";
import {
  parseLookupReply,
  RESEARCH_LOOKUP_QUOTE_SCHEMA,
  type LookupReply,
  type ResearchLookupRequest
} from "../research-lookup/step";
import lengthEn from "../research-lookup/length-outline.en.md";
import lengthZh from "../research-lookup/length-outline.zh.md";
import valueEn from "../research-lookup/outline-value.en.md";
import valueZh from "../research-lookup/outline-value.zh.md";
import findEn from "./find.en.md";
import findZh from "./find.zh.md";
import findSidesEn from "./find-sides.en.md";
import findSidesZh from "./find-sides.zh.md";
import namedEn from "./named.en.md";
import namedZh from "./named.zh.md";
import openNamedEn from "./open-named.en.md";
import openNamedZh from "./open-named.zh.md";
import picturesEn from "./pictures.en.md";
import picturesZh from "./pictures.zh.md";
import videosEn from "./videos.en.md";
import videosZh from "./videos.zh.md";
import readEn from "./read.en.md";
import readZh from "./read.zh.md";
import readSidesEn from "./read-sides.en.md";
import readSidesZh from "./read-sides.zh.md";

/** The look-up of settled sections in which one call only searches and names pages, and others only read the pages the program opened. */
export interface SectionsRequest extends Omit<ResearchLookupRequest, "settled"> {
  /** The question and the sections, as `outlineText` writes them. */
  settled: string;
}

/**
 * The searches of one card: one a section, and one more for the other side of what is disputed or for a section still without a page;
 * another when videos are wanted. Without a limit this way made 17 a card (9 real cards, 2026-12-25), each about 23,000 tokens.
 */
export const cardSearches = (sections: number, videos: boolean): number => sections + 1 + (videos ? 1 : 0);
/** The pages read for one card, those the user named included: two a section, and no more than the AI opened by itself (9.9 on average). */
export const cardPages = (sections: number): number => Math.min(10, sections * 2);

/** The sections of a settled outline, in their order; a section's number is its place, from 1. */
export const sectionLines = (settled: string): string[] => settled.split("\n").filter(line => line.startsWith("- "));

/** The outline with its sections numbered, so a reply names a section by number. */
function numbered(settled: string): string {
  let at = 0;
  return settled
    .split("\n")
    .map(line => (line.startsWith("- ") ? `${++at}. ${line.slice(2)}` : line))
    .join("\n");
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const records = (value: unknown, name: string): Record<string, unknown>[] => {
  if (!Array.isArray(value)) throw new Error(`The reply has no ${name}.`);
  return value.filter(isRecord);
};
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const string = { type: "string" } as const;
const list = (properties: Record<string, unknown>): Record<string, unknown> => ({
  type: "array",
  items: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) }
});
const reply = (properties: Record<string, unknown>): Record<string, unknown> => ({
  type: "object",
  additionalProperties: false,
  properties,
  required: Object.keys(properties)
});

/** The parts both prompts share. */
const about = (request: SectionsRequest): Record<string, string> => ({
  outline: numbered(request.settled),
  today: request.today ?? new Date().toISOString().slice(0, 10),
  title: JSON.stringify(request.title),
  scope: JSON.stringify(request.scope)
});
/** A part of a prompt that stands on its own lines, when it is wanted. */
const when = (wanted: boolean | undefined, zh: boolean, zhText: string, enText: string): string =>
  wanted ? `\n\n${(zh ? zhText : enText).trimEnd()}` : "";
const zhOf = (request: SectionsRequest): boolean =>
  instructionLanguageOf(request.contentLanguage ?? request.language) === "zh";

/** A page the search call proposes. Nothing in it is trusted: the program opens it only when its own events show the search returned it. */
export interface ProposedPage {
  sections: number[];
  url: string;
  title: string;
  /** Picked for the other side of a disputed conclusion. */
  otherSide?: boolean;
}
export interface FindReply {
  pages: ProposedPage[];
  videos: { url: string; title: string }[];
}

export const findPagesStep: StepDefinition<SectionsRequest, FindReply> = {
  id: "research-find-pages",
  version: 2,
  render: request => {
    const zh = zhOf(request);
    return renderTemplate(zh ? findZh : findEn, {
      ...about(request),
      sides: `\n\n${renderTemplate(zh ? findSidesZh : findSidesEn, { disputed: disputedText(request, zh) }).trimEnd()}`,
      videos: when(request.videos, zh, videosZh, videosEn),
      searches: String(request.searches ?? cardSearches(sectionLines(request.settled).length, !!request.videos)),
      named: request.named?.length
        ? `\n\n${renderTemplate(zh ? namedZh : namedEn, { named: JSON.stringify(request.named) }).trimEnd()}`
        : ""
    });
  },
  schema: reply({
    pages: list({
      sections: { type: "array", items: { type: "integer" } },
      url: string,
      title: string,
      otherSide: { type: "boolean" }
    }),
    videos: list({ url: string, title: string })
  }),
  parse: raw => {
    const value: unknown = JSON.parse(raw);
    const found = isRecord(value) ? value : {};
    return {
      pages: records(found.pages, "pages").map(page => ({
        sections: Array.isArray(page.sections) ? page.sections.filter((at): at is number => Number.isInteger(at)) : [],
        url: text(page.url),
        title: text(page.title),
        ...(page.otherSide === true ? { otherSide: true } : {})
      })),
      videos: records(found.videos, "videos").map(video => ({ url: text(video.url), title: text(video.title) }))
    };
  }
};

/** The pages the user named that the program could not open (a PDF, a page that refuses it): the AI opens them, and only them. */
export const openNamedStep: StepDefinition<SectionsRequest, LookupReply> = {
  id: "research-open-named",
  version: 1,
  render: request => {
    const zh = zhOf(request);
    return renderTemplate(zh ? openNamedZh : openNamedEn, {
      ...about(request),
      value: (zh ? valueZh : valueEn).trimEnd(),
      named: JSON.stringify(request.named ?? [])
    });
  },
  schema: RESEARCH_LOOKUP_QUOTE_SCHEMA,
  parse: parseLookupReply
};

/** A page as the reading call gets it. */
export interface PageGiven {
  id: string;
  title: string;
  text: string;
  cut: boolean;
  images: { id: string; alt: string }[];
}
export interface ReadPagesRequest extends SectionsRequest {
  given: readonly PageGiven[];
}
export interface PagesReply {
  facts: { section: number; page: string; fact: string; value: string; date: string; quote: string }[];
  pictures: { image: string; title: string }[];
  notFound: string[];
}

export const readPagesStep: StepDefinition<ReadPagesRequest, PagesReply> = {
  id: "research-read-pages",
  version: 1,
  render: request => {
    const zh = zhOf(request);
    return renderTemplate(zh ? readZh : readEn, {
      ...about(request),
      value: (zh ? valueZh : valueEn).trimEnd(),
      length: (zh ? lengthZh : lengthEn).trimEnd(),
      sides: `\n\n${renderTemplate(zh ? readSidesZh : readSidesEn, { disputed: disputedText(request, zh) }).trimEnd()}`,
      pictures: when(request.pictures, zh, picturesZh, picturesEn),
      known: JSON.stringify(request.known?.trim() || ""),
      pages: request.given
        .map(({ images, cut, ...page }) =>
          JSON.stringify({
            ...page,
            ...(cut ? { cut } : {}),
            ...(request.pictures && images.length ? { images } : {})
          })
        )
        .join("\n")
    });
  },
  schema: reply({
    facts: list({
      section: { type: "integer" },
      page: string,
      fact: string,
      value: string,
      date: string,
      quote: string
    }),
    pictures: list({ image: string, title: string }),
    notFound: { type: "array", items: string }
  }),
  parse: raw => {
    const value: unknown = JSON.parse(raw);
    const found = isRecord(value) ? value : {};
    return {
      facts: records(found.facts, "facts").map(fact => ({
        section: typeof fact.section === "number" ? fact.section : 0,
        page: text(fact.page),
        fact: text(fact.fact),
        value: text(fact.value),
        date: text(fact.date),
        quote: text(fact.quote)
      })),
      pictures: records(found.pictures, "pictures").map(item => ({ image: text(item.image), title: text(item.title) })),
      notFound: Array.isArray(found.notFound)
        ? found.notFound.filter((item): item is string => typeof item === "string")
        : []
    };
  }
};

/**
 * The most of one page the reading call gets, in tokens. On 146 pages of real look-ups, 96% of the facts found then stand in the
 * first 8,000 tokens; the average page has 5,300.
 */
export const PAGE_TOKENS = 8_000;
/** Characters of other text to one token; a Chinese, Japanese or Korean character counts as one. */
const OTHER_CHARS = 3.5;

/** The most pages the user names for one card that are read. */
export const NAMED_PAGES = 15;
/** What one of `count` pages the user named gets: they share 50,000 tokens, each at least what any page gets and at most 25,000. */
export const namedPageTokens = (count: number): number =>
  Math.max(PAGE_TOKENS, Math.min(25_000, Math.floor(50_000 / count)));

/** The start of `page` that fits `tokens`, ending at a line break or space when there is one near. */
export function pageStart(page: string, tokens = PAGE_TOKENS): { text: string; cut: boolean } {
  let room = tokens;
  let end = 0;
  for (const char of page) {
    room -= char.match(CJK_CHARS) ? 1 : 1 / OTHER_CHARS;
    if (room < 0) break;
    end += char.length;
  }
  if (end >= page.length) return { text: page, cut: false };
  const kept = page.slice(0, end);
  const stop = Math.max(kept.lastIndexOf("\n"), kept.lastIndexOf(" "), kept.lastIndexOf("。") + 1);
  return { text: stop > end * 0.9 ? kept.slice(0, stop) : kept, cut: true };
}
