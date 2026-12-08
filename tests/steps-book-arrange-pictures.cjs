// Book kinds, P3: the arrange-pictures step (reply parsing, prompt) and the contact sheet grid.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const arrange = load('core/steps/book-pipeline/arrange-pictures.ts');
const sheet = load('ui/contact-sheet.ts');

const reply = pictures => JSON.stringify({ pictures });
const request = { language: 'en', model: 'm', reasoning: 'low', chapter: JSON.stringify({ title: 'Brain', summary: 's' }), points: ['lobes', 'stem'], count: 6, titles: [], keepMin: 5, keepMax: 10, imageDataUrl: 'data:image/jpeg;base64,AAAA' };

test('arrange parse: keeps the model order; drops unknown, repeated, non-integer and empty-line entries and counts them', () => {
  const out = arrange.arrangePicturesStep.parse(reply([{ n: 4, shows: 'a lobe map' }, { n: 2, shows: 'a stem photo' }, { n: 4, shows: 'again' }, { n: 9, shows: 'no such cell' }, { n: 1.5, shows: 'half' }, { n: 3, shows: '  ' }, { n: '5', shows: 'string number' }, { n: 6, shows: 'last' }]), request);
  assert.deepEqual(JSON.parse(JSON.stringify(out)), { pictures: [{ n: 4, shows: 'a lobe map' }, { n: 2, shows: 'a stem photo' }, { n: 6, shows: 'last' }], dropped: 5 });
});

test('arrange parse: the line is one plain line (no marker brackets, markup or line breaks), capped; at most keepMax pictures', () => {
  const out = arrange.parseArranged(reply([{ n: 1, shows: '〔圖位 1〕 see\n<b>[x](http://e.com) `y` | z' + 'w'.repeat(400) }]), 6, 10);
  assert.ok(!/[〔〕<>[\]`|\n]/.test(out.pictures[0].shows));
  assert.ok(out.pictures[0].shows.length <= 200);
  const many = arrange.parseArranged(reply([1, 2, 3, 4, 5, 6].map(n => ({ n, shows: `s${n}` }))), 6, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(many.pictures.map(p => p.n))), [1, 2, 3]);
  assert.equal(many.dropped, 3);
});

test('arrange parse: a reply that is not JSON, has no list or only unusable entries throws; an empty list is the answer that no picture fits', () => {
  for (const raw of ['no json', '{"pictures":"x"}', reply([{ n: 99, shows: 'x' }])]) assert.throws(() => arrange.arrangePicturesStep.parse(raw, request));
  assert.equal(arrange.arrangePicturesStep.parse(reply([]), request).pictures.length, 0);
  assert.equal(arrange.arrangePicturesStep.parse('Here: ' + reply([{ n: 1, shows: 'ok' }]) + ' done', request).pictures.length, 1);
});

test('arrange render: the sheet is never in the prompt; the chapter, points and limits are, as data', () => {
  const prompt = arrange.arrangePicturesStep.render(request);
  assert.ok(!prompt.includes('AAAA'));
  assert.match(prompt, /6 candidate pictures/); assert.match(prompt, /between 5 and 10/); assert.match(prompt, /lobes/);
});

test('contact sheet grid: up to 4 across, enough rows for every cell', () => {
  const g = n => JSON.parse(JSON.stringify(sheet.sheetGrid(n)));
  assert.deepEqual(g(1), { columns: 1, rows: 1 });
  assert.deepEqual(g(2), { columns: 1, rows: 2 });
  assert.deepEqual(g(4), { columns: 2, rows: 2 });
  assert.deepEqual(g(5), { columns: 4, rows: 2 });
  assert.deepEqual(g(12), { columns: 4, rows: 3 });
  for (let n = 1; n <= 12; n++) assert.ok(g(n).columns * g(n).rows >= n);
});

test('sheet: a picture is drawn whole inside its cell below the number band, centred, whatever its shape', () => {
  for (const [w, h] of [[1280, 973], [100, 100], [4000, 300], [300, 4000], [1, 1]]) {
    const r = sheet.pictureRect(w, h);
    assert.ok(r.x >= 0 && r.y >= sheet.SHEET_BADGE_H, `${w}x${h}: nothing under the number band`);
    assert.ok(r.x + r.w <= sheet.SHEET_CELL_W && r.y + r.h <= sheet.SHEET_CELL_H, `${w}x${h}: inside the cell`);
    assert.ok(Math.abs(r.w / r.h - w / h) < 0.05 * (w / h) + 0.02 || Math.min(r.w, r.h) <= 2, `${w}x${h}: same shape`);
  }
});

test('arrange render: each numbered picture title is in the prompt as plain capped JSON, with the rule that a title names a small subject', () => {
  const prompt = arrange.arrangePicturesStep.render({ ...request, titles: ['巨蟹座細部 (GCT_Cancer_crab.jpg)', '[x](http://e.com)\n`bad` ' + 'w'.repeat(400)] });
  assert.match(prompt, /"n":1,"title":"巨蟹座細部 \(GCT_Cancer_crab\.jpg\)"/);
  const line = prompt.split('\n').find(l => l.includes('"n":2,"title"'));
  assert.ok(line && !/[`<>|]|\]\(/.test(line.replace(/\{\{.*$/, '')) , 'title is cleaned');
  assert.ok(line.length < 700, 'title is capped');
  assert.match(prompt, /use the title's name and never name something else/);
  assert.match(prompt, /clearly disagree/);
  assert.ok(!/never copy a name/.test(prompt), 'the old rule does not conflict');
});

test('arrange picture label: title plus the file name from the address, the original name for a thumbnail', () => {
  assert.equal(arrange.pictureLabel('巨蟹座細部', 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/GCT_Cancer_crab.jpg/250px-GCT_Cancer_crab.jpg'), '巨蟹座細部 (GCT_Cancer_crab.jpg)');
  assert.equal(arrange.pictureLabel('t', 'https://e.com/a/My%20Pic.png?x=1'), 't (My Pic.png)');
  assert.equal(arrange.pictureLabel('t', 'not a url'), 't');
});
