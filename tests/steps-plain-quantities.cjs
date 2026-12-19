// A question tree may state no quantity its original does not, also one written in Chinese.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { load, obsidian, plain } = require("./support.cjs");
const { newQuantities } = load("core/plain-language/numbers.ts", { obsidian });

test("a Chinese quantity the original does not have is refused", () => {
  for (const [text, found] of [
    ["大約三成的人會遇到", ["30"]],
    ["要等五年", ["5"]],
    ["大約兩萬元", ["20000"]],
    ["省下百分之四十", ["40"]],
    ["漲了兩倍", ["2"]],
    ["每天花三十分鐘", ["30"]],
    ["七八成的家庭", ["70", "80"]],
    ["三分之一的錢", ["3", "1"]],
    ["兩萬五的費用", ["25000"]],
    ["3成的店", ["30"]]
  ])
    assert.deepEqual(plain(newQuantities("原版沒有數字。", text)).sort(), [...found].sort(), text);
});

test("words that only look like numbers are never refused", () => {
  for (const text of [
    "一個例子",
    "兩件事要分開看",
    "第一步先看收入",
    "這十分重要",
    "一年到頭都在忙",
    "三天兩頭出狀況",
    "過了一天",
    "兩人一起走",
    "百年老店",
    "千萬不要",
    "一成不變",
    "好幾十年",
    "數十萬元",
    "第三年",
    "一半的人"
  ])
    assert.deepEqual(plain(newQuantities("原版沒有數字。", text)), [], text);
});

test("the same value in digits and in Chinese is the same figure", () => {
  for (const [original, text] of [
    ["成功率 30%", "大約三成會成功"],
    ["大約三成會成功", "成功率 30%"],
    ["預算 20,000 元", "預算兩萬元"],
    ["預算兩萬元", "預算 2 萬元"],
    ["要 5 年", "要五年"],
    ["一年後", "1 年後"],
    ["百分之五十", "50%"]
  ])
    assert.deepEqual(plain(newQuantities(original, text)), [], `${original} / ${text}`);
});
