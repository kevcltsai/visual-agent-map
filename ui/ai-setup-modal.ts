import { Modal, Platform, Setting, type App } from "obsidian";
import { t, type TranslationKey } from "../i18n";
import type { AiSetupLook } from "../core/ai-sign-in";
import { CLAUDE_INSTALL_URL, CODEX_INSTALL_URL } from "./settings-tab";

export interface AiSetupHost {
  /** Looks for a usable tool again. "ready" closes the card. */
  look(): Promise<AiSetupLook>;
  openSettings(): void;
  /** The card is gone and the user is back where the card was opened from (not on the way to the settings). */
  closed?(): void;
}

const openTerminalKey = (): TranslationKey =>
  Platform.isMacOS
    ? "ui.ai_setup_open_terminal_mac"
    : Platform.isWin
      ? "ui.ai_setup_open_terminal_windows"
      : "ui.ai_setup_open_terminal";

/**
 * Connects an AI tool: one command to copy per tool, pasted in the terminal. The card looks again by itself each time the user
 * comes back to this window, and closes when a tool is usable. A tool that is installed but not signed in only gets its sign-in command.
 */
export class AiSetupModal extends Modal {
  private win: Window | null = null;
  private closed = false;
  private toSettings = false;
  private looking = false;
  private lookAgain = false;
  private statusEl: HTMLElement | null = null;

  constructor(
    app: App,
    private readonly host: AiSetupHost,
    private shown: Exclude<AiSetupLook, { state: "ready" }>
  ) {
    super(app);
  }
  onOpen(): void {
    this.render();
    this.win = this.contentEl.ownerDocument?.defaultView ?? null;
    this.win?.addEventListener("focus", this.onFocus);
  }
  onClose(): void {
    this.closed = true;
    this.win?.removeEventListener("focus", this.onFocus);
    this.contentEl.empty();
    // After Obsidian has put the focus back itself, so `closed` has the last word on where it goes.
    if (!this.toSettings) window.setTimeout(() => this.host.closed?.(), 0);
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
        const found = await this.host.look();
        if (this.closed) return;
        if (found.state === "ready") {
          this.close();
          return;
        }
        // The same card stays as it is (a shown command does not vanish); only its last line says that it looked.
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
  private async copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  private render(): void {
    const missing = this.shown.state === "missing";
    this.contentEl.empty();
    this.titleEl.setText(t(missing ? "ui.ai_setup_title" : "ui.ai_setup_sign_in_title"));
    this.contentEl.createEl("p", {
      text: t(missing ? "ui.ai_setup_intro" : "ui.ai_setup_sign_in_intro"),
      cls: "vam-modal-intro"
    });
    for (const { provider, command } of this.shown.options) {
      const name = t(provider === "codex" ? "ui.ai_setup_codex" : "ui.ai_setup_claude");
      const label = t(missing ? "ui.ai_setup_copy_install" : "ui.ai_setup_copy_sign_in");
      const row = new Setting(this.contentEl).setName(name);
      row.addButton(button => {
        button.setButtonText(label).onClick(() => {
          // Shown once copied, so the user sees what they are about to paste; when copying fails it can be selected here.
          row.descEl.empty();
          row.descEl.createEl("code", { text: command, cls: "vam-setup-command" });
          void this.copy(command).then(copied => {
            // Braces matter: Obsidian's button has a `then` of its own, so a promise given the button never settles and freezes the app.
            const text = copied ? t("ui.ai_setup_copied") : label;
            button.setButtonText(text);
            button.buttonEl.setAttr("aria-label", `${name} ${text}`);
          });
        });
        button.buttonEl.setAttr("aria-label", `${name} ${label}`);
      });
    }
    const steps = this.contentEl.createEl("ol", { cls: "vam-setup-steps" });
    steps.createEl("li", { text: t(openTerminalKey()) });
    steps.createEl("li", { text: t(missing ? "ui.ai_setup_paste_install" : "ui.ai_setup_paste_sign_in") });
    this.statusEl = this.contentEl.createEl("p", { text: t("ui.ai_setup_looks_again"), attr: { role: "status" } });
    if (missing) {
      // Only needed when the command did not work, so it stays folded.
      const trouble = this.contentEl.createEl("details", { cls: "vam-setup-note" });
      trouble.createEl("summary", { text: t("ui.ai_setup_trouble") });
      const links = trouble.createEl("p", { cls: "vam-setup-links" });
      for (const [key, href] of [
        ["ui.official_codex_cli_installation_guide", CODEX_INSTALL_URL],
        ["ui.official_claude_code_installation_guide", CLAUDE_INSTALL_URL]
      ] as const)
        links.createEl("a", { text: t(key), href, attr: { target: "_blank", rel: "noopener noreferrer" } });
      const where = links.createEl("a", { text: t("ui.ai_setup_set_location"), href: "#" });
      where.addEventListener("click", event => {
        event.preventDefault();
        this.toSettings = true;
        this.close();
        this.host.openSettings();
      });
    }
    new Setting(this.contentEl).addButton(button =>
      button.setButtonText(t("ui.do_this_later")).onClick(() => this.close())
    );
  }
}
