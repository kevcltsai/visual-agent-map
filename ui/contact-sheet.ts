import { t } from "../i18n";

/** The cell grid of a contact sheet: starting values with no evidence behind them (the sheet must stay under the 1568 px edge a model reads whole). */
export const SHEET_CELL_W = 380;
export const SHEET_CELL_H = 290;
export const SHEET_GAP = 6;
const SHEET_MAX_COLUMNS = 4;

/** Columns and rows for `count` cells: up to 4 across, rows as needed. */
export function sheetGrid(count: number): { columns: number; rows: number } {
  const columns = Math.max(1, count <= 4 ? Math.ceil(count / 2) : SHEET_MAX_COLUMNS);
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/**
 * One numbered contact sheet: the pictures (data URLs, in order) in a grid, each shrunk to fit its cell with a badge `1..n` in the cell's top-left
 * corner (the model reads the numbers back). Returns a JPEG data URL. An image that cannot be decoded leaves its cell empty with its number, so the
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
      const scale = Math.min(SHEET_CELL_W / image.naturalWidth, SHEET_CELL_H / image.naturalHeight);
      const w = Math.max(1, Math.round(image.naturalWidth * scale));
      const h = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, x + Math.round((SHEET_CELL_W - w) / 2), y + Math.round((SHEET_CELL_H - h) / 2), w, h);
    }
    context.fillStyle = "#000";
    context.fillRect(x, y, 56, 40);
    context.fillStyle = "#ff0";
    context.font = "bold 30px sans-serif";
    context.textBaseline = "middle";
    context.fillText(String(i + 1), x + 8, y + 21);
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}
