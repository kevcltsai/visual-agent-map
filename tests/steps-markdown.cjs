// Markdown context steps: the annotate step and the model call through the Step Runner; image candidates and image translate.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, root } = require('./support-replay.cjs');

const obsidian = { requestUrl: async () => ({ text: '{}' }) };
const { annotateStep } = load('experiences/markdown-context/steps/annotate/step.ts', { obsidian });
const { imageTranslateStep } = load('experiences/markdown-context/steps/image-translate/step.ts', { obsidian });
const { StepRunner, prepareStep } = load('core/step-runner.ts');

test('step ids and versions', () => {
  const ids = [annotateStep, imageTranslateStep].map(step => `${step.id}@${step.version}`);
  assert.deepEqual(ids.sort(), ['markdown.annotate@1', 'markdown.image-translate@1']);
});

test('a prepared markdown step goes through the Step Runner with its label', async () => {
  const calls = [];
  const runner = new StepRunner({ complete: async call => { calls.push(call); return 'reply'; } });
  const input = { note: 'Hello', mode: 'full', targets: [{ id: 't1', kind: 'text', from: 0, to: 5, original: 'Hello', annotations: [{ id: 'a1', quote: 'Hello', instruction: 'Shorter' }] }], language: 'English' };
  const sent = await runner.send(prepareStep(annotateStep, input), { model: 'm' });
  assert.equal(sent.raw, 'reply');
  assert.equal(calls[0].stepId, 'markdown.annotate'); assert.equal(calls[0].version, 1);
});

test('nothing in the plugin reads the five removed context_ai prompt keys', () => {
  const keys = ['condense', 'translate', 'translate_image', 'search_images', 'explain_image'].map(name => `prompt.context_ai_${name}`);
  for (const directory of ['experiences/markdown-context', '.']) {
    const files = directory === '.' ? ['main.ts'] : fs.readdirSync(path.join(root, directory), { recursive: true }).filter(name => name.endsWith('.ts')).map(name => path.join(directory, name));
    for (const file of files) { const text = fs.readFileSync(path.join(root, file), 'utf8'); for (const key of keys) assert.ok(!text.includes(key), `${file} still mentions ${key}`); }
  }
});

test('the markdown call site goes through AiCalls only', () => {
  const module_ = fs.readFileSync(path.join(root, 'experiences', 'markdown-context', 'markdown-context-ai.ts'), 'utf8');
  const start = module_.indexOf('async runMarkdownContextAi');
  const body = module_.slice(start);
  assert.ok(start >= 0 && /this\.aiCalls\.run\(\s*prepared,/.test(body));
  for (const text of ['runtimeStepProvider(', 'new StepRunner(', '.runTask(', 'activeTasks', 'new AbortController', 'finish:', 'onExchange', 'providerForModel('])
    assert.doesNotMatch(body, new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `the call site does not use ${text}`);
});

test('imageMarkdown removes angle brackets as well as square ones from the title (no HTML in the alt text)', () => {
  const { imageMarkdown } = load('core/image-candidates.ts');
  const md = imageMarkdown({ title: '<img src=x onerror=alert(1)> [a]', url: 'https://i.example/a.png', source: 'https://p.example/a' });
  assert.doesNotMatch(md.replace(/\(<https:[^>]*>\)/g, ''), /[<>]/);
  assert.ok(md.startsWith('![ img src=x onerror=alert(1)   a ]('));
});

test('imageMarkdown encodes a backtick and a backslash of the url and the source (query and fragment), cleans the title, and leaves parentheses alone', () => {
  const { imageMarkdown, noteImageLink } = load('core/image-candidates.ts');
  for (const tail of ['?a=`$=code`', '#`x`', '?q=a\\b', '#a\\b']) {
    const md = imageMarkdown({ title: 'T', url: `https://i.example/a.png${tail}`, source: `https://p.example/a${tail}` });
    assert.doesNotMatch(md, /[`\\]/, `no backtick or backslash survives in ${tail}`);
    assert.equal((md.match(/%60|%5C/g) ?? []).length, 2 * (tail.match(/[`\\]/g) ?? []).length);
  }
  assert.doesNotMatch(imageMarkdown({ title: 'a `b` c', url: 'https://i.example/a.png', source: 'https://p.example/a' }), /`/);
  const wiki = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Foo_(bar).jpg/1280px-Foo_(bar).jpg';
  assert.ok(imageMarkdown({ title: 'T', url: wiki, source: 'https://en.wikipedia.org/wiki/Foo_(bar)' }).includes(`(<${wiki}>)`));
  assert.equal(noteImageLink('https://en.wikipedia.org/wiki/Foo_(bar)'), 'https://en.wikipedia.org/wiki/Foo_(bar)');
});

test('Wikimedia original image links become 1280px thumbnails (a 226 MB original renders blank in Obsidian)', () => {
  const { wikimediaThumbnail, wikimediaThumbnails } = load('core/image-candidates.ts');
  const file = 'Hans_Holbein_the_Younger_-_The_Ambassadors_-_Google_Art_Project.jpg';
  const original = `https://upload.wikimedia.org/wikipedia/commons/8/88/${file}`;
  const thumb = `https://upload.wikimedia.org/wikipedia/commons/thumb/8/88/${file}/1280px-${file}`;
  assert.equal(wikimediaThumbnail(original), thumb);
  assert.equal(wikimediaThumbnail(thumb), thumb, 'a thumbnail stays as it is');
  assert.equal(wikimediaThumbnail('https://upload.wikimedia.org/wikipedia/commons/1/1a/Logo.svg'), 'https://upload.wikimedia.org/wikipedia/commons/1/1a/Logo.svg', 'SVG is left alone');
  assert.equal(wikimediaThumbnail('https://example.org/8/88/a.jpg'), 'https://example.org/8/88/a.jpg');
  const encoded = 'https://upload.wikimedia.org/wikipedia/commons/3/3a/La_ronda_de_noche%2C_por_Rembrandt_van_Rijn.jpg';
  const md = `Text ${original} stays.\n\n![A](${original})\n\n> ![B](<${encoded}>)`;
  assert.equal(
    wikimediaThumbnails(md),
    `Text ${original} stays.\n\n![A](${thumb})\n\n> ![B](<https://upload.wikimedia.org/wikipedia/commons/thumb/3/3a/La_ronda_de_noche%2C_por_Rembrandt_van_Rijn.jpg/1280px-La_ronda_de_noche%2C_por_Rembrandt_van_Rijn.jpg>)`,
    'only image embeds are rewritten, plain and angle-bracket links alike'
  );
});

test('a Wikimedia thumbnail at a width Wikimedia does not serve becomes 1280px; served widths stay', () => {
  const { wikimediaThumbnail, wikimediaThumbnails } = load('core/image-candidates.ts');
  const file = '%22The_School_of_Athens%22_by_Raffaello_Sanzio_da_Urbino.jpg';
  const at = width => `https://upload.wikimedia.org/wikipedia/commons/thumb/4/49/${file}/${width}px-${file}`;
  for (const width of [320, 640, 800]) assert.equal(wikimediaThumbnail(at(width)), at(1280), `${width}px`);
  for (const width of [250, 330, 500, 960, 1280]) assert.equal(wikimediaThumbnail(at(width)), at(width), `${width}px stays`);
  assert.equal(wikimediaThumbnails(`![A](<${at(640)}>)\n\nSee ${at(640)}.`), `![A](<${at(1280)}>)\n\nSee ${at(640)}.`, 'only the embed changes');
});

test('web image search keeps https image and source links, drops invented or unsafe ones, dedupes and caps at six', () => {
  const { parseImageCandidates, imageSearchStep } = load('core/steps/image-search/step.ts', {}, { URL });
  const images = [
    { title: 'Fried egg', imageUrl: 'https://example.org/egg.jpg', sourceUrl: 'https://example.org/eggs' },
    { title: 'Dup', imageUrl: 'https://example.org/egg.jpg', sourceUrl: 'https://example.org/other' },
    { title: 'Boiled egg', imageUrl: 'https://example.org/boiled.jpg', sourceUrl: 'https://example.org/eggs', matches: false },
    { title: 'Plain http', imageUrl: 'http://example.org/a.png', sourceUrl: 'https://example.org/a' },
    { title: 'Local', imageUrl: 'https://localhost/a.png', sourceUrl: 'https://example.org/a' },
    { title: 'Private', imageUrl: 'https://192.168.1.5/a.png', sourceUrl: 'https://example.org/a' },
    { title: 'Creds', imageUrl: 'https://u:p@example.org/a.png', sourceUrl: 'https://example.org/a' },
    { title: 'Loopback6', imageUrl: 'https://[::1]/a.png', sourceUrl: 'https://example.org/a' },
    { title: 'No source', imageUrl: 'https://example.org/b.png' },
    { title: 'Script', imageUrl: 'javascript:alert(1)', sourceUrl: 'https://example.org/c' },
    ...Array.from({ length: 8 }, (_, n) => ({ title: `n${n}`, imageUrl: `https://img.example/${n}.webp`, sourceUrl: `https://page.example/${n}` }))
  ];
  const found = parseImageCandidates(`Here you go: ${JSON.stringify({ images })}`);
  assert.deepEqual([...found.map(item => item.title)], ['Fried egg', 'n0', 'n1', 'n2', 'n3', 'n4']);
  assert.deepEqual({ ...found[0] }, { title: 'Fried egg', url: 'https://example.org/egg.jpg', source: 'https://example.org/eggs' });
  assert.equal(parseImageCandidates('not json').length, 0);
  assert.equal(parseImageCandidates('{"images":"none"}').length, 0);
  assert.match(imageSearchStep.render({ query: 'fried egg' }), /"fried egg"/);
});

test('translate image: a saved image that cannot be removed is named in a notice; unloading stops the run', async () => {
  class Component { registerDomEvent() {} }
  const notices = [];
  const { ImageTranslateAction } = load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView: class {}, Notice: class { constructor(text) { notices.push(text); } }, setIcon() {}, parseYaml: () => ({}) } });
  const target = { view: { editor: { getValue: () => 'x' }, containerEl: {} }, path: 'Gone.md', image: { alt: 'egg' }, token: null };
  const make = (run, trashFile) => {
    const action = new ImageTranslateAction({ workspace: { getLeavesOfType: () => [] }, vault: { getFileByPath: path => (path === 'Gone.md' ? null : { path }) }, fileManager: { trashFile } }, { model: () => 'm', run, saveImage: async () => 'Files/egg-en.png' });
    action.startHalo = action.stopHalo = action.showRunning = action.hide = () => {};
    return action;
  };
  await make(async () => 'data:image/png;base64,AA', async () => { throw new Error('locked'); }).translate(target, 'en', 'new', {}, {});
  assert.equal(notices.length, 2); assert.match(notices[1], /Files\/egg-en\.png/);
  let signal;
  const running = make((_step, _model, given) => { signal = given; return new Promise((_, reject) => given.addEventListener('abort', () => reject(new Error('stopped')))); }, async () => {});
  const done = running.translate(target, 'en', 'new', {}, {});
  running.onunload(); await done;
  assert.equal(signal.aborted, true); assert.equal(notices.length, 2, 'a stopped run says nothing');
});

test('translate image ring: styles are written only when the image moved, and a missing image is looked for on a slow timer', () => {
  class Component { registerDomEvent() {} }
  const frames = [], timers = [];
  const { ImageTranslateAction } = load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView: class {}, Notice: class {}, setIcon() {} } }, { window: { requestAnimationFrame: fn => frames.push(fn), cancelAnimationFrame() {}, setTimeout: (fn, ms) => { if (ms === 250) timers.push(fn); }, clearTimeout() {} } });
  let writes = 0, queries = 0;
  const shown = [], part = options => { if (options?.text) shown.push(options.text); return { createSpan: part, createDiv: part, setText: text => shown.push(text) }; };
  const halo = { setAttribute() {}, createDiv: part, toggleClass() {}, remove() {}, style: new Proxy({}, { set() { writes++; return true; } }) };
  const rect = { left: 1, top: 2, right: 11, bottom: 12, width: 10, height: 10 };
  const image = { isConnected: true, getAttribute: () => 'egg.png', getBoundingClientRect: () => rect, closest: () => null };
  const action = new ImageTranslateAction({ workspace: { containerEl: { createDiv: () => halo } } }, {});
  action.startHalo(image, { querySelectorAll: () => { queries++; return []; } });
  assert.match(shown.join(''), /^AI is translating…? · 0:00$/, 'the picture says for how long, also with the small window closed');
  const first = writes;
  for (let i = 0; i < 20; i++) frames.pop()();
  assert.equal(writes, first, 'an image that stays put needs no style writes');
  rect.top = 40; frames.pop()(); assert.ok(writes > first, 'a moved one does');
  image.isConnected = false; frames.pop()();
  assert.equal(frames.length, 0, 'no frame loop while the image is gone'); assert.equal(timers.length, 1); assert.equal(queries, 1);
  image.isConnected = true; const gone = writes; timers.pop()();
  assert.equal(frames.length, 1, 'followed again when it is back'); assert.ok(writes > gone);
});

test('context image: stopping a run does not wait for a web image that never finishes loading', { timeout: 10000 }, async () => {
  const { MarkdownContextAi } = load('experiences/markdown-context/markdown-context-ai.ts', { obsidian: { MarkdownView: class {}, TFile: class {}, requestUrl: () => new Promise(() => {}) } });
  const ai = Object.create(MarkdownContextAi.prototype);
  ai.host = { app: () => ({ workspace: { getLeavesOfType: () => [] }, metadataCache: { getFirstLinkpathDest: () => null } }) };
  ai.pictureFetch = () => new Promise(() => {});
  for (const src of ['https://example.org/a.png', 'http://example.org/a.png']) {
    const controller = new AbortController();
    const reading = ai.contextImage({ src, complete: true, naturalWidth: 5, closest: () => null, getAttribute: () => null }, controller.signal);
    controller.abort();
    await assert.rejects(reading, { message: 'AI task cancelled' });
  }
});

test('context image: a public picture is read by the safe transport, so a redirect into the network is refused; the picture address a note itself names in the network still works', async () => {
  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]); const direct = [], hops = [];
  const { MarkdownContextAi } = load('experiences/markdown-context/markdown-context-ai.ts', { obsidian: { MarkdownView: class {}, TFile: class {}, requestUrl: async ({ url }) => { direct.push(url); return { arrayBuffer: png.slice().buffer }; } } });
  const { createPictureFetch } = load('experiences/visual-map/picture-transport.ts'); const { EventEmitter } = require('node:events');
  const request = (url, _options, answer) => {
    const req = new EventEmitter(); req.destroy = () => { req.gone = true; };
    req.end = () => {
      const { hostname } = new URL(String(url)); hops.push(hostname); const res = new EventEmitter(); const away = hostname === 'r.example';
      res.statusCode = away ? 302 : 200; res.headers = away ? { location: 'https://192.168.1.1/p.png' } : {}; answer(res);
      if (!req.gone) { res.emit('data', Buffer.from(png)); res.emit('end'); }
    };
    return req;
  };
  const ai = Object.create(MarkdownContextAi.prototype); ai.pictureFetch = createPictureFetch({ request, lookup: () => {} });
  ai.host = { app: () => ({ workspace: { getLeavesOfType: () => [] }, metadataCache: { getFirstLinkpathDest: () => null } }) };
  const read = src => ai.contextImage({ src, complete: true, naturalWidth: 5, closest: () => null, getAttribute: () => null }, new AbortController().signal);
  const shown = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  assert.equal(await read('https://a.example/p.png'), shown);
  await assert.rejects(read('https://r.example/p.png'), /could not be downloaded|download/i);
  assert.deepEqual([hops, direct], [['a.example', 'r.example'], []], 'nothing inside the network was asked, and requestUrl was not used');
  for (const src of ['http://a.example/p.png', 'https://192.168.1.9/nas.png']) assert.equal(await read(src), shown);
  assert.equal(direct.length, 2);
});

test('translated image is written in place of the clicked copy, below it, or at the end when it cannot be found', async () => {
  class Component { load() {} unload() {} registerDomEvent() {} }
  class MarkdownView {}
  const { ImageTranslateAction } = load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView, Notice: class {}, setIcon() {} } });
  const embed = '![egg](https://x/egg.png)';
  const write = async (text, token, placement) => {
    let content = text;
    const app = { workspace: { getLeavesOfType: () => [] }, vault: { process: async (_file, edit) => { content = edit(content); } } };
    const outcome = await new ImageTranslateAction(app, {}).write({ token }, { path: 'Note.md' }, '![[egg-zh-TW.png]]', placement);
    return { outcome, content };
  };
  const one = { text: embed, occurrence: 0, count: 1 };
  const note = `Intro\n\n${embed}\n\nOutro\n`;
  assert.deepEqual(await write(note, one, 'replace'), { outcome: 'ui.image_translate_replaced', content: 'Intro\n\n![[egg-zh-TW.png]]\n\nOutro\n' });
  assert.deepEqual(await write(note, one, 'new'), { outcome: 'ui.image_translate_added', content: `Intro\n\n${embed}\n\n![[egg-zh-TW.png]]\n\nOutro\n` });
  // A VAM note shows the image in its preview and its detail: the clicked copy is the one replaced.
  const twice = `Preview\n\n${embed}\n\nDetail\n\n${embed}\n`;
  assert.deepEqual(await write(twice, { text: embed, occurrence: 1, count: 2 }, 'replace'), { outcome: 'ui.image_translate_replaced', content: `Preview\n\n${embed}\n\nDetail\n\n![[egg-zh-TW.png]]\n` });
  assert.deepEqual(await write(twice, { text: embed, occurrence: 0, count: 2 }, 'replace'), { outcome: 'ui.image_translate_replaced', content: `Preview\n\n![[egg-zh-TW.png]]\n\nDetail\n\n${embed}\n` });
  // The number of copies changed meanwhile: the clicked copy is unknown, so the image goes to the end.
  assert.equal((await write(`${twice}${embed}\n`, { text: embed, occurrence: 1, count: 2 }, 'replace')).outcome, 'ui.image_translate_appended');
  assert.deepEqual(await write(note, null, 'new'), { outcome: 'ui.image_translate_appended', content: `${note.trimEnd()}\n\n![[egg-zh-TW.png]]\n` });
  // The Undo of the notice: the original embed again, only while the translated one stands there once.
  const { embeddedFile } = load('experiences/markdown-context/image-translate-action.ts', { obsidian: { Component, MarkdownView, Notice: class {}, setIcon() {} } });
  const back = { text: '![[egg-zh-TW.png]]', occurrence: 0, count: 1 };
  const undo = async text => { let content = text; const app = { workspace: { getLeavesOfType: () => [] }, vault: { process: async (_file, edit) => { content = edit(content); } } };
    await new ImageTranslateAction(app, {}).write({ token: back }, { path: 'Note.md' }, embed, 'back'); return content; };
  assert.equal(await undo((await write(note, one, 'replace')).content), note);
  assert.equal(await undo(note), note, 'taken back already with the editor');
  await assert.rejects(undo('Intro\n\nOutro\n'), /the original image was not put back/);
  assert.deepEqual(['![[pics/egg.png|300]]', '![egg](https://x/egg.png)', '![egg](<pics/my egg.png> "t")', '![[egg.png#left]]'].map(embeddedFile), ['pics/egg.png', 'https://x/egg.png', 'pics/my egg.png', 'egg.png']);
  // In a callout the new image stays inside it; after a table row it goes below the table.
  const callout = `> [!note]\n> ${embed}\n\nAfter\n`;
  assert.equal((await write(callout, one, 'new')).content, `> [!note]\n> ${embed}\n>\n> ![[egg-zh-TW.png]]\n\nAfter\n`);
  const table = `| a | b |\n| - | - |\n| ${embed} | x |\n| c | d |\n\nAfter\n`;
  assert.equal((await write(table, one, 'new')).content, `| a | b |\n| - | - |\n| ${embed} | x |\n| c | d |\n\n![[egg-zh-TW.png]]\n\nAfter\n`);
});

test('image search: the user\'s words are in the request, and what the search says about a picture is kept', () => {
  const { parseImageCandidates, imageSearchStep } = load('core/steps/image-search/step.ts', {}, { URL });
  assert.match(imageSearchStep.render({ query: '陽台香草', request: '找羅勒葉的照片' }), /"找羅勒葉的照片"[\s\S]*"陽台香草"/);
  assert.doesNotMatch(imageSearchStep.render({ query: 'egg' }), /\{\{|undefined/);
  const item = (title, matches) => ({ title, imageUrl: `https://example.org/${title}.jpg`, sourceUrl: 'https://example.org/p', ...(matches === undefined ? {} : { matches }) });
  const found = parseImageCandidates(JSON.stringify({ images: [item('a', true), item('b', false), item('c')] }));
  assert.deepEqual(Array.from(found, i => [i.title, i.matches]), [['a', true], ['c', undefined]]);
});
