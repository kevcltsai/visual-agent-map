import { t } from "../../i18n";
import type VisualAgentMapPlugin from "../../main";
import type { MapChatHost } from "./map-chat-types";

/** From this many notes on, a vault counts as someone's collection rather than a new one. */
const OWN_NOTES = 200;
/** The first install said its piece about a separate vault; in memory only, so it is said in one session at most. */
const advised = new WeakSet<VisualAgentMapPlugin>();

/** Whether the first install went into a vault that already holds many notes. Only counts files; reads and writes none. */
export function firstInstallAdvicePort(plugin: VisualAgentMapPlugin): NonNullable<MapChatHost["firstInstallAdvice"]> {
  return {
    notes: () => {
      if (!plugin.firstInstallMapPath || advised.has(plugin)) return 0;
      const own = `${plugin.settings.workspaceFolder}/`;
      const count = plugin.app.vault.getMarkdownFiles().filter(file => !file.path.startsWith(own)).length;
      return count >= OWN_NOTES ? count : 0;
    },
    dismiss: () => void advised.add(plugin)
  };
}

/** The opening screen's advice to keep VAM in a vault of its own. Said once: it leaves with its button, with the first map or message, and with the view. */
export class FirstInstallAdvice {
  private el: HTMLElement | null = null;
  /** It is on the page now. */
  private shown = false;
  constructor(private readonly port: MapChatHost["firstInstallAdvice"]) {}

  build(parent: HTMLElement): void {
    this.el = parent.createDiv({ cls: "vam-map-chat-vault-advice" });
    this.el.hidden = true;
  }
  render(isHero: boolean): void {
    if (!this.el || !this.port) return;
    if (this.shown && !isHero) this.port.dismiss();
    const notes = isHero ? this.port.notes() : 0;
    if (this.shown === notes > 0) return;
    this.shown = notes > 0;
    this.el.empty();
    this.el.hidden = !notes;
    if (!notes) return;
    this.el.createSpan({ text: t("ui.first_install_other_vault_0", notes.toLocaleString("en-US")) });
    const done = this.el.createEl("button", { text: t("ui.first_install_other_vault_ok"), attr: { type: "button" } });
    done.addEventListener("click", () => {
      this.port?.dismiss();
      this.render(isHero);
    });
  }
  dispose(): void {
    if (this.shown) this.port?.dismiss();
  }
}
