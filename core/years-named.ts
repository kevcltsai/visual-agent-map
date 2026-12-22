/** The years a text names, and which of them it only compares with. */
const PERIOD =
  /(?<![\d.]|\d,)(?:19|20)\d\d(?:\s*[/–~-]\s*(?:(?:19|20)\d\d|\d\d)(?![\d/-])|\s*年?\s*(?:至|到|to|and)\s*(?:19|20)\d\d(?!\d))?(?![\d.,]*\d)/gi;
/** The years and seasons a text names, each once: 2025, 2025/26 (also written 2025-2026), 2019-2025 (also "2019 to 2025", 2019至2025年). */
export const periodsIn = (text: string): string[] => [
  ...new Set(
    [...text.normalize("NFKC").matchAll(PERIOD)].map(([period]) => {
      const worded = /年|至|到|to|and/i.test(period);
      const [from, to] = period.replace(/[\s年]/g, "").split(/[/–~-]|至|到|to|and/i);
      if (!to) return from;
      if (!worded && Number(to.slice(-2)) === (Number(from) + 1) % 100) return `${from}/${to.slice(-2)}`;
      return to.length === 4 ? `${from}-${to}` : from;
    })
  )
];
/** "較2031年", "compared with 2031", and what follows up to the next stop. */
const COMPARED =
  /((?:相較於|相较于|相較|相较|較|较|比|\bcompared (?:with|to))\s*(?:19|20)\d\d(?!\d)\s*年?度?)(?!\s*(?:\d|的))([^，。；;、\n]*)/gi;
const MOVES =
  /[增減减升降跌漲涨長长滑退縮缩多少高低]|\b(?:up|down|rose|fell|grew|gr[eo]w\w*|increas\w*|decreas\w*|declin\w*|drop\w*|higher|lower)\b/i;
/**
 * The years a text is about, without one it only compares with (較2031年減少2.4%): that is no year of its number, also when the text names no
 * other. 相較2031年市占僅3.1% gives a number of that year, so it stays.
 */
export const datesIn = (text: string): string[] =>
  periodsIn(
    text.replace(COMPARED, (all, _year: string, rest: string) =>
      /\d/.test(rest) && !MOVES.test(rest.replace(/\d[^]*/, "")) ? all : ` ${rest}`
    )
  );
/** The years a text compares with: 較2030年衰退21.4% gives 2030. */
export const comparedIn = (text: string): string[] => {
  const own = datesIn(text);
  return periodsIn(text).filter(year => !own.includes(year));
};
