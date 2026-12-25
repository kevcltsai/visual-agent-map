import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { platform, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, win32 } from "node:path";
import { CodexAppServerRuntime, type ReadLocalFile } from "../ai/runtime/codex-app-server";
import { ClaudeCodeCliRuntime, type ClaudeProcess, type ClaudeSpawn } from "../ai/runtime/claude-code-cli";
import { ClaudeWarmPool, type WarmClock } from "../ai/runtime/claude-warm-pool";
import type { LogLevel } from "../log-manager";
import { providerForModel, providerModelId } from "../ai/providers/provider";
import {
  CLAUDE_CAPABILITIES,
  CODEX_CAPABILITIES,
  type AiRuntime,
  type AiRuntimeId,
  type AiRuntimeReadinessResult
} from "./ai-runtime";
import type { ModelDiscoveryState } from "./model-discovery";
import { desktopAppCandidates } from "./desktop-app-tools";
import { apiKeyEnvironment } from "./claude-payer";
import { readSignIn, SIGN_IN_STATUS_ARGS, type AiSignIn } from "./ai-sign-in";

export type ProcessEnvironment = Record<string, string | undefined>;

function currentProcessEnvironment(): ProcessEnvironment {
  return (window as Window & { process?: { env?: ProcessEnvironment } }).process?.env ?? {};
}

export function executableCandidates(
  configured: string,
  home: string,
  pathValue: string,
  nvmVersions: string[] = []
): string[] {
  if (configured.includes("/") || configured.includes("\\")) return [configured];
  const dirs = [
    home ? join(home, ".local/bin") : "",
    home ? join(home, ".npm-global/bin") : "",
    home ? join(home, ".volta/bin") : "",
    home ? join(home, ".fnm/current/bin") : "",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...nvmVersions.map(version => join(home, ".nvm/versions/node", version, "bin")),
    ...pathValue.split(delimiter)
  ].filter(Boolean);
  return [...new Set(dirs)].map(directory => join(directory, configured));
}

/**
 * Where a tool may be on Windows: the folders the official installers use (Obsidian's own PATH is from before an install that
 * happened while it was open), then the PATH. Only the .exe is started without a shell, so a bare name looks for that.
 */
export function windowsExecutableCandidates(configured: string, environment: ProcessEnvironment): string[] {
  if (/[/\\]/.test(configured)) return [configured];
  const file = win32.extname(configured) ? configured : `${configured}.exe`;
  const { LOCALAPPDATA: local, APPDATA: roaming, USERPROFILE: profile } = environment;
  // npm only puts a .cmd on the PATH; the program itself is inside its package.
  const npm = roaming ? win32.join(roaming, "npm\\node_modules") : "";
  const codexNpm = (cpu: string, triple: string): string =>
    win32.join(npm, "@openai\\codex\\node_modules\\@openai", `codex-win32-${cpu}`, "vendor", triple, "bin");
  const dirs = [
    local ? win32.join(local, "Programs\\OpenAI\\Codex\\bin") : "",
    profile ? win32.join(profile, ".local\\bin") : "",
    local ? win32.join(local, "Microsoft\\WinGet\\Links") : "",
    npm ? win32.join(npm, "@anthropic-ai\\claude-code\\bin") : "",
    npm ? codexNpm("x64", "x86_64-pc-windows-msvc") : "",
    npm ? codexNpm("arm64", "aarch64-pc-windows-msvc") : "",
    ...(environment.PATH || "").split(win32.delimiter)
  ].filter(Boolean);
  return [...new Set(dirs)].map(directory => win32.join(directory, file));
}

/**
 * Synchronous filesystem probe without `node:fs`: asks `/bin/sh` for the first existing path among `candidates`
 * (`[ -e ]`), or for the entry names of `listDirectory`. Any spawn failure (no sh, e.g. on Windows) reads as "nothing".
 */
export interface ExecutableProbe {
  firstExisting(candidates: string[]): string | null;
  listDirectory(directory: string): string[];
  /** False when the probe cannot run at all (no /bin/sh, e.g. Windows); absent means available. */
  available?(): boolean;
}

const FIRST_EXISTING_SCRIPT = 'for p in "$@"; do if [ -e "$p" ]; then printf %s "$p"; exit 0; fi; done; exit 1';
const LIST_DIRECTORY_SCRIPT =
  'cd "$1" 2>/dev/null || exit 1; for p in *; do [ -e "$p" ] && printf "%s\\n" "$p"; done; exit 0';

function runShell(script: string, args: string[]): string | null {
  try {
    const result = spawnSync("/bin/sh", ["-c", script, "sh", ...args], { encoding: "utf8", timeout: 5000 });
    if (result.error || result.status !== 0) return null;
    return result.stdout;
  } catch {
    return null;
  }
}

let shellAvailable: boolean | null = null;

export const shellExecutableProbe: ExecutableProbe = {
  available() {
    if (shellAvailable === null) {
      try {
        const result = spawnSync("/bin/sh", ["-c", "exit 0"], { timeout: 5000 });
        shellAvailable = !result.error && result.status === 0;
      } catch {
        shellAvailable = false;
      }
    }
    return shellAvailable;
  },
  firstExisting(candidates) {
    if (!candidates.length) return null;
    return runShell(FIRST_EXISTING_SCRIPT, candidates) || null;
  },
  listDirectory(directory) {
    return (runShell(LIST_DIRECTORY_SCRIPT, [directory]) ?? "").split("\n").filter(Boolean);
  }
};

/** Windows has no /bin/sh to ask. */
const windowsExecutableProbe: ExecutableProbe = {
  firstExisting: candidates => candidates.find(path => existsSync(path)) ?? null,
  listDirectory: directory => {
    try {
      return readdirSync(directory);
    } catch {
      return [];
    }
  }
};

/** Runs a short local command and gives its exit code (null: it did not run or took too long) with what it printed. */
export type RunStatusCommand = (
  executable: string,
  args: readonly string[],
  env: ProcessEnvironment
) => Promise<{ code: number | null; output: string }>;

const SIGN_IN_TIMEOUT_MS = 8000;

const runStatusCommand: RunStatusCommand = (executable, args, env) =>
  new Promise(resolve => {
    try {
      const child = execFile(
        executable,
        [...args],
        { env, encoding: "utf8", timeout: SIGN_IN_TIMEOUT_MS },
        (error, stdout, stderr) => {
          const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
          resolve({ code, output: `${stdout}\n${stderr}` });
        }
      );
      child.stdin?.end();
    } catch {
      resolve({ code: null, output: "" });
    }
  });

/** What the runtimes' readiness checks read from the plugin. */
export interface AiRuntimeChecks {
  /** Must be the plugin's `refreshModelDiscovery`: it also saves the Codex model list to settings. */
  refresh(id: AiRuntimeId): Promise<Pick<ModelDiscoveryState, "status" | "models" | "error">>;
  codexInstalled(): boolean;
}

function checksOf(checks: AiRuntimeChecks | undefined): AiRuntimeChecks {
  if (!checks) throw new Error("AiRuntimeService needs a checks option for readiness");
  return checks;
}

/** The Claude Code CLI as an {@link AiRuntime}; `get` is read when a call runs, so nothing starts before then. */
export function claudeCodeAiRuntime(
  get: () => Pick<ClaudeCodeCliRuntime, "runTask" | "prewarm">,
  checks?: AiRuntimeChecks
): AiRuntime {
  return {
    capabilities: CLAUDE_CAPABILITIES,
    run: async ({ prompt, model, effort, schema, controls }) =>
      get().runTask(prompt, providerModelId(model), effort, schema, controls),
    readiness: async model => {
      const state = await checksOf(checks).refresh("claude");
      if (state.status === "missing") return { status: "missing" };
      if (state.status === "ready")
        return state.models.includes(model) ? { status: "ready" } : { status: "model-unavailable" };
      // The check failed (often: not signed in) or has not finished; its own message, when it has one, is the reason.
      return state.error ? { status: "error", error: state.error } : { status: "error" };
    },
    prewarm: (model, { effort, schema, webSearch, ownSystemPrompt }) => {
      let runtime;
      try {
        runtime = get();
      } catch {
        // Nothing to pay with (see `claudeKey`): the call itself says so.
        return;
      }
      runtime.prewarm(providerModelId(model), effort, schema, webSearch, ownSystemPrompt);
    }
  };
}

/** The Codex app server as an {@link AiRuntime}; `get` receives `localCodex` (the runtime without web search). */
export function codexAppServerAiRuntime(
  get: (local: boolean) => Pick<CodexAppServerRuntime, "runTask">,
  checks?: AiRuntimeChecks
): AiRuntime {
  return {
    capabilities: CODEX_CAPABILITIES,
    run: async ({ prompt, model, effort, schema, controls, localCodex }) =>
      get(localCodex).runTask(prompt, model, effort, schema, controls),
    readiness: async (model): Promise<AiRuntimeReadinessResult> => {
      const c = checksOf(checks);
      if (!c.codexInstalled()) return { status: "missing" };
      try {
        const state = await c.refresh("codex");
        if (state.status === "ready" && state.models.includes(model)) return { status: "ready" };
        if (state.status === "missing") return { status: "missing" };
        // Discovery that failed has a reason of its own (a refusal, not signed in); only a list without the model is "unavailable".
        if (state.status === "error" && state.error) return { status: "error", error: state.error };
        return { status: "model-unavailable" };
      } catch (error) {
        return { status: "error", error: error instanceof Error ? error.message : String(error) };
      }
    },
    prewarm: () => {
      // capabilities.prewarm is false: AiCalls never calls this.
    }
  };
}

/** The runtime that serves `model`: `claude:` ids go to Claude Code, anything else to Codex. */
export function aiRuntimeForModel(
  model: string,
  sources: {
    claude: () => Pick<ClaudeCodeCliRuntime, "runTask" | "prewarm">;
    codex: (local: boolean) => Pick<CodexAppServerRuntime, "runTask">;
    checks?: AiRuntimeChecks;
  }
): AiRuntime {
  return providerForModel(model) === "claude"
    ? claudeCodeAiRuntime(sources.claude, sources.checks)
    : codexAppServerAiRuntime(sources.codex, sources.checks);
}

export interface AiRuntimeServiceOptions {
  codexPath: () => string;
  claudePath: () => string;
  /**
   * The API key the next Claude call pays with; undefined (or no option) = the account Claude Code is signed in to. Throws when a
   * key should pay and there is none: the call then ends before anything starts.
   */
  claudeKey?: () => string | undefined;
  /** True when an API key is to pay for Claude, whether or not there is one. */
  claudePaidByKey?: () => boolean;
  /** Time limit for an AI task that sets none of its own (the AI task time limit setting). */
  taskTimeoutMs?: () => number;
  clientVersion: () => string;
  onLog: (level: LogLevel, message: string) => void;
  /** Tests inject a fake clock for the warm pool's idle timeout. */
  warmClock?: WarmClock;
  /** Tests replace the process starter. */
  claudeSpawn?: ClaudeSpawn;
  /** Tests replace the shell probe that finds the CLI executables. */
  probe?: ExecutableProbe;
  /** Tests say which system it is. */
  windows?: boolean;
  /** Tests replace the run of a tool's sign-in status command. */
  runStatus?: RunStatusCommand;
  /** Obsidian's FileSystemAdapter.readLocalFile, for Codex images saved to disk. */
  readLocalFile?: ReadLocalFile;
  /** The plugin folder the runtimes start in; read when a call runs. Needed only by `runtimeFor`. */
  pluginDirectory?: () => string;
  /** What readiness reads from the plugin. Needed only by `runtimeFor(...).readiness`. */
  checks?: AiRuntimeChecks;
}

/** Only handles returned by the configured provider spawns are tracked; never look up or signal a raw PID. */
interface OwnedProviderProcess {
  readonly exitCode?: number | null;
  readonly signalCode?: NodeJS.Signals | null;
  kill(signal?: NodeJS.Signals): boolean;
  on(event: "close", listener: (code: number | null, signal?: string | null) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

export class AiRuntimeService {
  private codexRuntime: CodexAppServerRuntime | null = null;
  private localCodexRuntime: CodexAppServerRuntime | null = null;
  /** One Claude runtime per executable and folder, so what it learns about the CLI (stream options) is remembered. */
  private claudeRuntime: { key: string; apiKey?: string; runtime: ClaudeCodeCliRuntime } | null = null;

  /** Claude Code's own folder while an API key pays (see `apiKeyEnvironment`): empty at first, removed when VAM is unloaded. */
  private keyConfigDirectory: string | null = null;

  /** The executables found so far, by what was searched: each search blocks the window. Forgotten when a start fails. */
  private readonly foundExecutables = new Map<string, string>();

  /** One idle Claude process at most, started while a map chat message is typed (see ClaudeWarmPool). */
  private readonly warmPool: ClaudeWarmPool<ClaudeProcess>;
  private readonly ownedProcesses = new Set<OwnedProviderProcess>();

  private get probe(): ExecutableProbe {
    return this.options.probe ?? (this.windows ? windowsExecutableProbe : shellExecutableProbe);
  }

  private get windows(): boolean {
    return this.options.windows ?? platform() === "win32";
  }

  constructor(private readonly options: AiRuntimeServiceOptions) {
    this.warmPool = new ClaudeWarmPool({ clock: options.warmClock });
  }

  private trackProcess(child: OwnedProviderProcess): void {
    this.ownedProcesses.add(child);
    child.on("close", () => this.ownedProcesses.delete(child));
    // The CLI may have moved: the next call searches again.
    child.on("error", () => this.foundExecutables.clear());
  }

  /** App quit only: the renderer will not stay alive to run the normal delayed SIGKILL escalation. */
  terminateOwnedProcesses(): void {
    for (const child of this.ownedProcesses) {
      if (child.exitCode != null || child.signalCode != null) continue;
      try {
        child.kill("SIGKILL");
      } catch {
        // The process may have exited between the check and the signal. No PID-based fallback.
      }
    }
  }

  /** Kills the pre-started Claude process, if any (the chosen model cannot pre-start). */
  releaseWarm(): void {
    this.warmPool.release();
  }

  /** True while a pre-started Claude process is waiting. */
  hasWarm(): boolean {
    return this.warmPool.size > 0;
  }

  /** Plugin unload: kills the pre-started process and refuses any later pre-start. */
  dispose(): void {
    this.warmPool.dispose();
    this.reset();
    if (!this.keyConfigDirectory) return;
    try {
      rmSync(this.keyConfigDirectory, { recursive: true, force: true });
    } catch {
      // A call that is still ending holds a file: the system clears its temporary folder.
    }
    this.keyConfigDirectory = null;
  }

  reset(): void {
    this.warmPool.release();
    this.codexRuntime?.stop();
    this.localCodexRuntime?.stop();
    this.codexRuntime = null;
    this.localCodexRuntime = null;
    this.claudeRuntime = null;
    this.foundExecutables.clear();
  }

  /** The way Claude is paid for changed: the next call starts afresh. Calls that are running, and Codex, are left alone. */
  forgetClaude(): void {
    this.warmPool.release();
    this.claudeRuntime = null;
  }

  /** `inApp`: only the copy inside a desktop app was found. */
  diagnostic(configured: string): { executable: string; installed: boolean; inApp?: true } {
    const found = this.findExecutable(configured);
    const executable = found || configured;
    // Without a working probe nothing can be judged missing: report installed and let the spawn report its own error.
    if (this.probe.available && !this.probe.available()) return { executable, installed: true };
    // A successful search already proved existence. Only a bare-name fallback was not probed by that search.
    const installed = Boolean(found) || (!/[/\\]/.test(configured) && this.probe.firstExisting([configured]) !== null);
    const inApp = installed ? null : this.findInDesktopApp(configured);
    return inApp ? { executable: inApp, installed: true, inApp: true } : { executable, installed };
  }

  /** Asks an installed tool whether it is signed in: a local command of the tool, no AI call. */
  async signIn(provider: "codex" | "claude", executable: string): Promise<AiSignIn> {
    // With an API key nobody needs to be signed in, and Claude Code calls any key, a wrong one too, a sign-in.
    if (provider === "claude" && this.options.claudePaidByKey?.()) return "unknown";
    const run = this.options.runStatus ?? runStatusCommand;
    const { code, output } = await run(executable, SIGN_IN_STATUS_ARGS[provider], this.cliEnvironment(executable));
    return readSignIn(provider, code, output);
  }

  codex(pluginDirectory: string, local = false): CodexAppServerRuntime {
    if (local && this.localCodexRuntime) return this.localCodexRuntime;
    if (!local && this.codexRuntime) return this.codexRuntime;
    const executable = this.resolveExecutable(this.options.codexPath());
    const runtime = new CodexAppServerRuntime({
      executable,
      cwd: pluginDirectory,
      env: this.cliEnvironment(executable),
      clientVersion: this.options.clientVersion(),
      webSearchDisabled: local,
      ...(this.options.taskTimeoutMs ? { taskTimeoutMs: this.options.taskTimeoutMs } : {}),
      onSpawn: child => this.trackProcess(child),
      ...(this.options.readLocalFile ? { readLocalFile: this.options.readLocalFile } : {}),
      onLog: (level, message) => this.options.onLog(level, message)
    });
    if (local) this.localCodexRuntime = runtime;
    else this.codexRuntime = runtime;
    return runtime;
  }

  claude(pluginDirectory: string): ClaudeCodeCliRuntime {
    const executable = this.resolveExecutable(this.options.claudePath());
    const key = `${executable}\0${pluginDirectory}`;
    const apiKey = this.options.claudeKey?.();
    if (this.claudeRuntime && this.claudeRuntime.apiKey !== apiKey) this.forgetClaude();
    if (this.claudeRuntime?.key === key) return this.claudeRuntime.runtime;
    const environment = this.cliEnvironment(executable);
    const keyConfig = apiKey ? (this.keyConfigDirectory ??= mkdtempSync(join(tmpdir(), "vam-claude-"))) : "";
    const runtime = new ClaudeCodeCliRuntime({
      executable,
      cwd: pluginDirectory,
      ...(apiKey ? { env: apiKeyEnvironment(environment, apiKey, keyConfig), apiKey } : { env: environment }),
      warmPool: this.warmPool,
      ...(this.options.taskTimeoutMs ? { taskTimeoutMs: this.options.taskTimeoutMs } : {}),
      onSpawn: child => this.trackProcess(child),
      ...(this.options.claudeSpawn ? { spawn: this.options.claudeSpawn } : {}),
      onLog: (level, message) => this.options.onLog(level, message)
    });
    this.claudeRuntime = { key, apiKey, runtime };
    return runtime;
  }

  /** The runtime that serves `model`, started lazily in the plugin folder when a call runs. */
  runtimeFor(model: string): AiRuntime {
    const directory = (): string => {
      const read = this.options.pluginDirectory;
      if (!read) throw new Error("AiRuntimeService needs a pluginDirectory option for runtimeFor");
      return read();
    };
    return aiRuntimeForModel(model, {
      claude: () => this.claude(directory()),
      codex: local => this.codex(directory(), local),
      checks: this.options.checks
    });
  }

  resolveExecutable(configured: string): string {
    const environment = currentProcessEnvironment();
    const key = [configured, environment.HOME, environment.PATH].join("\0");
    const known = this.foundExecutables.get(key);
    if (known) return known;
    const found = this.findExecutable(configured);
    if (found) this.foundExecutables.set(key, found);
    // Not remembered: an app update moves it to another folder.
    return found || this.findInDesktopApp(configured) || configured;
  }

  private findInDesktopApp(configured: string): string | null {
    if (!/^(codex|claude)$/.test(configured)) return null;
    const list = (directory: string): string[] => this.probe.listDirectory(directory);
    return this.probe.firstExisting(desktopAppCandidates(configured, currentProcessEnvironment(), this.windows, list));
  }

  private findExecutable(configured: string): string | null {
    const environment = currentProcessEnvironment();
    if (this.windows) return this.probe.firstExisting(windowsExecutableCandidates(configured, environment));
    const home = environment.HOME || "";
    // nvm is optional: a missing directory lists as nothing.
    const nvmVersions =
      home && !/[/\\]/.test(configured) ? this.probe.listDirectory(join(home, ".nvm/versions/node")) : [];
    return this.probe.firstExisting(executableCandidates(configured, home, environment.PATH || "", nvmVersions));
  }

  cliEnvironment(executable: string): ProcessEnvironment {
    const environment = currentProcessEnvironment();
    const home = environment.HOME || "";
    const paths = [
      isAbsolute(executable) ? dirname(executable) : "",
      home ? join(home, ".local/bin") : "",
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/usr/bin",
      "/bin",
      ...(environment.PATH || "").split(delimiter)
    ].filter(Boolean);
    return { ...environment, PATH: [...new Set(paths)].join(delimiter) };
  }
}
