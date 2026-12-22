/** The years and months a text names. The program compares them as written; it never works out which number a year belongs to. */

/** Every year a text names, each on its own: 2025/26 names 2025 and 2026, 民國 114 年 names 2025. */
export function yearsIn(text: string): Set<string> {
  const out = new Set<string>();
  const plain = text.normalize("NFKC");
  for (const [, year, next] of plain.matchAll(
    /(?<!\d|\d[.,])((?:19|20)\d\d)(?!\d|[.,]\d)(?:\s*[/–-]\s*(\d\d)(?![\d/-]))?/g
  )) {
    out.add(year);
    if (next && Number(next) === (Number(year) + 1) % 100) out.add(String(Number(year) + 1));
  }
  for (const [, year] of plain.matchAll(/民[國国]\s*(\d{2,3})\s*年/g)) out.add(String(Number(year) + 1911));
  // 114年度, 114年3月: how a Taiwanese page writes the same without 民國.
  for (const [, year] of plain.matchAll(/(?<![\d.,])(1[01]\d)\s*年(?=\s*(?:度|底|第|\d{1,2}\s*月))/g))
    out.add(String(Number(year) + 1911));
  return out;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi;
const HAN = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];

/** The months a text names, as numbers: 3 月, 三月, March, 2031-03. "3 個月" is a length of time, "may" a verb. */
export function monthsIn(text: string): Set<number> {
  const plain = text.normalize("NFKC");
  const out = new Set<number>();
  for (const [, month] of plain.matchAll(/(?<![\d.,])(\d{1,2})\s*月/g)) out.add(Number(month));
  for (const [, month] of plain.matchAll(/(?<![一二三四五六七八九十])(十[一二]?|[一二三四五六七八九])月/g))
    out.add(HAN.indexOf(month) + 1);
  for (const [, month] of plain.matchAll(/(?<!\d)(?:19|20)\d\d[-/](0[1-9]|1[0-2])(?!\d)/g)) out.add(Number(month));
  for (const [name] of plain.matchAll(MONTH_NAMES))
    if (name !== "may") out.add(MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1);
  return out;
}
