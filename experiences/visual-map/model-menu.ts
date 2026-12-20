import { t } from "../../i18n";
import type { ModelChoice } from "../../ai/model-resolution";
import { providerForModel } from "../../ai/providers/provider";
import type { ReasoningLevel } from "../../ai/types";
import type { ModelDiscoveryState } from "../../core/model-discovery";
import { levelsOf } from "./model-choices";
import { fitPopover } from "./popover-fit";

/** The one model and reasoning level of the app, as the chat boxes show and change it. */
export interface ModelMenuSource {
  current(): ModelChoice;
  models(): string[];
  /** "Claude · Opus", "Codex · gpt-…". */
  label(model: string): string;
  /** The levels the model can run at. */
  levels(model: string): readonly ReasoningLevel[];
  setModel(model: string): Promise<void>;
  setReasoning(reasoning: ReasoningLevel): Promise<void>;
  /** Looks for the available models when they are not known yet and calls `changed` whenever they or the choice change; returns the unsubscribe function. */
  watch(changed: () => void): () => void;
}

interface ModelMenuPlugin {
  currentModelChoice(): ModelChoice;
  availableModels(): string[];
  modelLabel(model: string): string;
  modelDiscoveryState(provider: "codex" | "claude"): ModelDiscoveryState;
  setCurrentModel(model: string): Promise<void>;
  setCurrentReasoning(reasoning: ReasoningLevel): Promise<void>;
  subscribeModelDiscovery(changed: () => void): () => void;
  subscribeCurrentModel(changed: () => void): () => void;
  refreshModelDiscovery(provider: "codex" | "claude"): Promise<ModelDiscoveryState>;
}

export function modelMenuSource(plugin: ModelMenuPlugin): ModelMenuSource {
  return {
    current: () => plugin.currentModelChoice(),
    models: () => plugin.availableModels(),
    label: model => plugin.modelLabel(model),
    levels: model => levelsOf(plugin.modelDiscoveryState("codex"), model),
    setModel: model => plugin.setCurrentModel(model),
    setReasoning: reasoning => plugin.setCurrentReasoning(reasoning),
    watch: changed => {
      const stopDiscovery = plugin.subscribeModelDiscovery(changed);
      const stopCurrent = plugin.subscribeCurrentModel(changed);
      for (const provider of ["codex", "claude"] as const)
        if (plugin.modelDiscoveryState(provider).status !== "ready") void plugin.refreshModelDiscovery(provider);
      return () => {
        stopDiscovery();
        stopCurrent();
      };
    }
  };
}

export interface ModelMenuHost {
  source: ModelMenuSource;
  /** The menu's element id. */
  id: string;
  /** The model and level of the message that is being worked on, or null. */
  running(): ModelChoice | null;
  /** The menu opens: the other menus of the chat close. */
  opening(): void;
  /** The choice or the available models changed. */
  changed?(): void;
}

const LEVELS: readonly ReasoningLevel[] = ["low", "medium", "high"];
const levelName = (level: ReasoningLevel): string => t(`ui.${level}`);
let menuCount = 0;

/** The button "Claude Opus · Medium" in a chat's message box and its menu: the only place where the model and the reasoning level are chosen. */
export class ModelMenu {
  private readonly button: HTMLButtonElement;
  private readonly menu: HTMLElement;
  private readonly providerEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly levelEl: HTMLElement;
  private readonly stopWatching: () => void;
  private readonly sizes: ResizeObserver | null;
  private readonly listeners: (() => void)[] = [];
  private stopOutside: (() => void) | null = null;
  private isOpen = false;
  private disposed = false;
  /** The chosen row of each group, as last drawn. */
  private checked: { model?: HTMLElement; level?: HTMLElement } = {};

  constructor(
    /** The positioned message box the menu hangs in. */
    box: HTMLElement,
    foot: HTMLElement,
    private readonly host: ModelMenuHost
  ) {
    const id = `${host.id}-${++menuCount}`;
    this.button = foot.createEl("button", {
      cls: "vam-model-button",
      attr: { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", "aria-controls": id }
    });
    this.providerEl = this.button.createSpan({ cls: "vam-model-button-provider" });
    this.nameEl = this.button.createSpan({ cls: "vam-model-button-name" });
    this.levelEl = this.button.createSpan({ cls: "vam-model-button-level" });
    this.menu = box.createDiv({ cls: "vam-model-menu", attr: { id, role: "dialog", tabindex: "-1" } });
    this.menu.hidden = true;
    const listen = <K extends keyof HTMLElementEventMap>(
      el: HTMLElement,
      name: K,
      act: (event: HTMLElementEventMap[K]) => void
    ): void => {
      el.addEventListener(name, act);
      this.listeners.push(() => el.removeEventListener(name, act));
    };
    listen(this.button, "click", () => (this.isOpen ? this.close(true) : this.open()));
    for (const el of [this.button, this.menu])
      listen(el, "keydown", event => {
        if (event.isComposing || !this.isOpen || event.key !== "Escape") return;
        // Closes the menu only; the window keeps its place.
        event.preventDefault();
        event.stopPropagation();
        this.close(true);
      });
    listen(this.menu, "focusout", event => {
      const next = event.relatedTarget as Node | null;
      if (next && !this.menu.contains(next) && !this.button.contains(next)) this.close(false);
    });
    this.sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.fit());
    this.sizes?.observe(foot);
    // The keys beside it (added after this one) can take its room too.
    void Promise.resolve().then(() => {
      if (this.disposed) return;
      for (const key of Array.from(foot.children)) if (key !== this.button) this.sizes?.observe(key);
    });
    this.refresh();
    let watching = false;
    this.stopWatching = host.source.watch(() => {
      this.refresh();
      // Known models can be told inside `watch` itself, while the host is still building its box.
      if (watching) host.changed?.();
    });
    watching = true;
  }

  /** Puts the button and an open menu back in step with the choice, the models and the interface language. */
  refresh(): void {
    const { source } = this.host;
    const { model, reasoning } = source.current();
    const [provider, name] = this.nameOf(model);
    this.providerEl.setText(name ? `${provider} ` : "");
    this.nameEl.setText(name || provider);
    const level = source.levels(model).length > 1 ? levelName(reasoning) : "";
    this.levelEl.setText(level ? ` · ${level}` : "");
    const said = [`${provider} ${name}`.trim(), level].filter(Boolean).join(t("ui.model_menu_comma"));
    this.button.setAttr("aria-label", t("ui.model_menu_button_0", said));
    this.menu.setAttr("aria-label", t("ui.model_menu_title"));
    if (this.isOpen) this.paint();
    this.fit();
  }

  close(refocus: boolean): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopOutside?.();
    this.stopOutside = null;
    this.menu.hidden = true;
    this.button.setAttr("aria-expanded", "false");
    if (refocus) this.button.focus();
  }

  get opened(): boolean {
    return this.isOpen;
  }

  dispose(): void {
    this.disposed = true;
    this.stopOutside?.();
    this.stopOutside = null;
    for (const stop of this.listeners) stop();
    this.sizes?.disconnect();
    this.stopWatching();
  }

  private nameOf(model: string): [string, string] {
    const [provider, ...rest] = this.host.source.label(model).split(" · ");
    return [provider, rest.join(" · ")];
  }

  /** Leaves out what does not fit beside the other keys: first the provider, then the level. */
  private fit(): void {
    this.button.removeClass("is-narrow", "is-narrowest");
    const tooWide = (): boolean => this.button.scrollWidth > this.button.clientWidth;
    if (tooWide()) this.button.addClass("is-narrow");
    if (tooWide()) this.button.addClass("is-narrowest");
  }

  private open(): void {
    this.host.opening();
    this.isOpen = true;
    this.menu.hidden = false;
    this.button.setAttr("aria-expanded", "true");
    this.paint();
    fitPopover(this.menu);
    const doc = this.menu.ownerDocument;
    const outside = (event: Event): void => {
      const target = event.target as Node | null;
      if (target && (this.menu.contains(target) || this.button.contains(target))) return;
      this.close(false);
    };
    doc.addEventListener("pointerdown", outside, true);
    this.stopOutside = () => doc.removeEventListener("pointerdown", outside, true);
    (this.checked.model ?? this.menu).focus();
  }

  private paint(): void {
    const { source } = this.host;
    // Drawn again on every change: the focus stays in the group it was in.
    const active = this.menu.ownerDocument.activeElement as HTMLElement | null;
    const inside = active && this.menu.contains(active) ? active.dataset.group : undefined;
    const now = source.current();
    this.menu.empty();
    this.checked = {};
    const running = this.host.running();
    if (running && (running.model !== now.model || running.reasoning !== now.reasoning))
      this.menu.createDiv({
        cls: "vam-model-menu-running",
        text: t(
          "ui.model_menu_running_0",
          `${this.nameOf(running.model).join(" ").trim()} · ${levelName(running.reasoning)}`
        )
      });
    this.paintModels(now);
    this.paintLevels(now);
    this.menu.createDiv({ cls: "vam-model-menu-foot", text: t("ui.model_menu_shared") });
    if (inside === "model" || inside === "level") (this.checked[inside] ?? this.menu).focus();
  }

  private paintModels(now: ModelChoice): void {
    const { source } = this.host;
    const available = source.models();
    const models = available.includes(now.model) ? available : [...available, now.model];
    const group = this.menu.createDiv({ attr: { role: "radiogroup", "aria-label": t("ui.model") } });
    const rows: { value: string; el: HTMLElement }[] = [];
    for (const provider of ["claude", "codex"] as const) {
      const own = models.filter(model => providerForModel(model) === provider);
      if (!own.length) continue;
      group.createDiv({ cls: "vam-model-menu-label", text: this.nameOf(own[0])[0] });
      for (const model of own) {
        const el = group.createEl("button", { cls: "vam-model-menu-row", attr: { type: "button" } });
        const [only, name] = this.nameOf(model);
        el.createSpan({ text: name || only });
        if (!available.includes(model))
          el.createSpan({ cls: "vam-model-menu-note", text: t("ui.current_model_is_unavailable") });
        rows.push({ value: model, el });
      }
    }
    this.radios("model", rows, now.model, model => source.setModel(model));
  }

  private paintLevels(now: ModelChoice): void {
    const { source } = this.host;
    this.menu.createDiv({ cls: "vam-model-menu-label", text: t("ui.model_menu_level") });
    const levels = source.levels(now.model);
    if (levels.length < 2) {
      this.menu.createDiv({ cls: "vam-model-menu-hint", text: t("ui.model_menu_level_fixed") });
      return;
    }
    const group = this.menu.createDiv({
      cls: "vam-model-menu-levels",
      attr: { role: "radiogroup", "aria-label": t("ui.model_menu_level") }
    });
    const rows = LEVELS.filter(level => levels.includes(level)).map(level => ({
      value: level,
      el: group.createEl("button", {
        cls: "vam-model-menu-level",
        text: levelName(level),
        attr: { type: "button" }
      })
    }));
    this.radios("level", rows, now.reasoning, level => source.setReasoning(level));
    this.menu.createDiv({
      cls: "vam-model-menu-hint",
      text: t(now.reasoning === "high" ? "ui.model_menu_level_high" : "ui.model_menu_level_0", levelName(now.reasoning))
    });
  }

  /** One radio group: Tab reaches the chosen one, the arrow keys choose the next or previous one. */
  private radios<T extends string>(
    group: "model" | "level",
    rows: { value: T; el: HTMLElement }[],
    current: T,
    pick: (value: T) => Promise<void>
  ): void {
    const at = rows.findIndex(row => row.value === current);
    rows.forEach(({ value, el }, index) => {
      el.dataset.group = group;
      el.setAttr("role", "radio");
      el.setAttr("aria-checked", String(index === at));
      if (index === at) this.checked[group] = el;
      el.setAttr("tabindex", index === Math.max(at, 0) ? "0" : "-1");
      el.addEventListener("click", () => {
        el.focus();
        if (value !== current) void pick(value);
      });
      el.addEventListener("keydown", event => {
        const down = event.key === "ArrowDown" || event.key === "ArrowRight";
        if (event.isComposing || (!down && event.key !== "ArrowUp" && event.key !== "ArrowLeft")) return;
        event.preventDefault();
        const next = rows[(index + (down ? 1 : -1) + rows.length) % rows.length];
        next.el.focus();
        if (next.value !== current) void pick(next.value);
      });
    });
  }
}
