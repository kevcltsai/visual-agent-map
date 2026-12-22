import { getUiLanguage, t } from "../../i18n";
import { en, type TranslationKey } from "../../i18n/en";

/** The keys of each fixed text of the interface, so a pressed button is known without copying anything from the screen. */
let known: { language: string; keys: Map<string, string[]> } | null = null;
function keysOf(text: string): string | undefined {
  const language = getUiLanguage();
  if (known?.language !== language) {
    const keys = new Map<string, string[]>();
    for (const key of Object.keys(en) as TranslationKey[]) {
      const wording = t(key);
      if (/\{\d+\}/.test(wording)) continue;
      const same = keys.get(wording);
      if (same) same.push(key);
      else keys.set(wording, [key]);
    }
    known = { language, keys };
  }
  return known.keys.get(text)?.slice(0, 3).join("|");
}
const styleOf = (element: Element | null): string | undefined =>
  element ? Array.from(element.classList).find(name => /^vam-[a-z-]+$/.test(name)) : undefined;

/**
 * What was pressed, as VAM's code names it: the keys that have this wording, and the part of VAM it is in. Null for
 * anything outside VAM. A button that shows something of the user's (a map's name) has no key, so its text is never recorded.
 */
export function pressName(target: Element): string | null {
  const control = target.closest(
    "button, a, .menu-item, .clickable-icon, [role='button'], [role='menuitem'], .vam-node"
  );
  if (!control) return null;
  const part = control.closest("[class*='vam-']");
  const texts = control.matches(".vam-node") ? [] : [control.getAttribute("aria-label"), control.textContent];
  const key = texts.map(text => text && keysOf(text.trim())).find(Boolean);
  if (!part) return control.matches(".menu-item") && key ? `menu: ${key}` : null;
  const place = styleOf(part) ? `.${styleOf(part)}` : "VAM";
  return key ? `${key} in ${place}` : place;
}
