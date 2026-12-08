// Book kinds, P2: the card plan, the author rules, the checks, the image plan rewrite and the chapter body replace. No kind = byte-identical text.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support-replay.cjs');

const planText = load('core/book-pipeline/plan-text.ts');
const prose = load('core/book-pipeline/prose-checks.ts');
const noteSections = load('core/book-pipeline/note-sections.ts');
const settings = load('core/book-pipeline/settings.ts');
const cardPlan = load('core/steps/book-pipeline/card-plan.ts');

const plain = value => JSON.parse(JSON.stringify(value));
const request = { language: 'en', model: 'm', reasoning: 'low', thread: 'thread', settings: {}, materials: [], chapters: [{ place: 'preface', title: 'Intro' }, { place: 'chapter 1', title: 'Light' }], card: { id: 'n2', kind: 'chapter', chapter: 1, role: 'body', title: 'Light', summary: 's' }, previous: { position: 'preface', title: 'Intro', summary: 'sum' } };
const slot = i => ({ kind: 'painting', explains: `thing ${i}`, anchor: `point ${i}`, search: [`thing ${i}`, 'art'] });
const reply = images => JSON.stringify({ cover: { explains: 'x', search: ['a b', 'c d'] }, points: ['p1', 'p2', 'p3'], covers: 'c', entry: 'e', handoff: 'h', previous: 'p', next: '', images, checklist: [{ type: 'structure', text: 'Shape' }] });

test('card plan: no kind or an unknown kind renders exactly as before; figures and atlas append their text and their picture rule', () => {
  const plainPrompt = cardPlan.cardPlanStep.render(request);
  assert.equal(cardPlan.cardPlanStep.render({ ...request, kind: undefined }), plainPrompt);
  const figures = cardPlan.cardPlanStep.render({ ...request, kind: 'figures' });
  const atlas = cardPlan.cardPlanStep.render({ ...request, kind: 'atlas' });
  assert.match(figures, /figure book/); assert.match(figures, /one slot for each planned point/); assert.match(figures, /no item about the earlier ideas/);
  assert.match(atlas, /picture atlas/); assert.match(atlas, /6 slots/); assert.match(atlas, /only the best one is kept/); assert.match(atlas, /1 to 3 items/);
  const guide = cardPlan.cardPlanStep.render({ ...request, kind: 'atlas-guide' });
  assert.match(guide, /opening page of a picture atlas/); assert.match(guide, /always an empty list/); assert.ok(!guide.includes('For the preface, its covers and points are:'), 'no route / how-to-read preface line'); assert.match(guide, /1 to 3 content headings/);
  assert.ok(plainPrompt.includes('For the preface, its covers and points are:')); assert.ok(!atlas.includes('You decide how many and where'));
  assert.ok(plainPrompt.includes('You decide how many and where'));
  assert.equal(cardPlan.cardPlanStep.render({ ...request, kind: 'comic' }).includes('atlas'), false, 'an unknown kind adds nothing from the atlas block');
});

test('card plan: an atlas may plan 12 slots, a figure book and an illustrated book keep the cap of 8; the owner\'s own count wins', () => {
  const twelve = reply(Array.from({ length: 12 }, (_, i) => slot(i + 1)));
  assert.equal(cardPlan.cardPlanStep.parse(twelve, { ...request, kind: 'atlas' }).images.length, 12);
  assert.equal(cardPlan.cardPlanStep.parse(twelve, { ...request, kind: 'figures' }).images.length, 8);
  assert.equal(cardPlan.cardPlanStep.parse(twelve, request).images.length, 8);
  const owner = { ...request, kind: 'atlas', settings: { style: 'at most 5 pictures per chapter' } };
  assert.equal(cardPlan.cardPlanStep.parse(twelve, owner).images.length, 8, 'the owner\'s count (below the default cap) keeps today\'s rule');
});

test('author rules: no kind = unchanged text; the kind block comes last and overrides the full-read, earlier-ideas and closing rules', () => {
  const base = settings.bookAuthorRequirements({}, []);
  assert.equal(settings.bookAuthorRequirements({}, [], [], undefined, undefined), base);
  const atlas = settings.bookAuthorRequirements({}, [], [], undefined, 'atlas');
  assert.ok(atlas.startsWith(base)); assert.match(atlas, /Picture atlas[\s\S]*final[\s\S]*at most 300 characters[\s\S]*bold sentence[\s\S]*one question/);
  const guide = settings.bookAuthorRequirements({}, [], [], undefined, 'atlas-guide');
  assert.ok(guide.startsWith(base)); assert.match(guide, /Opening page of a picture atlas[\s\S]*no route/); assert.ok(!guide.includes('one question on a line of its own'));
  assert.ok(!guide.includes('exactly two short answers'), 'a guide without a chapter page has no choice rule');
  const page = settings.bookAuthorRequirements({}, [], [], { self: 'page', page: { title: 'P', covers: 'c', points: ['a'], owns: [], leaves: [] }, sections: [] }, 'atlas-guide');
  assert.match(page, /exactly two short answers/);
  const figures = settings.bookAuthorRequirements({}, [], [], undefined, 'figures');
  assert.ok(figures.startsWith(base)); assert.match(figures, /researched draft[\s\S]*### heading/);
});

test('checks: no kind = today\'s items; atlas has no planned-headings item; figures words it for text with figures', () => {
  const points = ['a', 'b', 'c'];
  assert.deepEqual(plain(prose.bookChecksFor(points, false)), plain(prose.bookChecksFor(points, false, undefined)));
  assert.equal(prose.bookChecksFor(points, false).length, prose.BOOK_CHECKS.length + 1);
  assert.equal(prose.bookChecksFor(points, false, 'atlas').length, prose.BOOK_CHECKS.length);
  const figures = prose.bookChecksFor(points, false, 'figures');
  assert.equal(figures.length, prose.BOOK_CHECKS.length + 1);
  assert.match(figures[figures.length - 1].text, /by its text together with its figures/);
  assert.match(prose.bookChecksFor(points, false)[prose.BOOK_CHECKS.length].text, /in its own words/);
});

test('length of a figure book or an atlas does not count a fence; no kind counts as before', () => {
  const chapter = 'Some words here.\n\n```mermaid\ngraph TD\n  A[alpha beta gamma] --> B[delta epsilon]\n```\n\nMore words.';
  assert.equal(settings.lengthBody(chapter), settings.lengthBody(chapter, 'illustrated'));
  assert.ok(settings.chapterLength(settings.lengthBody(chapter, 'figures'), 'words') < settings.chapterLength(settings.lengthBody(chapter), 'words'));
  assert.ok(!settings.lengthBody(chapter, 'atlas').includes('alpha'));
});

test('image plan rewrite: replaces only the image plan lines, renumbers 1..n, keeps the rest byte for byte, in the head\'s language; none without a head', () => {
  const prompt = planText.composeCardPrompt({ role: 'body', covers: 'c', entry: 'e', handoff: 'h', checklist: [{ id: 'C1', type: 'structure', text: 'Shape' }], images: [slot(1), slot(2), slot(3)], cover: { explains: 'cov', search: ['a b', 'c d'] } }, 'en');
  const out = planText.replaceImageSlots(prompt, [{ ...slot(9), index: 7 }, slot(8)]);
  const slots = planText.parseImageSlots(out);
  assert.deepEqual(plain(slots.map(s => [s.index, s.explains])), [[1, 'thing 9'], [2, 'thing 8']]);
  assert.equal(out.split('\n').filter(l => l.startsWith('- Image slot')).length, 2);
  const head = prompt.slice(0, prompt.indexOf('Image plan')); const tail = prompt.slice(prompt.indexOf('Acceptance checklist'));
  assert.ok(out.startsWith(head)); assert.ok(out.endsWith(tail));
  assert.equal(planText.replaceImageSlots(prompt, planText.parseImageSlots(prompt)), prompt, 'the same slots give the same Prompt');
  assert.equal(planText.replaceImageSlots('Role: x\nCovers: y', [slot(1)]), undefined);
  assert.match(planText.replaceImageSlots(prompt, []), /Image plan: none/);
  const zh = planText.composeCardPrompt({ role: 'body', covers: 'c', entry: 'e', handoff: 'h', checklist: [{ id: 'C1', type: 'structure', text: 'x' }], images: [slot(1)] }, 'zh-TW');
  assert.match(planText.replaceImageSlots(zh, [slot(2), slot(3)]), /圖位 2｜/);
});

test('chapter body replace: only the text before the sources, pictures section and hidden records changes; those stay byte for byte', () => {
  const tail = '## Sources\n\n- https://example.org/a\n\n> [!vam-book]- Proof\n> - x\n';
  const detail = `Old text.\n\n### Part\n\nMore old.\n\n${tail}`;
  const out = noteSections.replaceChapterBody(detail, 'New text.\n\n```mermaid\ngraph TD\n```\n');
  assert.equal(out, `New text.\n\n\`\`\`mermaid\ngraph TD\n\`\`\`\n\n${tail}`);
  assert.equal(noteSections.replaceChapterBody('Only text.\n', 'New.'), 'New.\n');
  const withImages = 'Text.\n\n### Images\n\n![a](https://example.org/a.png)\ncaption\n\n## Sources\n\n- s\n';
  assert.ok(noteSections.replaceChapterBody(withImages, 'X').endsWith('### Images\n\n![a](https://example.org/a.png)\ncaption\n\n## Sources\n\n- s\n'));
  assert.equal(noteSections.replaceChapterBody(detail, noteSections.chapterBody(detail)).split('## Sources')[1], tail.split('## Sources')[1]);
});
