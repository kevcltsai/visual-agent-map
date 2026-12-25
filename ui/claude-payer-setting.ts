import { requestUrl, SecretComponent, type ButtonComponent, type SettingDefinition } from "obsidian";
import { checkApiKey, storedApiKey, type ApiKeyCheck, type ClaudePayer } from "../core/claude-payer";
import { t, type TranslationKey } from "../i18n";
import type VisualAgentMapPlugin from "../main";
import { reportSettingsSave } from "./settings-save";

const RESULT: Record<ApiKeyCheck, TranslationKey> = {
  ok: "ui.claude_key_ok",
  invalid: "ui.claude_key_invalid",
  unchecked: "ui.claude_key_unchecked"
};

/** True when an API key is to pay and this computer has none: Claude cannot be used until one is chosen. */
export const claudeKeyMissing = (plugin: VisualAgentMapPlugin): boolean =>
  plugin.settings.claudePayer === "apiKey" && !storedApiKey(plugin.settings, plugin.app.secretStorage);

/** Counts from the next Claude call; what is running goes on with what it started with. */
async function save(plugin: VisualAgentMapPlugin): Promise<void> {
  plugin.aiRuntime.forgetClaude();
  await reportSettingsSave(plugin, plugin.saveSettings());
}

// Set by a switch to an API key: the row that then appears checks it. Not kept in the rows: a redraw makes new ones.
let checkWhenShown = false;

/** The two rows of the Claude Code group on who pays: the account or an API key and, for an API key, which one. `redraw` shows or hides the second. */
export function claudePayerRows(plugin: VisualAgentMapPlugin, redraw: () => void): SettingDefinition[] {
  return [
    {
      name: t("ui.claude_payer_name"),
      desc: t("ui.claude_payer_desc"),
      render: setting => {
        setting
          .setName(t("ui.claude_payer_name"))
          .setDesc(t("ui.claude_payer_desc"))
          .addDropdown(dropdown => {
            dropdown
              .addOption("account", t("ui.claude_payer_account"))
              .addOption("apiKey", t("ui.claude_payer_api_key"))
              .setValue(plugin.settings.claudePayer)
              .onChange(value => {
                plugin.settings.claudePayer = value as ClaudePayer;
                checkWhenShown = value === "apiKey";
                void save(plugin);
                redraw();
              });
            dropdown.selectEl.setAttr("aria-label", t("ui.claude_payer_name"));
          });
      }
    },
    {
      name: t("ui.claude_payer_api_key"),
      visible: () => plugin.settings.claudePayer === "apiKey",
      render: setting => {
        setting.setName(t("ui.claude_payer_api_key"));
        const result = setting.descEl.createDiv();
        result.setAttr("role", "status");
        let again: ButtonComponent | null = null;
        let latest = 0;
        const check = async (): Promise<void> => {
          const mine = ++latest;
          const key = storedApiKey(plugin.settings, plugin.app.secretStorage);
          result.setText(key ? "" : t("ui.claude_key_missing"));
          again?.buttonEl.toggle(!!key);
          if (!key) return;
          const found = await checkApiKey(key, requestUrl);
          // Another key was chosen meanwhile: this answer is not about it.
          if (mine === latest) result.setText(t(RESULT[found]));
        };
        setting
          .addComponent(el =>
            new SecretComponent(plugin.app, el).setValue(plugin.settings.claudeApiKeySecret).onChange(value => {
              // Obsidian's control says null when the key is taken off.
              plugin.settings.claudeApiKeySecret = value || "";
              void save(plugin);
              void check();
            })
          )
          .addButton(button => {
            again = button.setButtonText(t("ui.check_again")).onClick(() => void check());
          });
        if (checkWhenShown || claudeKeyMissing(plugin)) void check();
        checkWhenShown = false;
      }
    }
  ];
}
