import { t } from "../i18n";

/** The cell grid of a contact sheet: starting values with no evidence behind them (the sheet must stay under the 1568 px edge a model reads whole). */
export const SHEET_CELL_W = 380;
export const SHEET_CELL_H = 290;
export const SHEET_GAP = 6;
/** The band above each picture that carries its number: the number never covers any part of the picture. */
export const SHEET_BADGE_H = 34;
const SHEET_MAX_COLUMNS = 4;

/** Where a picture of `width` x `height` is drawn inside its cell (relative to the cell's top-left): whole, centred in the area under the number band. */
export function pictureRect(width: number, height: number): { x: number; y: number; w: number; h: number } {
  const areaH = SHEET_CELL_H - SHEET_BADGE_H;
  const scale = Math.min(SHEET_CELL_W / width, areaH / height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { x: Math.round((SHEET_CELL_W - w) / 2), y: SHEET_BADGE_H + Math.round((areaH - h) / 2), w, h };
}

/** Columns and rows for `count` cells: up to 4 across, rows as needed. */
export function sheetGrid(count: number): { columns: number; rows: number } {
  const columns = Math.max(1, count <= 4 ? Math.ceil(count / 2) : SHEET_MAX_COLUMNS);
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/**
 * One numbered contact sheet: the pictures (data URLs, in order) in a grid, each shown whole, shrunk to fit its cell under a band that carries its number `1..n`
 * (the model reads the numbers back; the number never covers the picture). Returns a JPEG data URL. An image that cannot be decoded leaves its cell empty with its number, so the
 * numbers still match the caller's list.
 */
export async function drawContactSheet(images: readonly string[], signal: AbortSignal): Promise<string> {
  const { columns, rows } = sheetGrid(images.length);
  const canvas = createEl("canvas");
  canvas.width = columns * SHEET_CELL_W + (columns + 1) * SHEET_GAP;
  canvas.height = rows * SHEET_CELL_H + (rows + 1) * SHEET_GAP;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(t("ui.context_ai_image_unavailable"));
  context.fillStyle = "#555";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < images.length; i++) {
    if (signal.aborted) throw new Error(t("ui.ai_task_cancelled"));
    const x = SHEET_GAP + (i % columns) * (SHEET_CELL_W + SHEET_GAP);
    const y = SHEET_GAP + Math.floor(i / columns) * (SHEET_CELL_H + SHEET_GAP);
    context.fillStyle = "#fff";
    context.fillRect(x, y, SHEET_CELL_W, SHEET_CELL_H);
    const image = createEl("img");
    const loaded = await new Promise<boolean>(resolve => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = images[i];
    });
    if (loaded && image.naturalWidth > 0 && image.naturalHeight > 0) {
      const at = pictureRect(image.naturalWidth, image.naturalHeight);
      context.drawImage(image, x + at.x, y + at.y, at.w, at.h);
    }
    context.fillStyle = "#000";
    context.fillRect(x, y, SHEET_CELL_W, SHEET_BADGE_H);
    context.fillStyle = "#ff0";
    context.font = "bold 26px sans-serif";
    context.textBaseline = "middle";
    context.fillText(String(i + 1), x + 8, y + SHEET_BADGE_H / 2 + 1);
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}
