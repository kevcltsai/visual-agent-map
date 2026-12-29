#!/usr/bin/env node
// Answers like the Claude CLI, without AI: whatever form the product asks for comes back filled in, after a short wait. The random
// player puts it in place of `claude` in its own test vault, so AI buttons do something and no quota is used.
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2), at = args.indexOf("--json-schema"), schema = at >= 0 ? JSON.parse(args[at + 1]) : null, streaming = args.includes("stream-json");
/** The smallest value the schema allows. */
export function fill(part) {
  if (!part) return null;
  if (part.enum) return part.enum[0];
  if (part.anyOf) return fill(part.anyOf[0]);
  if (part.type === "object") return Object.fromEntries((part.required ?? []).map(key => [key, fill(part.properties?.[key])]));
  if (part.type === "array") return Array.from({ length: part.minItems ?? 0 }, () => fill(part.items));
  if (part.type === "boolean") return false;
  return part.type === "number" || part.type === "integer" ? part.minimum ?? 0 : "";
}
/** What the random player says in the AI chat, and what comes back: cards at once, a plan that waits for 「套用」, a proposal nobody asked to do, or a card the AI doubts, with its research button. */
export const SAYS = ["幫我加一張卡", "重新分類整張圖", "還少了什麼？", "哪些卡有關係？", "加一張你沒把握的"];
export function chatActions(input) {
  let text = input;
  try { const { content } = JSON.parse(input.split("\n")[0]).message; text = typeof content === "string" ? content : content.map(part => part.text ?? "").join("\n"); } catch { /* Sent as plain text. */ }
  const lines = text.trimEnd().split("\n"), said = SAYS.findIndex(words => lines.at(-1) === JSON.stringify(words)), outline = JSON.parse(lines.find(line => line.startsWith('{"mapTitle"')) ?? "{}").outline ?? [];
  if (said < 0 || outline.length < 4) return {};
  const [topic, first, second, third] = outline.map(({ id }) => id), add = (parentId, title, ref) => ({ kind: "add_child", imagesOff: false, parentId, ref, title, summary: `${title}：先看重點。` });
  const relation = (fromId, toId) => ({ kind: "add_relation", imagesOff: false, fromId, toId, relationKind: "related", description: "" });
  const actions = [
    () => [add(first, "加上的卡", "a")],
    // Over 15 actions a plan waits.
    () => Array.from({ length: 18 }, (_, i) => add([first, second, topic, "new:a0"][i % 4], `分類 ${i + 1}`, `a${i}`)),
    () => [add(first, "還少的卡", "a")],
    () => [relation(first, second), relation(first, third)],
    () => [add(first, "沒把握的卡", "a")]
  ][said]();
  return { actions, changeRequested: said < 2 || said === 4, ...(said === 4 ? { unsure: { title: "沒把握的卡", reason: "年份可能記錯" } } : {}) };
}
/** Six points, then one, then none, card by card, as many as real cards need (the last line of that prompt is the list of cards). */
export function pointsFor(input) {
  let text = input;
  try { const { content } = JSON.parse(input.split("\n")[0]).message; text = typeof content === "string" ? content : content.map(part => part.text ?? "").join("\n"); } catch { /* Sent as plain text. */ }
  const sent = JSON.parse(text.trimEnd().split("\n").findLast(line => line.startsWith("[{")) ?? "[]");
  const said = sent.map(({ id, title }, i) => ({ id, points: [`先抓${title}的上限`, "多看幾間再決定", "留三個月的現金", "合約先給懂的人讀過", "旺季前完成試營運", "每週對一次帳"].slice(0, [6, 1, 0][i % 3]) }));
  // Of a text every point is a concept here, and has a name.
  const named = sent.some(card => "text" in card);
  return said.map(({ id, points }) => ({ id, points: points.map((says, i) => ({ name: named ? `概念${"一二三四五六"[i]}` : "", says })) }));
}
function answer(input) {
  const out = fill(schema), keys = Object.keys(schema?.properties ?? {});
  if (schema?.properties?.cards?.items?.properties?.points) out.cards = pointsFor(input);
  if (keys.includes("detail")) Object.assign(out, { summary: "先抓上限，再看細節。", detail: "### 結論\n\n先抓上限。\n\n### 依據\n\n- 和營收一起看。\n- 保守估計。\n" });
  if (keys.includes("reply")) Object.assign(out, { reply: "好，已照你的意思處理。" }, keys.includes("actions") ? chatActions(input) : {});
  const result = { type: "result", subtype: "success", is_error: false, result: schema ? JSON.stringify(out) : "好，已照你的意思處理。", ...(schema ? { structured_output: out } : {}), duration_ms: 1, usage: { input_tokens: 100, output_tokens: 20 } };
  process.stdout.write(`${JSON.stringify(streaming ? result : [result])}\n`, () => process.exit(0));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (args.includes("--version")) process.stdout.write("2.1.0 (Claude Code)\n");
  else {
    let input = "", answered = false;
    const once = () => { if (!answered) { answered = true; setTimeout(answer, 300, input); } };
    process.stdin.on("data", chunk => { input += chunk; if (args.includes("--input-format") && input.includes("\n")) once(); });
    process.stdin.on("end", once);
  }
}
