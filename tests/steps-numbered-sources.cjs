// core/numbered-sources.ts: a link beside a statement becomes a number, and the sources section lists the pages.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const { numberSources, standardTemplate, setSourceQuotes, linkPassages } = loadSource(`
export { numberSources } from "./core/numbered-sources";
export { standardTemplate } from "./ai/detail-templates";
export { setSourceQuotes } from "./core/source-quotes";
export { linkPassages } from "./core/source-check";
`);
const A = 'https://a.org/x';
const B = 'https://b.org/Foo_(bar)';
const run = (detail, own = '', language = 'zh-TW') => numberSources(detail, { language, template: standardTemplate(language), own });
/** The text above the sources section; the whole result must stay as it is when run again. */
const text = (detail, own) => {
  const out = run(detail, own);
  assert.equal(run(out, own), out, 'a second run changes nothing');
  return out.split('\n\n### 來源')[0];
};

test('a citation in brackets, after a sentence or alone in a sources column leaves only its number', () => {
  assert.equal(text(`甲（[A](${A})、[B](${B})）。乙（來源：[A](${A})）。`), '甲[^1][^2]。乙[^1]。');
  assert.equal(text(`文字。[A](${A})`), '文字。[^1]');
  assert.equal(text(`序列；[a.org](${A})較新的資料沒有查。`), '序列；[^1]較新的資料沒有查。');
  assert.equal(text(`| 名 | 值 | 出處 |\n|---|---|---|\n| 一 | 3（[A](${A})） | [B](<${B}>) |`), '| 名 | 值 | 出處 |\n|---|---|---|\n| 一 | 3[^1] | [^2] |');
  assert.equal(text(`Rents rose 3% ([A](${A})). Then fell. [B](<${B}>)`), 'Rents rose 3%[^1]. Then fell.[^2]');
  assert.equal(text(`> [!note] 甲\n> 乙（[A](${A})）。`), '> [!note] 甲\n> 乙[^1]。');
});

test('a number is never read as a link with the bracket after it', () => {
  assert.equal(text(`Rents rose. [A](${A})(2022)`), 'Rents rose.[^1] (2022)');
});

test('a link that is part of the sentence keeps its words', () => {
  assert.equal(text(`根據 [WHO](${A}) 的建議，每天 5 份。`), '根據 WHO[^1] 的建議，每天 5 份。');
  assert.equal(text(`公式出自[此文](${A})。`), '公式出自[^1]。');
  assert.equal(text(`See [the report](${A}) for U.S. data.`), 'See the report[^1] for U.S. data.');
  assert.equal(text(`- [工具](${A})：免費`), '- 工具[^1]：免費');
});

test('a source between two sentences is a citation when the note clearly cites that page elsewhere and never speaks of it', () => {
  // The note the owner sent a picture of.
  const table = (one, two) => `| 類型 | 是不是 |\n|---|---|\n| 收不回 | 是。${one} |\n| 心力 | 也涵蓋。${two} |`;
  assert.equal(text(`沉沒成本收不回。[OpenStax](${A}) 辨認時問一句：==都一樣？== 只有不同的成本才有關。[Wikipedia：Relevant cost](<${B}>)\n\n${table(`[OpenStax](${A})`, '[Arkes 與 Ayton](https://c.org/z)')}`), `沉沒成本收不回。[^1] 辨認時問一句：==都一樣？== 只有不同的成本才有關。[^2]\n\n${table('[^1]', '[^3]')}`);
});

test('a name that may be the subject, the answer or what a bracket lists stays, with its number', () => {
  assert.equal(text(`工具很多。[Notion](${A}) 適用於小團隊。[評測](<${B}>)`), '工具很多。Notion[^1] 適用於小團隊。[^2]');
  assert.equal(text(`Notion 有免費版。[Notion](${A})\n\n工具很多。[Notion](${A}) 適用於小團隊。`), 'Notion 有免費版。[^1]\n\n工具很多。Notion[^1] 適用於小團隊。', 'the note speaks of it');
  assert.equal(text(`- [Notion](${A})：協作\n\n有上限。[Notion](${A})\n\n有兩種選擇。[Notion](${A}) 適合多人。`), '- Notion[^1]：協作\n\n有上限。[^1]\n\n有兩種選擇。Notion[^1] 適合多人。', 'a list item is about it');
  assert.equal(text('訂房先比價。[Booking.com](https://www.booking.com) 可免費取消。'), '訂房先比價。Booking.com[^1] 可免費取消。');
  assert.equal(text(`誰開發的？[OpenAI](${A})`), '誰開發的？OpenAI[^1]');
  assert.equal(text(`兩家公司（[Google](${A})、[Meta](<${B}>)）都推出了模型`), '兩家公司（Google[^1]、Meta[^2]）都推出了模型');
});

test('the bare name of a source the note links elsewhere is a citation in a sources column only', () => {
  assert.equal(text(`甲（[Site A](${A})）。\n\n| 項目 | 出處 |\n|---|---|\n| Site A | Site A |`), '甲[^1]。\n\n| 項目 | 出處 |\n|---|---|\n| Site A | [^1] |');
  assert.equal(text(`甲（[NHS](${A})）（[NHS](${B})）。\n\n| 項目 | 出處 |\n|---|---|\n| 乙 | NHS |`), '甲[^1][^2]。\n\n| 項目 | 出處 |\n|---|---|\n| 乙 | NHS |', 'a name of two pages says neither');
});

test('nothing the note says is lost: an abbreviation in brackets, the content of a cell, the head of a table', () => {
  assert.equal(text(`世界衛生組織（WHO）建議每天 5 份（[WHO](${A})）。`), '世界衛生組織（WHO）建議每天 5 份[^1]。');
  assert.equal(text(`| 名次 | 工具 | 價格 |\n|---|---|---|\n| 1 | [Notion](${A}) | 免費 |`), '| 名次 | 工具 | 價格 |\n|---|---|---|\n| 1 | Notion[^1] | 免費 |');
  assert.equal(text(`| 模型 | 開發商 | 來源 |\n|---|---|---|\n| GPT | OpenAI | [OpenAI](${A}) |`), '| 模型 | 開發商 | 來源 |\n|---|---|---|\n| GPT | OpenAI | [^1] |');
  assert.equal(text(`甲（[Coto Academy](${A})）。\n\n| 項目 | Coto Academy | 出處 |\n|---|---|---|\n| 費用 | 3 | Coto Academy |`), '甲[^1]。\n\n| 項目 | Coto Academy | 出處 |\n|---|---|---|\n| 費用 | 3 | [^1] |');
  assert.equal(text(`票房各有出入（[Wikipedia](${A})）。\n\n| 來源 | 票房 |\n|---|---|\n| Wikipedia | 2.58 億 |\n| [The Numbers](<${B}>) | 2.54 億 |`), '票房各有出入[^1]。\n\n| 來源 | 票房 |\n|---|---|\n| Wikipedia | 2.58 億 |\n| The Numbers[^2] | 2.54 億 |', 'the first column says what the row is about');
});

test('a number the AI wrote itself is replaced: `[[1]](url)`', () => {
  assert.equal(text(`甲成長 3%。[[1]](${A})`), '甲成長 3%。[^1]');
});

test('left alone: code, headings, pictures and their credit, videos, lines that are only a link, bare addresses', () => {
  for (const line of [`\`[A](${A})\``, `\`\`\`\n甲（[A](${A})）\n\`\`\``, `### [A](${A})`, `![x](https://img.org/a.png)\n來源：[A](${A})`, `[![x](https://img.org/a.png)](${A})`, `看 [影片](https://youtu.be/abc) 示範`, `- [A 網站](${A})`, `[A](${A})`, '[[筆記]] 沒有連結', `網址是 ${A}`])
    assert.equal(run(line), line);
});

test("the user's own sentence keeps its link; a citation of an earlier run beside it still becomes a number", () => {
  const mine = `我照 [這份指南](${A}) 做過。`;
  assert.equal(run(mine, mine), mine);
  for (const own of [`我查過了。[我整理的表](${A})`, `| 1 | [我的餐廳](${A}) |`, `兩家（[我的公司](${A})、[對手](${B})）在比。`, `我的店（[官網](${A})）。`]) assert.equal(run(own, own), own);
  assert.equal(text(`我查過了。[我整理的表](${A}) 台灣約有 5 成。[b.org](<${B}>)`, `我查過了。[我整理的表](${A}) 台灣約有 5 成。`), `我查過了。[我整理的表](${A}) 台灣約有 5 成。[^1]`, 'link by link: a source added to the line leaves theirs');
  assert.equal(text(`甲（[表](${A})）。乙是新的（[表](${A})）。`, `甲（[表](${A})）。`), `甲（[表](${A})）。乙是新的[^1]。`, 'a new sentence citing the same page');
  assert.equal(text(`${mine}\n\n甲（[B](${B})）。`, `${mine}\n\n甲（[B](${B})）。\n\n### 來源\n\n- [B](${B})`), `${mine}\n\n甲[^1]。`, 'the note listed it as a source');
});

test('the sources section: the AI line of a cited page becomes its entry, others and older footnotes stay', () => {
  const out = run(`甲[^1]（[A](${A}#:~:text=x)）。乙（[B](${B})）\n\n### 來源\n\n- ${B}\n- [沒引用](https://c.org)\n- [A 長標題](${A})：官方\n\n[^1]: [舊](https://old.org)\n    原文：「x」 %%vam-q:12345678%%\n\n#### 先前研究的來源\n\n- [z](https://z.org)\n\n### 更新紀錄\n\nx\n`);
  assert.equal(out, `甲[^1][^2]。乙[^3]\n\n### 來源\n\n- [沒引用](https://c.org)\n\n[^1]: [舊](https://old.org)\n    原文：「x」 %%vam-q:12345678%%\n\n[^2]: [A 長標題](${A})：官方\n[^3]: [B](<${B}>)\n\n#### 先前研究的來源\n\n- [z](https://z.org)\n\n### 更新紀錄\n\nx\n`);
});

test('a page that has a footnote keeps that number; "nothing new" goes; a missing section comes before the log', () => {
  assert.equal(text(`甲[^2]乙（[A](${A})）。\n\n### 來源\n\n[^2]: [A](${A})`), '甲[^2]乙[^2]。');
  assert.equal(run(`甲（[A](${A})）。\n\n### 來源\n\n本次無新增內容。\n`), `甲[^1]。\n\n### 來源\n\n[^1]: [A](${A})\n`);
  assert.equal(run(`甲（[A](${A})）。\n\n### 更新紀錄\n\nx`), `甲[^1]。\n\n### 來源\n\n[^1]: [A](${A})\n\n### 更新紀錄\n\nx`);
});

test('the mark of an unchecked page moves from the sentence to the source', () => {
  assert.equal(text(`甲（[A](${A})）（來源未驗證）。`), '甲[^1]。');
});

test('with numbers, the page sentences stand under their source, and a source added to a sentence is a number too', () => {
  const page = '本季東區一樓店面平均月租為每坪 3,200 元。';
  const raw = '一樓店面每坪 3,200 元。';
  const numbered = run(`${raw}空置率 4.8%（[B](${B})）。\n\n### 來源\n\n- [B 報告](<${B}>)`);
  const linked = linkPassages(numbered, [{ sentence: { id: 's1', chapter: 2, raw, text: raw, sources: [] }, url: A, shown: [page] }], 'zh-TW');
  assert.match(linked, /\[a\.org\]\(https:\/\/a\.org\/x#:~:text=/);
  const out = setSourceQuotes(run(linked, raw), new Map([[A, [page]]]), 'zh-TW');
  assert.ok(out.startsWith('一樓店面每坪 3,200 元。[^2]空置率 4.8%[^1]。'), out);
  assert.match(out, /\[\^2\]: \[a\.org\]\(https:\/\/a\.org\/x\)\n {4}原文：「本季東區一樓店面平均月租為每坪 3,200 元。」/);
});

// The first full research after the numbers came back (2026-12-24) had names left in the text right before their number.
test('a source the note clearly cites goes also at the end of a cell or a line without a stop', () => {
  const wide = 'https://openstax.org/books/economics/2-1-how-individuals-make-choices';
  const econ = 'https://www.econlib.org/library/Columns/y2007/Whitman.html';
  assert.equal(text(`有代價。[OpenStax 2.1](${wide})\n\n也有反應。[Econlib](${econ})\n\n| 工具 | 錯 |\n|---|---|\n| 機會成本 | 漏掉等候時間 [OpenStax 2.1](${wide}) |\n| 規則 | 忽略後果 [Econlib](${econ}) |`), '有代價。[^1]\n\n也有反應。[^2]\n\n| 工具 | 錯 |\n|---|---|\n| 機會成本 | 漏掉等候時間[^1] |\n| 規則 | 忽略後果[^2] |');
  assert.equal(text(`他們的問題不同：[a.org](${A}#:~:text=x)`), '他們的問題不同：[^1]', 'a link the program put there');
});

test('a name that may be the subject or the answer is never taken: one name too many reads better than a sentence without one', () => {
  const clear = `有上限。[Notion](${A})`;
  for (const words of ['小團隊推薦', '改用', '例子取自', '開發商是', '得獎者包括', '最受歡迎的工具：', 'The winner was', 'Microsoft later bought']) assert.equal(text(`${clear}\n\n${words} [Notion](${A})`), `有上限。[^1]\n\n${words} Notion[^1]`);
  for (const [before, name, url, after] of [
    ['共有兩家公司。', 'OpenAI', 'https://openai.com/index/gpt-4-research', ' 在 2023 年推出 GPT-4。'],
    ['有兩類資料庫。', 'Neo4j', 'https://neo4j.com/docs/what-is-neo4j.html', ' 使用 Cypher。'],
    ['兩篇論文結論相反。', 'Loss aversion is not robust', 'https://a.org/z', ' 認為效果不穩。'],
    ['| 誰推出？ | 美國公司 ', 'Stripe', 'https://stripe.com/blog/payment-api-design', ' |'],
    ['| 誰推出？', 'Stripe', 'https://stripe.com/blog/payment-api-design', ' |']
  ]) assert.equal(text(`${before}[${name}](${url})${after}`), `${before}${name}[^1]${after}`);
});
