// Quick research takes the links out of the text and lists its pages at the end (core/quick-pages.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const replay = require('./support-replay.cjs');

const M = replay.loadSource('export { movePagesToEnd } from "./core/quick-pages";', { obsidian: S.obsidian }, { window: { setTimeout, clearTimeout } });

const PAGE = { url: 'https://www.example.org/pmc/PMC7812803/', title: 'Permissive selection followed by affinity-based proliferation of GC light zone B cells dictates cell fate' };
const NOTION = { url: 'https://notion.example/', title: 'Notion' };
const moved = detail => {
  const result = { summary: '', detail };
  M.movePagesToEnd(result, { input: {}, pages: [PAGE, NOTION], events: [], known: [], given: [], markers: [], language: 'zh-TW' });
  return result.detail.split('### ')[1];
};
test('quick research: the name of a page does not stay behind as words of the text', () => {
  const link = `[Permissive selection followed by affinity-based proliferation…](<${PAGE.url}>)`;
  const text = moved(`### 篩選\n先做寬容的篩選，保住多樣性。${link} 所以這是整體趨勢。\n\n再練一輪。${link}\n\n### 來源\n- ${link}`);
  assert.ok(!text.includes('Permissive'), text);
  assert.ok(text.includes('保住多樣性。所以這是整體趨勢。'), text);
  assert.ok(moved(`### A\n抓得牢的留下 [來源](<${PAGE.url}>)。\n`).includes('抓得牢的留下。'));
  // A long name that the next words take as their subject is no citation.
  for (const next of ['發現 B 細胞會競爭。', '是一篇好讀的論文。', '都指出同一件事。', 'introduced the idea.'])
    assert.ok(moved(`### A\n有篇論文值得看。${link} ${next}`).includes(`proliferation… ${next}`), next);
  // In doubt the words stay: a short name may be the subject, a link inside the sentence or alone in a list is what the text speaks of.
  assert.ok(moved(`### A\n有兩個工具。[Notion](${NOTION.url}) 可以共用筆記。`).includes('Notion 可以共用'));
  assert.ok(moved(`### A\n想多讀的人從 ${link} 開始。\n`).includes('Permissive selection'));
  assert.ok(moved(`### A\n值得讀的：\n- ${link}\n`).includes('Permissive selection'));
});
