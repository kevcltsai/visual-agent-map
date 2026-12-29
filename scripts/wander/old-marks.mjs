// What a random play found, set against the same play on main. The owner chose on 2026-12-24: a fault main has too no longer stops a merge,
// when the same steps were played on main, came out exactly the same, and the PR lists each one. A new fault still stops it.
const SAME = ["seed", "rounds", "limit", "cards", "view", "many"];

/** `here`, `main`: the contents of two found-<seed>.json. `lines`: for the PR text; `fresh`: what main did not show; `refusal`: why the two cannot be compared. */
export function oldMarks(here, main) {
  const nothing = refusal => ({ lines: [], fresh: [], refusal });
  for (const [name, report] of [["this", here], ["main's", main]]) {
    if (report.stopped) return nothing(`${name} play did not reach its end`);
    if (!report.commit) return nothing(`${name} play does not say which commit it ran on, or files were changed since that commit`);
  }
  const other = SAME.filter(key => here[key] === undefined || here[key] !== main[key]);
  if (other.length) return nothing(`not the same play: ${other.join(", ")}`);
  if (here.commit === main.commit) return nothing("both plays ran on the same commit");
  const there = new Set(main.found.map(fault => fault.key));
  const play = [`seed ${here.seed}`, `${here.cards} cards`, `${here.rounds} rounds`, `${here.limit} steps`, here.view, ...(here.many ? ["many"] : [])].join(", ");
  return {
    lines: here.found.filter(fault => there.has(fault.key)).map(fault => `old on main too: ${fault.key} (${play}, main ${main.commit}), kept by: ?`),
    fresh: here.found.filter(fault => !there.has(fault.key)).map(fault => fault.key),
    refusal: ""
  };
}

