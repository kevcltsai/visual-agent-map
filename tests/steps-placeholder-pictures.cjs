// AI text on its way into a note: a picture that was only promised never becomes a broken one.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const { dropPlaceholderPictures: drop } = load('core/placeholder-pictures.ts', { obsidian });
const { intakeAiMarkdown, intakeAiMarkdownChecked } = load('ai/markdown-intake.ts', { obsidian });
const exists = target => ['a.png', 'attachments/b.png', '待補.png'].includes(target);

const gone = [
  '![羅勒葉緣因冷害變黑的樣子](待補)',
  '![羅勒葉緣因冷害變黑的樣子](%E5%BE%85%E8%A3%9C)',
  '![葉子](<待補圖片>)', '![x]()', '![x](#)', '![x](TODO)', '![x](placeholder.png)', '![x](圖片)', '![x](to-be-added.jpg "t")',
  '![x](https://via.placeholder.com/300)', '![x](https://example.org/a/placeholder.png)', '![x](missing.png)',
  '![[待補]]', '![[missing.png|300]]', '<img src="待補" alt="x">', '[![x](待補)](https://example.org)',
  '![x](//via.placeholder.com/9)', '![x](https://a.org/image-placeholder.svg)', '![x](insert.png?raw=true)', '[待補圖片]', '(Insert an image here: a black leaf)',
  '[圖片待補：葉緣變黑]', '（此處插入圖片：葉緣變黑）', '[Image placeholder: black leaf]', '> ![x](待補)', '- ![x](待補)'
];
for (const line of gone)
  test(`dropped with its line: ${line}`, () => {
    assert.equal(drop(`Before.\n\n${line}\n\nAfter.`, { exists }), 'Before.\n\nAfter.');
  });

const kept = [
  '![x](https://example.org/a.png)', '![x](a.png)', '![x](attachments/b.png "t")', '![[a.png]]', '![[a.png|300]]', '![x](待補.png)',
  '<img src="https://example.org/a.png">', '[![x](a.png)](https://example.org)', '![x](data:image/png;base64,AAAA)',
  '![x](https://cdn.example.com/todo-list.png)', '![x](//cdn.example.com/a.png)',
  '![x](a.png (title))', '![x](a.png =300x200)', '![x](a.png?raw=true)',
  '（圖三：此處放大顯示細胞壁）', '（圖中這裡放了三個杯子）', '[圖 2 這裡補充水分]', '（上圖這裡加入鹽的時間點）', '(Figure 3: the todo list screen)',
  '[待補：圖書館的資料]', '（加入圖書館會員）', '$n![k](n-k)!$ ways', '| ![x](a.png) | `![x](待補)` |', '[^1]: 圖片待補', '[ref]: https://example.org/待補.png',
  '`![x](待補)` is how it is written', '[待補](https://example.org)', '[1]', '（圖一是去年的葉子）', '待補：查一下價錢', '![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)'
];
for (const line of kept)
  test(`kept as it is: ${line}`, () => {
    const text = `Before.\n\n\n${line}  \n\nAfter.\n`;
    assert.equal(drop(text, { exists }), text, 'nothing to drop: byte for byte');
  });

test('code is never changed, and the words beside a dropped picture stay', () => {
  const fence = '```md\n![x](待補)\n```';
  assert.equal(drop(fence, { exists }), fence);
  assert.equal(drop('See ![x](待補) the leaf.', { exists }), 'See  the leaf.');
});

test('an indented block, <pre> and code over two lines are code; a picture below a list item is not', () => {
  for (const code of ['Text.\n\n    ![x](待補)\n\n    ![y](待補)\n\nEnd', '<pre>\n![x](待補)\n</pre>', 'Say `![x](待補)\nand` then']) assert.equal(drop(code, { exists }), code);
  assert.equal(drop('- item\n\n    ![x](待補)\n- next', { exists }), '- item\n\n- next');
  assert.equal(drop('It costs $5 and ![x](待補)$6.', { exists }).includes('待補'), false);
});

test('the time grows with the length of a line, not with its square', () => {
  for (const piece of ['a`', '![[a`', '![a', '$a', '![[', '![](a.png)<img ', '![[a', '（圖', '![[x($', '![]($$a']) {
    const time = count => {
      const start = process.hrtime.bigint();
      drop(`![[a.png]]${piece.repeat(count)}`, { exists });
      return Number(process.hrtime.bigint() - start);
    };
    // Four test shards run in parallel in CI, so one timing can be several times too slow. The fastest of many runs is the least
    // disturbed one: a linear run gets there within a few tries, a quadratic one (8x the length = 64x the time) never does.
    time(20000);
    let short = Infinity;
    for (let run = 0; run < 7; run++) short = Math.min(short, time(20000));
    let long = Infinity;
    for (let run = 0; run < 8 && !(long < short * 30); run++) long = Math.min(long, time(160000));
    assert.ok(long < short * 30, `${piece}: ${short} -> ${long}`);
  }
});

test('what the note already had stays, a placeholder excepted', () => {
  const old = '![mine](gone/photo.png)\n\n[圖片待補：我自己記的]';
  assert.equal(drop(old, { exists, old }), old);
  for (const own of ['<img src="att/gone.png">', '![x](https://example.org/a/placeholder.png)']) assert.equal(drop(own, { exists, old: own }), own);
  assert.equal(drop('![x](待補)', { exists, old: '![x](待補)' }), '');
});

test('without a vault to ask, a file name is left alone and a placeholder still goes', () => {
  assert.equal(drop('![x](photo.png)\n\n![y](待補)\n\nEnd'), '![x](photo.png)\n\nEnd');
});

test('a second pass changes nothing', () => {
  const once = drop(['Start', ...gone, ...kept, 'End'].join('\n\n'), { exists });
  assert.equal(drop(once, { exists }), once);
  for (const line of kept) assert.ok(once.includes(line), line);
});

test('both intakes of research text take them out', async () => {
  const text = 'A.\n\n![x](待補)\n\nB.';
  assert.ok(!intakeAiMarkdown(text, { kind: 'task-detail', compose: inner => `${inner}\n\n![y](待補)` }).includes('待補'));
  assert.ok(intakeAiMarkdown(text, { kind: 'task-detail', pictures: false }).includes('待補'), 'the book has its own rules');
  assert.ok(!(await intakeAiMarkdownChecked(text, { kind: 'chat-topic-detail' })).includes('待補'));
});
