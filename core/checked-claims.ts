import type { AiResult, TaskContext } from "../ai/types";

const ZH_CHECKED = String.raw`已(?:經|经)?(?:打開|打开)?(?:核對|核对|查證|查证)(?:過|过)?`;
const ZH_DATA = String.raw`(?=[^，。；：、！？,;:!?|\n]{0,6}(?:數據|数据|資料|资料|來源|来源|事實|事实|數字|数字|證據|证据|圖片|图片|影片|视频))`;
/**
 * A research is written before the program compares it with its pages, so the writer cannot know that anything was checked. The words
 * that say so ("已核對的數據", "the checked data") go; what they stand before stays. Only right before a word for data or a source, and
 * never where they are a verb ("作者已核對數據") or the clause says there is none ("沒有已核對的證據" is true, "沒有證據" says more).
 */
const ZH = new RegExp(
  String.raw`${ZH_CHECKED}的${ZH_DATA}|(?<=^|[\s#>*|「（(，。；：、有無无到的項项個个])${ZH_CHECKED}${ZH_DATA}`,
  "gm"
);
const EN =
  /checked (?<=(?:^|[|#*>(]\s*|\b(?:the|these|some|only|with|found|has|have)\s)checked )(?=(?:data|sources?|facts?|figures?|numbers?|evidence)\b)/gim;

/** The clause up to the words says something is missing. */
const NONE =
  /(?:[沒没無无未缺]|\b(?:no|not|without|never)\b)(?<!(?:[沒没無无未缺]|\b(?:no|not|without|never)\b)[^，。；：、！？,;:!?|\n]*?(?:[沒没無无未缺]|\b(?:no|not|without|never)\b))[^，。；：、！？,;:!?|\n]*$/i;

export const withoutCheckedClaims = (text: string): string =>
  [ZH, EN].reduce(
    (now, words) => now.replace(words, (said: string, at: number) => (NONE.test(now.slice(0, at)) ? said : "")),
    text
  );

/**
 * A writer's reply without those words. A line of the note as it was, a heading the format asks for and a card whose own title is about
 * checking keep them.
 */
export function uncheckedResult(
  result: AiResult,
  context: Pick<TaskContext, "title" | "detail" | "summary" | "detailTemplate">
): AiResult {
  if (withoutCheckedClaims(context.title) !== context.title) return result;
  const before = new Set(`${context.detail ?? ""}\n${context.summary ?? ""}`.split("\n").map(line => line.trim()));
  const format = context.detailTemplate ? JSON.stringify(context.detailTemplate) : "";
  const clean = (text: string): string =>
    text
      .split("\n")
      .map(line => {
        const heading = /^\s*#{1,6}\s+(\S(?:.*\S)?|.(?=[\n\r\u2028\u2029]*$))\s*$/.exec(line)?.[1];
        return before.has(line.trim()) || (heading && format.includes(heading)) ? line : withoutCheckedClaims(line);
      })
      .join("\n");
  return {
    ...result,
    summary: clean(result.summary),
    detail: clean(result.detail),
    ...(result.preview === undefined ? {} : { preview: clean(result.preview) }),
    ...(result.claims ? { claims: result.claims.map(claim => ({ ...claim, text: clean(claim.text) })) } : {})
  };
}
