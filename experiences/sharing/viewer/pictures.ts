import type { SharePayload } from "../share-format";

/** Whether the file shows a picture, its own or one from the web: only then is there text in pictures to speak of. */
export const hasPictures = (data: {
  assets?: SharePayload["assets"];
  nodes: ReadonlyArray<{ detailHtml?: string }>;
}): boolean =>
  Object.values(data.assets ?? {}).some(value => typeof value === "string" && value.startsWith("data:image/")) ||
  data.nodes.some(node => /<img\b[^>]*\ssrc="https?:/i.test(String(node?.detailHtml ?? "")));
