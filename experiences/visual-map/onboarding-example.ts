// The finished example the opening screen offers (no Obsidian import: tests and, later, onboarding/coverage.json can read it).
// TEST DATA: hand-made from the owner's coffee-sourness topic as a minimal stand-in, not a recording of a real AI run. It is
// shown as "test example" on screen. The real example (a recorded run) replaces `cards` and `turns`; the shape stays.
/** One card of the example tree: `note` is the text shown when the card is opened. */
export interface ExampleCard {
  id: string;
  parentId: string | null;
  title: string;
  summary: string;
  note: string;
}
/** One round of the example conversation: what the user said and what the AI answered (display text only). */
export interface ExampleTurn {
  user: string;
  assistant: string;
}
export interface OnboardingExample {
  id: string;
  /** Interface language the example is written in; no other language shows the entry line. */
  language: "zh-TW";
  /** True while the content is hand-made test data and not a recorded run. */
  testData: boolean;
  /** The first sentence of the example, as the user would type it; `slot` is the part to replace with their own topic. */
  firstSentence: string;
  slot: string;
  turns: ExampleTurn[];
  cards: ExampleCard[];
}

export const ONBOARDING_EXAMPLES: readonly OnboardingExample[] = [
  {
    id: "coffee-sourness",
    language: "zh-TW",
    testData: true,
    firstSentence: "我想搞懂手沖咖啡為什麼會酸，幫我把這個題目拆成一棵知識樹",
    slot: "手沖咖啡為什麼會酸",
    turns: [
      {
        user: "我想搞懂手沖咖啡為什麼會酸，幫我把這個題目拆成一棵知識樹",
        assistant:
          "我把「咖啡的酸」拆成三條線：酸從哪裡來、沖煮怎麼改變它、怎麼調整。每張卡都有一段說明，你可以先讀第一層。"
      },
      {
        user: "「萃取不足使酸突出」這張再往下展開",
        assistant: "我在這張卡下面補了兩張：研磨太粗與水溫太低，各說明它怎麼讓酸味留在杯子裡。"
      }
    ],
    cards: [
      {
        id: "root",
        parentId: null,
        title: "手沖咖啡的酸",
        summary: "酸有來源，也受沖煮影響；先分清是哪一種酸",
        note: "咖啡的酸有兩種來源：豆子本身的有機酸，和沖煮不當留下的尖酸。先分清是哪一種，再決定要不要調整。"
      },
      {
        id: "source",
        parentId: "root",
        title: "酸從哪裡來",
        summary: "豆子的有機酸、烘焙程度",
        note: "生豆含檸檬酸、蘋果酸等有機酸；烘得越淺，保留得越多，所以淺焙通常比深焙酸。"
      },
      {
        id: "good-acid",
        parentId: "source",
        title: "好的酸：明亮、帶果味",
        summary: "像柑橘、莓果，尾韻乾淨",
        note: "好的酸像水果的酸，入口明亮，喝完很快散掉，不會刺喉。"
      },
      {
        id: "brew",
        parentId: "root",
        title: "沖煮怎麼改變酸",
        summary: "萃取程度決定酸會不會突出",
        note: "同一包豆子，萃取太少，酸會突出；萃取到位，甜味與苦味會把酸平衡掉。"
      },
      {
        id: "under",
        parentId: "brew",
        title: "萃取不足使酸突出",
        summary: "酸先出來，甜與厚度還沒出來",
        note: "咖啡裡的酸最先溶出，甜與厚度較晚。沖到一半就停，杯子裡只剩酸，喝起來單薄又尖。"
      },
      {
        id: "coarse",
        parentId: "under",
        title: "研磨太粗",
        summary: "水流太快，接觸時間不夠",
        note: "粉粗，水很快流過，來不及把甜味帶出來。試著磨細一格。"
      },
      {
        id: "cold",
        parentId: "under",
        title: "水溫太低",
        summary: "溶出變慢，酸以外的味道沒出來",
        note: "水溫低，溶出速度慢。淺焙豆可以用 92 到 96 度的水。"
      },
      {
        id: "fix",
        parentId: "root",
        title: "怎麼調整",
        summary: "一次只改一件事，記下結果",
        note: "一次只改一個變數（研磨、水溫或時間），沖完記下味道，下一杯再改。"
      }
    ]
  }
];
/** The example for an interface language, or undefined: the opening screen then shows no entry line. */
export function exampleForLanguage(language: string): OnboardingExample | undefined {
  return ONBOARDING_EXAMPLES.find(example => example.language === language);
}
/** Cards under `parentId` (null = the roots), in the order written. */
export function exampleChildren(example: OnboardingExample, parentId: string | null): ExampleCard[] {
  return example.cards.filter(card => card.parentId === parentId);
}
