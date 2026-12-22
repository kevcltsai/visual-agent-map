import { Modal, Setting, type App } from "obsidian";
import { getUiLanguage, t, type TranslationKey } from "../i18n";
import type { AiProviderId } from "../ai/providers/provider";
import type { AiSetupLook } from "../core/ai-sign-in";
import { aiOfficialPage } from "../core/ai-official-pages";

type NotReady = Exclude<AiSetupLook, { state: "ready" }>;
/** Button text per state and tool. */
const BUTTONS: Record<NotReady["state"], Record<AiProviderId, TranslationKey>> = {
  missing: { codex: "ui.ai_setup_install_codex", claude: "ui.ai_setup_install_claude" },
  "signed-out": { codex: "ui.ai_setup_sign_in_codex", claude: "ui.ai_setup_sign_in_claude" }
};

/**
 * No AI tool can be used: one sentence and a button per tool that opens its maker's own page (to install it, or to sign in when it
 * is installed), and that maps work without AI. VAM gives no steps of its own. The card looks again by itself each time the user comes back to this window and
 * closes when a tool is usable.
 */
export class AiSetupModal extends Modal {
  /** Not `win`: Obsidian's Modal keeps its own under that name and clears it before onClose. */
  private watched: Window | null = null;
  private closed = false;
  private looking = false;
  private lookAgain = false;
  private statusEl: HTMLElement | null = null;

  constructor(
    app: App,
    /** Looks for a usable tool again. "ready" closes the card. */
    private readonly look: () => Promise<AiSetupLook>,
    private shown: NotReady,
    /** The card is gone: the user is back where it was opened from. */
    private readonly afterClose?: () => void
  ) {
    super(app);
  }
  onOpen(): void {
    this.render();
    this.watched = this.contentEl.ownerDocument?.defaultView ?? null;
    this.watched?.addEventListener("focus", this.onFocus);
  }
  onClose(): void {
    this.closed = true;
    this.watched?.removeEventListener("focus", this.onFocus);
    this.contentEl.empty();
    // After Obsidian has put the focus back itself, so `afterClose` has the last word on where it goes.
    window.setTimeout(() => this.afterClose?.(), 0);
  }
  private readonly onFocus = (): void => {
    void this.check();
  };
  /** One look at a time; coming back during a look asks for one more after it. */
  private async check(): Promise<void> {
    if (this.looking) {
      this.lookAgain = true;
      return;
    }
    this.looking = true;
    try {
      do {
        this.lookAgain = false;
        const found = await this.look();
        if (this.closed) return;
        if (found.state === "ready") {
          this.close();
          return;
        }
        // The same card stays as it is; only its last line says that it looked.
        if (JSON.stringify(found) !== JSON.stringify(this.shown)) {
          this.shown = found;
          this.render();
        } else
          this.statusEl?.setText(
            t(found.state === "missing" ? "ui.ai_setup_not_found_yet" : "ui.ai_setup_not_signed_in_yet")
          );
      } while (this.lookAgain);
    } finally {
      this.looking = false;
    }
  }
  private render(): void {
    const { state, tools } = this.shown;
    const missing = state === "missing";
    this.contentEl.empty();
    this.titleEl.setText(t(missing ? "ui.ai_setup_title" : "ui.ai_setup_sign_in_title"));
    this.contentEl.createEl("p", {
      text: t(missing ? "ui.ai_setup_intro" : "ui.ai_setup_sign_in_intro"),
      cls: "vam-modal-intro"
    });
    const row = new Setting(this.contentEl);
    for (const tool of tools)
      row.addButton(button => {
        button
          .setButtonText(t(BUTTONS[state][tool]))
          .setCta()
          .onClick(() => {
            const page = aiOfficialPage(tool, missing ? "install" : "sign-in", getUiLanguage());
            window.open(page, "_blank", "noopener,noreferrer");
          });
      });
    this.contentEl.createEl("p", { text: t("ui.ai_setup_optional"), cls: "vam-setup-status" });
    this.statusEl = this.contentEl.createEl("p", { cls: "vam-setup-status", attr: { role: "status" } });
  }
}
