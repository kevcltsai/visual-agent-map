import { allowedUrl } from "../../core/argument-map/source-proof";
import type { ClaimVerdict } from "../../core/claim-check";
import { localDate } from "../../core/map-chat-transcript";
import { markUnreadSources } from "../../core/number-coverage";
import type { RecheckFound, ResearchLookupRequest } from "../../core/steps/research-lookup/step";
import {
  RECHECK_PAGES,
  recheckScope,
  settleNote,
  settleUnread,
  unreadStatements,
  type NoteSettled
} from "../../core/unread-recheck";
import { webUrlKey, webUrlsIn } from "../../core/web-sources";
import type { ContentLanguage } from "../../i18n";
import type { ReasoningLevel } from "../../ai/types";
import { mediaModelFor } from "./model-choices";
import { stopWindow } from "./research-guard";
import type { StagePorts } from "./topic-run-ports";

export interface Recheck {
  summary: string;
  detail: string;
  preview?: string;
  verdicts: readonly ClaimVerdict[];
  /** Facts nothing backs: what the proofread could not confirm, and sentences with a number no page holds. */
  doubted: readonly string[];
  /** The sentences the proofread found right. */
  checked: readonly string[];
  /** The proofread was asked about every sentence: one it did not confirm stays open, also with a source behind it. */
  answered?: boolean;
  /** The page the program read for an address; undefined: not read. */
  pageOf: (url: string) => string | undefined;
  /** Reads one page the look-up names. */
  read: (url: string) => Promise<string | undefined>;
  /** Absent: web research is off or the host has no look-up; every statement stays open. */
  stages: Pick<StagePorts, "lookUp"> | undefined;
  /** Called when the look-up starts. */
  looking?: () => void;
  title: string;
  language: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
  usageMapPath?: string;
  /** The look-up's own time, apart from the proofread's. */
  timeoutMs: number;
  signal: AbortSignal;
}

/** The note after the second look, and the sentences of the pages that confirmed something. */
export interface Rechecked extends NoteSettled {
  quotes: { url: string; quote: string }[];
  /** The look-up was made and answered; false: it failed, ran out of time or was not made. */
  looked: boolean;
  /** A page the program read, the new ones included. */
  pageOf: (url: string) => string | undefined;
}

/**
 * One more look at another source for what nothing in the note's own pages backs, then the note is settled (core/unread-recheck.ts).
 * At most one look-up; none when every statement has its page. A look-up that fails or runs out of time takes nothing out.
 */
export async function recheckNote(input: Recheck): Promise<Rechecked> {
  const { detail, language } = input;
  const statements = unreadStatements(detail, input.verdicts, input.pageOf, input.doubted);
  const { scope, asked } = recheckScope(detail, statements, language);
  let found: RecheckFound | undefined;
  const more = new Map<string, string>();
  if (asked.length && input.stages && !input.signal.aborted) {
    input.looking?.();
    const own = stopWindow({ signal: input.signal }, input.timeoutMs);
    const request: ResearchLookupRequest = {
      title: input.title,
      scope,
      language,
      recheck: true,
      ...(input.usageMapPath ? { usageMapPath: input.usageMapPath } : {})
    };
    try {
      const model = mediaModelFor("research", { model: input.model });
      found = (await own.watch(input.stages.lookUp(request, model, input.reasoning, own.signal, () => undefined, {})))
        .recheck;
      const urls = [...new Set((found?.facts ?? []).map(item => item.url))].filter(
        url => url.startsWith("https://") && !!allowedUrl(url) && !input.pageOf(url)
      );
      await own.watch(
        Promise.all(
          urls.slice(0, RECHECK_PAGES).map(async url => {
            const text = await input.read(url).catch(() => undefined);
            if (text) more.set(webUrlKey(url), text);
          })
        )
      );
    } catch (error) {
      if (input.signal.aborted) throw error;
      // No answer: nothing was looked at, so nothing is missing.
      found = undefined;
    } finally {
      own.end();
    }
  }
  const pageOf = (url: string): string | undefined => input.pageOf(url) ?? more.get(webUrlKey(url));
  // A number the note's own pages have, though perhaps of something else, is too close to be called missing.
  const ownPages = [...new Set([...webUrlsIn(detail), ...input.verdicts.map(item => item.claim.url).filter(Boolean)])]
    .map(url => input.pageOf(url))
    .filter((text): text is string => !!text);
  const settled = settleUnread(statements, asked, found, pageOf, ownPages);
  const result = settleNote({
    summary: input.summary,
    detail,
    ...(input.preview === undefined ? {} : { preview: input.preview }),
    verdicts: input.verdicts,
    checked: input.checked,
    ...(input.answered ? { answered: true } : {}),
    settled,
    pageOf,
    language,
    date: localDate(new Date()),
    mark: text => markUnreadSources(text, pageOf, language, {}).text
  });
  if (statements.length)
    console.debug("VAM second look", {
      asked: asked.map(item => item.text),
      confirmed: settled.confirmed.map(item => ({ text: item.claim.text, url: item.url })),
      missing: settled.missing.map(item => item.text),
      open: result.open
    });
  const used = new Set(settled.confirmed.map(item => webUrlKey(item.url)));
  return {
    ...result,
    looked: !!found,
    pageOf,
    quotes: (found?.facts ?? [])
      .filter(item => item.quote && used.has(webUrlKey(item.url)))
      .map(({ url, quote }) => ({ url, quote }))
  };
}
