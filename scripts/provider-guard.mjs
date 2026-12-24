import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertRecordFolder, DEFAULT_TOKEN_LIMIT } from "./provider-record.mjs";

// Stub-mode fail-closed guard (harness side only). A provider call that no stub caught runs one of these shims instead of the
// real claude / codex: it appends "<provider>\t<args>\t<cwd>" to calls.log, prints which provider and arguments were called, and
// exits 97. The Codex runtime and the Claude runtime both show a failing child's stderr as the error, so the call fails loudly.
export const guardExitCode = 97;

// `--live=<model>` or `--live=claude:<model>`: the one provider and model a harness vault may really call; `--live=opus,haiku` names each model of a
// run whose settings use more than one. Only claude can be let through; codex never.
export function parseLive(value) {
  const [provider, model] = value.includes(":") ? value.split(/:(.*)/s) : ["claude", value];
  if (provider !== "claude") throw new Error(`--live=${value}: only claude can be let through (provider "${provider}" stays blocked).`);
  if (!/^[A-Za-z0-9._-]+(,[A-Za-z0-9._-]+)*$/.test(model ?? "")) throw new Error(`--live=${value}: give a model such as sonnet, or several as opus,haiku (letters, digits, . _ - only).`);
  return { provider, model: model.toLowerCase() };
}

// `--record=<folder>` and `--token-limit=<n>` on top of --live: every call that is let through goes through scripts/provider-record.mjs.
export function withRecording(live, folder, limit) {
  if (folder === undefined && limit === undefined) return live;
  if (!live) throw new Error("--record needs --live=<model>: only a call that is let through can be recorded.");
  if (folder === undefined) throw new Error("--token-limit needs --record=<folder>: the brake counts the recorded calls.");
  if (limit !== undefined && !/^[1-9]\d*$/.test(limit)) throw new Error(`--token-limit=${limit}: give a whole number above 0.`);
  return { ...live, record: { folder: assertRecordFolder(folder), limit: Number(limit ?? DEFAULT_TOKEN_LIMIT) } };
}

// A run with real AI starts only with a decision sheet that says what the result will decide: the possible causes and what each would show, what failed
// last time and why. The rules are in one place, scripts/sheet.py beside the sheet's folder in vam-ai-team (its other door is scripts/live-gate.cjs there).
// `--rehearsal` needs no sheet, because the real claude cannot be reached then.
export function withSheet(live, sheet, rehearsal, check = runSheetCheck) {
  if (!live) { if (sheet !== undefined || rehearsal) throw new Error("--sheet and --rehearsal need --live=<model>."); return live; }
  if (rehearsal) { if (sheet !== undefined) throw new Error("Give --sheet or --rehearsal, not both."); return { ...live, rehearsal: true }; }
  if (!sheet) throw new Error("--live needs --sheet=<vam-ai-team>/decisions/<name>.md (make one there: python3 scripts/sheet.py new <name> --quote \"...\" --flags 花用量), or --rehearsal when a stand-in answers.");
  const lacks = check(resolve(sheet));
  if (lacks) throw new Error(`--live refused, the decision sheet is not ready for a run with real AI:\n${lacks}`);
  return live;
}

function runSheetCheck(sheet) {
  const run = spawnSync("python3", [join(dirname(sheet), "../scripts/sheet.py"), "check", sheet, "--at", "spend"], { encoding: "utf8" });
  return run.status === 0 ? "" : (run.stdout || run.stderr || String(run.error ?? "the check did not run")).trim();
}

const guardFolder = join(".ob" + "sidian", "vam-provider-guard");

function findRealClaude(env = process.env) {
  const home = homedir();
  const dirs = [...(env.PATH || "").split(delimiter), join(home, ".local/bin"), join(home, ".npm-global/bin"), join(home, ".volta/bin"), "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean);
  for (const dir of dirs) { const file = join(dir, "claude"); try { accessSync(file, constants.X_OK); if (!dir.endsWith(guardFolder)) return file; } catch { /* next */ } }
  throw new Error("--live: no real claude executable found on PATH or in the usual install folders.");
}

// In a rehearsal only a `claude` in a folder named standin may answer; without one the path leads nowhere until a test puts its own stand-in there.
function rehearsalClaude(env) {
  try { const file = findRealClaude(env); if (basename(dirname(file)) === "standin") return file; } catch { /* no claude at all */ }
  return "/usr/bin/false";
}

const quote = value => `'${value.replaceAll("'", "'\\''")}'`;

// Which product path a call came from, read off the arguments the runtime passes (ai/runtime/codex-app-server.ts, claude-code-cli.ts).
const pathHint = {
  codex: `case " $* " in
  *web_search*) path="local Codex runtime (AiRuntimeService.codex(dir, true): web search disabled)" ;;
  *) path="Codex app-server runtime (AiRuntimeService.codex(dir, false): listModels or runTask)" ;;
esac`,
  claude: `path="Claude Code CLI runtime (AiRuntimeService.claude(dir): runTask or prewarm)"`
};

export function installProviderGuard(configDir, { live = null, env = process.env } = {}) {
  const real = live ? (live.rehearsal ? rehearsalClaude(env) : findRealClaude(env)) : null;
  const directory = join(configDir, "vam-provider-guard");
  mkdirSync(directory, { recursive: true });
  const log = join(directory, "calls.log");
  const paths = {};
  // Scripted replay (scripts/provider-replay.mjs): active only while a scenario has written replay.json next to the shims.
  const replay = join(directory, "replay.mjs");
  copyFileSync(fileURLToPath(new URL("./provider-replay.mjs", import.meta.url)), replay);
  const recorder = join(directory, "record.mjs");
  if (live?.record) copyFileSync(fileURLToPath(new URL("./provider-record.mjs", import.meta.url)), recorder);
  const passOn = live?.record ? [process.execPath, recorder, live.record.folder, String(live.record.limit), real].map(quote).join(" ") : real && quote(real);
  for (const provider of ["claude", "codex"]) {
    const shim = join(directory, provider);
    // A test Obsidian has a HOME of its own, so it cannot take the owner's CLI socket; the Claude CLI finds its login only in the real one.
    const allow = provider === "claude" && live ? `model=""; prev=""
for a in "$@"; do [ "$prev" = "--model" ] && model="$a"; prev="$a"; done
lower=$(printf '%s' "$model" | tr 'A-Z' 'a-z')
case "$lower" in ${live.model.split(",").map(name => `*${name}*`).join("|")}) printf 'claude\\t%s\\t%s\\n' "$*" "$PWD" >> ${quote(join(directory, "live.log"))}; export HOME=${quote(homedir())}; exec ${passOn} "$@" ;; esac
` : "";
    writeFileSync(shim, `#!/bin/sh
[ -f ${quote(join(directory, "replay.json"))} ] && exec ${quote(process.execPath)} ${quote(replay)} ${provider} "$@"
${allow}${pathHint[provider]}
printf '%s\\t%s\\t%s\\n' ${quote(provider)} "$*" "$PWD" >> ${quote(log)}
echo "VAM stub mode (fail closed): provider=${provider} was called without a stub${live && provider === "claude" ? ` (only claude model ${live.model} is let through by --live)` : ""}; blocked, nothing was spawned. path: $path. args: $*. cwd: $PWD" >&2
exit ${guardExitCode}
`);
    chmodSync(shim, 0o755);
    paths[`${provider}Path`] = shim;
  }
  return { ...paths, log };
}

// Puts the guard into an existing harness vault (a session vault updated in place): shims rewritten, data.json paths pointed at them.
// A vault with no data.json (onboarding before its first run) is left alone: a data.json would count as "saved settings" and skip the first-install flow.
export function applyProviderGuard(vault, live = null, env = process.env) {
  const config = join(vault, ".ob" + "sidian");
  const file = join(config, "plugins/visual-agent-map/data.json");
  if (!existsSync(file)) return null;
  const guard = installProviderGuard(config, { live, env });
  const saved = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...saved, codexPath: guard.codexPath, claudePath: guard.claudePath }, null, 2));
  return guard;
}

// Scenario step {"providerScript": {...}}: the claude / codex entries the shims replay (see scripts/provider-replay.mjs). `null` removes the script
// and its used-entry state, so every call is blocked again. Only a vault that already has the guard shims can take a script.
export function writeReplayScript(vault, script) {
  const directory = join(vault, ".ob" + "sidian", "vam-provider-guard");
  if (!existsSync(join(directory, "replay.mjs"))) throw new Error(`providerScript: ${vault} has no provider guard shims (onboarding vault, or one made before replay existed); recreate it with the harness.`);
  rmSync(join(directory, "replay-used.json"), { force: true });
  if (script === null) { rmSync(join(directory, "replay.json"), { force: true }); return; }
  if (!script || typeof script !== "object" || Array.isArray(script)) throw new Error("providerScript must be an object like {claude:[...], codex:[...]} or null.");
  for (const key of Object.keys(script)) if (!["claude", "codex", "codexModels"].includes(key)) throw new Error(`providerScript has unknown key "${key}".`);
  for (const key of ["claude", "codex", "codexModels"]) if (key in script && !Array.isArray(script[key])) throw new Error(`providerScript.${key} must be an array.`);
  for (const entry of [...(script.claude ?? []), ...(script.codex ?? [])]) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("providerScript entries must be objects.");
    if (entry.match !== undefined) new RegExp(entry.match, "s");
  }
  writeFileSync(join(directory, "replay.json"), JSON.stringify(script, null, 2));
}
