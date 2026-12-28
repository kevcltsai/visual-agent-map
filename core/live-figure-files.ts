import type { TFile, App } from "obsidian";

/**
 * A picture that can be tried out is three files: `x.png`, which the note shows everywhere, `x.dark.png`, the same picture for a dark
 * theme, and `x.figure.js`, the code of the figure. The code beside it is what makes a picture a figure.
 */
export interface FigureFiles {
  code: string;
  dark: string;
}

/** The files that belong to a picture if it is a figure, whether they exist or not; null for a file that cannot be one. */
export function figureFilesOf(picture: string): FigureFiles | null {
  if (!/\.png$/i.test(picture)) return null;
  const stem = picture.slice(0, -"png".length);
  return { code: `${stem}figure.js`, dark: `${stem}dark.png` };
}

/** What lies beside a picture that is a figure (`dark` can be missing); null for an ordinary picture. */
export function figureBeside(vault: App["vault"], picture: string): { code: TFile; dark?: TFile } | null {
  const files = figureFilesOf(picture);
  if (!files) return null;
  const [code, dark] = [files.code, files.dark].map(path => vault.getFileByPath(path));
  return code ? { code, ...(dark ? { dark } : {}) } : null;
}

/** The picture whose dark twin this file is by its name, or null. */
export const lightOf = (dark: string): string | null =>
  /\.dark\.png$/i.test(dark) ? `${dark.slice(0, -"dark.png".length)}png` : null;
