// The topic chat's "this time" words for images and videos: only clear explicit phrases count.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { oneTimeMediaFrom: raw } = load('core/one-time-media.ts');
const oneTimeMediaFrom = text => ({ ...raw(text) });

test('one-time media: explicit zh-TW, zh-CN and en phrases map to off/on', () => {
  for (const text of ['這次不要找圖', '這次不要圖片', '這次不用圖', '这次不要找图', '这次不要图片', '研究一下，這次不用圖片', 'no images this time', 'research it without images', 'skip pictures'])
    assert.deepEqual(oneTimeMediaFrom(text), { visualMode: 'off' }, text);
  for (const text of ['這次不要影片', '这次不要视频', '這次不用找影片', 'no videos', 'without videos please'])
    assert.deepEqual(oneTimeMediaFrom(text), { videoMode: 'off' }, text);
  for (const text of ['這次要影片', '這次附影片', '附影片', '附上影片', '这次要视频', 'with videos', 'include youtube videos'])
    assert.deepEqual(oneTimeMediaFrom(text), { videoMode: 'on' }, text);
  for (const text of ['這次要找圖', '这次要图片', 'with images'])
    assert.deepEqual(oneTimeMediaFrom(text), { visualMode: 'on' }, text);
  assert.deepEqual(oneTimeMediaFrom('這次不要找圖，附影片'), { visualMode: 'off', videoMode: 'on' });
  assert.deepEqual(oneTimeMediaFrom('no images this time, with videos'), { visualMode: 'off', videoMode: 'on' });
});

test('one-time media: ordinary text, charts, and contradictions give nothing', () => {
  for (const text of ['', 'dig deeper', '深入研究這個主題', '這次不要圖表', '不要圖形化', '圖片很重要', '影片很長', 'images and videos are discussed', '不要附影片', '這次不要找圖，這次要找圖', 'without videos but with videos'])
    assert.deepEqual(oneTimeMediaFrom(text), {}, text);
});
