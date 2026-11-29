// P2.7-c (frontend 0-live, 798b8254): two cited notes of an OLD-FORMAT research note are renamed with Obsidian's "update
// links" prompt. VAM's write for one rename shifts the offsets Obsidian took for the other; the stale update then cuts
// into the progress line (`首次整合[[ph-A renamed|ph-A renamed]]p:detail:end -->`). The repair must restore the note
// with only the link targets renamed, for both dialog choices and both source-list shapes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, fixture, DEFAULT_SETTINGS, obsidian } = require('./support.cjs');

const quiet = { ...obsidian, Notice: class { setMessage() {} hide() {} } };
const { default: Plugin } = load('main.ts', { obsidian: quiet });

const TOP = 'Agent Workspace/Topics';
const A = `${TOP}/Plan Host/Notes/ph-A.md`, A2 = `${TOP}/Plan Host/Notes/ph-A renamed.md`;
const PF = `${TOP}/Pottery Firing Log/Notes/pf1.md`, PF2 = `${TOP}/Pottery Firing Log/Notes/pf1 renamed.md`;
const ORIG = fs.readFileSync(path.join(__dirname, 'fixtures', 'p27c-old-format-note.md'), 'utf8');
const ONELINE = ORIG.replace(/^- \[\^1\] (.*)\n- \[\^2\] (.*)\n- \[\^3\] (.*)$/m, '來源清單：[^1] $1；[^2] $2；[^3] $3');

async function harness(shape, alwaysUpdate) {
  const { app, repo, contents, files } = fixture('en', { linkIndex: true });
  repo.settings = { ...DEFAULT_SETTINGS, language: 'en', cliModel: 'cur-model' };
  let always = false;
  app.vault.getConfig = key => (key === 'alwaysUpdateLinks' ? always : undefined);
  repo.obsidianMayUpdateLinks();
  app.workspace = { getLeavesOfType: () => [], requestSaveLayout() {} };
  const plugin = new Plugin();
  const lines = [];
  Object.assign(plugin, { app, repo, settings: repo.settings, registerEvent: () => {}, logs: { appendLog: (...args) => lines.push(args.join(' ')) }, saveData: async () => {} });
  plugin.scheduleExternalReconciliation = () => {};
  plugin.views = () => [];
  for (const file of [A, `${TOP}/Plan Host/Notes/ph-B.md`, PF]) {
    await app.vault.createFolder(file.slice(0, file.lastIndexOf('/'))).catch(() => {});
    await app.vault.create(file, '---\nagent-map-node: true\ntitle: src\n---\nsource text');
  }
  const mapPath = await repo.createMap('M');
  const doc = await repo.readMap(mapPath);
  const note = await repo.createNote('P27c Synthesis', 'model-a', doc, mapPath, 'workspace');
  doc.nodes.push(note);
  await repo.saveMap(mapPath, doc);
  const mapId = doc.id;
  const text = shape.replaceAll('plan-host', mapId).replace(/^node-id: .*$/m, `node-id: ${note.id}`);
  contents.set(note.path, text);
  if (alwaysUpdate) always = true; // the dialog click turns the setting on before Obsidian writes
  return { app, repo, contents, files, plugin, note, lines };
}

/** What Obsidian collects when a rename starts: the spans of the links to the old file, in the note as it is then. */
function obsidianUpdater(h, oldLink, newLink) {
  const before = h.contents.get(h.note.path);
  const spans = [...before.matchAll(new RegExp(oldLink.replace(/[[\]/|.]/g, '\\$&'), 'g'))].map(m => [m.index, m.index + m[0].length]);
  assert.ok(spans.length > 0, `a link to ${oldLink}`);
  return () => h.app.vault.process(h.files.get(h.note.path), current => {
    let out = current;
    for (const [start, end] of [...spans].reverse()) out = out.slice(0, start) + newLink + out.slice(end);
    return out;
  });
}
async function rename(h, from, to) {
  const file = h.files.get(from);
  await h.app.vault.rename(file, to);
  await h.plugin.applyRenames([{ pair: [from, to], file, external: true }]);
}
const modified = h => h.repo.renameWatch.check(h.note.path, line => h.lines.push(line));

for (const [shapeName, shape] of [['bullets', ORIG], ['oneline', ONELINE]])
  for (const choice of ['Just once', 'Always update'])
    test(`P2.7-c old-format ${shapeName} / ${choice}: both stale updates are put back, text intact`, async () => {
      const h = await harness(shape, choice === 'Always update');
      const stale = [
        obsidianUpdater(h, `[[${A}|ph-A]]`, '[[ph-A renamed|ph-A renamed]]'),
        obsidianUpdater(h, `[[${PF}|pf1]]`, '[[pf1 renamed|pf1 renamed]]')
      ];
      await rename(h, A, A2);
      await rename(h, PF, PF2);
      const vam = h.contents.get(h.note.path);
      for (const write of stale) {
        await write();
        await modified(h);
      }
      const text = h.contents.get(h.note.path);
      assert.ok(text.includes('首次整合 Host A、Host B 與陶藝燒成參考卡，並標明關聯資料不足。\n<!-- visual-agent-map:detail:end -->'), text);
      assert.ok(text.includes(`[^1]: [[${A2}|ph-A]]%%vam-src:ph-A:e13f2c5d%%`), text);
      assert.ok(text.includes(`[^3]: [[${PF2}|pf1]]%%vam-src:pf1:2d654080%%`), text);
      assert.ok(!/\[\[(?:ph-A|pf1) renamed\|/.test(text) && !text.includes('首次整合[['), text);
      assert.equal(text, vam.replace(`[[${A}|ph-A]]`, `[[${A2}|ph-A]]`).replace(`[[${PF}|pf1]]`, `[[${PF2}|pf1]]`), 'only the renamed link targets differ from the note VAM wrote');
    });
