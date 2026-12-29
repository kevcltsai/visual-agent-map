import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import scanned from "eslint-plugin-obsidianmd-scan";
import depend from "eslint-plugin-depend";
import tseslint from "typescript-eslint";

// Obsidian's own scan runs an older eslint-plugin-obsidianmd than the newest one, and the newest one reports less: 0.6.0 let
// through 12 lines that the 0.40.0 scan flagged; 0.4.2 (eslint-plugin-obsidianmd-scan in package.json) reports exactly those
// 12. Both run. When a scan reports what neither finds, look for the version that does and change it there.
const scannedRules = Object.fromEntries(
  scanned.configs.recommended
    .filter((config) => config.files?.flat().some((glob) => /[.{,]ts\b/.test(glob)))
    .flatMap((config) => Object.entries(config.rules ?? {}))
    // no-unsupported-api: both versions keep their table in the same file under node_modules/.cache, each in its own format.
    .filter(([name]) => name.startsWith("obsidianmd/") && name !== "obsidianmd/no-unsupported-api")
    .map(([name, value]) => [name.replace("obsidianmd/", "obsidianmd-scan/"), value])
);
if (!scannedRules["obsidianmd-scan/prefer-create-el"]) throw new Error("eslint-plugin-obsidianmd-scan: its recommended rules were not found.");

export default defineConfig([
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.*", "esbuild.config.*"]
        }
      }
    }
  },
  {
    files: ["**/*.ts"],
    plugins: { "obsidianmd-scan": scanned },
    rules: scannedRules
  },
  {
    files: ["**/*.ts"],
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      depend,
      obsidianmd
    },
    rules: {
      "@typescript-eslint/no-base-to-string": "error",
      "@typescript-eslint/no-deprecated": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
      "@typescript-eslint/no-unsafe-assignment": "error",
      "@typescript-eslint/no-unsafe-call": "error",
      "@typescript-eslint/no-unsafe-argument": "error",
      "@typescript-eslint/no-unsafe-member-access": "error",
      "@typescript-eslint/no-unsafe-return": "error",
      "depend/ban-dependencies": "error",
      // Obsidian's scanner runs a newer no-unnecessary-type-assertion that also flags `expr?.() as T | null | undefined`
      // when the receiver (`?.focus()`) already accepts the original type; typescript-eslint 8.70 does not. Use a
      // generic call (`querySelector?.<HTMLElement>(...)`) instead of asserting an optional chain to a union.
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression[typeAnnotation.type='TSUnionType'] > ChainExpression > CallExpression",
          message: "Do not assert an optional call to a union (the Obsidian scanner flags it as an unnecessary assertion). Use a generic call such as querySelector?.<HTMLElement>(...)."
        },
        {
          // The 0.29.0 scan flagged `iterator.next().value as T | undefined` (view.ts firstCardId) as unnecessary.
          selector: "TSAsExpression > MemberExpression[property.name='value'] > CallExpression[callee.property.name='next']",
          message: "Do not assert an iterator's next().value (the Obsidian scanner flags it as an unnecessary assertion). Use a for...of loop or check .done instead."
        },
        {
          // The 0.41.0 preview scan flagged `(event as InputEvent).isComposing`: to the scanner an input event is one already.
          selector: "TSAsExpression[typeAnnotation.typeName.name='InputEvent']",
          message: "Do not assert an event to InputEvent (the Obsidian scanner flags it as an unnecessary assertion). Test \"isComposing\" in event instead."
        }
      ],
      "obsidianmd/detach-leaves": "error",
      "obsidianmd/no-static-styles-assignment": "error",
      "obsidianmd/no-unsupported-api": "error",
      "obsidianmd/settings-tab/no-manual-html-headings": "error"
    },
  },
  {
    // Node-side tooling (*.mjs) is linted without type information: type-aware
    // linting would need every script in the default project, which exceeds
    // projectService's default file-count limit.
    files: ["**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked]
  },
  {
    files: ["package.json"],
    plugins: { depend },
    rules: { "depend/ban-dependencies": "error" },
  },
  {
    // These two tools create/verify our disposable Vault with its default config
    // directory. They do not address a user's existing Vault configuration.
    files: ["scripts/create-onboarding-test-vault.mjs", "scripts/test-harness.mjs"],
    rules: { "obsidianmd/hardcoded-config-path": "off" }
  },
  {
    // Node-side CDP client for the disposable test Vault; it talks to a local
    // debugging port, not through Obsidian's requestUrl.
    files: ["scripts/obsidian-cdp.mjs"],
    rules: { "no-restricted-globals": "off" }
  },
  {
    // The share viewer and ebook are standalone HTML pages opened in a browser, outside Obsidian: there is one window and
    // no activeDocument or Node.instanceOf (Obsidian adds those), so the popout-window rules do not apply.
    files: ["experiences/sharing/viewer/**/*.ts", "experiences/sharing/ebook/**/*.ts"],
    rules: { "obsidianmd/prefer-active-doc": "off", "obsidianmd/prefer-instanceof": "off", "obsidianmd-scan/prefer-active-doc": "off", "obsidianmd-scan/prefer-instanceof": "off" }
  },
  {
    ignores: [
      "main.js",
      "visual-agent-map/main.js",
      "tests/**",
      ".claude/worktrees/**"
    ]
  }
]);
