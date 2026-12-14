import { loadMermaid } from "obsidian";
import type { AiCalls } from "../../core/ai-calls";
import { intakeAiMarkdownChecked } from "../../ai/markdown-intake";
import { neutralizeAiMarkdown } from "../../ai/markdown-neutralize";
import { mermaidSyntaxCheck, type MermaidSyntaxCheck } from "../../ai/mermaid-safety";
import {
  allowedUrl,
  inertHtmlText,
  openedUrlsFromEvents,
  searchedUrlsFromEvents,
  fetchableSearches,
  searchQueriesFromEvents,
  type FetchPage
} from "../../core/argument-map/source-proof";
import { PROOF_MAX_PAGES, readPage } from "../../core/steps/research-proof/sources";
import { createPageFetch } from "./page-transport";
import { stepEffort } from "../../core/provider-step-runner";
import { extractJsonObject } from "../../core/steps/task/parse";
import { prepareStep, renderTemplate, type StepDefinition } from "../../core/step-runner";
import type { ModelChoice } from "../../ai/model-resolution";
import {
  applyLivingChanges,
  livingAppendSuppressed,
  livingSupersedeMismatch,
  type LivingChangeContext,
  type LivingEvidence,
  type LivingKnowledge
} from "./living-node-changes";
import { livingSnapshotRevision } from "./living-node-markdown";
import { livingFailureDetail } from "./living-node-state";
import { buildLivingPrompt, LIVING_PROMPT_BUDGET } from "./living-node-retrieval";
import {
  livingNodeRepairSearchedTemplate,
  livingNodeRepairTemplate,
  livingNodeRepairWebTemplate
} from "./steps/fragments";

export interface LivingProviderInput extends ModelChoice {
  /** The "web research" switch is off: no search, whatever the card's text asks. */
  webOff?: boolean;
  prompt: string;
  language: string;
  base: LivingKnowledge;
  context: string;
  evidence: readonly LivingEvidence[];
  mapPath: string;
  /** The mermaid parser check; defaults to Obsidian's mermaid. A chart it rejects is written as a plain text block. */
  mermaidSyntax?: MermaidSyntaxCheck;
  /** The page transport the program reads search results with, built with the run's stop signal; defaults to `createPageFetch`. */
  pageFetch?: (signal: AbortSignal) => FetchPage;
  /** Visible text of an HTML page (an inert document); defaults to `inertHtmlText`. */
  parseHtml?: (html: string) => string;
}

const defaultMermaidSyntax = mermaidSyntaxCheck(loadMermaid);

const MAX_PROMPT_CHARS = LIVING_PROMPT_BUDGET;

const projectionFor = (input: LivingProviderInput) => buildLivingPrompt(input);

/** The only top-level keys a reply may carry; anything else is "invalid-proposal-field". */
const ENVELOPE_KEYS = ["baseRevision", "operations", "requiresWeb", "checkedWeb", "webExcerpts", "summary"];

/** Rejections the model can fix: citing an allowed id, or dropping a top-level key outside ENVELOPE_KEYS (seen live on a
 * weekly review card). Everything else (an unknown record, bad JSON, a web policy refusal, a stop) stays final and is
 * never re-sent. */
const REPAIRABLE = new Set([
  "unauthorized-evidence",
  "missing-evidence",
  "missing-new-evidence",
  "invalid-proposal-field"
]);
/** Also fixable, but only when a page the search returned could not be read by the program (the model cited a page it cannot have). */
const REPAIRABLE_WHEN_UNREADABLE = new Set([
  "unauthorized-web-excerpt",
  "unauthorized-web-check",
  "required-web-unavailable"
]);

/** What a repair re-send tells the model: the rejection code, the 1-based operation and the ids it may cite. Never the
 * rejected reply or any source text. */
interface LivingRepair {
  code: string;
  operation?: number;
  allowed: readonly string[];
  /** Pages the first call opened: the repair has no web access, so the model is told they count for checkedWeb. */
  opened: readonly string[];
  /** The first call searched: with no page opened, the model is told checkedWeb stays, empty (live: repairs left it out). */
  searched: boolean;
}

type LivingStepInput = LivingProviderInput & { repair?: LivingRepair };

const repairNote = (repair: LivingRepair): string =>
  "\n\n" +
  renderTemplate(livingNodeRepairTemplate, {
    code: repair.code,
    operation: repair.operation ? " at operation " + repair.operation : "",
    allowed: JSON.stringify(repair.allowed),
    // Only the allowed keys are named, never a rejected one: it is the model's own text.
    fields: JSON.stringify(ENVELOPE_KEYS)
  }) +
  (repair.opened.length
    ? " " + renderTemplate(livingNodeRepairWebTemplate, { opened: JSON.stringify(repair.opened) })
    : repair.searched
      ? " " + livingNodeRepairSearchedTemplate
      : "");

const step: StepDefinition<LivingStepInput, unknown> = {
  id: "living-node-change-set",
  version: 10,
  render: input => projectionFor(input).prompt + (input.repair ? repairNote(input.repair) : ""),
  policy: text => {
    if (text.length > MAX_PROMPT_CHARS) throw new Error("living-node-context-too-large");
  },
  // A live reply can wrap the object in a code fence or a sentence (seen as "invalid-json" on a weekly review card);
  // the object itself is still checked in full by normalizeLivingProposal.
  parse: raw => JSON.parse(extractJsonObject(raw)) as unknown
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid-proposal");
  return value as Record<string, unknown>;
}

/** Explicit current-data wording is a conservative requirement floor; broader task semantics
 * still require the model's declared decision and semantic acceptance fixtures. */
export type LivingWebPolicy = "forbidden" | "optional" | "required";

export function livingWebPolicy(prompt: string): LivingWebPolicy {
  // Date words alone do not require the web: a task can analyze today's local notes.
  const explicitSearch =
    /(?:上網|上网|網路搜尋|网络搜索|搜尋網路|搜索网络|\bsearch the web\b|\bweb research\b|\bbrowse the web\b)/i.test(
      prompt
    );
  const currentPublicData =
    /(?:即時|即时|最新|今天|今日|現在|现在|當前|当前|today|latest|live|current)[\s\S]{0,16}(?:股價|股价|行情|新聞|新闻|市場價格|市场价格|stock price|market data|market quote|news headlines)/i.test(
      prompt
    );
  const offline =
    /(?:不要上網|不要上网|禁止上網|禁止上网|只(?:用|讀|读)本地|only (?:use|read) local|do not (?:browse|search the web)|no web search)/i.test(
      prompt
    );
  return offline ? "forbidden" : explicitSearch || currentPublicData ? "required" : "optional";
}

export function explicitlyRequiresLivingWeb(prompt: string): boolean {
  return livingWebPolicy(prompt) === "required";
}

const MAX_EXCERPT = 300;

/** Documented normalization for an excerpt: Unicode NFC, then whitespace collapsed. */
const normalizeExcerpt = (value: string): string => value.normalize("NFC").trim().replace(/\s+/g, " ");

/** Web URLs only become authorized evidence if the runtime reports opening them during this call.
 *
 * Trust: the provider stream reports only the URL (or query) of a page it opened, never the fetched text (the Claude
 * WebFetch result is a model summary and its tool_result body is not forwarded). So a web excerpt is the model's own
 * summary: its version stays unknown and it is NOT verified page text, and web evidence alone
 * can never correct or invalidate a claim (enforced in applyLivingChanges). */
export function normalizeLivingProposal(
  raw: unknown,
  opened: readonly string[],
  local: readonly LivingEvidence[],
  at: string,
  requiresWeb = false,
  forbidWeb = false,
  searched = false
) {
  const envelope = object(raw);
  if (Object.keys(envelope).some(key => !ENVELOPE_KEYS.includes(key))) throw new Error("invalid-proposal-field");
  if (typeof envelope.requiresWeb !== "boolean") throw new Error("missing-search-decision");
  if (forbidWeb && (envelope.requiresWeb || opened.length)) throw new Error("forbidden-web-search");
  const openedUrls = new Set<string>();
  for (const url of opened) {
    const parsed = allowedUrl(url);
    if (!parsed) continue;
    parsed.hash = "";
    openedUrls.add(parsed.toString());
  }
  // A scoped no-match (an output-only proposal) is honest when the run really searched, even if no page was opened.
  const noMatch =
    searched &&
    Array.isArray(envelope.operations) &&
    envelope.operations.length > 0 &&
    (envelope.operations as unknown[]).every(
      value => !!value && typeof value === "object" && (value as { kind?: unknown }).kind === "output"
    );
  if ((requiresWeb || envelope.requiresWeb) && !openedUrls.size && !noMatch)
    throw new Error("required-web-unavailable");
  // Evidence exists per opened URL only once the model supplied an excerpt for it. The excerpt is validated model text
  // and never part of the id (id = hash(URL), as before), so a re-check with different wording adds no duplicate.
  const byUrl = new Map<string, LivingEvidence>();
  const rawExcerpts = envelope.webExcerpts === undefined ? [] : envelope.webExcerpts;
  if (!Array.isArray(rawExcerpts) || rawExcerpts.length > 100) throw new Error("invalid-web-excerpt");
  for (const value of rawExcerpts as unknown[]) {
    const entry = object(value);
    if (Object.keys(entry).some(key => key !== "url" && key !== "excerpt")) throw new Error("invalid-web-excerpt");
    const parsed = typeof entry.url === "string" ? allowedUrl(entry.url) : undefined;
    if (!parsed || typeof entry.excerpt !== "string") throw new Error("invalid-web-excerpt");
    parsed.hash = "";
    const source = parsed.toString();
    // Excerpts are validation-only and never persisted, so an over-long one is cut instead of failing the round.
    const excerpt = normalizeExcerpt(entry.excerpt).slice(0, MAX_EXCERPT).trim();
    if (!excerpt) throw new Error("invalid-web-excerpt");
    if (!openedUrls.has(source)) throw new Error("unauthorized-web-excerpt");
    byUrl.set(source, {
      id: "web:" + livingSnapshotRevision(source),
      source,
      retrievedAt: at
    });
  }
  if (requiresWeb && !envelope.requiresWeb) throw new Error("required-web-decision-conflict");
  if (!Array.isArray(envelope.operations)) throw new Error("invalid-operations");
  const operations = (envelope.operations as unknown[]).map(
    (value): Record<string, unknown> & { evidence: string[] } => {
      const operation = object(value);
      if (!Array.isArray(operation.evidence)) throw new Error("invalid-evidence");
      const evidence = (operation.evidence as unknown[]).map(item => {
        if (typeof item !== "string") throw new Error("invalid-evidence");
        const url = allowedUrl(item);
        if (!url) return item;
        url.hash = "";
        const source = url.toString();
        if (!openedUrls.has(source)) throw new Error("unauthorized-evidence");
        const known = byUrl.get(source);
        if (!known) throw new Error("web-excerpt-missing");
        return known.id;
      });
      return { ...operation, evidence };
    }
  );
  // A changed answer requiring current web information must cite at least
  // one actually opened source. A genuine no-change check can have no operations.
  const checkedUrls: string[] = [];
  if (envelope.requiresWeb) {
    if (
      !Array.isArray(envelope.checkedWeb) ||
      (!envelope.checkedWeb.length && !(noMatch && !openedUrls.size)) ||
      envelope.checkedWeb.length > 100
    )
      throw new Error("required-web-check-missing");
    const checked = new Set<string>();
    for (const value of envelope.checkedWeb as unknown[]) {
      if (typeof value !== "string") throw new Error("invalid-web-check");
      const url = allowedUrl(value);
      if (!url) throw new Error("invalid-web-check");
      url.hash = "";
      const source = url.toString();
      if (!openedUrls.has(source)) throw new Error("unauthorized-web-check");
      checkedUrls.push(source);
      const entry = byUrl.get(source);
      if (entry) checked.add(entry.id);
    }
    if (noMatch && !checked.size) {
      // No page was cited: the observed search itself is the basis (the caller verified a query was seen).
    } else if (operations.length && !operations.some(operation => operation.evidence.some(id => checked.has(id))))
      throw new Error("required-web-evidence-missing");
    // A mixed proposal may include independent local observations, but any replaced
    // current result of a live research task must itself cite a checked web source.
    if (
      !(noMatch && !checked.size) &&
      operations.some(operation => operation.kind === "output" && !operation.evidence.some(id => checked.has(id)))
    )
      throw new Error("required-web-output-evidence-missing");
  } else if (envelope.checkedWeb !== undefined && (!Array.isArray(envelope.checkedWeb) || envelope.checkedWeb.length)) {
    throw new Error("unexpected-web-check");
  }
  return {
    proposal: {
      baseRevision: envelope.baseRevision,
      operations,
      ...(envelope.summary !== undefined ? { summary: envelope.summary } : {})
    },
    context: { at, evidence: [...local, ...byUrl.values()] },
    /** What this run actually checked and when (a no-change or no-match result is only valid with this). */
    checked: checkedUrls.map(url => ({ url, at }))
  };
}

/** An AI card writes no image that loads from the web (see neutralizeAiMarkdown). Idempotent. */
export const neutralizeLivingText = (text: string): string => neutralizeAiMarkdown(text);

/**
 * Like a topic card's detail (the chat topic-detail intake: inline HTML links guarded, duplicate images dropped, unsafe
 * and unparsable mermaid charts turned into text blocks), and with nothing left that runs (neutralizeLivingText), for each
 * output text and the card-face summary.
 */
async function withSafeText(parsed: unknown, check: MermaidSyntaxCheck): Promise<unknown> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return parsed;
  const envelope = parsed as { operations?: unknown; summary?: unknown };
  const safe = Array.isArray(envelope.operations)
    ? await Promise.all(
        (envelope.operations as unknown[]).map(async value => {
          const operation = value as { kind?: unknown; text?: unknown } | null;
          return operation?.kind === "output" && typeof operation.text === "string"
            ? {
                ...operation,
                text: await intakeAiMarkdownChecked(
                  neutralizeLivingText(operation.text),
                  { kind: "chat-topic-detail" },
                  check
                )
              }
            : value;
        })
      )
    : envelope.operations;
  return {
    ...envelope,
    ...(envelope.operations !== undefined ? { operations: safe } : {}),
    ...(typeof envelope.summary === "string" ? { summary: neutralizeLivingText(envelope.summary) } : {})
  };
}

/** A cited or searched address as the checks compare it: an allowed http(s) URL, hash removed. Not `webUrlKey`: an address is equal only when it is the same address. */
const pageKey = (raw: unknown): string | undefined => {
  const url = typeof raw === "string" ? allowedUrl(raw) : null;
  if (!url) return undefined;
  url.hash = "";
  return url.toString();
};

/** Every web address a reply cites (checkedWeb, webExcerpts urls, operation evidence), once each. */
function citedKeys(parsed: unknown): string[] {
  const keys = new Set<string>();
  const add = (value: unknown): void => {
    const key = pageKey(value);
    if (key) keys.add(key);
  };
  const envelope = (parsed && typeof parsed === "object" ? parsed : {}) as {
    checkedWeb?: unknown;
    webExcerpts?: unknown;
    operations?: unknown;
  };
  if (Array.isArray(envelope.checkedWeb)) for (const value of envelope.checkedWeb as unknown[]) add(value);
  if (Array.isArray(envelope.webExcerpts))
    for (const entry of envelope.webExcerpts as ({ url?: unknown } | null)[]) add(entry?.url);
  if (Array.isArray(envelope.operations))
    for (const operation of envelope.operations as ({ evidence?: unknown } | null)[])
      if (Array.isArray(operation?.evidence)) for (const value of operation.evidence as unknown[]) add(value);
  return [...keys];
}

/** The reply without the citations of the given addresses (pages that were searched but could not be read). */
function withoutCitations(parsed: unknown, drop: ReadonlySet<string>): unknown {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return parsed;
  const envelope = parsed as { checkedWeb?: unknown; webExcerpts?: unknown; operations?: unknown };
  const kept = (value: unknown): boolean => {
    const key = pageKey(value);
    return !key || !drop.has(key);
  };
  return {
    ...envelope,
    ...(Array.isArray(envelope.checkedWeb) ? { checkedWeb: (envelope.checkedWeb as unknown[]).filter(kept) } : {}),
    ...(Array.isArray(envelope.webExcerpts)
      ? { webExcerpts: (envelope.webExcerpts as ({ url?: unknown } | null)[]).filter(entry => kept(entry?.url)) }
      : {}),
    ...(Array.isArray(envelope.operations)
      ? {
          operations: (envelope.operations as unknown[]).map(value => {
            const operation = value as { evidence?: unknown } | null;
            return operation && Array.isArray(operation.evidence)
              ? { ...operation, evidence: (operation.evidence as unknown[]).filter(kept) }
              : value;
          })
        }
      : {})
  };
}

export async function generateLivingProposal(calls: AiCalls, input: LivingProviderInput, signal: AbortSignal) {
  const policy = input.webOff ? "forbidden" : livingWebPolicy(input.prompt);
  const events: unknown[] = [];
  // What the run actually did on the web, stamped when each event arrived (never taken from model text).
  const activity: { url?: string; query?: string; at: string }[] = [];
  const { omitted } = projectionFor(input);
  /** Pages the program read for this run, and whether a cited page that the search returned could not be read. Both outlive one `send`, so the repair sees them. */
  const programRead = new Set<string>();
  const tried = new Set<string>();
  let citedUnreadable = false;
  const openedNow = (): string[] => [...new Set([...openedUrlsFromEvents(events), ...programRead])];
  /** Every reply passes the same checks; a repair reply is still judged against pages the first call opened. */
  const check = (parsed: unknown) => {
    const normalized = normalizeLivingProposal(
      parsed,
      openedNow(),
      input.evidence,
      new Date().toISOString(),
      policy === "required",
      policy === "forbidden",
      activity.some(item => !!item.query)
    );
    // The model never saw omitted records: every non-append edit of one (supplement included) is refused and
    // counted, and the rest of the round still runs. These are safely omitted, unlike an unknown or unauthorised id,
    // which rejects the whole proposal in applyLivingChanges. A re-reported append is decided there too.
    const blind = (operation: Record<string, unknown>) =>
      operation.kind !== "append" && operation.kind !== "output" && omitted.has(String(operation.id));
    // A correction or invalidation stating another period than its target is a new observation, not a correction.
    const refuse = (operation: Record<string, unknown>) =>
      blind(operation) || livingSupersedeMismatch(input.base, operation);
    const droppedOperations = normalized.proposal.operations.filter(refuse).length;
    normalized.proposal.operations = normalized.proposal.operations.filter(operation => !refuse(operation));
    // Appends that deleted-observation holds reject are dropped locally and counted, not sent back or failed.
    const before = normalized.proposal.operations.length;
    normalized.proposal.operations = normalized.proposal.operations.filter(
      operation => !livingAppendSuppressed(input.base, operation)
    );
    const suppressedDropped = before - normalized.proposal.operations.length;
    // The model's echoed revision is not trusted: context documents carry their own revision fields and models
    // confuse them. Real staleness is fenced at commit by the expected file content and snapshot revision.
    normalized.proposal.baseRevision = input.base.revision;
    // An AI output the owner's edit or deletion blocks is dropped by applyLivingChanges; it is disclosed, not failed.
    const aiLatestDropped = applyLivingChanges(input.base, normalized.proposal, normalized.context).warnings[0];
    return { normalized, droppedOperations, suppressedDropped, aiLatestDropped };
  };
  /**
   * The model has no page tool: the program reads the pages it cites, and only those that this run's search returned (the same address),
   * at most {@link PROOF_MAX_PAGES}. An invented address is never requested. A page read counts as opened. When some page was read,
   * the citations of the searched pages that could not be read are dropped; when none was, nothing is stripped (the check refuses
   * the reply, and one repair may follow), so a blocked page never turns into a silent "no match".
   */
  const readCited = async (parsed: unknown, stop: AbortSignal): Promise<unknown> => {
    const searchedKeys = new Set(searchedUrlsFromEvents(fetchableSearches(events)).flatMap(url => pageKey(url) ?? []));
    const cited = citedKeys(parsed).filter(key => searchedKeys.has(key));
    const eventOpened = new Set(openedUrlsFromEvents(events).flatMap(url => pageKey(url) ?? []));
    const todo = cited
      .filter(key => key.startsWith("https://") && !programRead.has(key) && !tried.has(key) && !eventOpened.has(key))
      .slice(0, Math.max(0, PROOF_MAX_PAGES - tried.size));
    if (todo.length) {
      const fetch = (input.pageFetch ?? (signal => createPageFetch({ signal })))(stop);
      const parseHtml = input.parseHtml ?? inertHtmlText;
      const texts = await Promise.all(todo.map(key => readPage(key, { fetch, parseHtml, signal: stop })));
      if (stop.aborted) throw new Error("cancelled");
      const at = new Date().toISOString();
      todo.forEach((key, index) => {
        tried.add(key);
        if (!texts[index]) return;
        programRead.add(key);
        activity.push({ url: key, at });
      });
    }
    const unreadable = new Set(cited.filter(key => !programRead.has(key) && !eventOpened.has(key)));
    if (unreadable.size) citedUnreadable = true;
    return unreadable.size && (programRead.size || eventOpened.size) ? withoutCitations(parsed, unreadable) : parsed;
  };
  /** The first operation (1-based) whose prefix fails with `code`: the same checks on fewer operations, no model call. */
  const locate = (parsed: unknown, code: string): number | undefined => {
    const operations = (parsed as { operations?: unknown } | null)?.operations;
    if (!Array.isArray(operations)) return undefined;
    for (let count = 1; count <= operations.length; count++) {
      try {
        check({ ...(parsed as object), operations: operations.slice(0, count) });
      } catch (error) {
        if (error instanceof Error && error.message === code) return count;
      }
    }
    return undefined;
  };
  // The first reply's parsed JSON, kept here and never on the error, so only locate() reads it.
  let lastParsed: unknown;
  const send = (stepInput: LivingStepInput, repairing: boolean) => {
    const prepared = prepareStep(step, stepInput);
    lastParsed = undefined;
    return calls.run(
      prepared,
      {
        model: input.model,
        effort: stepEffort(input.reasoning),
        topic: "Living Node",
        taskName: "living-node",
        signal,
        localCodex: false,
        noContentLog: true,
        // The reply stays out of the log, but the bare rule that refused it is kept so a rejection can be traced.
        failMessage: error => livingFailureDetail(error) || "failed",
        usage: { mapPath: input.mapPath },
        // The repair only re-cites what the first call already saw: no new search.
        task: repairing
          ? {
              webSearch: false,
              webSearchOnly: false,
              textOnly: true,
              optionalWebSearch: false,
              searchBudget: 0,
              timeoutMs: 300_000
            }
          : {
              webSearch: policy !== "forbidden",
              webSearchOnly: policy !== "forbidden",
              // Search only: the card's own text rides in this prompt, so the model gets no tool that opens an address it composed.
              ...(policy !== "forbidden" ? { webFetch: false } : {}),
              textOnly: policy === "forbidden",
              optionalWebSearch: policy === "optional",
              searchBudget: policy === "forbidden" ? 0 : 8,
              onWebSearchEvent: event => {
                events.push(event);
                const at = new Date().toISOString();
                for (const url of openedUrlsFromEvents([event])) activity.push({ url, at });
                for (const query of searchQueriesFromEvents([event])) activity.push({ query, at });
              }
            }
      },
      async (raw, exchange) => {
        if (exchange.signal.aborted) throw new Error("cancelled");
        const safe = await withSafeText(prepared.parse(raw), input.mermaidSyntax ?? defaultMermaidSyntax);
        if (exchange.signal.aborted) throw new Error("cancelled");
        const parsed = policy === "forbidden" ? safe : await readCited(safe, exchange.signal);
        if (exchange.signal.aborted) throw new Error("cancelled");
        lastParsed = parsed;
        const { normalized, droppedOperations, suppressedDropped, aiLatestDropped } = check(parsed);
        exchange.parsed();
        // The checked artifact is what the provider was observed doing, deduplicated per URL or query (latest time).
        const seen = new Map<string, { url?: string; query?: string; at: string }>();
        for (const item of activity) seen.set((item.url ? "u:" : "q:") + (item.url ?? item.query), item);
        const observed = [...seen.values()].slice(-20);
        const context: LivingChangeContext = { ...normalized.context, checked: observed };
        return { ...normalized, context, checked: observed, droppedOperations, suppressedDropped, aiLatestDropped };
      }
    );
  };
  try {
    return await send(input, false);
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (!(REPAIRABLE.has(code) || (citedUnreadable && REPAIRABLE_WHEN_UNREADABLE.has(code))) || signal.aborted)
      throw error;
    const parsed = lastParsed;
    const opened = openedNow();
    const allowed = [...input.evidence.map(item => item.id), ...opened];
    let repairInput: LivingStepInput;
    try {
      repairInput = {
        ...input,
        repair: {
          code,
          operation: locate(parsed, code),
          allowed,
          opened,
          searched: activity.some(item => !!item.query)
        }
      };
      prepareStep(step, repairInput);
    } catch {
      // A repair that no longer fits the prompt budget is not sent; the original rejection stands.
      throw error;
    }
    return send(repairInput, true);
  }
}
