import { withoutPlainTabs } from "./plain-language/strip";
import { withoutPlanRegions } from "./research-plan-region";

/**
 * What is left of the removed AI card (Living Node) feature: old notes keep their `ai-card` flag, `living-node-*` keys and
 * marked region. They are shown as ordinary cards and AI never writes them; their managed parts never reach a provider.
 * Nothing here creates or updates such a note.
 */
export const LEGACY_REGION_BEGIN = "<!-- vam-living-node:begin v1 -->";
export const LEGACY_REGION_END = "<!-- vam-living-node:end v1 -->";

/** True for a note an earlier version made an AI card: the flag, the markers or the ownership keys, whichever is present. */
export function isLegacyAiCard(content: string, fm: Record<string, unknown>): boolean {
  return (
    fm["ai-card"] === true ||
    fm["ai-card"] === "true" ||
    content.includes(LEGACY_REGION_BEGIN) ||
    content.includes(LEGACY_REGION_END) ||
    fm["living-node-region-hash"] !== undefined ||
    fm["living-node-ownership"] !== undefined
  );
}

/** The refusal text-level AI writers (selection panel, image translate) honour on the text they are about to replace. */
export function legacyAiCardText(content: string, parse: (yaml: string) => unknown): boolean {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  let fm: Record<string, unknown> = {};
  if (block !== undefined) {
    try {
      const parsed = parse(block);
      if (parsed && typeof parsed === "object") fm = parsed as Record<string, unknown>;
    } catch {
      /* no frontmatter that reads: the markers decide */
    }
  }
  return isLegacyAiCard(content, fm);
}

/**
 * A note with every managed part removed: the `living-node-*` frontmatter keys, any marked region or lone marker, the research
 * plan regions and the texts of its tabs. What may reach a provider. A note with none of these is returned unchanged.
 */
export function legacyNoteWithoutManaged(content: string): string {
  let out = withoutPlainTabs(withoutPlanRegions(content));
  const match = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/.exec(out);
  if (match && /(^|\n)["']?living-node-/.test(match[2])) {
    let inLiving = false;
    const kept = match[2].split(/\r?\n/).filter(line => {
      if (/^[^\s#-]|^-\S/.test(line) || /^["']/.test(line)) inLiving = /^["']?living-node-/.test(line);
      return !inLiving;
    });
    out = match[1] + kept.join("\n") + match[3] + out.slice(match[0].length);
  }
  for (;;) {
    const start = out.indexOf(LEGACY_REGION_BEGIN);
    const end = start < 0 ? -1 : out.indexOf(LEGACY_REGION_END, start);
    if (end < 0) break;
    out = out.slice(0, start) + out.slice(end + LEGACY_REGION_END.length);
  }
  const lone = out.indexOf(LEGACY_REGION_BEGIN);
  if (lone >= 0) out = out.slice(0, lone);
  const loneEnd = out.indexOf(LEGACY_REGION_END);
  if (loneEnd >= 0) out = out.slice(loneEnd + LEGACY_REGION_END.length);
  return out;
}

const HELD = "<!-- vam-legacy-region-held -->";

/**
 * Runs a rewrite of a note's text with a legacy AI card's marked region set aside, so its bytes come back exactly as
 * they were (a rewrite may move the place, never touch the region). A note without exactly one begin/end pair is passed
 * on as it is: there is no region to set aside.
 */
export function withLegacyRegionHeld(content: string, rewrite: (text: string) => string): string {
  const start = content.indexOf(LEGACY_REGION_BEGIN);
  const end = content.indexOf(LEGACY_REGION_END);
  const paired =
    start >= 0 &&
    end > start &&
    content.indexOf(LEGACY_REGION_BEGIN, start + 1) < 0 &&
    content.indexOf(LEGACY_REGION_END, end + 1) < 0 &&
    !content.includes(HELD);
  if (!paired) return rewrite(content);
  const stop = end + LEGACY_REGION_END.length;
  const region = content.slice(start, stop);
  const result = rewrite(content.slice(0, start) + HELD + content.slice(stop));
  return result.includes(HELD)
    ? result.replace(HELD, () => region)
    : `${result.replace(/(?<!\n)\n*$/, "\n")}\n${region}\n`;
}
