import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { liveFigurePage } from "./frame";
import { readLiveFigureSpec, shownValue, type LiveFigureSpec } from "./spec";

/** No sign of life for this long: the figure is ended. */
const SILENT_MS = 1500;
/** Memory of the figure's process above which it is ended. An idle one takes about 90 MB. */
// Cut: says ui.live_figure_stopped
const MEMORY_LIMIT_KB = 700 * 1024;

interface FrameProcess {
  name: string;
  osProcessId: number;
}
interface Remote {
  app: { getAppMetrics(): { pid: number; memory: { workingSetSize: number } }[] };
  webContents: { getAllWebContents(): { mainFrame: { framesInSubtree: FrameProcess[] } }[] };
}
const remote = (): Remote | undefined => {
  try {
    return (window as unknown as { require?(name: string): { remote?: Remote } }).require?.("electron")?.remote;
  } catch {
    return undefined;
  }
};

let current: LiveFigure | undefined;
let count = 0;
/** One at a time: the figure that ran before ends. */
function takeOver(figure: LiveFigure): void {
  current?.end();
  current = figure;
}

/** The theme changed: the figure that runs is drawn anew in its colours. */
export function repaintLiveFigure(): void {
  current?.paintLook();
}

/** Ends the figure that runs in `root`, if one does. */
export function endFigureIn(root: Node): void {
  if (current && root.contains(current.host)) current.end();
}

/** One figure running in `host`. One at a time: starting another ends this one. `done` gets a line to show when it was ended for a fault. */
export class LiveFigure {
  private readonly frame: HTMLIFrameElement;
  private readonly watch: number;
  private readonly seen: IntersectionObserver;
  private last = Date.now();
  private checked = Date.now();
  private readonly win: Window;
  private spec: LiveFigureSpec | null = null;
  private values: Record<string, number> = {};
  private readonly inputs = new Map<string, () => void>();
  private said?: HTMLElement;
  private over = false;

  constructor(
    readonly host: HTMLElement,
    code: string,
    title: string,
    private readonly done: (fault?: string) => void
  ) {
    takeOver(this);
    this.win = host.win;
    const name = `vam-live-figure-${++count}`;
    this.frame = host.createEl("iframe", {
      cls: "vam-live-figure-frame",
      attr: { sandbox: "allow-scripts", name, title, tabindex: "-1" }
    });
    this.win.addEventListener("message", this.hear);
    this.frame.srcdoc = liveFigurePage(code);
    this.watch = this.win.setInterval(() => this.check(name), 500);
    // Scrolled away or its tab hidden: nothing runs that nobody sees.
    let shown = false;
    this.seen = new IntersectionObserver(([entry]) => {
      if (shown && !entry.isIntersecting) this.end();
      shown ||= entry.isIntersecting;
    });
    this.seen.observe(host);
  }

  end(fault?: string): void {
    if (this.over) return;
    this.over = true;
    if (current === this) current = undefined;
    this.win.clearInterval(this.watch);
    this.win.removeEventListener("message", this.hear);
    this.seen.disconnect();
    // First, while the keyboard is still where it was.
    this.done(fault);
    this.frame.remove();
  }

  private check(name: string): void {
    // Its tab went to another window: the frame began anew there.
    if (this.host.win !== this.win) return this.end();
    const now = Date.now();
    // Nobody could be heard: the page was hidden, or the computer slept since the last look.
    if (this.host.doc.hidden || now - this.checked > SILENT_MS) this.last = now;
    this.checked = now;
    if (Date.now() - this.last > (this.spec ? SILENT_MS : SILENT_MS * 3)) return this.end(t("ui.live_figure_stopped"));
    const electron = remote();
    // A note in a window of its own has other contents than the main window.
    const pid = electron?.webContents
      .getAllWebContents()
      .flatMap(contents => contents.mainFrame.framesInSubtree)
      .find(frame => frame.name === name)?.osProcessId;
    const used = electron?.app.getAppMetrics().find(item => item.pid === pid)?.memory.workingSetSize ?? 0;
    if (used > MEMORY_LIMIT_KB) this.end(t("ui.live_figure_stopped"));
  }

  private send(message: Record<string, unknown>): void {
    this.frame.contentWindow?.postMessage(message, "*");
  }

  private readonly hear = (event: MessageEvent): void => {
    if (event.source !== this.frame.contentWindow) return;
    const message = (event.data as { vamLiveFigure?: Record<string, unknown> } | null)?.vamLiveFigure;
    if (!message) return;
    if (message.kind === "beat") this.last = Date.now();
    else if (message.kind === "leave") this.end();
    else if (message.kind === "error") this.end(t("ui.live_figure_stopped"));
    else if (message.kind === "ready" && !this.spec) this.start(message.spec);
    else if (message.kind === "said" && this.said && typeof message.text === "string") {
      // Cut: inside, the figure's own one line; nothing the reader wrote
      if (this.said.textContent !== message.text) this.said.setText(message.text.slice(0, 200));
    } else if (message.kind === "drag" && this.spec) {
      this.drag(this.spec.drag.x, Number(message.x));
      this.drag(this.spec.drag.y, Number(message.y));
    }
  };

  private start(json: unknown): void {
    const spec = (this.spec = readLiveFigureSpec(json));
    if (!spec) return this.end(t("ui.live_figure_stopped"));
    this.last = Date.now();
    this.frame.setCssProps({ "--vam-live-figure-shape": `${spec.width} / ${spec.height}` });
    this.values = Object.fromEntries(spec.sliders.map(slider => [slider.id, slider.value]));
    if (spec.title) this.frame.title = spec.title;
    this.controls(spec);
    this.send({
      start: true,
      values: this.values,
      still: this.host.win.matchMedia("(prefers-reduced-motion: reduce)").matches,
      look: this.look()
    });
    // The button that was pressed is gone now: the keyboard goes on at the first control.
    // Not when the user went on to something else while the figure was starting.
    if (this.host.doc.activeElement === this.host.doc.body)
      this.host
        .querySelector<HTMLElement>(".vam-live-figure-controls :is(input, button)")
        ?.focus({ preventScroll: true });
  }

  /** Draws the figure in the colours of now. */
  paintLook(): void {
    if (this.spec) this.send({ look: this.look() });
  }

  private look(): Record<string, unknown> {
    const style = getComputedStyle(this.host);
    const colour = (name: string): string => {
      // A theme variable may be a formula: only a computed colour is one a canvas understands.
      const probe = this.host.createSpan();
      probe.setCssStyles({ color: `var(${name})` });
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    return {
      dark: this.host.doc.body.hasClass("theme-dark"),
      font: style.fontFamily,
      text: colour("--text-normal"),
      muted: colour("--text-muted"),
      background: colour("--background-primary"),
      accent: colour("--interactive-accent")
    };
  }

  private controls(spec: LiveFigureSpec): void {
    const panel = this.host.createDiv({ cls: "vam-live-figure-controls" });
    for (const slider of spec.sliders) {
      const row = panel.createEl("label");
      row.createSpan({ text: slider.label });
      const input = row.createEl("input", { type: "range", attr: { "aria-label": slider.label } });
      Object.assign(input, { min: String(slider.min), max: String(slider.max), step: String(slider.step) });
      const shown = row.createEl("output");
      const show = (): void => {
        input.value = String(this.values[slider.id]);
        const value = shownValue(slider, this.values[slider.id]);
        shown.setText(value);
        input.setAttribute("aria-valuetext", value);
      };
      input.addEventListener("input", () => this.set(slider.id, Number(input.value)));
      this.inputs.set(slider.id, show);
      show();
    }
    const row = panel.createDiv({ cls: "vam-live-figure-buttons" });
    for (const { id, button } of spec.buttons)
      row
        .createEl("button", { text: button, attr: { type: "button" } })
        .addEventListener("click", () => this.send({ run: id }));
    const back = row.createEl("button", {
      cls: "clickable-icon vam-live-figure-close",
      attr: { type: "button", "aria-label": t("ui.live_figure_close") }
    });
    setIcon(back, "image");
    back.addEventListener("click", () => this.end());
    this.said = panel.createDiv({ cls: "vam-live-figure-said", attr: { role: "status" } });
  }

  private set(id: string, value: number): void {
    this.values[id] = value;
    this.inputs.get(id)?.();
    this.send({ values: this.values });
  }

  private drag(id: string | undefined, part: number): void {
    const slider = this.spec?.sliders.find(item => item.id === id);
    if (!slider || !Number.isFinite(part)) return;
    this.set(
      slider.id,
      Math.min(slider.max, Math.max(slider.min, this.values[slider.id] + part * (slider.max - slider.min)))
    );
  }
}
