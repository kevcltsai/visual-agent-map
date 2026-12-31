// What a shared map says outside its notes: the texts to translate, and VAM's own words on a card.
import type { ShareLanguage, SharePayload } from "./share-format";
import { attachTranslations, rebuildTranslationsForPayload, type AttachTranslationsOptions } from "./share-build";
import { cardWordIn, noteWordIn } from "./share-program-words";
import type { ShareMapText } from "./share-translate-leftover";

/** The words that stand on the map outside its cards, as the page shows them. */
export function mapTextsOf(payload: SharePayload): ShareMapText[] {
  const texts: ShareMapText[] = [];
  const add = (kind: ShareMapText["kind"], text: string | undefined): void => {
    if (text?.trim()) texts.push({ kind, text });
  };
  for (const item of payload.textNodes ?? []) add("text", item.text);
  for (const item of payload.summaries ?? []) add("bracket", item.text);
  for (const item of payload.boundaries ?? []) add("frame", item.label);
  for (const item of payload.relations ?? []) add("relation", item.description);
  for (const image of payload.images ?? []) {
    add("image", image.note);
    for (const anchor of image.anchors) add("anchor", anchor.note);
    for (const link of image.links ?? []) add("anchor-relation", link.description);
  }
  for (const item of payload.refs ?? []) add("reference", item.title);
  return texts;
}

/** What VAM says on a card its book leaves out, in each language of the file. */
function withCardWords(payload: SharePayload, from: ShareLanguage): SharePayload {
  const titled = new Map(payload.nodes.map(node => [node.title, node]));
  const nodes = payload.nodes.map(node => {
    const { outOfBook, translations } = node;
    if (!outOfBook || !translations) return node;
    const next = Object.entries(translations).map(([language, text]) => {
      const word = cardWordIn(
        outOfBook,
        from,
        language,
        title => titled.get(title)?.translations?.[language]?.title ?? title
      );
      return [language, word === undefined ? text : { ...text, outOfBook: word }] as const;
    });
    return { ...node, translations: Object.fromEntries(next) };
  });
  return { ...payload, nodes };
}

/** The payload with its translations, VAM's own words in the notes and on the cards included. */
export function translatePayload(
  payload: SharePayload,
  translation: AttachTranslationsOptions,
  from: ShareLanguage,
  dom: Parameters<typeof rebuildTranslationsForPayload>[2]
): ReturnType<typeof rebuildTranslationsForPayload> & { payload: SharePayload } {
  const built = rebuildTranslationsForPayload(payload.nodes, translation.pieces, dom, (text, to) =>
    noteWordIn(text, from, to)
  );
  return {
    ...built,
    payload: withCardWords(attachTranslations(payload, { ...translation, pieces: built.pieces }), from)
  };
}
