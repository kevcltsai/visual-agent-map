/** Icon parts as "tag|attribute=value|…": a flat string list, so the minified bundle never contains a doubled bracket. */
export const ICONS: Record<string, string[]> = {
  minus: ["path|d=M5 12h14"],
  list: [
    "path|d=M8 6h13",
    "path|d=M8 12h13",
    "path|d=M8 18h13",
    "path|d=M3 6h.01",
    "path|d=M3 12h.01",
    "path|d=M3 18h.01"
  ],
  chevron: ["path|d=m9 18 6-6-6-6"],
  before: ["path|d=m15 18-6-6 6-6"],
  after: ["path|d=m9 18 6-6-6-6"],
  up: ["path|d=m18 15-6-6-6 6"],
  pin: ["path|d=M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z", "circle|cx=12|cy=10|r=3"],
  plus: ["path|d=M5 12h14", "path|d=M12 5v14"],
  max: [
    "path|d=M8 3H5a2 2 0 0 0-2 2v3",
    "path|d=M21 8V5a2 2 0 0 0-2-2h-3",
    "path|d=M3 16v3a2 2 0 0 0 2 2h3",
    "path|d=M16 21h3a2 2 0 0 0 2-2v-3"
  ]
};
