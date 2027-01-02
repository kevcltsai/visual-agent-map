// The one way an AI result goes into a card's note (experiences/visual-map/ai-note-write.ts), over the real repository and with no view:
// every answer it gives, and that an answer other than "written" leaves the file byte for byte as it was.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, fixture, topicNote, obsidian, withMoves } = require('./support.cjs');
const { AiNoteWriter, NoteTextWriter, aiWriteRefusal } = load('experiences/visual-map/ai-note-write.ts', { obsidian });

async function setup(over = {}, writerOf = () => AiNoteWriter) {
  const { repo, app, contents } = fixture('en');
  const { path: note } = await topicNote(repo, 'Cost');
  await repo.updateNote(note, { summary: 'The cost.', detail: 'Rent is 12.' });
  const s = { repo, app, contents, note, order: [], changes: [], cleared: [], stopped: false, busy: false };
  s.raw = () => contents.get(note);
  s.read = await repo.readNote(note);
  s.writer = new (writerOf())({
    repository: () => repo,
    mutate: () => async work => { s.order.push('queue'); await work(); s.order.push('done'); },
    clearOtherHistory: origin => { s.order.push('clear'); s.cleared.push(origin); },
    ...over
  });
  s.job = (extra = {}) => ({
    path: note, origin: 'view', read: s.read,
    version: item => JSON.stringify([item.title, item.summary, item.detail, item.status]),
    stopped: () => s.stopped, busy: () => s.busy,
    content: () => ({ patch: { detail: 'Rent is 15.', aiDetail: 'follow-up' } }),
    written: change => { s.order.push('step'); s.changes.push(change); },
    ...extra
  });
  /** Nothing went into the file, no undo step was made and no other window lost its history. */
  s.untouched = async (extra, answer) => {
    const before = s.raw();
    const out = await s.writer.write(s.job(extra));
    assert.equal(out.answer, answer);
    assert.equal(s.raw(), before);
    assert.deepEqual([s.changes.length, s.cleared.length], [0, 0]);
    return out;
  };
  return s;
}

test('written: in the queue, then the undo step gets the note before and after, then the other windows forget their history', async () => {
  const s = await setup();
  const out = await s.writer.write(s.job());
  assert.equal(out.answer, 'written');
  assert.deepEqual([out.before.detail, out.after.detail], ['Rent is 12.', 'Rent is 15.']);
  assert.match(s.raw(), /Rent is 15\./);
  assert.deepEqual(s.order, ['queue', 'step', 'clear', 'done']);
  assert.equal(s.changes[0].before, out.before);
  assert.equal(s.changes[0].after, out.after);
  assert.deepEqual(s.cleared, ['view']);
});

test('edited: the user changed the card since the run read it', async () => {
  const s = await setup();
  await s.repo.updateNote(s.note, { summary: 'Mine now.' });
  await s.untouched({}, 'edited');
});

/** The card of `setup` has `detail`, its folder `AI` is renamed to `Models` and the note reads `now` by then. */
const renamedMeanwhile = async (detail, now) => {
  const s = await setup({}, () => load('experiences/visual-map/ai-note-write.ts', { obsidian }).AiNoteWriter);
  process.vamMovedPaths ??= new (load('core/moved-paths.ts').MovedPaths)();
  await s.repo.updateNote(s.note, { detail }); const read = await s.repo.readNote(s.note), started = s.raw();
  process.vamMovedPaths?.moved('AI', 'Models'); s.contents.set(s.note, started.replace(detail, now));
  assert.notEqual(s.raw(), started);
  return { s, answer: (await s.writer.write(s.job({ read }))).answer };
};
test('edited: a folder was renamed meanwhile, and words the user changed look a bit like its name', () => withMoves(async () => {
  for (const [detail, now] of [
    ['AI/learn/rest', 'AI/run/rest'], ['See AI/learn/rest.', 'See Models/learn/rest.'], ['one\nAI/learn\ntwo/rest', 'one\nAI/other\nthree/rest'],
    ['OpenAI/new/fast', 'OpenAI/old/fast'], ['[[AI/Cost|what it costs]]', '[[Models/Cost|what I pay]]'], ['[[AI/Cost]] is 12', '[[Models/Cost]] is 15']
  ]) {
    const { s, answer } = await renamedMeanwhile(detail, now);
    assert.equal(answer, 'edited', now); assert.ok(s.raw().includes(now), now);
  }
}));
test('written: a folder was renamed meanwhile, and only the links into it changed', () => withMoves(async () => {
  for (const [detail, now] of [['See [[AI/Cost]].', 'See [[Models/Cost]].'], ['See [[AI/Cost]].', 'See [[Cost]].'], ['[a](AI/My%20cost.md)', '[a](Models/My%20cost.md)']])
    assert.equal((await renamedMeanwhile(detail, now)).answer, 'written', now);
}));

test('edited: another note is at the path, whatever its text', async () => {
  const s = await setup();
  await s.untouched({ read: { ...s.read, topicId: 'another' } }, 'edited');
  await s.untouched({ read: { ...s.read, mapId: 'another' } }, 'edited');
});

test('edited: another run is on the card, also when it starts between the check and the write', async () => {
  const s = await setup();
  s.busy = true;
  await s.untouched({}, 'edited');
  s.busy = false;
  await s.untouched({ content: () => { s.busy = true; return { patch: { detail: 'late' } }; } }, 'edited');
});

test('edited: what the user types between the check and the write is never overwritten', async () => {
  const s = await setup();
  const { process } = s.app.vault;
  s.app.vault.process = function (file, change) {
    s.app.vault.process = process;
    s.contents.set(s.note, `${s.raw()}\ntyped just now\n`);
    return process.call(this, file, change);
  };
  assert.equal((await s.writer.write(s.job())).answer, 'edited');
  assert.match(s.raw(), /typed just now/);
  assert.doesNotMatch(s.raw(), /Rent is 15/);
  assert.equal(s.changes.length, 0);
});

test('locked: a card locked while the AI ran', async () => {
  const s = await setup();
  s.contents.set(s.note, s.raw().replace('---\n', '---\nai-locked: true\n'));
  await s.untouched({}, 'locked');
});

test('gone: the note is not there any more; the reading error comes along', async () => {
  const s = await setup();
  const { getAbstractFileByPath } = s.app.vault;
  s.app.vault.getAbstractFileByPath = file => (file === s.note ? null : getAbstractFileByPath.call(s.app.vault, file));
  const out = await s.untouched({}, 'gone');
  assert.ok(out.error);
});

test('stopped: before the write, and between the check and the write', async () => {
  const s = await setup();
  s.stopped = true;
  await s.untouched({}, 'stopped');
  s.stopped = false;
  await s.untouched({ content: () => { s.stopped = true; return { patch: { detail: 'late' } }; } }, 'stopped');
});

test('a note an earlier version made an AI card is refused with its own error, not an answer', async () => {
  const s = await setup();
  s.contents.set(s.note, s.raw().replace('---\n', '---\nliving-node-ownership: "x"\n'));
  const before = s.raw();
  await assert.rejects(s.writer.write(s.job()));
  assert.equal(s.raw(), before);
});

test('several reasons at once: a stop is told first, then a lock, then a change', () => {
  const changed = { read: 'a', now: 'b' };
  assert.equal(aiWriteRefusal({ owned: false, aiLocked: true, version: changed }), 'stopped');
  assert.equal(aiWriteRefusal({ owned: true, aiLocked: true, version: changed }), 'locked');
  assert.equal(aiWriteRefusal({ owned: true, version: changed }), 'edited');
  assert.equal(aiWriteRefusal({ owned: true, identity: changed }), 'edited');
  assert.equal(aiWriteRefusal({ owned: true }), undefined);
  // A run that writes a whole research says a stop last (its card is told what else kept it from being written).
  assert.equal(aiWriteRefusal({ owned: false, aiLocked: true, version: changed }, true), 'locked');
  assert.equal(aiWriteRefusal({ owned: false, version: changed }, true), 'edited');
  assert.equal(aiWriteRefusal({ owned: false }, true), 'stopped');
});

// ---- a whole new text: the three write-back ways ----------------------------------------------------------------------------------
const { standardTemplate } = load('ai/detail-templates.ts', { obsidian });
async function rewriting(mode, over = {}) {
  const s = await setup();
  const started = s.raw();
  s.backups = [];
  s.hooks = {
    readRaw: async () => { s.order.push('read'); return s.raw(); },
    backupNote: async (path, content) => { s.order.push('backup'); s.backups.push(content); return { ok: true, path: 'Backups/Cost.md' }; }
  };
  s.controller = new AbortController();
  s.stopNow = () => { s.stopped = true; s.controller.abort(); };
  const base = s.job;
  s.job = (extra = {}) => ({
    ...base(), mode, signal: s.controller.signal, hooks: s.hooks, unsure: null, stopToldLast: true, inQueue: true,
    raw: mode === 'fresh' ? { original: 'the file before the run', started } : null,
    text: () => ({ aiDetail: '### Core Insights\n\nRent is 15.', summary: 'New.', template: standardTemplate('en'), language: 'en' }),
    content: (_now, composed) => { s.order.push('content'); return { patch: { detail: composed.detail, aiDetail: 'rewrite' } }; },
    ...over, ...extra
  });
  // `untouched` tries the rewrite.
  s.writer.write = job => s.writer.rewrite(job);
  return s;
}

test('fresh: the file from before the run is backed up, then read again, then written; the queue is the caller\'s', async () => {
  const s = await rewriting('fresh');
  const out = await s.writer.rewrite(s.job());
  assert.equal(out.answer, 'written');
  assert.deepEqual(s.backups, ['the file before the run']);
  assert.deepEqual(s.order, ['read', 'backup', 'read', 'content', 'step', 'clear']);
  assert.match(s.raw(), /Rent is 15/);
});

test('backup_failed: without a backup the old text stays, and the user is told in words', async () => {
  const s = await rewriting('fresh');
  const failing = { ...s.hooks, backupNote: async () => ({ ok: false }) };
  assert.ok((await s.untouched({ hooks: failing }, 'backup_failed')).message);
  await s.untouched({ hooks: {} }, 'backup_failed');
  await s.untouched({ raw: null }, 'backup_failed');
  assert.equal(s.backups.length, 0);
});

test('backup_failed: a summary nobody knows the writer of is only replaced after its file was copied', async () => {
  const s = await rewriting('merge');
  await s.untouched({ unsure: 'the file', hooks: { ...s.hooks, backupNote: async () => ({ ok: false }) } }, 'backup_failed');
  await s.untouched({ unsure: 'the file', hooks: { ...s.hooks, backupNote: async () => { throw new Error('disk full'); } } }, 'backup_failed');
  assert.equal((await s.writer.rewrite(s.job({ unsure: 'the file' }))).answer, 'written');
  assert.deepEqual(s.backups, ['the file']);
});

test('fresh, edited: a file changed in any byte since the run marked it is neither backed up nor replaced', async () => {
  const s = await rewriting('fresh');
  s.contents.set(s.note, `${s.raw()}\nan extra line outside every section\n`);
  await s.untouched({}, 'edited');
  assert.equal(s.backups.length, 0);
});

test('fresh: a file changed while it was being backed up is not replaced', async () => {
  const s = await rewriting('fresh');
  const { backupNote } = s.hooks;
  s.hooks.backupNote = async (...args) => { s.contents.set(s.note, `${s.raw()}\ntyped meanwhile\n`); return backupNote(...args); };
  assert.notEqual((await s.writer.rewrite(s.job())).answer, 'written');
  assert.match(s.raw(), /typed meanwhile/);
  assert.doesNotMatch(s.raw(), /Rent is 15/);
});

test('a card locked, changed or stopped before a whole rewrite is not backed up either', async () => {
  const s = await rewriting('fresh');
  s.stopNow();
  await s.untouched({}, 'stopped');
  s.contents.set(s.note, s.raw().replace('---\n', '---\nai-locked: true\n'));
  await s.untouched({}, 'locked');
  assert.deepEqual([s.backups.length, s.order.includes('read')], [0, false]);
});

test('refused: an insert on top with nothing in it, and a finished text the caller\'s own check turns down', async () => {
  const s = await rewriting('top');
  assert.ok((await s.untouched({ compose: () => ({ ok: false, reason: 'nothing_added' }) }, 'refused')).message);
  const merge = await rewriting('merge');
  const out = await merge.untouched({ finalize: () => null }, 'refused');
  assert.equal(out.late, true);
  assert.equal((await merge.untouched({ allows: () => false }, 'edited')).late, true);
});

test('a write whose caller has nothing to write after all leaves the file, and one that says so keeps the other histories', async () => {
  const s = await setup();
  await s.untouched({ content: () => undefined }, 'refused');
  assert.equal((await s.writer.write(s.job({ keepsOtherHistories: true }))).answer, 'written');
  assert.deepEqual(s.cleared, []);
});

test('a backup the job asks for comes before everything else; when it fails nothing is read, written or queued', async () => {
  const s = await setup();
  await s.untouched({ backup: async () => false }, 'backup_failed');
  assert.deepEqual(s.order, []);
  await s.writer.write(s.job({ backup: async () => { s.order.push('backup'); return true; } }));
  assert.deepEqual(s.order.slice(0, 2), ['backup', 'queue']);
});

// ---- a change of the note's own text (the texts of a tab) -------------------------------------------------------------------------
async function texts() {
  const s = await setup();
  s.contents.set(s.note, `${s.raw().trimEnd()}\n\nTAB: old\n`);
  s.backups = [];
  s.host = {
    repository: () => s.repo,
    readRaw: async () => s.raw(),
    backupNote: async (_path, content) => { s.backups.push(content); return { ok: true }; },
    isLocked: raw => /^ai-locked: true$/m.test(raw)
  };
  s.texts = new NoteTextWriter(s.host);
  const tab = raw => /^TAB: (.*)$/m.exec(raw)?.[1];
  const put = (raw, text) => raw.replace(/^TAB: .*$/m, `TAB: ${text}`);
  s.type = change => s.contents.set(s.note, change(s.raw()));
  s.change = (extra = {}) => s.texts.change({
    path: s.note, name: 'Cost', build: raw => put(raw, 'new'), replaces: raw => tab(raw) !== undefined,
    putBack: (now, from, to) => (tab(now) === tab(from) ? put(now, tab(to)) : null), ...extra
  });
  s.stays = async (extra, answer) => {
    const before = s.raw();
    assert.equal((await s.change(extra)).answer, answer);
    assert.equal(s.raw(), before);
  };
  return s;
}

test('a text change is backed up, written, and undone and redone byte for byte', async () => {
  const s = await texts();
  const before = s.raw();
  const out = await s.change();
  const after = s.raw();
  assert.equal(out.answer, 'written');
  assert.equal(out.undo.name, 'Cost');
  assert.match(after, /TAB: new/);
  assert.deepEqual(s.backups, [before]);
  await out.undo.undo();
  assert.equal(s.raw(), before);
  await out.undo.redo();
  assert.equal(s.raw(), after);
});

test('undo of a note written again since takes back only the change; when its own text was changed since it refuses and leaves the note', async () => {
  const s = await texts();
  const { undo } = await s.change();
  s.type(raw => raw.replace('Rent is 12.', 'Rent is 99, says the user.'));
  await undo.undo();
  assert.match(s.raw(), /TAB: old/);
  assert.match(s.raw(), /Rent is 99, says the user\./);
  s.type(raw => raw.replace('TAB: old', 'TAB: mine'));
  const mine = s.raw();
  await assert.rejects(undo.redo());
  assert.equal(s.raw(), mine);
});

test('a text change answers why nothing was written: unchanged, locked, stopped, gone, backup_failed', async () => {
  const s = await texts();
  await s.stays({ build: raw => raw }, 'unchanged');
  await s.stays({ stopped: () => true }, 'stopped');
  assert.equal(s.backups.length, 0);
  s.host.backupNote = async () => ({ ok: false });
  await s.stays({}, 'backup_failed');
  s.host.backupNote = async () => { throw new Error('disk full'); };
  await s.stays({}, 'backup_failed');
  s.type(raw => raw.replace('---\n', '---\nai-locked: true\n'));
  await s.stays({}, 'locked');
  s.app.vault.getAbstractFileByPath = () => null;
  await s.stays({}, 'gone');
  await assert.rejects(s.texts.restore(s.note, raw => raw));
});

test('the lock is against the AI: the user\'s own change of a locked card is written', async () => {
  const s = await texts();
  s.type(raw => raw.replace('---\n', '---\nai-locked: true\n'));
  assert.equal((await s.change({ byUser: true })).answer, 'written');
});

test('a text change over a file that changed meanwhile is built again on the new text; one that never rests is left alone', async () => {
  const s = await texts();
  let typed = 0;
  s.host.backupNote = async () => { if (!typed++) s.type(raw => `${raw}typed meanwhile\n`); return { ok: true }; };
  assert.equal((await s.change()).answer, 'written');
  assert.match(s.raw(), /TAB: new\ntyped meanwhile/);
  s.host.backupNote = async () => { s.type(raw => `${raw}again ${typed++}\n`); return { ok: true }; };
  assert.equal((await s.change({ build: raw => raw.replace('TAB: new', 'TAB: third') })).answer, 'edited');
  assert.doesNotMatch(s.raw(), /TAB: third/);
});

test('a stop between the backup and the write keeps the text', async () => {
  const s = await texts();
  let stop = false;
  s.host.backupNote = async () => { stop = true; return { ok: true }; };
  await s.stays({ stopped: () => stop }, 'stopped');
});

test('the module stands below the features: no obsidian, no view, no feature', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'experiences/visual-map/ai-note-write.ts'), 'utf8');
  assert.deepEqual([...source.matchAll(/^import (?!type).* from ["']([^"']+)["']/gm)].map(match => match[1]), ['../../core/moved-paths', '../../core/ai-write-gate', '../../ai/note-writeback', '../../i18n']);
});

/** A card whose note names files of its own map in every way VAM and Obsidian give a new folder to: links, a picture, the cover, the lists of sources. */
test('renamed while AI works, u10 a card that lists its sources is rewritten whole: the new text is saved in the renamed map and its lists point there; a note the user changed is left as it is', () => withMoves(async () => {
  const old = process.env.VAM_TEST_OWN_DATA;
  const edits = { 'a source more': ['source-notes:\n', 'source-notes:\n  - Notes/Mine.md\n'], 'a source less': [/(source-notes:\n  - .*\n)  - .*\n/, '$1'], 'another source': [/(source-notes:\n  - .*)Source\.md/, '$1Mine.md'],
    'a word': ['12 a', '13 a'], 'the words of a link': ['|the cost]]', '|my cost]]'], 'where a link goes': ['Notes/Source|', 'Notes/Cost|'], 'a picture': ['/Assets/p.png]]\n\nEnd', '/Assets/q.png]]\n\nEnd'], 'a field of their own': ['cssclasses:', 'mine: yes\ncssclasses:'], 'the time': [/updated: .*\n/, 'updated: mine\n'] };
  // `when`: the map gets its new name before the AI answers, or while the note is being backed up. `typed`: what the user changes right after.
  const run = async ({ own, name, when = 'asked', typed, other }) => {
    if (own) process.env.VAM_TEST_OWN_DATA = '1'; else delete process.env.VAM_TEST_OWN_DATA;
    const { repo, app, contents } = fixture('en'), Writer = load('experiences/visual-map/ai-note-write.ts', { obsidian }).AiNoteWriter, what = JSON.stringify({ own, name, when, typed, other });
    const mapPath = await repo.createMap('Old name'), doc = await repo.readMap(mapPath), root = mapPath.replace(/\/Map\.md$/, ''), to = root.replace('Old name', name);
    const make = (title, over = {}) => repo.createNote(title, 'm', doc, mapPath, 'workspace', { summary: 'S.', ...over });
    const source = await make('Source'), second = await make('Second'), card = await make('Cost', { detail: `Rent is 12 a day, [[${root}/Notes/Source|the cost]].\n\n![[${root}/Assets/p.png]]\n\nEnd.` });
    await repo.updateMap(mapPath, map => { map.nodes.push(source, second, card); });
    await repo.updateNote(card.path, { sourcePaths: [source.path, second.path], referencePaths: [source.path] });
    contents.set(card.path, contents.get(card.path).replace('cssclasses:', `topic-cover: "[[${root}/Assets/p.png]]"\ncssclasses:`));
    const read = await repo.readNote(card.path), started = contents.get(card.path), now = card.path.replace(root, to);
    let kept, stranger;
    const rename = async () => {
      await app.vault.rename(app.vault.getAbstractFileByPath(root), to); process.vamMovedPaths?.moved(root, to);
      await new Promise(done => setTimeout(done, 2)); // The lists get a later stamp.
      await repo.replaceSourcePaths([source, second, card, { path: mapPath }].map(({ path: at }) => [at, at.replace(root, to)]));
      contents.set(now, contents.get(now).split(`${root}/`).join(`${to}/`)); // Obsidian's own part: the links.
      if (typed) { const before = contents.get(now); contents.set(now, before.replace(...edits[typed])); assert.notEqual(contents.get(now), before, `${what}: it is there to change`); }
      kept = contents.get(now);
      if (!other) return;
      const again = await repo.createMap('Old name'), theirs = await repo.readMap(again);
      assert.equal(again, mapPath, 'the new map stands where the old one was');
      stranger = await repo.createNote('Cost', 'm', theirs, again, 'workspace', { summary: 'Another map.', detail: 'Another text.' });
      assert.equal(stranger.path, card.path); stranger = contents.get(card.path);
    };
    if (when === 'asked') await rename();
    const out = await new Writer({ repository: () => repo, mutate: () => work => work(), clearOtherHistory() {} }).rewrite({
      path: card.path, origin: 'view', read, version: item => JSON.stringify([item.title, item.summary, item.detail]), stopped: () => false, busy: () => false, written() {},
      mode: 'fresh', signal: new AbortController().signal, unsure: null, inQueue: true, raw: { original: started, started },
      hooks: { readRaw: async at => contents.get(at) ?? contents.get(now), backupNote: async () => { if (when === 'backup') await rename(); return { ok: true, path: 'Backups/Cost.md' }; } },
      text: () => ({ aiDetail: '### Core Insights\n\nRent is 15.', summary: 'New.', template: standardTemplate('en'), language: 'en' }), content: (_now, composed) => ({ patch: { detail: composed.detail, aiDetail: 'rewrite' } })
    });
    const after = contents.get(now);
    if (other) { assert.equal(contents.get(card.path), stranger, what); return; }
    assert.equal(contents.has(card.path), false, `${what}: nothing at the old place`);
    if (typed) { assert.notEqual(out.answer, 'written', what); assert.equal(after, kept, what); return; }
    assert.equal(out.answer, 'written', what);
    assert.match(after, /Rent is 15/, what); const [fresh, earlier, none] = after.split('> [!note]- Earlier text'); assert.equal(none, undefined, what); assert.doesNotMatch(fresh, /Rent is 12/, what); assert.match(earlier, /^> Rent is 12 a day/m, what);
    assert.ok(after.includes(`source-notes:\n  - ${to}/Notes/Source.md\n  - ${to}/Notes/Second.md\n`), `${what}\n${after}`.replaceAll('"', ''));
    assert.ok(after.includes(`reference-materials:\n  - ${to}/Notes/Source.md\n`), `${what}\n${after}`);
    assert.equal(after.includes(`${root}/`), false, `${what}: the old folder is named nowhere\n${after}`);
  };
  try {
    for (const own of [false, true]) {
      for (const when of ['asked', 'backup']) {
        for (const name of ['New name', 'New, 2nd map (b)']) await run({ own, name, when });
        await run({ own, name: 'New name', when, typed: 'a word' });
        await run({ own, name: 'New name', when, other: true });
      }
      for (const typed of Object.keys(edits)) if (!own || typed !== 'the time') await run({ own, name: 'New name', typed }); // The own store keeps no time in the note.
    }
  } finally { if (old === undefined) delete process.env.VAM_TEST_OWN_DATA; else process.env.VAM_TEST_OWN_DATA = old; }
}));
