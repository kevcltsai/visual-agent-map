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
function answer() {
  const out = fill(schema), keys = Object.keys(schema?.properties ?? {});
  if (keys.includes("detail")) Object.assign(out, { summary: "先抓上限，再看細節。", detail: "### 結論\n\n先抓上限。\n\n### 依據\n\n- 和營收一起看。\n- 保守估計。\n" });
  if (keys.includes("reply")) out.reply = "好，已照你的意思處理。";
  const result = { type: "result", subtype: "success", is_error: false, result: schema ? JSON.stringify(out) : "好，已照你的意思處理。", ...(schema ? { structured_output: out } : {}), duration_ms: 1, usage: { input_tokens: 100, output_tokens: 20 } };
  process.stdout.write(`${JSON.stringify(streaming ? result : [result])}\n`, () => process.exit(0));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (args.includes("--version")) process.stdout.write("2.1.0 (Claude Code)\n");
  else {
    let input = "", answered = false;
    const once = () => { if (!answered) { answered = true; setTimeout(answer, 300); } };
    process.stdin.on("data", chunk => { input += chunk; if (args.includes("--input-format") && input.includes("\n")) once(); });
    process.stdin.on("end", once);
  }
}
