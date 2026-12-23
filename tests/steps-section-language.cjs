// The headings of a note are in the language of the text under them, also in the languages without an interface dictionary.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');
const { localLanguageOf, inTextLanguage } = load('ai/section-locale.ts');
const { localSectionNames } = load('i18n/section-names.ts');
const { canonicalDetail } = load('ai/result-utils.ts');
const { standardTemplate, sectionLookup } = load('ai/detail-templates.ts');
const { templateFromDetail, decidedTemplateFromDetail } = load('ai/detail-sections.ts');
const { BUILTIN_BLOCKS, builtinTemplateText } = load('core/blocks/builtin.ts');
const { parseTemplateBlock } = load('core/blocks/template-block.ts');
const { composeWriteback } = load('ai/note-writeback.ts');
const { carryForwardSources } = load('core/steps/task/carry-sources.ts');
const aliases = load('ai/section-aliases.ts');
const { noteLanguageFromBody } = load('core/content-language.ts');
const { isPureAiDetail } = load('core/detail-ai-hash.ts');

const TEXT = {
  ja: 'バジルは寒さに弱く、気温が10度を下回ると葉が黒くなる。CO2の濃度も成長に影響する。',
  ko: '바질은 추위에 약해서 기온이 10도 아래로 내려가면 잎이 검게 변한다.',
  es: 'La albahaca es una planta que no tolera el frío: cuando la temperatura baja de los 10 grados, las hojas se vuelven negras en pocas horas.',
  fr: "Le basilic est une plante qui ne supporte pas le froid : quand la température descend sous 10 degrés, les feuilles noircissent en quelques heures.",
  de: 'Basilikum ist eine Pflanze, die keine Kälte verträgt: Wenn die Temperatur unter 10 Grad fällt, werden die Blätter in wenigen Stunden schwarz.',
  pt: 'O manjericão é uma planta que não tolera o frio: quando a temperatura cai abaixo dos 10 graus, as folhas ficam pretas em poucas horas.',
  ru: 'Базилик не переносит холода: если температура опускается ниже 10 градусов, листья чернеют за несколько часов, и это видно сразу.',
  ar: 'الريحان نبات لا يتحمل البرد، وعندما تنخفض الحرارة إلى أقل من عشر درجات تسود أوراقه.',
  th: 'โหระพาไม่ทนความหนาว เมื่ออุณหภูมิต่ำกว่า 10 องศา ใบจะเปลี่ยนเป็นสีดำ',
  'zh-TW': '羅勒不耐寒，氣溫低於 10 度時葉子會在幾小時內變黑。日文叫做バジル。',
  vi: 'Húng quế không chịu được lạnh: khi nhiệt độ xuống dưới 10 độ, lá cây sẽ chuyển sang màu đen chỉ sau vài giờ.'
};
const UNSURE = {
  en: 'Basil is a plant that does not tolerate the cold: when the temperature falls below 10 degrees, the leaves turn black in a few hours.',
  it: 'Il basilico è una pianta che non tollera il freddo: quando la temperatura scende sotto i 10 gradi, le foglie diventano nere in poche ore.',
  nl: 'Basilicum is een plant die niet tegen de kou kan: als de temperatuur onder de 10 graden zakt, worden de bladeren binnen een paar uur zwart.',
  ca: 'L’alfàbrega és una planta que no tolera el fred: quan la temperatura baixa dels 10 graus, les fulles es tornen negres en poques hores.',
  gl: 'A albahaca é unha planta que non tolera o frío: cando a temperatura baixa dos 10 graos, as follas vólvense negras en poucas horas.',
  uk: 'Базилік не переносить холоду: якщо температура опускається нижче 10 градусів, листя чорніє за кілька годин.',
  bg: 'Босилекът не понася студ: когато температурата падне под 10 градуса, листата почерняват за няколко часа.',
  fa: 'ریحان سرما را تحمل نمی‌کند و وقتی دما به کمتر از ده درجه برسد برگ‌ها سیاه می‌شوند.',
  short: 'Le basilic.',
  empty: ''
};
const headings = text => text.split('\n').filter(line => line.startsWith('### ')).map(line => line.slice(4));

test('the language of a text is named only when the text settles it', () => {
  for (const [id, text] of Object.entries(TEXT)) assert.equal(localLanguageOf(`### Core conclusions\n\n${text}\n\n- https://example.com/the-cold-of-the-night`), id);
  for (const [id, text] of Object.entries(UNSURE)) assert.equal(localLanguageOf(text), undefined, id);
});

test('every built-in section has a name in every output language, none too long, and none twice in a structure', () => {
  const { validateTemplate } = load('ai/detail-templates.ts');
  for (const block of BUILTIN_BLOCKS.filter(item => item.category === 'template')) {
    const { template } = parseTemplateBlock(builtinTemplateText(block.id, 'en'), { id: block.id, name: block.id });
    for (const [id, text] of Object.entries(TEXT)) {
      const local = inTextLanguage(template, text);
      assert.equal(validateTemplate(local, []).length, 0, `${block.id} ${id}`);
      template.sections.forEach((section, index) => {
        assert.equal(localSectionNames(section.name).length, 10, section.name);
        assert.ok(id === 'zh-TW' || localSectionNames(section.name).includes(local.sections[index].name), `${id}: ${section.name}`);
        assert.equal(local.sections[index].role, section.role);
      });
      // Every local name finds its own section again, in the local and in the English structure.
      const lookup = sectionLookup(template);
      if (id !== 'zh-TW') local.sections.forEach((section, index) => assert.equal(lookup.get(section.name.toLocaleLowerCase()), index, `${block.id} ${id} ${section.name}`));
    }
  }
});

test('a Japanese detail gets Japanese headings, an English or Chinese one keeps its own', () => {
  const reply = `### Core conclusions\n\n${TEXT.ja}\n\n### Background and mechanism\n\nNo new content this time\n\n### Sources\n\n- https://example.com`;
  const written = canonicalDetail(reply, 'en');
  assert.deepEqual(headings(written), ['主な結論', '背景と仕組み', '見解の相違と限界', '次に調べたいこと', '情報源', '更新履歴']);
  assert.doesNotMatch(written, /No new|Core|Update log/);
  assert.match(written, /### 背景と仕組み\n\n今回、新しい情報はありません。/);
  assert.equal(canonicalDetail(written, 'en'), written, 'a second write changes nothing');
  assert.equal(headings(canonicalDetail(`### Core conclusions\n\n${UNSURE.en}`, 'en'))[0], 'Core conclusions');
  assert.equal(headings(canonicalDetail(`### 核心結論\n\n${TEXT['zh-TW']}`, 'zh-TW'))[0], '核心結論');
  for (const few of ['中文結論', 'バジル'])
    assert.equal(headings(canonicalDetail(`### Core conclusions\n\n${few}`, 'en'))[0], 'Core conclusions', 'a few words settle nothing');
  assert.equal(headings(canonicalDetail(`### Core conclusions\n\n${UNSURE.it}`, 'en'))[0], 'Core conclusions', 'not sure: left as it is');
  assert.deepEqual(headings(canonicalDetail(`### Core conclusions\n\n${TEXT['zh-TW']}`, 'en')), ['核心結論', '背景與機制', '不同看法與限制', '可以接著研究', '來源', '更新紀錄'], 'the AI wrote Chinese although another language was asked for');
});

test('a structure the user wrote keeps its names', () => {
  const own = { ...standardTemplate('en'), id: 'file:Mine' };
  assert.equal(headings(canonicalDetail(`### Core conclusions\n\n${TEXT.ja}`, 'en', own))[0], 'Core conclusions');
});

test('a rerun lines English and Japanese headings up as one section each', () => {
  const both = `### Core conclusions\n\n${TEXT.ja}\n\n### 主な結論\n\n葉は低温で傷む。\n\n### 更新履歴\n\n- 2026-01-01 作成`;
  assert.deepEqual(headings(canonicalDetail(both, 'en')).filter(name => /結論|Core/.test(name)), ['主な結論']);
  const now = new Date(2026, 11, 17);
  const old = canonicalDetail(`### Core conclusions\n\n${TEXT.ja}\n\n### Update log\n\n- 2026-01-01 作成`, 'en');
  for (const mode of ['merge', 'top']) {
    const aiDetail = mode === 'merge' ? old : `### Core conclusions\n\n${TEXT.ja}追記。\n\n### Sources\n\n- [a](https://example.com/a)`;
    const result = composeWriteback({ mode, oldDetail: old, aiDetail, summary: '要約', template: standardTemplate('en'), language: 'en', now });
    assert.ok(result.ok, mode);
    assert.deepEqual(headings(result.detail), headings(old), mode);
    assert.match(result.detail, /2026-01-01 作成\n- 2026-12-17/);
  }
});

test('sections the AI chose: the known ones are in the language of the text, its own stay', () => {
  const reply = `### 育て方のこつ\n\n${TEXT.ja}\n\n### Sources\n\n- https://example.com\n\n### Update log\n\n- 2026-12-17 作成`;
  const decided = decidedTemplateFromDetail(reply, 'en');
  const written = canonicalDetail(reply, 'en', decided.template);
  assert.deepEqual(headings(written), ['育て方のこつ', '情報源', '更新履歴']);
  assert.equal(templateFromDetail(written, 'en').template.sections.map(section => section.role).join(), 'none,sources,log');
});

test('the program still knows its own sections in every language', () => {
  for (const name of localSectionNames('Sources')) assert.ok(aliases.isNewSourcesHeading(name), name);
  for (const english of ['Worth researching next', 'Open questions to check'])
    for (const name of localSectionNames(english)) assert.ok(aliases.isOpenQuestionsHeading(name), name);
  for (const name of localSectionNames('Update log')) assert.ok(aliases.updateLogKeys().has(name.toLocaleLowerCase()), name);
  assert.equal(noteLanguageFromBody(canonicalDetail(`### Core conclusions\n\n${TEXT.ja}`, 'en')), 'en');
  assert.ok(isPureAiDetail({ detail: '今回、新しい情報はありません。' }));
  const carried = carryForwardSources(`### 主な結論\n\n${TEXT.ja}\n\n### 情報源\n\n- 新しい`, ['- https://example.com/old'], [], 'ja', standardTemplate('en'));
  assert.match(carried, /#### 以前の調査の情報源/);
});

test('the prompt asks for the AI’s own section names in the output language, only where the list is in another one', () => {
  const { aiDecidedNames } = load('core/steps/task/fragments.ts');
  const anchor = { kind: 'topic', text: 'Le basilic' };
  assert.match(aiDecidedNames('ja', anchor), /in Japanese/); assert.match(aiDecidedNames('same-as-input', anchor), /Le basilic/);
  for (const language of ['en', 'zh-TW', 'zh-CN']) assert.equal(aiDecidedNames(language, anchor), '');
});

test('a callout box without a title gets one in the language of the text', () => {
  const write = (body, language, oldDetail = '') => composeWriteback({ mode: 'merge', oldDetail, aiDetail: `### Core conclusions\n\n> [!summary]\n> ${body}\n\n${body}\n\n> [!warning] Mine\n> x`, summary: 's', template: standardTemplate(language), language, now: new Date(2026, 11, 17) }).detail;
  const titles = { ja: '要約', de: 'Zusammenfassung', 'zh-TW': '摘要' };
  for (const [id, title] of Object.entries(titles)) assert.match(write(TEXT[id], 'en'), new RegExp(`^> \\[!summary\\] ${title}$`, 'm'), id);
  assert.match(write(TEXT.ja, 'en'), /^> \[!warning\] Mine$/m, 'a title that is there stays');
  assert.match(write(UNSURE.en, 'en'), /^> \[!summary\]$/m, 'English keeps the box of Obsidian');
  assert.match(write(TEXT['zh-TW'], 'zh-TW'), /^> \[!summary\] 摘要$/m);
});

test('picture sources added to a note without a Sources section: the heading is in the language of the note', () => {
  const { addPictureSources } = load('core/book-pipeline/note-sections.ts');
  const entry = { href: 'https://a.example/1', entry: '[1](https://a.example/1)' };
  assert.match(addPictureSources('羅勒怕冷，氣溫低於十度葉子會變黑，冬天要移到室內。', [entry], 'zh-TW'), /^## 來源$/m);
  const ja = addPictureSources(TEXT.ja, [entry], 'en');
  assert.doesNotMatch(ja, /false|undefined/); assert.ok(ja.includes(`## ${load('i18n/section-names.ts').localSectionName('Sources', 'ja')}`));
});
