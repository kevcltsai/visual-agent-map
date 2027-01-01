/**
 * Styles in a shared file: only what is known to stay inside the page is kept. What a style does not need is not weighed:
 * every function and every `@` rule anywhere in it, also in a comment or in quotes, has to be one of the names below. So it
 * makes no difference where a browser lets a comment or a text end, and a name that browsers add later is not kept. No
 * obsidian import.
 */

/** Colors, gradients, sizes, shapes, movement and the questions a selector asks. None of them takes an address. */
const FUNCTIONS = new Set([
  ...["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "light-dark"],
  ...["linear-gradient", "radial-gradient", "conic-gradient", "-webkit-linear-gradient", "-webkit-radial-gradient"],
  ...["-moz-linear-gradient", "-moz-radial-gradient", "-o-linear-gradient", "-o-radial-gradient"],
  ...["-webkit-repeating-linear-gradient", "-webkit-repeating-radial-gradient", "-moz-repeating-linear-gradient"],
  ...["-moz-repeating-radial-gradient", "-o-repeating-linear-gradient", "-o-repeating-radial-gradient"],
  ...["sin", "cos", "tan", "asin", "acos", "atan", "atan2", "pow", "sqrt", "hypot", "log", "exp"],
  ...["repeating-linear-gradient", "repeating-radial-gradient", "repeating-conic-gradient", "-webkit-gradient"],
  ...[
    "from",
    "to",
    "color-stop",
    "calc",
    "min",
    "max",
    "clamp",
    "round",
    "mod",
    "rem",
    "abs",
    "sign",
    "minmax",
    "repeat"
  ],
  ...["fit-content", "var", "env", "attr", "counter", "counters", "symbols", "format", "tech", "local", "steps"],
  ...["cubic-bezier", "linear", "matrix", "matrix3d", "translate", "translatex", "translatey", "translatez"],
  ...["translate3d", "scale", "scalex", "scaley", "scalez", "scale3d", "rotate", "rotatex", "rotatey", "rotatez"],
  ...["rotate3d", "skew", "skewx", "skewy", "perspective", "blur", "brightness", "contrast", "drop-shadow"],
  ...["grayscale", "hue-rotate", "invert", "opacity", "saturate", "sepia", "circle", "ellipse", "inset", "polygon"],
  ...["path", "rect", "xywh", "not", "is", "where", "has", "host", "host-context", "slotted", "lang", "dir"],
  ...["nth-child", "nth-last-child", "nth-of-type", "nth-last-of-type", "selector", "media", "supports", "and", "or"]
]);
const AT_RULES = new Set([
  ...["media", "supports", "keyframes", "-webkit-keyframes", "font-face", "layer", "container", "property", "page"]
]);
/** `url(#arrow)`, a place on the page itself: the only address a style may name, written without anything else. */
const OWN_PLACE = /^[ \t\n]*(["']?)#[\w\-.:\u0080-\uffff]*\1[ \t\n]*\)/;
const FORBIDDEN = /(?:app|obsidian|file|capacitor):\/\/|javascript:|-moz-binding|behavior\s*:/;

/** `\75 rl` is `url` and `\-` is `-`; a break behind the sign joins two lines. */
function withoutEscapes(css: string): string {
  return css.replace(
    /\\(?:([\da-f]{1,6})[ \t\n]?|(\n)|([^]))/gi,
    (_all, hex?: string, line?: string, sign?: string) => {
      if (line) return "";
      if (!hex) return sign ?? "";
      const code = parseInt(hex, 16);
      return !code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? "\ufffd" : String.fromCodePoint(code);
    }
  );
}

function staysInside(css: string): boolean {
  if (FORBIDDEN.test(css)) return false;
  for (const match of css.matchAll(/@([\w-]*)/g)) if (!AT_RULES.has(match[1])) return false;
  // From the start of a word only: tried from each of its letters, one very long word would take minutes.
  for (const match of css.matchAll(/(?<![\w-])([\w-]+)\(/g)) {
    if (match[1] === "url" ? !OWN_PLACE.test(css.slice(match.index + 4)) : !FUNCTIONS.has(match[1])) return false;
  }
  return true;
}

/** A style that fetches or runs nothing, as it is written and as a browser takes it. */
export function cssIsInert(style: string): boolean {
  const css = style.replace(/\r\n?|\f/g, "\n");
  return staysInside(css.toLowerCase()) && staysInside(withoutEscapes(css).toLowerCase());
}
