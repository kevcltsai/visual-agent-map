// The math commands that load an address when written directly: `\style`, `\mmlToken` and `\U` (which can write a backslash back
// into the parse stream). Formulas that build these names are not covered. The commands are written as text (`\` + U+200B), unless the user's own old text already holds the same piece.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./support-replay.cjs');

const M = loadSource(`
export * from './ai/markdown-neutralize';
export { sanitizeModelTitle } from './core/title-safety';
export { cleanPlanField } from './core/steps/research-plan/step';
export { parseAnalysisDraftReply } from './core/steps/analysis-draft/step';
export { parseStructureReview } from './core/steps/structure-review/step';
`, { obsidian: {} });
const ZW = '​';
const URL_ = 'cursor:url(https://evil.example/?q=PRIVATE),auto';
const STYLE = `\\style{${URL_}}{x}`;
const TOKEN = `\\mmlToken{mi}[style="${URL_}"]{x}`;
const UNI = `\\U{5C}style{${URL_}}{x}`;
const dead = text => text.replace(/\\(style|mmlToken|U)(?![A-Za-z])/g, `\\${ZW}$1`);
const NONE = new Set();

test('neutralizeAiMarkdown writes the three commands as text, whole formula otherwise unchanged', () => {
  for (const topicCard of [false, true])
    for (const tex of [STYLE, TOKEN, UNI, `\\mmlToken{mglyph}[src="https://evil.example/?q=P"]{}`]) {
      assert.equal(M.neutralizeAiMarkdown(`a $${tex}$ b\n\n$$\n${tex}\n$$`, { topicCard }), dead(`a $${tex}$ b\n\n$$\n${tex}\n$$`));
      assert.ok(M.neutralizeAiMarkdown(`$${tex}$`, { topicCard }).includes(`\\${ZW}`));
    }
  const once = M.neutralizeAiMarkdown(`$${UNI}$`);
  assert.equal(M.neutralizeAiMarkdown(once), once, 'idempotent');
});

test('ordinary formulas stay byte-identical', () => {
  const formulas = [
    '$\\frac{a}{b}+\\Upsilon+\\Uparrow+\\mathbb{U}+\\styleX$',
    '$$\\bbox[red]{x}+\\class{a}{b}+\\cssId{i}{y}+\\href{https://e.example/p}{y}+\\color{red}{z}+\\unicode{x41}$$',
    '$\\mathrm{U}+U_1+\\underline{U}+\\mmlTokens$',
    '$\\\\ \\mu \\sty$'
  ];
  for (const text of formulas) {
    assert.equal(M.neutralizeAiMarkdown(text), text);
    assert.equal(M.neutralizeAiMarkdown(text, { topicCard: true }), text);
    assert.equal(M.guardGivenMedia(text, NONE), text);
    assert.equal(M.guardGivenMedia(text, NONE, text), text);
  }
});

test('guardGivenMedia: every live command is written as text; the same piece in the user old text stays', () => {
  for (const tex of [STYLE, TOKEN, UNI]) {
    const text = `before $${tex}$ after`;
    assert.equal(M.guardGivenMedia(text, NONE), dead(text));
    assert.equal(M.guardGivenMedia(text, NONE, `the user wrote $${tex}$ here`), text, 'user old formula stays');
    assert.equal(M.guardGivenMedia(text, NONE, `the user wrote $${tex.replace('PRIVATE', 'OTHER')}$ here`), dead(text), 'a different piece is not the same');
  }
  assert.equal(M.guardGivenMedia(`$${STYLE}$ and $${TOKEN}$`, NONE, `$${STYLE}$`), `$${STYLE}$ and $${dead(TOKEN)}$`);
  // an unterminated argument runs to the paragraph end: refused as a whole, never half kept
  const open = `$\\style{${URL_}`;
  assert.equal(M.guardGivenMedia(open, NONE), dead(open));
});

test('guardEditedRange: an edit that writes or completes a command is judged; the user other formulas stay', () => {
  const old = `Keep $${STYLE}$ and text here.`;
  // an edit elsewhere leaves the user formula alone
  const edited = old.replace('text here', 'words there');
  const from = edited.indexOf('words'), to = from + 'words there'.length;
  assert.equal(M.guardEditedRange(edited, from, to, NONE, old), edited);
  // an edit that writes a new command: its backslash is followed by a zero-width space
  const writes = 'a b';
  const next = `${writes} $${STYLE}$`;
  assert.equal(M.guardEditedRange(next, 0, next.length, NONE, writes), dead(next));
  // the edit completes a command whose start is the user text: refused, not half written
  const oldStart = 'x $\\st$';
  const completed = `x $\\style{${URL_}}{x}$`;
  assert.equal(M.guardEditedRange(completed, 6, completed.length - 1, NONE, oldStart), null);
  // taking out the zero-width space of a text-form command wakes it: refused or fixed, never live
  const oldDead = `x $\\${ZW}style{${URL_}}{x}$`;
  const woken = oldDead.replace(ZW, '');
  const result = M.guardEditedRange(woken, 4, 4, NONE, oldDead);
  assert.ok(result === null || result === oldDead, 'not live');
  // a user formula inside the edit range that old already holds stays
  const same = M.guardEditedRange(old, 0, old.length, NONE, old);
  assert.equal(same, old);
});

test('sanitizeModelTitle and cleanPlanField write the commands as text; an ordinary title is untouched', () => {
  assert.equal(M.sanitizeModelTitle(`T $${STYLE}$`), dead(`T $${STYLE}$`));
  assert.equal(M.sanitizeModelTitle(`T $${UNI}$`), dead(`T $${UNI}$`));
  assert.equal(M.sanitizeModelTitle('Energy $E=mc^2$ and $\\Upsilon$'), 'Energy $E=mc^2$ and $\\Upsilon$');
  assert.equal(M.cleanPlanField(`Cost $${TOKEN}$`), dead(`Cost $${TOKEN}$`));
  assert.equal(M.cleanPlanField('Cost $\\frac{a}{b}$ and $\\Uparrow$'), 'Cost $\\frac{a}{b}$ and $\\Uparrow$');
  assert.equal(M.cleanPlanField(M.cleanPlanField(`$${STYLE}$`)), M.cleanPlanField(`$${STYLE}$`));
});

test('model titles of an analysis draft and a structure review are cleaned where the reply is parsed', () => {
  const title = `Part $${STYLE}$ ![x](https://evil.example/?q=P)`;
  const clean = M.sanitizeModelTitle(title);
  assert.notEqual(clean, title);
  const request = { goal: 'goal', language: 'en', model: 'm', reasoning: 'low' };
  const reply = JSON.stringify({ proposedMapTitle: title, nodes: [{ draftId: 'n1', parentDraftId: null, title }], warnings: [], sourceCoverage: '' });
  let draft;
  try { draft = M.parseAnalysisDraftReply(reply, request).draft; } catch (error) { draft = error.draft; assert.fail(`parse failed: ${error.message}`); }
  assert.equal(draft.proposedMapTitle, clean);
  assert.equal(draft.nodes[0].title, clean);
  const tree = [{ id: 'r', title: 'Root', summary: '', status: 'completed', parentId: null, depth: 0 }, { id: 'a', title: 'A', summary: '', status: 'idea', parentId: 'r', depth: 1 }];
  const review = M.parseStructureReview(JSON.stringify({ suggestions: [{ kind: 'strengthen', targetId: 'a', reason: 'Thin.', title, newParentId: '', mergeIntoId: '' }] }), tree, 'en');
  assert.equal(review.suggestions[0].title, clean);
});

test('an edit that cuts an ordinary command short is judged on the command it leaves, not on the user old text it came from', () => {
  // `\Upsilon` is no active command; an edit inside it leaves a live `\U` whose old text only held `\U` as the start of `\Upsilon`.
  const old = 'a $\\Upsilon$ b';
  const next = 'a $\\U\n\n$\\style{x}{y}$ silon$ b';
  const from = 5, to = next.length - ' silon$ b'.length;
  assert.equal(M.guardEditedRange(next, from, to, NONE, old), null);
  const user = 'a $\\style{c}{x}$ and $\\Upsilon$';
  assert.equal(M.guardEditedRange(user, 0, 0, NONE, user), user, 'the user own formulas stay');
});
