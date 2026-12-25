import { LatestSnapshotWriter, readStoreValue, writeStoreAtomically, type StoreAdapter } from "../store-adapter";
import { promptMetrics, type AiExchange } from "../ai-exchange-log";
import { isRecord } from "./is-record";

/** What the user was doing when the model was called; anything the service cannot classify is "other". */
export type UsageAction = "research" | "expand" | "synthesize" | "writeback" | "other";
export const USAGE_ACTIONS: readonly UsageAction[] = ["research", "expand", "synthesize", "writeback", "other"];

export interface UsageTokens {
  inputTokens: number;
  outputTokens: number;
}

export type UsageProvider = "claude" | "codex";

/** Query sums: `estimated` is present (true) only when at least one summed row was counted from text, not reported. */
export type UsageSum = UsageTokens & { estimated?: true; incomplete?: true };

/** One provider call. `at` is an ISO instant; `estimated` is true when the tokens were counted from text, not reported. */
export interface UsageEntry extends UsageTokens {
  at: string;
  action: UsageAction;
  mapPath?: string;
  topic?: string;
  provider: UsageProvider;
  model: string;
  estimated: boolean;
  /** At least one provider-reported side is unavailable; numeric fields are known subtotals. */
  incomplete?: true;
  durationMs?: number;
  /** Present when the user's own API key paid for this call; absent: the signed-in account, or a row from before there was a choice. */
  payer?: "apiKey";
  /** How much source text went into the prompt (counts only, never content); set by the research proofread. */
  sources?: UsageSources;
}

/** Sizes of the source texts one call was sent: pages read whole, pages too long to send, and their characters as sent. */
export interface UsageSources {
  read: number;
  cut: number;
  unreadable: number;
  /** Characters of the page texts sent (JSON-escaped, as in the prompt). */
  chars: number;
  /** Characters of the pages that were cut (fetched but not sent), for judging the budget. */
  cutChars: number;
}

/** Which rows a sum counts; each absent part leaves that side open. */
interface UsageFilterQuery {
  mapPath?: string;
  since?: number;
  provider?: UsageProvider;
  payer?: "apiKey";
}

/** A query answer: the value, or "unreadable" when `ai-usage.json` could not be read (never shown as zero). */
export type UsageQuery<T> = { status: "ready"; value: T } | { status: "unreadable" };

/** Details older than this are folded into `monthly`. */
export const USAGE_DETAIL_DAYS = 90;

/** Folded tokens; `estimated` is set when any folded row was an estimate. */
type FoldedTokens = UsageSum;
type ActionTokens = Partial<Record<UsageAction, FoldedTokens>>;
/**
 * One month of folded-away details: per map path ("" = no map) and action, for both providers together in `maps`
 * and per provider in `providers`. `providers` is optional so buckets folded before it existed still load; such
 * months count under Total only.
 */
interface MonthlyBucket {
  maps: Record<string, ActionTokens>;
  providers?: Partial<Record<UsageProvider, Record<string, ActionTokens>>>;
}
interface UsageFile {
  version: 1;
  entries: UsageEntry[];
  monthly: Record<string, MonthlyBucket>;
}

const ZERO = (): UsageTokens => ({ inputTokens: 0, outputTokens: 0 });
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isTokens = (value: unknown): value is UsageTokens =>
  isRecord(value) && isCount(value.inputTokens) && isCount(value.outputTokens);
const isAction = (value: unknown): value is UsageAction => USAGE_ACTIONS.includes(value as UsageAction);

function isEntry(value: unknown): value is UsageEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.at === "string" &&
    !Number.isNaN(Date.parse(value.at)) &&
    isAction(value.action) &&
    (value.mapPath === undefined || typeof value.mapPath === "string") &&
    (value.topic === undefined || typeof value.topic === "string") &&
    (value.provider === "claude" || value.provider === "codex") &&
    typeof value.model === "string" &&
    isTokens(value) &&
    typeof value.estimated === "boolean" &&
    (value.incomplete === undefined || value.incomplete === true) &&
    (value.durationMs === undefined || isCount(value.durationMs)) &&
    (value.payer === undefined || value.payer === "apiKey") &&
    (value.sources === undefined ||
      (isRecord(value.sources) &&
        [
          value.sources.read,
          value.sources.cut,
          value.sources.unreadable,
          value.sources.chars,
          value.sources.cutChars
        ].every(isCount)))
  );
}

const isFolded = (value: unknown): boolean =>
  isTokens(value) &&
  ((value as { estimated?: unknown }).estimated === undefined ||
    (value as { estimated?: unknown }).estimated === true) &&
  ((value as { incomplete?: unknown }).incomplete === undefined ||
    (value as { incomplete?: unknown }).incomplete === true);
const isMaps = (value: unknown): boolean =>
  isRecord(value) &&
  Object.values(value).every(
    actions => isRecord(actions) && Object.entries(actions).every(([key, tokens]) => isAction(key) && isFolded(tokens))
  );

function isBucket(value: unknown): value is MonthlyBucket {
  if (!isRecord(value) || !isMaps(value.maps)) return false;
  if (value.providers === undefined) return true;
  return (
    isRecord(value.providers) &&
    Object.entries(value.providers).every(([key, maps]) => (key === "claude" || key === "codex") && isMaps(maps))
  );
}

/** A Claude model id carries one `claude:` prefix (`claude:opus`); a repeated one (`claude:claude:opus`) collapses to it. Other ids are untouched. */
export function normalizeUsageModel(model: string): string {
  return model.replace(/^(?:claude:){2,}/, "claude:");
}
const normalized = (entry: UsageEntry): UsageEntry =>
  entry.model === normalizeUsageModel(entry.model) ? entry : { ...entry, model: normalizeUsageModel(entry.model) };

/** Local-time midnight of the day containing `now` ("today" is the user's local day). */
export function localDayStart(now: number | Date = Date.now()): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}
/** Local-time start of the month containing `now`. */
export function localMonthStart(now: number | Date = Date.now()): number {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}
const monthKey = (time: number): string => {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
};
const monthStartOf = (key: string): number => {
  const [year, month] = key.split("-").map(Number);
  return new Date(year, month - 1, 1).getTime();
};

/**
 * Token estimate of a text, the same formula the AI exchange log prints for a prompt (ASCII 4 characters per token,
 * every other character one token). Used only when a provider reports no usage.
 */
export function estimateUsageTokens(text: string): number {
  return text ? promptMetrics({ prompt: text, request: "", mode: "" } as AiExchange).estimatedTokens : 0;
}

/**
 * Token usage of every provider call, in the plugin folder's `ai-usage.json`. Always on (independent of the AI
 * exchange log setting). Detail rows of the last {@link USAGE_DETAIL_DAYS} days plus per-month totals of older ones.
 * A file that cannot be parsed stays untouched, persistence stops, and every query answers "unreadable" (the same
 * protection the other JSON stores have). `record` never throws.
 */
export class AiUsageStore {
  private entries: UsageEntry[] = [];
  private monthly: Record<string, MonthlyBucket> = {};
  private loadError: unknown = null;
  private disposed = false;
  private writeError: unknown = null;
  private readonly writer = new LatestSnapshotWriter(
    async () => {
      const file: UsageFile = { version: 1, entries: this.entries, monthly: this.monthly };
      await writeStoreAtomically(this.adapter, this.path, JSON.stringify(file));
      this.writeError = null;
    },
    error => {
      this.writeError = error;
      this.onError(error);
    }
  );
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly adapter: StoreAdapter,
    private readonly path: string,
    private readonly onError: (error: unknown) => void,
    private readonly now: () => number = Date.now
  ) {}

  async load(): Promise<void> {
    try {
      const loaded = await readStoreValue(this.adapter, this.path, text => {
        const parsed: unknown = JSON.parse(text);
        if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.entries) || !isRecord(parsed.monthly))
          throw new Error("ai-usage.json has an unexpected shape.");
        if (!parsed.entries.every(isEntry) || !Object.values(parsed.monthly).every(isBucket))
          throw new Error("ai-usage.json has invalid fields.");
        return { entries: parsed.entries.map(normalized), monthly: parsed.monthly as Record<string, MonthlyBucket> };
      });
      if (loaded === null) return;
      // Normalised in memory only: the user's file is not rewritten by a load.
      this.entries = loaded.entries;
      this.monthly = loaded.monthly;
      this.loadError = null;
      this.compact();
    } catch (error: unknown) {
      this.loadError = error;
      this.entries = [];
      this.monthly = {};
      this.onError(error);
    }
    this.emit();
  }

  /** "unreadable" after a failed load; persistence stays stopped until the file is repaired and the plugin reloads. */
  get status(): "ready" | "unreadable" {
    return this.loadError ? "unreadable" : "ready";
  }

  /** Adds one call. Ignored (and reported once through `onError`) while the file is unreadable or after dispose. */
  record(entry: Omit<UsageEntry, "at"> & { at?: string }): void {
    try {
      if (this.disposed) return;
      if (this.loadError) {
        // The load already reported it; the first dropped call reports once more (as the save error), later ones are silent.
        if (!this.writeError) {
          this.writeError = this.loadError;
          this.onError(this.loadError);
        }
        return;
      }
      this.entries.push(normalized({ ...entry, at: entry.at ?? new Date(this.now()).toISOString() }));
      this.compact();
      this.save();
      this.emit();
    } catch (error: unknown) {
      this.onError(error);
    }
  }

  /**
   * Input and output tokens since `since` (ms, inclusive; absent = all time), for one map or all, and one provider
   * or both. Folded months keep a per-provider breakdown; months folded before it existed count under Total only.
   * `payer` counts the detail rows alone: a folded month does not know who paid.
   */
  totals(query: UsageFilterQuery = {}): UsageQuery<UsageSum> {
    if (this.loadError) return { status: "unreadable" };
    const sum: UsageSum = ZERO();
    this.each(query, (_action, tokens, estimated) => {
      sum.inputTokens += tokens.inputTokens;
      sum.outputTokens += tokens.outputTokens;
      if (estimated) sum.estimated = true;
      if (tokens.incomplete) sum.incomplete = true;
    });
    return { status: "ready", value: sum };
  }

  /** Tokens of one map per action (all five keys present); sums to `totals({ mapPath, since, provider })`. */
  byAction(mapPath: string, since?: number, provider?: UsageProvider): UsageQuery<Record<UsageAction, UsageSum>> {
    if (this.loadError) return { status: "unreadable" };
    const result = Object.fromEntries(USAGE_ACTIONS.map(action => [action, ZERO()])) as Record<UsageAction, UsageSum>;
    this.each({ mapPath, since, provider }, (action, tokens, estimated) => {
      result[action].inputTokens += tokens.inputTokens;
      result[action].outputTokens += tokens.outputTokens;
      if (estimated) result[action].estimated = true;
      if (tokens.incomplete) result[action].incomplete = true;
    });
    return { status: "ready", value: result };
  }

  /** The newest `limit` detail rows of one map (all maps when absent) and one provider (both when absent), newest first. */
  recent(mapPath: string | undefined, limit = 10, provider?: UsageProvider): UsageQuery<UsageEntry[]> {
    if (this.loadError) return { status: "unreadable" };
    const rows = this.entries
      .filter(entry => mapPath === undefined || entry.mapPath === mapPath)
      .filter(entry => provider === undefined || entry.provider === provider)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, limit)
      .map(entry => ({ ...entry }));
    return { status: "ready", value: rows };
  }

  /** Called after every recorded call and after load (also when load failed). Returns the unsubscribe function. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Waits for the pending writes; rejects with the last write error. */
  async flush(): Promise<void> {
    await this.writer.flush();
    if (this.writeError)
      throw this.writeError instanceof Error ? this.writeError : new Error("ai-usage.json was not saved.");
  }

  /** Waits for the pending writes, then stops recording and drops listeners (onunload). Never rejects. */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.listeners.clear();
    await this.writer.flush().catch(() => undefined);
  }

  private each(
    query: UsageFilterQuery,
    visit: (action: UsageAction, tokens: UsageTokens & { incomplete?: true }, estimated: boolean) => void
  ): void {
    const { mapPath, since, provider, payer } = query;
    for (const entry of this.entries) {
      if (mapPath !== undefined && entry.mapPath !== mapPath) continue;
      if (provider !== undefined && entry.provider !== provider) continue;
      if (payer !== undefined && entry.payer !== payer) continue;
      if (since !== undefined && Date.parse(entry.at) < since) continue;
      visit(entry.action, entry, entry.estimated);
    }
    if (payer !== undefined) return;
    // A folded month counts when it starts at or after `since`; it only ever holds rows older than the detail window.
    // With a provider filter only that provider's breakdown counts (months folded before it existed have none).
    for (const [key, bucket] of Object.entries(this.monthly)) {
      if (since !== undefined && monthStartOf(key) < since) continue;
      const maps = provider === undefined ? bucket.maps : bucket.providers?.[provider];
      if (!maps) continue;
      for (const [path, actions] of Object.entries(maps)) {
        if (mapPath !== undefined && path !== mapPath) continue;
        for (const [action, tokens] of Object.entries(actions))
          if (tokens) visit(action as UsageAction, tokens, tokens.estimated === true);
      }
    }
  }

  /** Folds rows older than the detail window into their month. */
  private compact(): void {
    const cutoff = this.now() - USAGE_DETAIL_DAYS * 86_400_000;
    const keep: UsageEntry[] = [];
    for (const entry of this.entries) {
      const time = Date.parse(entry.at);
      if (time >= cutoff) {
        keep.push(entry);
        continue;
      }
      const bucket = (this.monthly[monthKey(time)] ??= { maps: {} });
      const perProvider = ((bucket.providers ??= {})[entry.provider] ??= {});
      for (const maps of [bucket.maps, perProvider]) {
        const actions = (maps[entry.mapPath ?? ""] ??= {});
        const tokens: FoldedTokens = (actions[entry.action] ??= ZERO());
        tokens.inputTokens += entry.inputTokens;
        tokens.outputTokens += entry.outputTokens;
        if (entry.estimated) tokens.estimated = true;
        if (entry.incomplete) tokens.incomplete = true;
      }
    }
    this.entries = keep;
  }

  private save(): void {
    this.writer.request();
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error: unknown) {
        this.onError(error);
      }
    }
  }
}
