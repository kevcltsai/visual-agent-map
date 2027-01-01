import type { AiCalls } from "../../core/ai-calls";
import { providerStepRunner, type ProviderStepRunner } from "../../core/provider-step-runner";
import { prepareStep, type StepDefinition } from "../../core/step-runner";
import {
  parseShareTranslation,
  SHARE_TRANSLATE_SCHEMA,
  shareTranslateLabelsStep,
  shareTranslateStep,
  ShareTranslateParseError,
  type ShareTranslateItem,
  type ShareTranslateOutput,
  type ShareTranslateRequest
} from "../../core/steps/share-translate/step";
import type { ReasoningLevel } from "../../ai/types";
import { countLocalReferences, scrubMermaidSvg } from "./share-dom";
import { leakCategoriesInTranslation } from "./share-build";
import type {
  ShareDiagramTranslation,
  ShareMapTranslation,
  ShareNodeTranslation,
  ShareOriginalLanguage,
  ShareTranslationLanguage
} from "./share-format";
import type { ForbiddenString, LeakCategory } from "./share-leak-scan";
import {
  estimateMinutes,
  isIncomplete,
  planBatches,
  segmentHash,
  ShareTranslationCache,
  TRANSLATE_BATCH_CHARS,
  TRANSLATE_CONCURRENCY,
  TRANSLATE_FIELD_BATCH_CHARS,
  TRANSLATE_LABEL_BATCH_CHARS,
  TRANSLATE_RETRIES,
  type TranslateItem
} from "./share-translate-plan";
import {
  drawableMermaidLabel,
  isSafeMermaidLabel,
  prepareMermaidTranslation,
  type MermaidPrepared
} from "./share-translate-mermaid";
import { ATTACHMENT_HREF_PREFIX, NODE_LINK_HREF_PREFIX } from "./share-node-links";
import { placeholdersMatch, PLACEHOLDER_OPEN, topLevelSvgs, type SegmentExtraction } from "./share-translate-segments";
import { leftoverLetters, visibleWords, type ShareLeftover, type ShareMapText } from "./share-translate-leftover";
import {
  canonicalChildren,
  detailCheckOf,
  diagramEntryFor,
  normalizeSvgId,
  prepareDetail,
  reconstructTranslatedDetail,
  type CompactDetailEntry
} from "./share-translate-compact";

export { parseShareTranslation, SHARE_TRANSLATE_SCHEMA, ShareTranslateParseError };
export type { ShareTranslateItem, ShareTranslateOutput, ShareTranslateRequest };

/** `stopped`: the user cancelled (or closed the dialog); `failed`: nothing could be translated at all. */
export class ShareTranslateError extends Error {
  constructor(
    readonly code: "stopped" | "failed",
    message: string
  ) {
    super(message);
    this.name = "ShareTranslateError";
  }
}

export type ShareTranslateRunner = ProviderStepRunner<ShareTranslateRequest, ShareTranslateOutput>;

export function buildShareTranslatePrompt(request: ShareTranslateRequest): string {
  return shareTranslateStep.render(request);
}
export function buildShareTranslateLabelsPrompt(request: ShareTranslateRequest): string {
  return shareTranslateLabelsStep.render(request);
}
export function providerShareTranslateRunner(aiCalls: AiCalls): ShareTranslateRunner {
  return providerStepRunner<ShareTranslateRequest, ShareTranslateOutput>(aiCalls, {
    name: "share-translate",
    topic: request => `Share translation · ${request.targetLanguage}`,
    stopped: () => new ShareTranslateError("stopped", "Share translation stopped")
  });
}

/** A diagram's source: `svgIndex` is the diagram's place among the note's top-level `<svg>` elements, in document order. */
export interface ShareTranslateDiagram {
  svgIndex: number;
  source: string;
}
export interface ShareTranslateNodeInput {
  id: string;
  title: string;
  summary: string;
  reason?: string;
  /** The cleaned `detailHtml` exactly as the original payload carries it. */
  detailHtml?: string;
  diagrams?: ShareTranslateDiagram[];
  /** Drawn diagrams with no captured source: they keep their original drawing and count as kept (D-2026-10-116 DP8). */
  diagramsUnsourced?: number;
}
export interface ShareTranslateSource {
  /** Keys the cache. */
  mapId: string;
  title: string;
  sourceLanguage: ShareOriginalLanguage;
  /** The words on the map outside its cards. */
  texts?: ShareMapText[];
  nodes: ShareTranslateNodeInput[];
}
/** The DOM the service needs, supplied by the Obsidian side (and by a small stand-in in tests). */
export interface ShareTranslateDom {
  /** A detached container holding the parsed fragment. */
  parse(html: string): Element;
  /** The container's inner HTML. */
  serialize(root: Element): string;
  /** Replaces the container's children with their sanitized form (Obsidian: `sanitizeHTMLToDom`). */
  sanitize(root: Element): void;
  createSpan(): Element;
  /** An empty block element; it holds a diagram's place while the rest of the note is cleaned. */
  createDiv(): Element;
}
export interface ShareTranslateProgress {
  language: ShareTranslationLanguage;
  /** 1-based position of the language and how many languages there are. */
  languageIndex: number;
  languageCount: number;
  batchDone: number;
  batchTotal: number;
  phase: "translate" | "assemble";
}
export interface ShareTranslateOptions {
  dom: ShareTranslateDom;
  signal: AbortSignal;
  cache: ShareTranslationCache;
  model: string;
  reasoning: ReasoningLevel;
  /** From `forbiddenStringsFor`: every translated language is scanned against it. */
  forbidden: readonly ForbiddenString[];
  /**
   * Draws a diagram source and returns the SVG (null when it did not draw). Without it diagrams are not translated
   * and keep their original drawing.
   */
  renderMermaid?: (source: string) => Promise<Element | null>;
  /** Resolves once the window has had its turn; called while many notes are put together. */
  nextTurn?: () => Promise<void>;
  onProgress?: (progress: ShareTranslateProgress) => void;
}
export type ShareLanguageStatus = "complete" | "incomplete" | "failed" | "blocked";
export interface ShareLanguageResult {
  language: ShareTranslationLanguage;
  model: string;
  status: ShareLanguageStatus;
  /** Distinct body and field texts, and how many of them stayed in the original language. */
  totalSegments: number;
  failedSegments: number;
  /** Diagrams that keep their original labels. */
  diagramsKept: number;
  /** Where the reader may still meet the original language: each place once, in the order of the map. */
  leftovers: ShareLeftover[];
  /** Notes whose rebuilt text did not survive the sanitizer unchanged and so show the original text (D-2026-10-122). */
  fallbackNodes: number;
  /** Set for `blocked`: categories only, never the matched text. */
  leakCategories: LeakCategory[];
  /** The first error message a call raised, when anything failed; for a log, not for the file. */
  firstError?: string;
  /** Absent for `blocked` (nothing of a blocked translation may travel on). */
  top?: ShareMapTranslation;
  nodes?: Record<string, ShareNodeTranslation>;
  calls: number;
  cacheHits: number;
}
export interface ShareTranslateResult {
  languages: ShareLanguageResult[];
  calls: number;
  cacheHits: number;
}
export interface ShareTranslateEstimate {
  /** AI calls needed now, cache taken into account. */
  calls: number;
  minutes: number;
  perLanguage: Array<{ language: ShareTranslationLanguage; calls: number }>;
}

interface PreparedNode {
  input: ShareTranslateNodeInput;
  root: Element | null;
  extraction: SegmentExtraction | null;
  svgs: Element[];
  plans: Array<MermaidPrepared | null>;
}
interface Prepared {
  nodes: PreparedNode[];
  bodyTexts: string[];
  fieldTexts: string[];
  labelTexts: string[];
  /** Labels that stand somewhere without quotes, where fewer signs are safe. */
  bareLabels: ReadonlySet<string>;
}
interface Group {
  kind: "body" | "field" | "label";
  step: StepDefinition<ShareTranslateRequest, ShareTranslateOutput>;
  texts: string[];
  validate: (source: string, translated: string) => boolean;
  results: Map<string, string>;
  failed: Set<string>;
  /** Diagram labels the AI answered with something no diagram can hold, twice: they stay as they were. */
  refused: Set<string>;
  batches: TranslateItem[][];
  /** Characters per call. */
  limit: number;
  /** Translations that still hold words of the original and were not asked for a second time yet. */
  again: TranslateItem[][];
}

/** Beside a translation in the cache: this one was asked for a second time, and once more would change nothing. */
const askedAgainKey = (text: string): string => `${segmentHash(text)}!`;

const unique = (texts: Iterable<string>): string[] => [...new Set(texts)];

function prepareSource(
  source: ShareTranslateSource,
  options: Pick<ShareTranslateOptions, "dom" | "renderMermaid">
): Prepared {
  const fieldTexts: string[] = [source.title, ...(source.texts ?? []).map(item => item.text)];
  const body: string[] = [];
  const labels: string[] = [];
  const bareLabels = new Set<string>();
  const nodes: PreparedNode[] = source.nodes.map(input => {
    for (const text of [input.title, input.summary, input.reason]) if (text?.trim()) fieldTexts.push(text);
    const prepared: PreparedNode = { input, root: null, extraction: null, svgs: [], plans: [] };
    if (!input.detailHtml?.trim()) return prepared;
    const root = options.dom.parse(input.detailHtml);
    prepared.root = root;
    // Diagrams leave the tree while its text is cut (the sanitizer would strip their labels) and are never changed here.
    const detail = prepareDetail(root, () => options.dom.createDiv());
    prepared.svgs = detail.svgs;
    prepared.extraction = detail.extraction;
    for (const unit of prepared.extraction.units) body.push(unit.text);
    if (options.renderMermaid)
      for (const diagram of input.diagrams ?? []) {
        if (diagram.svgIndex < 0 || diagram.svgIndex >= prepared.svgs.length) continue;
        const plan = prepareMermaidTranslation(diagram.source);
        prepared.plans[diagram.svgIndex] = plan;
        if (!plan.ok) continue;
        labels.push(...plan.labels);
        plan.labels.forEach((text, index) => plan.quoted[index] || bareLabels.add(text));
      }
    return prepared;
  });
  return {
    nodes,
    bodyTexts: unique(body),
    fieldTexts: unique(fieldTexts.filter(text => text.trim())),
    labelTexts: unique(labels),
    bareLabels
  };
}

/** Texts of a prepared source by kind; used by the estimate and the run alike. */
function groupsFor(
  prepared: Prepared,
  language: ShareTranslationLanguage,
  mapId: string,
  model: string,
  cache: ShareTranslationCache
): { groups: Group[]; hits: number } {
  let hits = 0;
  const make = (
    kind: Group["kind"],
    step: Group["step"],
    texts: string[],
    validate: Group["validate"],
    limit: number
  ): Group => {
    const group: Group = {
      kind,
      step,
      texts,
      validate,
      results: new Map(),
      failed: new Set(),
      refused: new Set(),
      batches: [],
      limit,
      again: []
    };
    const pending: TranslateItem[] = [];
    const again: TranslateItem[] = [];
    for (const text of texts) {
      const cached = cache.get(mapId, language, model, segmentHash(text));
      const asked = cache.has(mapId, language, model, askedAgainKey(text));
      if (cached !== undefined && validate(text, cached)) {
        group.results.set(text, cached);
        hits++;
        if (!asked && leftoverLetters(cached, language)) again.push({ id: String(again.length + 1), text });
      } else if (asked && kind === "label") group.refused.add(text);
      else pending.push({ id: String(pending.length + 1), text });
    }
    group.batches = planBatches(pending, limit);
    group.again = planBatches(again, limit);
    return group;
  };
  const plainField = (source: string, translated: string): boolean =>
    !!translated.trim() && !translated.includes(PLACEHOLDER_OPEN) && source.trim().length > 0;
  // The same test the drawing makes, so a label it would leave out is asked again and then counted, not lost in silence.
  const label = (text: string, translated: string): boolean =>
    translated === text || isSafeMermaidLabel(translated, !prepared.bareLabels.has(text));
  const groups = [
    make("body", shareTranslateStep, prepared.bodyTexts, placeholdersMatch, TRANSLATE_BATCH_CHARS),
    make("field", shareTranslateStep, prepared.fieldTexts, plainField, TRANSLATE_FIELD_BATCH_CHARS),
    make("label", shareTranslateLabelsStep, prepared.labelTexts, label, TRANSLATE_LABEL_BATCH_CHARS)
  ];
  return { groups, hits };
}

async function runPool(tasks: ReadonlyArray<() => Promise<void>>, limit: number, signal: AbortSignal): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length && !signal.aborted) await tasks[next++]();
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

const SHAPES = new Set(["rect", "circle", "ellipse", "polygon", "polyline", "path", "line"]);
/** Whether two drawings have as many boxes and lines: a translation changes words, never what the diagram says. */
function sameShapes(a: Element, b: Element): boolean {
  const count = (root: Element): string => {
    const counts = new Map<string, number>();
    const visit = (element: Element): void => {
      const tag = element.localName.toLowerCase();
      if (SHAPES.has(tag)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      for (const child of Array.from(element.children)) visit(child);
    };
    visit(root);
    return [...SHAPES].map(tag => counts.get(tag) ?? 0).join();
  };
  return count(a) === count(b);
}
/** The words a drawing shows. */
const drawnWords = (node: Node): string =>
  node.nodeType === 3
    ? ` ${node.nodeValue ?? ""}`
    : (node as Element).localName === "style"
      ? ""
      : Array.from(node.childNodes).map(drawnWords).join("");
/** Whether a drawing shows any word: one of numbers only has nothing to translate, so nothing of it stayed behind. */
const showsWords = (node: Node): boolean =>
  node.nodeType === 3
    ? /\p{L}/u.test(node.nodeValue ?? "")
    : (node as Element).localName !== "style" && Array.from(node.childNodes).some(showsWords);

/** How long notes are put together before the window gets its turn. */
const TURN_MS = 50;

/** What Obsidian's sanitizer adds to every link. */
const SANITIZER_LINK_ATTRIBUTES = [
  ["target", "_blank"],
  ["rel", "noopener nofollow"]
] as const;
/**
 * Takes those two off the links that stay inside the file (to another card, to an attachment). The exporter makes these
 * after its own sanitize, so they never carry them, and getting them now is no change to what the note says.
 */
const dropSanitizerLinkAttributes = (root: Element): void => {
  for (const element of Array.from(root.children)) {
    const href = element.getAttribute("href") ?? "";
    if (href.startsWith(NODE_LINK_HREF_PREFIX) || href.startsWith(ATTACHMENT_HREF_PREFIX))
      for (const [name, added] of SANITIZER_LINK_ATTRIBUTES)
        if (element.getAttribute(name) === added) element.removeAttribute(name);
    dropSanitizerLinkAttributes(element);
  }
};

const flatten = (text: string): string => text.replace(/(?:(?<!\s)\s+)?[\r\n]\s*/g, " ").trim();

/**
 * Translates a map's share text into other languages (D-2026-10-116). One run goes language by language; inside a
 * language the batches (body text, short fields, diagram labels) go out at most {@link TRANSLATE_CONCURRENCY} at a time.
 *
 * - Cancelling (the signal) stops new calls at once and throws `ShareTranslateError("stopped")`; what finished is
 *   already in the cache, so running again only translates the rest.
 * - A batch that fails is sent once more (only its unfinished items); items still unfinished keep the original text.
 * - A language is stored compactly (D-2026-10-122): the translated text units and diagram patches, not the whole note.
 *   Each note is rebuilt from the cleaned HTML with the viewer's own function; the sanitizer must leave the rebuilt
 *   text unchanged (else the note shows its original text), the rebuilt note is checked for local links, and it is
 *   scanned against the forbidden strings together with the stored fields; a hit blocks the whole language.
 */
export class ShareTranslateService {
  /** A source that was read stays read: the estimate after each ticked language and every language of a run use the same one, and nothing changes it. */
  private readonly read = new WeakMap<
    ShareTranslateSource,
    { dom: ShareTranslateDom; diagrams: boolean; prepared: Prepared }
  >();
  constructor(private readonly run: ShareTranslateRunner) {}

  private prepared(
    source: ShareTranslateSource,
    options: Pick<ShareTranslateOptions, "dom" | "renderMermaid">
  ): Prepared {
    const { dom } = options;
    const diagrams = !!options.renderMermaid;
    const known = this.read.get(source);
    if (known && known.dom === dom && known.diagrams === diagrams) return known.prepared;
    const prepared = prepareSource(source, options);
    this.read.set(source, { dom, diagrams, prepared });
    return prepared;
  }

  /** Calls and minutes the given languages need right now (cache taken into account). Translates nothing. */
  estimate(
    source: ShareTranslateSource,
    languages: readonly ShareTranslationLanguage[],
    options: Pick<ShareTranslateOptions, "dom" | "cache" | "model" | "renderMermaid">
  ): ShareTranslateEstimate {
    const prepared = this.prepared(source, options);
    const perLanguage = languages.map(language => {
      const { groups } = groupsFor(prepared, language, source.mapId, options.model, options.cache);
      return { language, calls: groups.reduce((sum, group) => sum + group.batches.length + group.again.length, 0) };
    });
    const calls = perLanguage.reduce((sum, item) => sum + item.calls, 0);
    return { calls, minutes: estimateMinutes(calls), perLanguage };
  }

  async translate(
    source: ShareTranslateSource,
    languages: readonly ShareTranslationLanguage[],
    options: ShareTranslateOptions
  ): Promise<ShareTranslateResult> {
    const stopped = (): ShareTranslateError => new ShareTranslateError("stopped", "Share translation stopped");
    const results: ShareLanguageResult[] = [];
    let calls = 0;
    let cacheHits = 0;
    for (const [position, language] of languages.entries()) {
      if (options.signal.aborted) throw stopped();
      const result = await this.translateLanguage(source, language, position + 1, languages.length, options);
      results.push(result);
      calls += result.calls;
      cacheHits += result.cacheHits;
    }
    return { languages: results, calls, cacheHits };
  }

  private async translateLanguage(
    source: ShareTranslateSource,
    language: ShareTranslationLanguage,
    languageIndex: number,
    languageCount: number,
    options: ShareTranslateOptions
  ): Promise<ShareLanguageResult> {
    const { signal, cache, model } = options;
    const stopped = (): ShareTranslateError => new ShareTranslateError("stopped", "Share translation stopped");
    const prepared = this.prepared(source, options);
    const { groups, hits } = groupsFor(prepared, language, source.mapId, model, cache);
    const remember = (text: string, value: string): void =>
      cache.set(source.mapId, language, model, segmentHash(text), value);
    const askedAgain = (text: string): void => cache.set(source.mapId, language, model, askedAgainKey(text), "1");
    let languageCalls = 0;
    let firstError: string | undefined;
    let batchTotal = groups.reduce((sum, group) => sum + group.batches.length + group.again.length, 0);
    let batchDone = 0;
    const progress = (phase: ShareTranslateProgress["phase"]): void =>
      options.onProgress?.({ language, languageIndex, languageCount, batchDone, batchTotal, phase });
    progress("translate");

    const send = async (group: Group, items: TranslateItem[]): Promise<ShareTranslateOutput> => {
      const request: ShareTranslateRequest = {
        items: items.map(item => ({ id: item.id, text: item.text })),
        sourceLanguage: source.sourceLanguage,
        targetLanguage: language,
        model,
        reasoning: options.reasoning
      };
      const preparedStep = prepareStep(group.step, request);
      languageCalls++;
      const raw = await this.run(request, signal, preparedStep);
      return preparedStep.parse(raw);
    };
    const answersOf = async (group: Group, items: TranslateItem[]): Promise<Map<string, string>> => {
      const output = await send(group, items);
      const byId = new Map(output.segments.map(item => [item.id, item.text]));
      const answers = new Map<string, string>();
      for (const item of items) {
        const answer = byId.get(item.id);
        if (answer === undefined || !answer.trim()) continue;
        if (group.kind === "label")
          answers.set(item.text, drawableMermaidLabel(answer.trim(), !prepared.bareLabels.has(item.text)));
        else answers.set(item.text, group.kind === "field" ? answer.trim() : answer);
      }
      return answers;
    };
    const batchTask =
      (group: Group, batch: TranslateItem[]): (() => Promise<void>) =>
      async () => {
        let remaining = batch;
        const refused = new Set<string>();
        for (let attempt = 0; attempt <= TRANSLATE_RETRIES && remaining.length; attempt++) {
          if (signal.aborted) throw stopped();
          try {
            const answers = await answersOf(group, remaining);
            refused.clear();
            remaining = remaining.filter(({ text }) => {
              const value = answers.get(text);
              if (value === undefined || !group.validate(text, value)) {
                if (value !== undefined && group.kind === "label") refused.add(text);
                return true;
              }
              group.results.set(text, value);
              remember(text, value);
              return false;
            });
          } catch (error) {
            if (signal.aborted || (error instanceof ShareTranslateError && error.code === "stopped")) throw stopped();
            firstError ??= (error as { message?: string } | null)?.message ?? String(error);
            // No answer this time: asked again next time, whatever the first answer was.
            refused.clear();
          }
        }
        for (const { text } of remaining)
          if (refused.has(text)) {
            group.refused.add(text);
            askedAgain(text);
          } else group.failed.add(text);
        batchDone++;
        progress("translate");
      };
    /** A translation that still holds words of the original is asked for once more; the better one stays, and that is that. */
    const againTask =
      (group: Group, batch: TranslateItem[]): (() => Promise<void>) =>
      async () => {
        try {
          const answers = await answersOf(group, batch);
          for (const { text } of batch) {
            const value = answers.get(text);
            const first = group.results.get(text);
            if (value === undefined || first === undefined) continue;
            if (group.validate(text, value) && leftoverLetters(value, language) < leftoverLetters(first, language)) {
              group.results.set(text, value);
              remember(text, value);
            }
            askedAgain(text);
          }
        } catch (error) {
          if (signal.aborted || (error instanceof ShareTranslateError && error.code === "stopped")) throw stopped();
          // The first translation is there; the next run asks again.
          firstError ??= (error as { message?: string } | null)?.message ?? String(error);
        }
        batchDone++;
        progress("translate");
      };
    const tasks = groups.flatMap(group => group.batches.map(batch => batchTask(group, batch)));
    await runPool(tasks, TRANSLATE_CONCURRENCY, signal);
    if (signal.aborted) throw stopped();
    // What was just translated is looked at the same way as what the cache had.
    const second = groups.flatMap(group => {
      const known = new Set(group.again.flat().map(item => item.text));
      const fresh = group.batches.flat().filter(({ text }) => {
        const value = group.results.get(text);
        return !known.has(text) && value !== undefined && leftoverLetters(value, language) > 0;
      });
      const batches = planBatches(fresh, group.limit);
      batchTotal += batches.length;
      return [...group.again, ...batches].map(batch => againTask(group, batch));
    });
    await runPool(second, TRANSLATE_CONCURRENCY, signal);
    if (signal.aborted) throw stopped();

    progress("assemble");
    const body = groups[0];
    const fields = groups[1];
    const labels = groups[2];
    const field = (text: string | undefined, flat: boolean): string | undefined => {
      if (text === undefined || !text.trim()) return text;
      const translated = fields.results.get(text);
      return translated === undefined ? text : flat ? flatten(translated) : translated;
    };

    let localRefs = 0;
    let fallbackNodes = 0;
    // Diagrams that could not be redrawn at all (no source) keep their original labels too.
    let diagramsKept = prepared.nodes.reduce(
      (sum, node) => sum + (node.root ? (node.input.diagramsUnsourced ?? 0) : 0),
      0
    );
    const diagramsLeft = new Set(
      prepared.nodes.filter(node => node.root && node.input.diagramsUnsourced).map(node => node.input.id)
    );
    const leftovers: ShareLeftover[] = [];
    const left = (kind: ShareLeftover["kind"], name: string): void => void leftovers.push({ kind, name });
    const nodes: Record<string, ShareNodeTranslation> = {};
    // What a viewer will show for each note once it has rebuilt it; this, not the work above, is what the gates scan.
    const rebuilt: Record<string, string> = {};
    const { dom } = options;
    const serializeSvg = (svg: Element): string => {
      const holder = dom.createDiv();
      holder.appendChild(svg.cloneNode(true));
      return dom.serialize(holder);
    };
    // The sanitizer must leave the rebuilt text exactly as it is (compared without attribute order); otherwise the
    // note keeps its original text. Diagrams are still empty slots here: the sanitizer would strip their labels.
    const untouchedBySanitizer = (root: Element): boolean => {
      const reference = dom.parse(dom.serialize(root));
      const copy = dom.parse(dom.serialize(root));
      dom.sanitize(copy);
      dropSanitizerLinkAttributes(copy);
      return canonicalChildren(copy) === canonicalChildren(reference);
    };
    let since = Date.now();
    for (const node of prepared.nodes) {
      // Hundreds of diagrams drawn in one go would keep the window from answering.
      if (options.nextTurn && Date.now() - since > TURN_MS) {
        await options.nextTurn();
        if (signal.aborted) throw stopped();
        since = Date.now();
      }
      const { input } = node;
      const entry: ShareNodeTranslation = {
        title: field(input.title, true) ?? input.title,
        summary: field(input.summary, false) ?? input.summary
      };
      const reason = field(input.reason, false);
      if (reason !== undefined) entry.reason = reason;
      if (node.root && node.extraction && input.detailHtml) {
        const segments = node.extraction.units.map(unit => {
          const translated = body.results.get(unit.text);
          return translated !== undefined && translated !== unit.text && placeholdersMatch(unit.text, translated)
            ? translated
            : null;
        });
        const compact: CompactDetailEntry = {};
        if (segments.some(text => text !== null)) {
          compact.detailSegments = segments;
          compact.detailCheck = detailCheckOf(node.extraction);
        }
        const diagrams: ShareDiagramTranslation[] = [];
        for (const [index, original] of node.svgs.entries()) {
          if (signal.aborted) throw stopped();
          let stored: ShareDiagramTranslation = null;
          const plan = node.plans[index];
          let replaced = false;
          if (plan?.ok && options.renderMermaid) {
            const texts = plan.labels.map(text => labels.results.get(text));
            // With the names too; should that not draw the same boxes and lines, only what is written as a label.
            for (const labelsOnly of [false, true]) {
              const { source: translated, applied, names, stayed } = plan.rebuild(texts, labelsOnly);
              if (replaced || applied === 0 || (!labelsOnly && names === 0)) continue;
              try {
                const drawn = await options.renderMermaid(translated);
                if (drawn && sameShapes(original, drawn) && scrubMermaidSvg(drawn)) {
                  normalizeSvgId(drawn, original.getAttribute("id"));
                  stored = diagramEntryFor(original, drawn, serializeSvg);
                  replaced = true;
                  if (stayed) diagramsLeft.add(input.id);
                }
              } catch {
                stored = null;
              }
            }
          }
          const kept = !replaced && !!plan && (plan.ok || plan.reason !== "no-labels" || showsWords(original));
          if (kept) diagramsKept++;
          if (kept || (plan?.ok && plan.labels.some(text => labels.refused.has(text)))) diagramsLeft.add(input.id);
          diagrams.push(stored);
        }
        if (diagrams.some(item => item !== null)) compact.detailDiagrams = diagrams;
        // The note as a viewer rebuilds it, with the same function; a sanitizer change sends the text back to the original.
        const parse = (html: string): Element => dom.parse(html);
        let root = dom.parse(input.detailHtml);
        const first = reconstructTranslatedDetail(root, compact, {
          parse,
          createSlot: () => dom.createDiv(),
          afterText: untouchedBySanitizer
        });
        if (first.fallback && compact.detailSegments) {
          fallbackNodes++;
          delete compact.detailSegments;
          delete compact.detailCheck;
          root = dom.parse(input.detailHtml);
          reconstructTranslatedDetail(root, compact, { parse, createSlot: () => dom.createDiv() });
        }
        // The privacy decision on links, taken on the tree that is displayed (D-2026-10-110, D-2026-10-122).
        localRefs += countLocalReferences(root);
        rebuilt[input.id] = dom.serialize(root);
        Object.assign(entry, compact);
        if (leftoverLetters(visibleWords(root), language)) left("body", input.title);
        const words = topLevelSvgs(root).map(svg => drawnWords(svg));
        if (diagramsLeft.has(input.id) || words.some(text => leftoverLetters(text, language)))
          left("diagram", input.title);
      }
      if ([entry.title, entry.summary, entry.reason].some(text => text && leftoverLetters(text, language)))
        left("card", input.title);
      nodes[input.id] = entry;
    }
    const top: ShareMapTranslation = { title: field(source.title, true) ?? source.title };
    const texts = new Map<string, string>();
    const named = new Set<string>();
    for (const { kind, text } of source.texts ?? []) {
      const translated = field(text, kind !== "text" && kind !== "bracket") ?? text;
      // The same words in two frames are one line; in a frame and a text block they are two.
      const key = `${kind}|${text}`;
      if (!named.has(key) && leftoverLetters(translated, language)) left(kind, text);
      named.add(key);
      texts.set(text, translated);
    }
    const changed = [...texts].filter(([text, translated]) => translated !== text);
    if (changed.length) top.texts = Object.fromEntries(changed);

    // The words in diagrams count too: a drawing with one of its five labels translated is not a finished one.
    const totalSegments = groups.reduce((sum, group) => sum + group.texts.length, 0);
    const failedSegments = groups.reduce((sum, group) => sum + group.failed.size, 0);
    const nothingTranslated =
      body.texts.length + fields.texts.length > 0 &&
      body.failed.size + fields.failed.size === body.texts.length + fields.texts.length;
    const base = {
      language,
      model,
      totalSegments,
      failedSegments,
      diagramsKept,
      leftovers,
      fallbackNodes,
      calls: languageCalls,
      cacheHits: hits,
      ...(firstError ? { firstError } : {})
    };
    const leakCategories: LeakCategory[] = leakCategoriesInTranslation(
      language,
      { top, nodes },
      options.forbidden,
      rebuilt
    );
    if (localRefs > 0 && !leakCategories.includes("wikilink")) leakCategories.push("wikilink");
    if (leakCategories.length) return { ...base, status: "blocked", leakCategories };
    const status: ShareLanguageStatus = nothingTranslated
      ? "failed"
      : isIncomplete(failedSegments, totalSegments) || fallbackNodes > 0
        ? "incomplete"
        : "complete";
    return { ...base, status, leakCategories: [], top, nodes };
  }
}
