import { estimateTokens } from "../../../ai/context-builder";
import type { ReasoningLevel } from "../../../ai/types";
import { instructionLanguageOf, type ContentLanguage } from "../../../i18n";
import type { ResearchPlan } from "../research-plan/step";
import { cleanPlanField } from "../research-plan/step";
import languageEn from "../research-plan/language.en.md";
import languageZh from "../research-plan/language.zh.md";
import { inLanguage, inLanguageNaming, SOURCE_SAFETY } from "../_shared/fragments";
import { renderTemplate, type StepDefinition } from "../../step-runner";
import promptEn from "./prompt.en.md";
import promptZh from "./prompt.zh.md";

export const RESEARCH_FIGURES_TOKEN_BUDGET = 32_000;
const LOOKUP_LINE_LIMIT = 600;

/** One call settles the figures of one group of research cards; no web. */
export interface ResearchFiguresRequest {
  /** Trusted: the map file for token-usage accounting only; never serialized into a prompt. */
  usageMapPath?: string;
  plan: ResearchPlan;
  /** The cards of the group, upstream first. */
  ids: readonly string[];
  titleOf: (id: string) => string;
  /** What the notes outside this research that hold a figure of the plan already say (untrusted text). */
  written: ReadonlyArray<{ title: string; summary: string }>;
  /** What the look-up found for each card (untrusted text). */
  lookups: ReadonlyMap<string, string>;
  language: ContentLanguage;
  contentLanguage?: ContentLanguage;
  model: string;
  reasoning: ReasoningLevel;
}

/** One settled figure; `card` is a real card id of the group. */
export interface SettledFigure {
  card: string;
  name: string;
  value: string;
  note: string;
  working: string;
}

export class ResearchFiguresError extends Error {
  constructor(
    readonly code: "invalid" | "none" | "over_budget" | "stopped",
    message: string
  ) {
    super(message);
    this.name = "ResearchFiguresError";
  }
}

const text = { type: "string" };
export const RESEARCH_FIGURES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    figures: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { card: text, name: text, value: text, note: text, working: text },
        required: ["card", "name", "value", "note", "working"]
      }
    }
  },
  required: ["figures"]
};

const codeOf = (index: number): string => `n${index + 1}`;
/** The figure names the plan gives to one card. */
export const assignedFigures = (plan: ResearchPlan, id: string): string[] =>
  plan.figures.filter(figure => figure.owner === id).map(figure => figure.name);

const lookupLines = (value: string): string[] =>
  value
    .split(/\r?\n/)
    .map(line => cleanPlanField(line, LOOKUP_LINE_LIMIT))
    .filter(Boolean);

const sharedLines = (request: ResearchFiguresRequest): string => {
  const zh = instructionLanguageOf(request.language) === "zh";
  const lines = [
    ...request.plan.assumptions.map(item =>
      item.from === "editor"
        ? zh
          ? `${cleanPlanField(item.name)}：以${cleanPlanField(item.value)}計算（假設）`
          : `${cleanPlanField(item.name)}: based on ${cleanPlanField(item.value)} (assumption)`
        : `${cleanPlanField(item.name)}: ${cleanPlanField(item.value)}`
    ),
    ...(request.plan.common ? [cleanPlanField(request.plan.common)] : []),
    ...(request.plan.userCommon ?? []).map(line => cleanPlanField(line)).filter(Boolean)
  ];
  return lines.length ? lines.map(line => `- ${line}`).join("\n") : "-";
};

const writtenLines = (request: ResearchFiguresRequest): string => {
  const colon = instructionLanguageOf(request.language) === "zh" ? "：" : ": ";
  return (
    request.written
      .map(note => ({ title: cleanPlanField(note.title, 120), summary: cleanPlanField(note.summary) }))
      .filter(note => note.summary)
      .map(note => `- ${note.title}${colon}${note.summary}`)
      .join("\n") || "-"
  );
};

export const researchFiguresStep: StepDefinition<ResearchFiguresRequest, SettledFigure[]> = {
  id: "research-figures",
  version: 1,
  render: request => {
    const zh = instructionLanguageOf(request.language) === "zh";
    return renderTemplate(zh ? promptZh : promptEn, {
      languageInstruction: inLanguageNaming(
        { zh: languageZh, en: languageEn },
        request.contentLanguage ?? request.language,
        { language: "region" },
        "en"
      ),
      sourceSafety: inLanguage(SOURCE_SAFETY, request.language),
      shared: sharedLines(request),
      written: writtenLines(request),
      cards: JSON.stringify(
        request.ids.map((id, index) => {
          const card = request.plan.cards.find(item => item.id === id);
          return {
            card: codeOf(index),
            title: cleanPlanField(request.titleOf(id), 120),
            question: cleanPlanField(card?.question ?? ""),
            points: (card?.points ?? []).map(point => cleanPlanField(point)),
            figures: assignedFigures(request.plan, id).map(name => cleanPlanField(name, 80)),
            facts: lookupLines(request.lookups.get(id) ?? "")
          };
        })
      )
    });
  },
  schema: RESEARCH_FIGURES_SCHEMA,
  policy: (prompt, request) => {
    if (estimateTokens(prompt + JSON.stringify(RESEARCH_FIGURES_SCHEMA)) > RESEARCH_FIGURES_TOKEN_BUDGET)
      throw new ResearchFiguresError("over_budget", "The group is too large to settle in one call.");
    if (!request.ids.some(id => assignedFigures(request.plan, id).length))
      throw new ResearchFiguresError("none", "The plan gives this group no figure to settle.");
  },
  parse: (raw, request) => {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ResearchFiguresError("invalid", "The figures reply is not JSON.");
    }
    const list = (value as { figures?: unknown } | null)?.figures;
    if (!Array.isArray(list)) throw new ResearchFiguresError("invalid", "The figures reply has no figures list.");
    const idOf = new Map(request.ids.map((id, index) => [codeOf(index), id]));
    const seen = new Set<string>();
    const figures: SettledFigure[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const str = (key: string): string => (typeof row[key] === "string" ? row[key] : "");
      const card = idOf.get(str("card").trim());
      const name = str("name").trim();
      const value = cleanPlanField(str("value"));
      if (!card || !value || !assignedFigures(request.plan, card).some(own => own === name)) continue;
      if (seen.has(`${card}\n${name}`)) continue;
      seen.add(`${card}\n${name}`);
      figures.push({
        card,
        name,
        value,
        note: cleanPlanField(str("note"), 200),
        working: cleanPlanField(str("working"), 200)
      });
    }
    if (!figures.length)
      throw new ResearchFiguresError("none", "The figures reply settled none of the planned figures.");
    return figures;
  }
};
