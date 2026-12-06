import { instructionLanguageOf, type ContentLanguage } from "../i18n";
import { cleanPlanField, type PlanCard, type ResearchPlan } from "./steps/research-plan/step";

/** A figure as its owner card reported it. */
export interface PlanReport {
  value: string;
  note: string;
}

const LABELS = {
  zh: {
    shared: "共用假設（每張卡照用，不得自行更改）：",
    assumed: "（假設）",
    common: "共同要求：",
    card: "這張卡：",
    question: "要回答的問題：",
    point: "要點：",
    ask: "額外要求：",
    own: "這張卡負責的數字（只有這張卡查或算）：",
    others:
      "別張卡負責的數字（不得在這張卡計算、估算或另查一個值；有已回報的值就照引並連到負責卡，沒有值就只連過去、不寫數字）：",
    owner: "負責卡",
    gapHead: "缺這一塊，",
    gapTail: "不得自行估算，請寫明缺哪一張"
  },
  en: {
    shared: "Shared assumptions (use as given, do not change):",
    assumed: " (assumption)",
    common: "Common requirements:",
    card: "This card:",
    question: "Question to answer:",
    point: "Point to cover:",
    ask: "Extra request:",
    own: "Own figures (only this card finds or computes them):",
    others:
      "Figures owned by other cards (do not compute, estimate or look up a value for them in this card; when a reported value is given, quote it as given and link the owner card; when none is given, only link the owner card and write no number):",
    owner: "owner",
    gapHead: "Missing. ",
    gapTail: "Do not estimate; state which card is missing"
  }
} as const;

type Edges = Map<string, string[]>;
const reaches = (edges: Edges, from: string, to: string): boolean => {
  const seen = new Set<string>();
  const pending = [from];
  while (pending.length) {
    const id = pending.pop() as string;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...(edges.get(id) ?? []));
  }
  return false;
};

/**
 * What each batch card waits for: its descendants in the batch (an integrating parent runs after everything below it)
 * plus its `needs`. A `needs` edge that would close a cycle is dropped, as is one on the card itself, on a card outside
 * the batch or on a card that is not researched alone. Descendant edges are always kept. Keys follow `batchIds` order.
 */
export function planPrerequisites(
  plan: ResearchPlan,
  tree: ReadonlyArray<{ id: string; parentId: string | null }>,
  batchIds: readonly string[],
  modes: ReadonlyMap<string, "research" | "integrate">
): Record<string, string[]> {
  const inBatch = new Set(batchIds);
  const children = new Map<string, string[]>();
  for (const node of tree)
    if (node.parentId !== null) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node.id]);
  const edges: Edges = new Map(batchIds.map(id => [id, [] as string[]]));
  for (const id of batchIds) {
    const seen = new Set<string>([id]);
    const pending = [...(children.get(id) ?? [])];
    while (pending.length) {
      const next = pending.shift() as string;
      if (seen.has(next)) continue;
      seen.add(next);
      if (inBatch.has(next)) (edges.get(id) as string[]).push(next);
      pending.push(...(children.get(next) ?? []));
    }
  }
  for (const id of batchIds) {
    const needs = plan.cards.find(card => card.id === id)?.needs ?? [];
    for (const need of needs) {
      const list = edges.get(id) as string[];
      if (need === id || !inBatch.has(need) || modes.get(need) !== "research" || list.includes(need)) continue;
      if (reaches(edges, need, id)) continue;
      list.push(need);
    }
  }
  return Object.fromEntries(edges);
}

/** A parent goes through integration when a direct child is in this batch or already researched; otherwise it is researched alone. */
export function planParentMode(
  childIds: readonly string[],
  batch: ReadonlySet<string>,
  researched: ReadonlySet<string>
): "research" | "integrate" {
  return childIds.some(id => batch.has(id) || researched.has(id)) ? "integrate" : "research";
}

const linkTitle = (title: string): string =>
  cleanPlanField(title, 120)
    .replace(/[|#^[\]\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export interface CardBriefInput {
  plan: ResearchPlan;
  cardId: string;
  titleOf: (id: string) => string;
  /** The cards this card waited for; only their reported figures are passed on. */
  prerequisites: readonly string[];
  /** Figure name to what its owner reported; a failed or silent owner has no entry. */
  reported: ReadonlyMap<string, PlanReport>;
  language: ContentLanguage;
}

/**
 * The division-of-labour text for one card. Every model-written value is cleaned and placed in a bullet with a fixed prefix,
 * so it cannot become a heading, quote, comment or block boundary. A figure owned by a prerequisite card is shown with its
 * reported value, or with the gap text when that owner failed or reported nothing. Empty when the card is not in the plan.
 */
export function buildCardBrief(input: CardBriefInput): string {
  const card: PlanCard | undefined = input.plan.cards.find(item => item.id === input.cardId);
  if (!card) return "";
  const label = LABELS[instructionLanguageOf(input.language)];
  const lines: string[] = [];
  const bullet = (text: string): void => void lines.push(`- ${text}`);
  const section = (title: string, bullets: string[]): void => {
    if (!bullets.length) return;
    if (lines.length) lines.push("");
    lines.push(title);
    bullets.forEach(bullet);
  };
  section(
    label.shared,
    input.plan.assumptions.map(
      item =>
        `${cleanPlanField(item.name)}: ${cleanPlanField(item.value)}${item.from === "editor" ? label.assumed : ""}`
    )
  );
  section(label.common, input.plan.common ? [cleanPlanField(input.plan.common)] : []);
  section(label.card, [
    `${label.question}${cleanPlanField(card.question)}`,
    ...card.points.map(point => `${label.point}${cleanPlanField(point)}`),
    ...(card.ask ? [`${label.ask}${cleanPlanField(card.ask)}`] : [])
  ]);
  section(
    label.own,
    input.plan.figures.filter(figure => figure.owner === card.id).map(figure => cleanPlanField(figure.name))
  );
  const waited = new Set(input.prerequisites);
  section(
    label.others,
    input.plan.figures
      .filter(figure => figure.owner !== card.id)
      .map(figure => {
        const head = `${cleanPlanField(figure.name)} — ${label.owner} [[${linkTitle(input.titleOf(figure.owner))}]]`;
        if (!waited.has(figure.owner)) return head;
        const report = input.reported.get(figure.name);
        const value = report ? cleanPlanField(report.value) : "";
        if (!value) return `${head}: ${label.gapHead}${label.gapTail}`;
        const note = report ? cleanPlanField(report.note) : "";
        return `${head}: ${value}${note ? ` (${note})` : ""}`;
      })
  );
  return lines.join("\n");
}
