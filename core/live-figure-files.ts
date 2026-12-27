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

/** The picture whose dark twin this file is by its name, or null. */
export const lightOf = (dark: string): string | null =>
  /\.dark\.png$/i.test(dark) ? `${dark.slice(0, -"dark.png".length)}png` : null;
