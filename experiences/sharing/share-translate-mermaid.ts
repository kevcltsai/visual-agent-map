/**
 * Diagram translation helpers (D-2026-10-116). A shared diagram is an SVG without its source, so the exporter keeps
 * the Mermaid source the renderer showed, this module cuts the labels out of it, and the translated source is drawn
 * again. Only label text changes; everything the translated source could do beyond drawing (links, clicks, scripts)
 * is refused. Pure text, no DOM, no obsidian import.
 *
 * `mermaidLabelSpans` cuts what is written as a label: quoted strings, texts in shapes and on arrows, titles.
 * share-translate-mermaid-cuts.ts adds the names that are their own label and the words of the kinds with a syntax of
 * their own. A diagram with nothing to translate is skipped and keeps its original drawing.
 */
import { mermaidCuts, type MermaidCut } from "./share-translate-mermaid-cuts";

/** Lines that start with `%%` are comments or directives (`%%{init: …}%%`); a trailing `%%` comment is cut too. */
export function stripMermaidComments(source: string): string {
  const lines: string[] = [];
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    if (raw.trim().startsWith("%%")) continue;
    let inQuote = false;
    let cut = raw.length;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '"') inQuote = !inQuote;
      else if (!inQuote && raw[i] === "%" && raw[i + 1] === "%") {
        cut = i;
        break;
      }
    }
    lines.push(raw.slice(0, cut).trimEnd());
  }
  return lines.join("\n").trim();
}

const UNSAFE_LINE = /^(?<!^\s+?)\s*(?:click|call|link|links|callback)\b/im;
const UNSAFE_TEXT =
  /\bhref\b|javascript:|data:text\/html|<\s*script|<\s*iframe|\bon(?:click|mouse[a-z]*|load|error|focus|key[a-z]*)\s*=/i;
/** True when a diagram source could run or open something: click/call/link statements, href, script-ish text. */
export function isUnsafeMermaid(source: string): boolean {
  return UNSAFE_LINE.test(source) || UNSAFE_TEXT.test(source);
}

export interface MermaidSpan {
  start: number;
  end: number;
  /** The label sits between double quotes in the source. */
  quoted: boolean;
}

const FLOW_OPEN = String.raw`\(\(\(|\(\(|\(\[|\[\[|\[\(|\[\/|\[\\|\[|\(|\{\{|\{|(?<=\w)>`;
const FLOW_BRACKET = new RegExp(`(?:${FLOW_OPEN})([^"\\]\\)\\}\\n|]+)`, "g");
const FLOW_SKIP_LINE = /^\s*(?:style|classDef|class|linkStyle|direction|accTitle|accDescr)\b/;
const diagramType = (source: string): string => /^\s*([A-Za-z][A-Za-z-]*)/.exec(source)?.[1].toLowerCase() ?? "";
/** The settings some diagrams start with, between two `---` lines; the diagram's title can stand there. */
const FRONT_MATTER = /^---[ \t]*\n[\s\S]*?\n---[ \t]*\n\s*/;

function overlaps(a: MermaidSpan, spans: readonly MermaidSpan[]): boolean {
  return spans.some(b => a.start < b.end && b.start < a.end);
}

function lineSpans(source: string): { text: string; offset: number }[] {
  const lines: { text: string; offset: number }[] = [];
  let offset = 0;
  for (const text of source.split("\n")) {
    lines.push({ text, offset });
    offset += text.length + 1;
  }
  return lines;
}

/** Spans of text after a keyword or separator, trimmed: `title X`, `participant A as X`, `Note over A: X`. */
function tailSpan(line: string, from: number, offset: number): MermaidSpan | null {
  const rest = line.slice(from);
  const lead = rest.length - rest.trimStart().length;
  const text = rest.trim();
  if (!text) return null;
  return { start: offset + from + lead, end: offset + from + lead + text.length, quoted: false };
}

const oddQuotes = (line: string): boolean => (line.match(/"/g)?.length ?? 0) % 2 === 1;

/** The label spans of a cleaned (comment-free) diagram source, in text order, never overlapping. */
export function mermaidLabelSpans(source: string): MermaidSpan[] {
  const head = FRONT_MATTER.exec(source)?.[0].length ?? 0;
  if (head)
    return mermaidLabelSpans(source.slice(head)).map(({ start, end, quoted }) => ({
      start: start + head,
      end: end + head,
      quoted
    }));
  const type = diagramType(source);
  const spans: MermaidSpan[] = [];
  const add = (span: MermaidSpan | null): void => {
    if (span && span.end > span.start && !overlaps(span, spans)) spans.push(span);
  };
  const lines = lineSpans(source);
  // Quoted strings first: they win over any bracket that happens to sit inside them. One can run over several lines.
  const runsOver = (source.match(/"/g)?.length ?? 0) % 2 === 0 && lines.some(({ text }) => oddQuotes(text));
  if (runsOver)
    for (const match of source.matchAll(/"([^"]+)"/g)) {
      let at = (match.index ?? 0) + 1;
      for (const piece of match[1].split("\n")) {
        const inner = /^[\s`]*(?![\s`])(.*[^\s`]|)[\s`]*$/.exec(piece)?.[1] ?? "";
        const start = at + piece.indexOf(inner);
        add({ start, end: start + inner.length, quoted: true });
        at += piece.length + 1;
      }
    }
  for (const { text, offset } of lines) {
    if (runsOver || FLOW_SKIP_LINE.test(text)) continue;
    for (const match of text.matchAll(/"([^"\n]+)"/g))
      add({
        start: offset + (match.index ?? 0) + 1,
        end: offset + (match.index ?? 0) + 1 + match[1].length,
        quoted: true
      });
  }
  const flow = type === "flowchart" || type === "graph";
  for (const { text, offset } of lines) {
    const trimmed = text.trim();
    if (!trimmed || FLOW_SKIP_LINE.test(text)) continue;
    if (flow) {
      for (const match of text.matchAll(/\|([^|"\n]+)\|/g))
        add({
          start: offset + (match.index ?? 0) + 1,
          end: offset + (match.index ?? 0) + 1 + match[1].length,
          quoted: false
        });
      for (const match of text.matchAll(
        /(?:--|==|-\.)\s+((?:(?!\s)[^\n>|"=-]|[^\S\n](?!\s))(?:|[^\n|"]*?[^\s|"])|[^\S\n](?=\n*\s(?!\s)))\s+(?:-->|==>|\.->|---|===|-\.-)/g
      )) {
        const at = (match.index ?? 0) + match[0].indexOf(match[1]);
        add({ start: offset + at, end: offset + at + match[1].length, quoted: false });
      }
    }
    if (flow || type === "mindmap" || type === "statediagram" || type === "statediagram-v2") {
      for (const match of text.matchAll(FLOW_BRACKET)) {
        const open = match[0].length - match[1].length;
        const inner = match[1].replace(/[\\/]\s*$/, "");
        add({
          start: offset + (match.index ?? 0) + open,
          end: offset + (match.index ?? 0) + open + inner.length,
          quoted: false
        });
      }
    }
    if (
      type === "mindmap" &&
      !trimmed.startsWith("::") &&
      !spans.some(span => span.start >= offset && span.end <= offset + text.length)
    ) {
      if (trimmed !== "mindmap") add(tailSpan(text, 0, offset));
    }
    if (type === "sequencediagram") {
      const aliased = /^\s*(?:participant|actor)\s+\S+\s+as\s+/i.exec(text);
      if (aliased) add(tailSpan(text, aliased[0].length, offset));
      const note = /^\s*note\s+(?:over|left of|right of)\s+(?:(?!\s)[^:\n]+|(?<=\s[^\S\n])):/i.exec(text);
      if (note) add(tailSpan(text, note[0].length, offset));
      const message = /^(?=[^:]*:)\s*[^\s:]+\s*(?:-->>|->>|--x|-x|--\)|-\)|-->|->)[+-]?\s*[^\s:]+\s*:/.exec(text);
      if (message) add(tailSpan(text, message[0].length, offset));
      const block = /^\s*(?:loop|alt|else|opt|par|and|critical|option|break|rect)\b/i.exec(text);
      if (block && !/^\s*rect\b/i.test(text)) add(tailSpan(text, block[0].length, offset));
    }
    const titled = /^\s*(?:pie\s+(?:showData\s+)?)?(?:title|accTitle)\s/i.exec(text);
    if (type !== "flowchart" && type !== "graph" && titled) add(tailSpan(text, titled[0].length, offset));
    if (["gantt", "journey", "timeline"].includes(type)) {
      const section = /^\s*(?:section|title)\s+/i.exec(text);
      if (section) add(tailSpan(text, section[0].length, offset));
      else if (trimmed !== type && !/^\s*(?:dateFormat|axisFormat|excludes|tickInterval|todayMarker)\b/i.test(text)) {
        const colon = text.indexOf(":");
        if (type === "timeline") {
          // `2002 : LinkedIn` — the period stays, each event after a colon is a label.
          let from = colon;
          while (from >= 0) {
            const next = text.indexOf(":", from + 1);
            add(tailSpan(text.slice(0, next < 0 ? text.length : next), from + 1, offset));
            from = next;
          }
        } else if (colon > 0) add(tailSpan(text.slice(0, colon), 0, offset));
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

const BR_TAG = /<br\s*\/?>/gi;
/** A translated label may not carry anything that could change the diagram's structure or script it. */
export function isSafeMermaidLabel(translated: string, quoted: boolean): boolean {
  const text = translated.replace(BR_TAG, " ");
  if (!text.trim() || /[\r\n]/.test(text)) return false;
  if (text.includes("%%") || UNSAFE_TEXT.test(text)) return false;
  // Mermaid entity codes (`#quot;`, `#35;`) and HTML entities (`&amp;`) are decoded into characters the checks above refuse.
  if (/#\w+;/.test(text) || /&/.test(text)) return false;
  return quoted ? !/["<>`]/.test(text) : !/[[\]{}()|"`;<>#%]/.test(text);
}

const WIDE: Readonly<Record<string, string>> = { "%": "％", "&": "＆", "(": "（", ")": "）", ";": "；", "#": "＃" };
/**
 * A translation as a diagram can carry it: signs Mermaid reads as its own ("Save 15%", "Food & drink") become their wide
 * forms, which mean the same to a reader and nothing to Mermaid. What is safe already, or holds an entity, stays as it is;
 * `isSafeMermaidLabel` still decides.
 */
export function drawableMermaidLabel(translated: string, quoted: boolean): string {
  if (isSafeMermaidLabel(translated, quoted) || /[&#]#?\w+;/.test(translated)) return translated;
  return translated.replace(quoted ? /&/g : /[%&();#]/g, sign => WIDE[sign]);
}

export interface MermaidRebuilt {
  source: string;
  applied: number;
  names: number;
  /** A usable translation was left out, because the source would have read it as a statement. */
  stayed?: true;
}
export interface MermaidTranslationPlan {
  /** The comment-free source the labels were cut from. */
  cleaned: string;
  /** Labels to translate, in source order. */
  labels: string[];
  /** Whether label i sits between double quotes, where more signs are allowed. */
  quoted: boolean[];
  /**
   * The source with `translated[i]` in place of label i; a missing or unsafe translation leaves that label as it was.
   * `labelsOnly` changes only what is written as a label in the source: for a diagram the names would not draw in.
   */
  rebuild(translated: ReadonlyArray<string | undefined>, labelsOnly?: boolean): MermaidRebuilt;
}
export type MermaidPrepared = { ok: false; reason: "unsafe" | "no-labels" } | ({ ok: true } & MermaidTranslationPlan);

type Cut = MermaidCut & { extra: boolean };
const keep = (text: string): string => text;

/** The title in a diagram's front matter; it is written back in quotes, which YAML reads as plain text. */
function frontMatterTitle(source: string): MermaidCut[] {
  const head = FRONT_MATTER.exec(source)?.[0] ?? "";
  const match = /^title:[ \t]*(["']?)(.+?)(?:(?<![ \t])|(?=["']|$))\1[ \t]*$/m.exec(head);
  if (!match) return [];
  const end = match.index + match[0].trimEnd().length;
  const start = match.index + match[0].indexOf(match[2], 6) - match[1].length;
  return [{ start, end, text: match[2], quoted: true, write: text => JSON.stringify(text) }];
}

/** Kinds that find a slice, a bar, a node or a commit by its word: two that translate alike would become one. */
const KEYED = /^(?:pie|sankey|gitgraph|treemap)/;
function isKey(source: string, type: string, { start, quoted }: MermaidCut): boolean {
  if (!quoted) return false;
  const line = source.slice(source.lastIndexOf("\n", start - 1) + 1, start);
  return KEYED.test(type) || (type.startsWith("xychart") && /^\s*x-axis\b.*\[/.test(line));
}

function cutsOf(source: string): Cut[] {
  const spans = mermaidLabelSpans(source).filter(span => /\p{L}/u.test(source.slice(span.start, span.end)));
  const cuts: Cut[] = spans.map(span => {
    const text = source.slice(span.start, span.end);
    // Markdown in a label stands between backticks, which a translation may not hold.
    const ticks = span.quoted && /^`[^`]+`$/.test(text) ? 1 : 0;
    const [start, end] = [span.start + ticks, span.end - ticks];
    return { start, end, text: source.slice(start, end), quoted: span.quoted, write: keep, extra: false };
  });
  const head = FRONT_MATTER.exec(source)?.[0].length ?? 0;
  const body = source.slice(head);
  for (const cut of cuts) if (isKey(source, diagramType(body), cut)) cut.name = true;
  const more = mermaidCuts(diagramType(body), body).map(cut => ({
    ...cut,
    start: cut.start + head,
    end: cut.end + head
  }));
  for (const cut of [...frontMatterTitle(source), ...more])
    if (!cuts.some(other => cut.start < other.end && other.start < cut.end)) cuts.push({ ...cut, extra: true });
  return cuts.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Strips `%%` lines, refuses sources that click, call or link, and cuts out the labels that contain letters.
 * The returned `rebuild` re-checks the finished source: if anything unsafe appeared it returns the cleaned original.
 */
export function prepareMermaidTranslation(source: string): MermaidPrepared {
  const cleaned = stripMermaidComments(source);
  if (!cleaned || isUnsafeMermaid(cleaned)) return { ok: false, reason: "unsafe" };
  const all = cutsOf(cleaned);
  // A cut without a label only keeps names in their order; it goes in with the others.
  const cuts = all.filter(cut => cut.text);
  if (!cuts.length) return { ok: false, reason: "no-labels" };
  return {
    ok: true,
    cleaned,
    labels: cuts.map(cut => cut.text),
    quoted: cuts.map(cut => cut.quoted),
    rebuild: (translated, labelsOnly = false) => {
      const texts = new Map(cuts.map((cut, index) => [cut, translated[index]?.trim()]));
      const usable = (cut: Cut): boolean => {
        const text = texts.get(cut);
        return text !== undefined && isSafeMermaidLabel(text, cut.quoted) && !(cut.extra && labelsOnly);
      };
      const write = (chosen: (cut: Cut) => boolean): MermaidRebuilt => {
        // A name that stays is taken as well.
        const taken = new Map(cuts.filter(cut => cut.name && !chosen(cut)).map(cut => [cut.text, cut.text]));
        let out = cleaned;
        let applied = 0;
        let names = 0;
        for (const cut of [...all].reverse()) {
          if (cut.extra && labelsOnly) continue;
          let text = texts.get(cut);
          if (cut.text) {
            if (text === undefined || !chosen(cut)) continue;
            if (cut.name) {
              // Two names that translate alike would become one box.
              const base = text;
              for (let n = 2; (taken.get(text) ?? cut.text) !== cut.text; n++) text = `${base} ${n}`;
              taken.set(text, cut.text);
            }
            applied++;
            if (cut.extra) names++;
          }
          out = out.slice(0, cut.start) + cut.write(text ?? "") + out.slice(cut.end);
        }
        return { source: out, applied, names };
      };
      const whole = write(usable);
      if (!isUnsafeMermaid(whole.source)) return whole;
      // One word at the start of a line can read as a statement ("Call the client"): that one stays, not all of them.
      const part = write(cut => usable(cut) && !isUnsafeMermaid(write(other => other === cut).source));
      return isUnsafeMermaid(part.source) ? { source: cleaned, applied: 0, names: 0 } : { ...part, stayed: true };
    }
  };
}
