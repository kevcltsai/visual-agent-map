import { amountsIn } from "../evidence-tokens";

/**
 * The numbers a plain text says that the original does not. A plain text may say fewer numbers but never a new one: the facts and
 * figures of a 白話版 are those of the original. Empty = the check passes.
 */
export function newNumbers(original: string, plain: string): string[] {
  const known = new Set(amountsIn(original));
  return [...new Set(amountsIn(withoutListMarkers(plain)))].filter(number => !known.has(number));
}

/** The "1." that numbers a list item is layout, not a figure: a retelling may turn steps into a list the original did not have. */
const LIST_MARKER = /^([ \t]*(?:[-*+][ \t]+)?)\d{1,2}[.)、][ \t]+/gm;
const withoutListMarkers = (text: string): string => text.replace(LIST_MARKER, "$1");

/**
 * {@link newNumbers} for a question tree, which also counts a quantity written in Chinese (三成, 五年, 兩萬元) as the number it
 * is. The original is read generously (every Chinese numeral), the new text narrowly: only what can hardly be anything but a
 * figure, so that 一個, 兩件事, 第一, 十分 or 一年到頭 are never refused.
 */
export function newQuantities(original: string, plain: string): string[] {
  const known = new Set([...amountsIn(original), ...amountsIn(inDigits(original, false))]);
  return [...new Set(amountsIn(inDigits(withoutListMarkers(plain), true)))].filter(number => !known.has(number));
}

const DIGITS: Record<string, number> = {
  ...{ 〇: 0, 零: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
};
const SMALL: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
const BIG: Record<string, number> = { 萬: 1e4, 万: 1e4, 億: 1e8, 亿: 1e8 };
const NUMERAL = "[〇零一二兩两三四五六七八九十百千萬万億亿]+";
/** A numeral has at least one digit or a 十: 百年 and 千萬 alone are words. */
const counts = (numeral: string): boolean => /[〇零一二兩两三四五六七八九十]/.test(numeral);

function valueOfNumeral(numeral: string): number {
  if (!/[十百千萬万億亿]/.test(numeral)) return Number([...numeral].map(char => DIGITS[char]).join(""));
  let total = 0;
  let section = 0;
  let digit = 0;
  let last = 1;
  for (const char of numeral) {
    if (char in DIGITS) {
      digit = DIGITS[char];
      if (!digit) last = 1;
    } else if (char in SMALL) {
      section += (digit || 1) * SMALL[char];
      last = SMALL[char];
      digit = 0;
    } else {
      total = (total + section + digit || 1) * BIG[char];
      section = 0;
      digit = 0;
      last = BIG[char];
    }
  }
  // 兩萬五 is 25,000 and 一百二 is 120: a last digit stands for the unit below the one before it.
  return total + section + (digit && last >= 100 ? digit * (last / 10) : digit);
}
/** 三五 and 七八 are two numbers (a range), 二〇二五 is one. */
const valuesOf = (numeral: string): number[] => {
  const range = /^(.*?)([一二兩两三四五六七八九])([二三四五六七八九])(.*)$/.exec(numeral);
  if (range && DIGITS[range[3]] > DIGITS[range[2]] && !/[〇零一二兩两三四五六七八九]/.test(range[1] + range[4]))
    return [range[2], range[3]].map(digit => valueOfNumeral(range[1] + digit + range[4]));
  return [valueOfNumeral(numeral)];
};

/** Set phrases that look like a quantity. */
const IDIOMS = /一年到頭|三天兩頭|三天两头|十萬火急|十万火急|三年五載|三年五载|十年寒窗|一成不變|一成不变/g;
/** Words after a numeral that make it a figure. A lone 一 (and a lone 兩 before time, money or people) is no figure. */
const UNITS =
  "成(?![為为功就立長长熟果分員员本])|倍|[%％]|年|個月|个月|天(?![兩两])|週|周|個星期|个星期|小時|小时|分鐘|分钟|秒|歲|岁|元|塊錢|块钱|美元|美金|日圓|日元|台幣|公里|公尺|公斤|公噸|公吨|坪|人";
const QUANTITY = new RegExp(
  `(?<![第幾几數数好])(百分之|千分之)?(${NUMERAL}|\\d+(?:\\.\\d+)?(?=成))(?:分之(${NUMERAL}))?(${UNITS})?`,
  "g"
);

/** The text with its Chinese quantities written in digits; `narrow`: only those that are surely a figure. */
function inDigits(text: string, narrow: boolean): string {
  return (narrow ? text.replace(IDIOMS, "　") : text).replace(
    QUANTITY,
    (all: string, share: string | undefined, numeral: string, of: string | undefined, unit: string | undefined) => {
      const arabic = /^\d/.test(numeral);
      if (!arabic && !counts(numeral)) return all;
      const tenths = unit === "成";
      if (narrow && !share && !of) {
        if (!unit && !/[萬万億亿]/.test(numeral)) return all;
        if (/^[一]$/.test(numeral) || (/^[兩两]$/.test(numeral) && !/^(?:成|倍)$/.test(unit ?? ""))) return all;
      }
      const values = arabic ? [Number(numeral)] : valuesOf(numeral);
      const written = values.map(value => String(tenths ? value * 10 : value)).join(" 到 ");
      const part = of ? valuesOf(of).join(" 到 ") : "";
      // "8 分之一": a space keeps the numbers apart, so each is compared.
      return ` ${part ? `${written} 分之 ${part}` : written} ${tenths ? "%" : (unit ?? "")}`;
    }
  );
}
