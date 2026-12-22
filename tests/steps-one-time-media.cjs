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

test('map chat: 「A 要找圖，B 這次不要找圖」 keeps the pictures of the card that asked for them, without imagesOff in the reply', () => {
  const { applyUserImagesOff } = load('core/map-chat-plan.ts');
  const research = (id, fields) => ({ kind: 'run_map_action', action: 'research_standard', nodeIds: [id], title: '', direction: '', mode: '', ...fields });
  const of = (words, ...actions) => { const out = applyUserImagesOff(actions, words); return [out.actions.map(action => [action.images, action.imagesOff === true]), out.mixed]; };
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(of('研究 A 和 B，A 加上示意照片，B 這次不要找圖', research('a', { images: true }), research('b', { images: false }))), [[[true, false], [false, true]], true]);
  assert.deepEqual(plain(of('研究 A 和 B，這次不要找圖', research('a', { images: true }), research('b', { images: true }))), [[[false, true], [false, true]], false]);
});

test('map chat: a request that names the quick research gets the quick one; asking about it, turning it down or naming the full one does not', () => {
  const { applyUserQuickResearch } = load('core/quick-research.ts');
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a'], title: '', direction: 'costs', mode: '' };
  const depth = words => (applyUserQuickResearch([research], words)[0].quick === true ? 'fast' : 'normal');
  for (const words of ['快速研究：上網查清楚一週進台北一次要花多少錢', '幫我快速研究這張卡', '快速研究这三张', 'Quick research: what does it cost?', 'quickly research these'])
    assert.equal(depth(words), 'fast', words);
  for (const words of ['研究這張卡', '不要快速研究，查仔細一點', '這次不用快速研究', '不要用快速研究', '別只做快速研究，做完整研究', '快速研究和完整研究都做', 'no quick research', "don't do a quick research", 'research it quickly but well'])
    assert.equal(depth(words), 'normal', words);
  const other = { kind: 'run_map_action', action: 'expand', nodeIds: ['a'], title: '', direction: '' };
  assert.equal('quick' in applyUserQuickResearch([other], '快速研究')[0], false);
});
