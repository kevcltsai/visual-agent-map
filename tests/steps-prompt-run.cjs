// Saved AI cards: how their Prompt is read (experiences/visual-map/prompt-run.ts) and the `ai-card` / `ai-run-*` /
// `ai-update-mode` frontmatter keys, which stay in existing notes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { fixture, obsidian } = S;

const pr = S.load('experiences/visual-map/prompt-run.ts');
const values = S.load('note-values.ts');
// Values from the vm-loaded modules carry another realm's prototypes: compare them as JSON.
const eq = (actual, expected, message) => assert.deepEqual(JSON.parse(JSON.stringify(actual === undefined ? null : actual)), expected, message);

const P = (extra = {}) => ({ prompt: 'p', aiCard: true, ...extra });

/** One new note in a fresh vault, under the name the tests use for it. */
async function harness(key) {
  const { repo, app, contents } = fixture('en');
  const MAP = 'Agent Workspace/Topics/map-a/Map.md';
  const mapDoc = { id: 'map-a', title: 'map-a', version: 1, nodes: [], viewport: { x: 0, y: 0, zoom: 1 } };
  await repo.ensureTopicFolders('Agent Workspace/Topics/map-a');
  await app.vault.create(MAP, S.core.serializeMap(mapDoc));
  const created = await repo.createNote(key, 'gpt-6-luna', mapDoc, MAP, 'workspace');
  await repo.updateNote(created.path, { prompt: `Prompt ${key}` });
  return { repo, app, node: () => created, raw: () => contents.get(created.path) };
}
const updatedOf = h => key => h.raw(key).match(/^updated:.*$/m)?.[0];

test('promptSourceLinks: only the source line; alias and heading forms; URL and plain names are skipped; duplicates dropped', () => {
  const prompt = ['Compare [[Not a source]]', '資料來源：[[A]]、[[B|alias]] [[C#Heading]] https://example.com [[A]]', '> sources: [[D]]', 'Sources：Plain name', '数据来源: [[E]]'].join('\n');
  eq(pr.promptSourceLinks(prompt), ['A', 'B', 'C', 'D', 'E']);
  eq(pr.promptSourceLinks('資料來源：https://example.com/x'), []);
  eq(pr.promptSourceLinks(''), []);
});

test('splitPrompt: the question and the source notes come apart; other "name: content" lines stay in the question', () => {
  eq(pr.splitPrompt('Why?\n資料來源：[[A]]、[[B]]'), { question: 'Why?', sources: ['A', 'B'] });
  eq(pr.splitPrompt('Why?\nFormat: bullets\nSources: [[A]], [[B|x]]'), { question: 'Why?\nFormat: bullets', sources: ['A', 'B'] });
  eq(pr.splitPrompt('Why?\n资料来源: [[A]]\n資料來源：[[A]]'), { question: 'Why?', sources: ['A'] }, 'a repeated link once');
  eq(pr.splitPrompt('Why?\nSources: Plain name'), { question: 'Why?\nSources: Plain name', sources: [] }, 'a source line with words stays');
  eq(pr.splitPrompt('Why?\n資料來源：https://e.com'), { question: 'Why?\n資料來源：https://e.com', sources: [] });
  eq(pr.splitPrompt(''), { question: '', sources: [] });
});

test('removeSection("Prompt") leaves a Prompt-looking callout inside a code fence alone', () => {
  const body = S.load('core/repository-note-body.ts', { obsidian });
  const note = [
    '## Current Summary', '', 'S', '',
    '```md', '> [!info]- Prompt', '> example in a code block', '```', '',
    '> [!info]- Prompt', '> Real question', ''
  ].join('\n');
  const out = body.removeSection(note, 'Prompt');
  assert.match(out, /```md\n> \[!info\]- Prompt\n> example in a code block\n```/);
  assert.equal(out.includes('Real question'), false);
});
