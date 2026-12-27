import { Notice } from "obsidian";
import { t } from "../../i18n";
import { modelChosenExplicitly, useClaudeSonnet } from "./model-choices";
import { checkBookAi, type BookAiCheck } from "../../core/book-ai-tools";
import type { AiSetupLook, AiSignIn } from "../../core/ai-sign-in";
import type { AiProviderId } from "../../ai/providers/provider";
import type VisualAgentMapPlugin from "../../main";
import { AiSetupModal } from "../../ui/ai-setup-modal";

const TOOLS: readonly AiProviderId[] = ["codex", "claude"];
const diagnosticOf = (
  plugin: VisualAgentMapPlugin,
  tool: AiProviderId
): ReturnType<VisualAgentMapPlugin["codexDiagnostic"]> =>
  tool === "codex" ? plugin.codexDiagnostic() : plugin.claudeDiagnostic();
const currentTool = (plugin: VisualAgentMapPlugin): AiProviderId =>
  plugin.aiRuntime.runtimeFor(plugin.currentModelChoice().model).capabilities.id;
const NOTHING_INSTALLED = { state: "missing", tools: TOOLS } as const;

/** The setup card that is open: a second send does not put another one on top. */
const openCards = new WeakMap<VisualAgentMapPlugin, AiSetupModal>();
function openSetupCard(
  plugin: VisualAgentMapPlugin,
  shown: Exclude<AiSetupLook, { state: "ready" }>,
  closed?: () => void
): void {
  if (openCards.get(plugin)?.contentEl?.isConnected) return;
  const card = new AiSetupModal(plugin.app, () => recheckAiTools(plugin), shown, closed);
  openCards.set(plugin, card);
  card.open();
}

const foundTools = (plugin: VisualAgentMapPlugin): BookAiCheck =>
  checkBookAi({
    codexInstalled: plugin.codexDiagnostic().installed,
    claudeInstalled: plugin.claudeDiagnostic().installed,
    modelChosen: modelChosenExplicitly(plugin.settings)
  });
/** Neither tool is found; asks and opens nothing. */
export const aiToolMissing = (plugin: VisualAgentMapPlugin): boolean => foundTools(plugin) === "none";

/**
 * The check every book entry makes before it asks anything. Used by the book entries and the chat send. Neither tool found: the setup card with both options opens and
 * true comes back (the caller stops, keeping what the user typed). Only Claude Code found and no model chosen by the owner:
 * the shared model becomes Claude Sonnet. The sign-in is checked later, before the first usage notice (see {@link aiSignedOut}).
 * `closed` runs when the setup card is gone (the chat puts the cursor back in its field).
 */
export function bookAiBlocked(plugin: VisualAgentMapPlugin, closed?: () => void): boolean {
  const check = foundTools(plugin);
  if (check === "none") {
    openSetupCard(plugin, NOTHING_INSTALLED, closed);
    return true;
  }
  if (check === "use-claude") void useClaudeSonnet(plugin);
  return false;
}

/** Looks for a tool that is installed and not signed out; `useClaude` when only Claude Code is and no model was chosen. */
async function lookForAiTool(plugin: VisualAgentMapPlugin): Promise<{ look: AiSetupLook; useClaude: boolean }> {
  const tools = await Promise.all(
    TOOLS.map(async provider => {
      const { executable, installed, inApp } = diagnosticOf(plugin, provider);
      const signIn: AiSignIn = installed ? await plugin.aiRuntime.signIn(provider, executable) : "unknown";
      const signedOut = signIn === "out";
      // The official sign-in page speaks of the `claude` command, which the Claude app alone does not give: install comes first then.
      if (signedOut && inApp && provider === "claude") return { provider, installed: false, signedOut: false };
      return { provider, installed, signedOut };
    })
  );
  const signedOut = tools.filter(tool => tool.signedOut);
  const usable = (provider: AiProviderId): boolean =>
    tools.some(tool => tool.provider === provider && tool.installed && !tool.signedOut);
  const modelChosen = modelChosenExplicitly(plugin.settings);
  const check = checkBookAi({ codexInstalled: usable("codex"), claudeInstalled: usable("claude"), modelChosen });
  const signIn = (list: typeof tools): AiSetupLook => ({
    state: "signed-out",
    tools: list.map(tool => tool.provider)
  });
  // A model the owner chose stays: its own tool is the one to sign in to, even when the other one could be used.
  const own = modelChosen ? signedOut.filter(tool => tool.provider === currentTool(plugin)) : [];
  if (own.length) return { look: signIn(own), useClaude: false };
  if (check !== "none") return { look: { state: "ready" }, useClaude: check === "use-claude" };
  return { look: signedOut.length ? signIn(signedOut) : NOTHING_INSTALLED, useClaude: false };
}

/**
 * The setup card's look, each time the user comes back to the window. "ready" when a tool can be used (the card closes; only
 * Claude Code and no model chosen makes Claude Sonnet the shared model). Nothing is sent after a found tool.
 */
export async function recheckAiTools(plugin: VisualAgentMapPlugin): Promise<AiSetupLook> {
  const { look, useClaude } = await lookForAiTool(plugin);
  if (look.state !== "ready") return look;
  // An app server that started before the sign-in still thinks nobody is signed in. Never while something runs: a reset stops it.
  if (plugin.aiCalls.idle) plugin.aiRuntime.reset();
  await Promise.all([plugin.refreshModelDiscovery("codex"), plugin.refreshModelDiscovery("claude")]);
  if (useClaude) await useClaudeSonnet(plugin);
  // "Found", not "connected": a tool too old to tell whether it is signed in is let through too.
  const claude = useClaude || !plugin.codexDiagnostic().installed || currentTool(plugin) === "claude";
  new Notice(t(claude ? "ui.ai_found_claude_code_send_to_start" : "ui.ai_found_codex_send_to_start"));
  return look;
}

/**
 * Before the first usage notice of a tool: true when that tool says nobody is signed in. The setup card then opens with the official
 * sign-in page (or, when the other tool can be used and no model was chosen, that one is taken and the user is told to send again).
 * `explained` is called then: the user already sees why nothing was sent and what to do.
 */
export async function aiSignedOut(
  plugin: VisualAgentMapPlugin,
  model: string,
  hooks?: { explained?: () => void; cardClosed?: () => void }
): Promise<boolean> {
  // Asked only on the first use of a tool: once its usage notice is accepted a send waits for nothing more.
  if (!plugin.usageNoticePending(model)) return false;
  const provider = plugin.aiRuntime.runtimeFor(model).capabilities.id;
  const { executable, installed } = diagnosticOf(plugin, provider);
  if (!installed || (await plugin.aiRuntime.signIn(provider, executable)) !== "out") return false;
  const look = await recheckAiTools(plugin);
  if (look.state !== "ready") openSetupCard(plugin, look, hooks?.cardClosed);
  hooks?.explained?.();
  return true;
}
