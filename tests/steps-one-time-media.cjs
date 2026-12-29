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

/** The two kinds of research got new names on 2026-12-28; what people type with the old ones means the same. */
const bothNames = said => [...new Set(said.flatMap(words => [words, words.replaceAll('快速研究', '淺研究').replaceAll('完整研究', '深度研究'), words.replaceAll('快速研究', '浅研究').replaceAll('完整研究', '深度研究')]))];

test('map chat: a request that names the quick research gets the quick one; asking about it, turning it down or naming the full one does not', () => {
  const { asksQuickResearch, withResearchKind, researchKindOf } = load('core/quick-research.ts');
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a'], title: '', direction: 'costs', mode: '' };
  const depth = words => (asksQuickResearch(words) ? 'fast' : 'normal');
  for (const words of bothNames(['快速研究：上網查清楚一週進台北一次要花多少錢', '幫我快速研究這張卡', '快速研究这三张', 'Quick research: what does it cost?', 'quickly research these',
    '分別快速研究這三張卡', '個別快速研究', '不用太細 快速研究就好', '不想花太久快速研究一下', '不用完整研究，快速研究就好', '快速研究就好，不用太仔細', '快速研究太平洋島國', "don't go deep, just quick research", '能不能快速研究這張', '改用快速研究', '各別做快速研究', '快速研究，不要找圖', '快速研究不同品牌的咖啡機', '不要太久，快速研究就好', 'quick research, no pictures',
    'not too deep, a quick research of these', '快速研究：請研究這些卡片：「完整研究法」「沒有來源」', 'please do a quick research on battery prices', '快速研究：請研究剛才建立的心智樹裡每一張還沒研究的卡片。']))
    assert.equal(depth(words), 'fast', words);
  for (const words of bothNames(['研究這張卡', '不要快速研究，查仔細一點', '這次不用快速研究', '不要用快速研究', '別只做快速研究，做完整研究', '快速研究和完整研究都做', 'no quick research', "don't do a quick research", 'research it quickly but well',
    '不需要快速研究，做仔細一點', '快速研究就不用了，查仔細一點', '快速研究不要，做詳細的', '快速研究太淺了，重新仔細研究一次', '快速研究太淺了，再查一次', '剛才的快速研究沒有核對來源，請幫我核對來源', '快速研究沒有核對來源，幫我核對', '快速研究 A，深入研究 B', 'quick research was too shallow, research it properly', 'Do not run the usual quick research', '這次不要再用快速研究',
    '快速研究這三張\n\n算了，不要快速研究了，查仔細一點', '快速研究這張\n\n改成仔細查，不要快速研究', 'quick research these\n\nactually no quick research, check it properly',
    '請不要對這張卡快速研究', '不要對這三張做快速研究', '不要把這張快速研究', '不能快速研究', '不希望快速研究', '我沒叫你快速研究', '取消快速研究',
    '快速研究先不要', '快速研究，不用', '快速研究？不要', 'quick research, no thanks', '已經快速研究過了，請上網查更仔細', '我做過快速研究了，現在要詳細一點',
    'you already did a quick research, now go deeper', '剛剛那個快速研究重做，要仔細一點', '剛才做的快速研究沒來源', '之前是快速研究，這次要仔細',
    '快速研究還不夠', '快速研究有錯', '快速研究漏了很多', '快速研究的結果有錯，重新研究', '對快速研究不滿意', "quick research can't be trusted",
    '比快速研究更仔細', '快速研究改成完整', 'more thorough than quick research', "I don't want you to do a quick research", 'rather than quick research, dig in',
    'skip the quick research', '請研究這些卡片：「快速研究法」', '研究「快速研究」是什麼意思']))
    assert.equal(depth(words), 'normal', words);
  const other = { kind: 'run_map_action', action: 'expand', nodeIds: ['a'], title: '', direction: '' };
  assert.equal('quick' in withResearchKind([other], true)[0], false);
  assert.equal(researchKindOf([other]), null);
  assert.equal(researchKindOf(withResearchKind([other, research], true)), 'quick');
  assert.deepEqual(JSON.parse(JSON.stringify(withResearchKind(withResearchKind([research], true), false))), [research]);
});
test('a full research compares its text with the pages only when the words of the request ask for a check', () => {
  const { withResearchKind, askedMedia, asksForCheck } = load('core/quick-research.ts');
  const { chatResearchRequest } = load('core/map-chat-plan.ts');
  const research = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a'], title: '', direction: '', mode: '' };
  const of = (words, quick = false) => withResearchKind([research], quick, askedMedia([words]))[0];
  for (const words of ['深度研究這張卡，再核對數字', '查證這三張', '检查来源对不对', '確認一下數字正確', 'do a full research and verify it', 'fact-check these cards', 'full research and check against the web', '深度研究，寫完和網頁比對', '研究這張並核對', '查清楚行情，再核對數字', '幫我做事實查核', '深度研究，請核對裡面的數字', '數字要核對清楚', '深度研究怎麼選咖啡機並核對數字', 'full research on what causes burnout and verify the numbers', '研究，不要找圖，核對數字',
    // Joined on, with or without what is checked, after a subject that has a "no" in it.
    '深度研究並核對', '研究並查證', '深度研究再核對', '深度研究 核對', '深度研究請核對', '深度研究，順便核對來源', '研究不同品牌的咖啡機並核對價格', '研究不動產行情並核對數字', '研究免疫系統並核對數字', '不要影片但要核對來源', "I don't need a table but verify the numbers",
    '深度研究，並做交叉比對', '請交叉比對來源', '交叉比對這三張', '幫我核對吧', '幫我核對卡片', '幫我核對一下', '核對結果', '寫完後核對', '研究這張，和網頁核對', '來源也要查證', '能不能核對一下', '研究兩者的差別並核對數字', '核對各省的數字', '核對特別重要的數字', '深度研究這張卡，數字幫我核對一下', '這張卡幫我核對一下', '所有數字都核對一遍', '研究完之後再核對', '能不能幫我核對', '幫我把這張卡核對一下', '把裡面的數字核對一下', '把來源都核對過一遍', '幫我把這幾張都核對過一次',
    'fact-check the content', 'verify the current prices', 'verify the important numbers', 'research the rental agreement and verify it', 'full research with a fact check', '這次研究要核對', '深度研究要核對', '深度研究這張卡要核對', '深度研究和核對這張卡', '研究完成後核對一下', '核對數字對不對', 'this research should be checked', 'research this and check it', '深度研究+核對', '做一次交叉比對', 'Do a deep research with fact-checking', '深度研究，要核對', '研究完核對數字',
    'deep research and fact check please', 'please verify the numbers', 'verify your answer', 'research this and check the facts', 'research it, then double-check every number', 'cross-check the sources']) {
    assert.equal(of(words).check, true, words);
    assert.equal(chatResearchRequest(of(words), () => ({})).check, true, words);
  }
  for (const words of ['深度研究這張卡', '深度研究，不用核對', '仔細查清楚', '研究健康檢查要做哪些項目', 'dig deeper into this', '深度研究：請研究這些卡片：「核對清單」', '深度研究，不用再核對', '不要幫我核對', '深度研究，核對，不用', "don't verify it", 'no need to fact-check', 'full research without checking the sources',
    '深度研究 AI 如何查證假新聞', '深度研究驗證碼怎麼運作', '深度研究怎麼驗證 AI 的答案', '醫院怎麼做審核', 'full research on how a financial audit works', 'full research on how journalists verify facts', '深度研究事實查核機構', '深度研究，這次不核對來源', '先不核對數字', '跳過核對數字', '取消核對', '不要花太多時間核對數字', '深度研究事實查核', '深度研究驗證來源的方法', 'full research, skip checking the sources',
    '核對就不用了', '我核對過一次了，幫我深度研究', '把核對的部分拿掉', '把這張卡重寫，不要核對', '核對以後再說', '核對之後再說', '先深度研究，以後再核對', '下次再核對', '改天再核對', '不用幫我核對', '核對我自己來就好', 'fact-check later', 'dont verify it', "research only, I'll verify it myself", '深度研究，不要順便核對', '深度研究不要順便核對', '深度研究，不用加核對', '不用同時核對', '不用你再核對', '不需要你再核對一次', '深度研究，核對先跳過', '核對，先跳過', '核對就免了', '核對先別做', '核對沒必要', '核對可以省略', '核對晚點再說', '我不要你核對', "don't bother with fact-checking", 'fact-checking is not needed', 'checking can be skipped', 'this research should not be checked', 'what should be checked', '研究記者要查證什麼', '先不要核對', '先別核對', '不用再核對了', '這次先不查證', '免核對', '略過核對', '不需要再交叉比對', '為什麼要核對來源', '這張卡已經核對過，幫我深度研究', '核對過了，再研究一次', '還沒核對過的卡', '研究查證的重要性', '研究如何採訪並查證新聞', '深度研究驗證機制', '研究合并報表審核制度', '查證假新聞的方法',
    'no need to double-check', 'research it but do not verify it', 'do full research, no fact-checking', 'research fact-checking organisations', 'how journalists interview and verify stories', 'why audit the numbers']) {
    assert.equal('check' in of(words), false, words);
    assert.equal(asksForCheck(words), false, words);
  }
  assert.equal('check' in of('淺研究，核對數字', true), false, 'a quick one goes by its own switch');
});
test('chat research is quick unless the words or the cards need a full one', () => {
  const { chatResearchKind } = load('core/quick-research.ts');
  const research = more => ({ kind: 'run_map_action', action: 'research_standard', nodeIds: ['a', 'b'], title: '', direction: '', mode: '', ...more });
  const kind = (said, { full = [], book = false, ...more } = {}) =>
    chatResearchKind([research(more)], [said].flat(), { book, hasFull: id => full.includes(id) });
  for (const words of bothNames(['研究這張卡', '研究這些卡片', '上網查一下', '幫我查這家店幾點開', 'research these', 'look it up', '研究，不要找圖', '研究這張心智圖', 'research open source licences', '研究，不用太仔細',
    '快速研究：請研究這些卡片：「甲」\n研究完成後：核對圖片來源', '研究「完整性與來源」',
    // The word is the subject here, not a wish.
    '研究短影片行銷', '研究正確的睡姿', '研究 AI 圖片生成的工具', '研究能量的來源', '研究健康檢查要做哪些項目', 'research video marketing', 'research renewable energy sources', '該不該買電動車？幫我查']))
    assert.equal(kind(words), 'quick', words);
  for (const words of bothNames(['完整研究這張卡', '完整研究：請研究這些卡片：「快速研究法」\n研究完成後：寫摘要', '查清楚', '核對這些數字', '檢查整張心智圖對不對', '研究並附上來源', '仔細查', '不要快速研究', 'research this with sources', 'verify the figures', '研究這張，要附來源', '研究並檢查數字對不對', 'research it and give me the sources']))
    assert.equal(kind(words), 'full', words);
  for (const words of bothNames(['研究這張，要有圖片', 'find a video about it', '研究，找影片', '研究，加上照片', '研究這張卡，附圖']))
    assert.equal(kind(words), 'quick', words);
  assert.equal(kind('完整研究，找影片', { videos: true }), 'full');
  assert.equal(kind('重寫這張卡', { rewrite: true, full: ['a'] }), 'full', 'a rewrite never makes a full research shorter');
  assert.equal(kind('重寫這張卡', { rewrite: true }), 'quick');
  assert.equal(kind('快速研究，找影片', { videos: true }), 'quick');
  assert.equal(kind('研究', { book: true }), 'full');
  assert.equal(kind('研究', { full: ['a', 'b'] }), 'full', 'all of them have one already');
  assert.equal(kind('研究', { full: ['a'] }), 'quick', 'the other card gets a quick one');
  assert.equal(kind('快速研究', { full: ['a', 'b'] }), 'quick', 'named: it is told that they stay');
  // A yes, or another try, goes on with the message before it.
  assert.equal(kind(['好', '好', '完整研究這張卡']), 'full');
  assert.equal(kind(['再試一次', '研究這張卡', '完整研究那張']), 'quick');
  // 深度 alone is a subject.
  for (const words of ['研究深度學習', '研究台灣海峽的水深度']) assert.equal(kind(words), 'quick', words);
});
test('pictures and videos asked for in words are looked for this time, in the quick research too', () => {
  const { askedMedia, withResearchKind } = load('core/quick-research.ts');
  const media = said => Object.keys(askedMedia([said].flat())).join(' ');
  for (const [words, want] of [
    ['研究，找影片', 'videos'], ['研究這張，要有圖片', 'images'], ['幫我找圖', 'images'], ['find a video about it', 'videos'], ['research it with pictures and videos', 'images videos'],
    [['好', '研究，加上照片'], 'images'],
    ['研究這張卡', ''], ['研究短影片行銷', ''], ['研究 AI 圖片生成的工具', ''], ['研究，不要找圖', ''], ['research it without pictures', ''], ['研究「找圖片的方法」', '']
  ]) assert.equal(media(words), want, String(words));
  const action = { kind: 'run_map_action', action: 'research_standard', nodeIds: ['a'], title: '', direction: '', mode: '' };
  const [done] = withResearchKind([action], true, { images: true, videos: true });
  assert.deepEqual([done.quick, done.images, done.videos], [true, true, true]);
  const [off] = withResearchKind([{ ...action, imagesOff: true }], true, { images: true });
  assert.equal(off.images, undefined, 'a no to pictures stays');
});

test('a subject is not a wish: 快速研究 by name stays quick whatever it is about, and only a judgement of it asks for more', () => {
  const { askedResearchKind } = load('core/quick-research.ts');
  for (const words of bothNames(['快速研究比特幣', '快速研究停車政策', '快速研究改善睡眠的方法', '快速研究兩者的差別', '快速研究之前的金融危機', '快速研究太陽能', '快速研究不鏽鋼鍋', '快速研究錯視', '快速研究沒落的產業', '快速研究錯誤訊息', '快速研究不動產投資', '快速研究漏水怎麼修', '快速研究已婚夫妻的財務', 'quick research cancel culture', 'quick research on what was left of Rome', 'quick research: no-code tools']))
    assert.equal(askedResearchKind(words), 'quick', words);
  for (const words of bothNames(['不用很完整，先研究就好', '研究深入學習', '研究新藥審核流程', '研究就好不用完整', 'research the full moon', '研究已經滅絕的動物', '研究一下咖啡']))
    assert.notEqual(askedResearchKind(words), 'full', words);
  for (const words of bothNames(['快速研究不夠', '快速研究太淺了', '快速研究的結果有錯', '快速研究有漏', '不要快速研究', '剛做過快速研究，再查', '快速研究過了', '比快速研究更好的', 'the quick research was wrong', 'not a quick research', 'after the quick research, go on', '快速研究，不用', '審核這張卡']))
    assert.equal(askedResearchKind(words), 'full', words);
});
