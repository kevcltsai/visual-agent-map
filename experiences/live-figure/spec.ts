/** What a live figure says about itself, checked: it comes from code an AI wrote, so nothing in it is trusted. */
export interface FigureSlider {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string;
}
export interface FigureButton {
  id: string;
  button: string;
}
export interface LiveFigureSpec {
  title: string;
  width: number;
  height: number;
  sliders: FigureSlider[];
  buttons: FigureButton[];
  /** The sliders a drag on the picture moves. */
  drag: { x?: string; y?: string };
}

// Cut: inside, a figure with more controls than this is not one a reader can take in; the rules for writing one say so.
const MAX_CONTROLS = 6;
const text = (value: unknown, length: number): string =>
  typeof value === "string" ? value.trim().slice(0, length) : "";
const number = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

export function readLiveFigureSpec(json: unknown): LiveFigureSpec | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(String(json)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const sliders: FigureSlider[] = [];
  const buttons: FigureButton[] = [];
  for (const item of (Array.isArray(raw.controls) ? raw.controls : []).slice(0, MAX_CONTROLS) as unknown[]) {
    if (!item || typeof item !== "object") continue;
    const control = item as Record<string, unknown>;
    const id = text(control.id, 40);
    if (!/^[A-Za-z]\w*$/.test(id)) continue;
    const button = text(control.button, 40);
    if (button) {
      buttons.push({ id, button });
      continue;
    }
    const min = number(control.min, 0);
    const max = number(control.max, 1);
    if (max <= min) continue;
    const step = Math.max(number(control.step, (max - min) / 100), (max - min) / 1000);
    const value = Math.min(max, Math.max(min, number(control.value, min)));
    sliders.push({ id, label: text(control.label, 40) || id, min, max, step, value, unit: text(control.unit, 10) });
  }
  const drag = (raw.drag ?? {}) as Record<string, unknown>;
  const known = (id: unknown): string | undefined => sliders.find(slider => slider.id === id)?.id;
  return {
    title: text(raw.title, 80),
    width: Math.min(1000, Math.max(200, number(raw.width, 640))),
    height: Math.min(1000, Math.max(120, number(raw.height, 400))),
    sliders,
    buttons,
    drag: { x: known(drag.x), y: known(drag.y) }
  };
}

/** A slider's value as the reader sees it: as many decimals as its step has. */
export function shownValue({ step, unit }: FigureSlider, value: number): string {
  const decimals = Math.min(3, (String(step).split(".")[1] ?? "").length);
  return `${value.toFixed(decimals)}${unit && !/^[°%]/.test(unit) ? " " : ""}${unit}`;
}
