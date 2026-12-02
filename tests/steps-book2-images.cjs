// Book engine v2, B3: images (core/book/images.ts). Old cases of image-licence, cover-download and cover-block are ported; the finder, fit look, duplicate,
// timeout and cancel paths use fake fetch and AI only (no network).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const S = require('./support.cjs');
const img = S.load('core/book/images.ts');
const types = S.load('core/book/types.ts');

// ── licence (ported from steps-book-image-licence / steps-share-image-check) ──
const COMMONS = 'https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg';
const BLOG = 'https://example.com/post';
for (const [name, source, license, expected] of [
  ['Commons file page, no licence text', COMMONS, undefined, 'open'], ['CC BY 4.0', BLOG, 'CC BY 4.0', 'open'], ['CC BY-SA 3.0', BLOG, 'CC BY-SA 3.0', 'open'],
  ['CC0', BLOG, 'CC0 1.0', 'open'], ['Public domain', BLOG, 'Public domain', 'open'], ['PD', BLOG, 'PD', 'open'], ['CC BY-NC 2.0', BLOG, 'CC BY-NC 2.0', 'restricted'],
  ['NC-SA beats open', COMMONS, 'CC BY-NC-SA 4.0', 'restricted'], ['CC BY-ND', BLOG, 'CC BY-ND 4.0', 'restricted'], ['copyright sign', BLOG, '© 2020 Someone', 'restricted'],
  ['All rights reserved', BLOG, 'All rights reserved', 'restricted'], ['empty licence', BLOG, '', 'unknown'], ['missing licence', BLOG, undefined, 'unknown'],
  ['local Wikipedia file page', 'https://en.wikipedia.org/wiki/File:Foo.jpg', undefined, 'unknown'], ['unrecognised text', BLOG, 'Standard licence', 'unknown']
]) test(`licenceStatus: ${name}`, () => assert.equal(img.licenceStatus({ source, license }), expected));

test('restrictedKind: NC wins, then ND, else other', () => {
  assert.equal(img.restrictedKind('CC BY-NC 2.0'), 'nc');
  assert.equal(img.restrictedKind('CC BY-NC-ND 4.0'), 'nc');
  assert.equal(img.restrictedKind('CC BY-ND 4.0'), 'nd');
  assert.equal(img.restrictedKind('© 2020 Someone'), 'other');
  assert.equal(img.restrictedKind(undefined), 'other');
});

// ── cover record (ported from steps-book-cover-block) ──
const hash16 = text => createHash('sha256').update(text).digest('hex').slice(0, 16);
const inner = '![[Books/B/c.jpg]]\n蒙娜麗莎\n來源：[Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg)';
const block = (extra = {}, text = inner) => `<!-- book-cover:v1 ${JSON.stringify({ file: 'Books/B/c.jpg', key: 'mona_lisa.jpg', hash: hash16(inner), ...extra })} -->\n${text}\n<!-- book-cover:end -->`;
const note = (body, front = 'title: T') => `---\n${front}\n---\n${body}`;
const BODY = '## Current Summary\n\n摘要\n';

test('readCoverBlock: only a block directly under the title counts; intact follows the hash; fenced, damaged and wandered blocks are not blocks', () => {
  const raw = note(`# T\n\n${block()}\n\n${BODY}`);
  const b = img.readCoverBlock(raw);
  assert.deepEqual([b.file, b.key, b.missing, b.off, b.intact], ['Books/B/c.jpg', 'mona_lisa.jpg', false, false, true]);
  assert.equal(raw.slice(b.from, b.to), block());
  assert.equal(img.readCoverBlock(note(`# T\n\n${block({ off: 1 })}\n`)).off, true);
  assert.equal(img.readCoverBlock(note(`# T\n\n${block({}, `${inner}\nedited`)}\n`)).intact, false, 'an edited block is the owner\'s');
  assert.equal(img.readCoverBlock(note(`${BODY}\n${block()}\n# T\n`)), undefined, 'above the title');
  assert.equal(img.readCoverBlock(note(`# T\n\n${BODY}\n${block()}\n`)), undefined, 'below other text');
  assert.equal(img.readCoverBlock(note(`# T\n\n\`\`\`\n${block()}\n\`\`\`\n`)), undefined, 'inside a fence');
  assert.equal(img.readCoverBlock(note(`# T\n\n${block().replace('<!-- book-cover:end -->', '')}\n`)), undefined, 'no end marker');
  assert.equal(img.readCoverBlock(note('# T\n\n<!-- book-cover:v1 {nope} -->\nx\n<!-- book-cover:end -->\n')), undefined, 'not JSON');
  assert.equal(img.readCoverBlock('no title\n'), undefined);
});

test('stripCoverBlock: removes the block and the blank lines after it; a note without one comes back as the same string; CRLF is kept', () => {
  const raw = note(`# T\n\n${block()}\n\n${BODY}`);
  assert.equal(img.stripCoverBlock(raw), note(`# T\n\n${BODY}`));
  assert.equal(img.stripCoverBlock(note(`# T\n\n${BODY}`)), note(`# T\n\n${BODY}`));
  assert.ok(!/[^\r]\n/.test(img.stripCoverBlock(raw.replace(/\n/g, '\r\n'))));
});

test('readCoverRecord: the frontmatter key wins over a block; missing, single-quoted and unusable keys; an old block is carried', () => {
  const rec = JSON.stringify(JSON.stringify({ file: 'a.jpg', key: 'k', caption: 'c', source: COMMONS, off: 1 }));
  const r = img.readCoverRecord(note(`# T\n\n${block()}\n`, `book-cover: ${rec}`));
  assert.deepEqual([r.file, r.key, r.caption, r.source, r.off, r.missing, r.block], ['a.jpg', 'k', 'c', COMMONS, true, false, undefined]);
  assert.equal(img.readCoverRecord(note('# T\n', `book-cover: '{"missing":1}'`)).missing, true);
  assert.equal(img.readCoverRecord(note('# T\n', 'book-cover: nonsense')), undefined);
  assert.equal(img.readCoverRecord(note('# T\n', `book-cover: "{\\"file\\":\\"\\",\\"key\\":\\"k\\"}"`)), undefined);
  const old = img.readCoverRecord(note(`# T\n\n${block({ off: 1 })}\n`));
  assert.deepEqual([old.file, old.key, old.off, old.block.intact], ['Books/B/c.jpg', 'mona_lisa.jpg', true, true]);
  assert.equal(img.readCoverRecord(note('# T\n')), undefined);
});

// ── cover download (ported from steps-book-cover-download) ──
const ORIGINAL = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Mona_Lisa.jpg';
const THUMB = img.coverDownloadUrl(ORIGINAL);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const buf = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const answer = (bytes, type, extra = {}) => ({ status: 200, headers: { 'Content-Type': type }, bytes: buf(bytes), ...extra });
const empty = status => ({ status, headers: {}, bytes: new ArrayBuffer(0) });
const reason = async (url, respond, options) => { const calls = []; const out = await img.downloadCover(url, async (u, init) => { calls.push({ url: u, init }); return respond(u, calls.length); }, options); return { out, calls }; };

test('downloadCover: a good jpeg thumbnail comes back with its detected type; only the policy headers go out', async () => {
  const r = await reason(ORIGINAL, () => answer(JPEG, 'image/jpeg'), { userAgent: 'VAM/9' });
  assert.deepEqual([r.out.ok, r.out.mime, r.out.ext, r.calls.map(c => c.url)], [true, 'image/jpeg', 'jpg', [THUMB]]);
  assert.deepEqual(Object.keys(r.calls[0].init.headers).sort(), ['Api-User-Agent', 'User-Agent']);
  assert.equal(THUMB, 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Mona_Lisa.jpg/1280px-Mona_Lisa.jpg');
});

test('downloadCover: addresses outside the whitelist are refused without a request', async () => {
  for (const url of ['http://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg', 'https://upload.wikimedia.org.evil.com/wikipedia/commons/a/ab/X.jpg', 'https://u:p@upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg', 'https://upload.wikimedia.org:444/wikipedia/commons/a/ab/X.jpg', 'https://upload.wikimedia.org/wikipedia/en/a/ab/X.jpg', 'https://evil.com/x.png', 'file:///etc/passwd', '', 'https://upload.wikimedia.org/wikipedia/commons/a/ab/X.gif']) {
    const { out, calls } = await reason(url, () => answer(PNG, 'image/png'));
    assert.deepEqual([out.ok, out.reason, calls.length], [false, 'url', 0], url);
  }
});

test('downloadCover: oversize, wrong type, mismatching bytes, svg, html, error status and empty body are refused', async () => {
  const six = new Uint8Array(6 * 1024 * 1024); six.set(PNG);
  const why = async respond => (await reason(ORIGINAL, respond)).out.reason;
  assert.equal(await why(() => answer(six, 'image/png')), 'size');
  assert.equal(await why(() => answer(PNG, 'image/png', { headers: { 'content-type': 'image/png', 'content-length': String(6 * 1024 * 1024) } })), 'size');
  assert.equal(await why(() => answer(PNG, 'text/html; charset=utf-8')), 'type');
  assert.equal(await why(() => answer(JPEG, 'image/png')), 'mismatch');
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
  assert.equal(await why(() => answer(svg, 'image/svg+xml')), 'type');
  assert.equal(await why(() => answer(svg, 'image/png')), 'mismatch');
  assert.equal(await why(() => ({ status: 200, bytes: buf(PNG) })), 'type');
  assert.equal(await why(() => empty(500)), 'status');
  assert.equal(await why(() => answer(new Uint8Array(0), 'image/png')), 'mismatch');
});

test('downloadCover: a 4xx thumbnail falls back to the raster original once (HEAD first); svg and 5xx have no fallback; oversize original is refused by HEAD', async () => {
  let r = await reason(ORIGINAL, (u, n) => n === 1 ? empty(400) : answer(JPEG, 'image/jpeg'));
  assert.deepEqual([r.out.ok, r.calls.map(c => [c.url, c.init.method])], [true, [[THUMB, undefined], [ORIGINAL, 'HEAD'], [ORIGINAL, undefined]]]);
  r = await reason(ORIGINAL, (u, n) => n === 1 ? empty(404) : answer(JPEG, 'text/html'));
  assert.deepEqual([r.out.reason, r.calls.length], ['type', 3]);
  r = await reason('https://upload.wikimedia.org/wikipedia/commons/3/3a/Map.svg', () => empty(400));
  assert.deepEqual([r.out.reason, r.calls.length, r.calls[0].url], ['status', 1, 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3a/Map.svg/1280px-Map.svg.png']);
  assert.equal((await reason(ORIGINAL, () => empty(500))).calls.length, 1);
  const big = { status: 200, headers: { 'content-length': String(6 * 1024 * 1024) }, bytes: new ArrayBuffer(0) };
  r = await reason(ORIGINAL, (u, n) => n === 1 ? empty(404) : big);
  assert.deepEqual([r.out.reason, r.calls.map(c => c.init.method)], ['size', [undefined, 'HEAD']]);
  r = await reason(ORIGINAL, (u, n) => n === 1 ? empty(404) : n === 2 ? empty(405) : answer(JPEG, 'image/jpeg'));
  assert.equal(r.out.ok, true, 'a refused HEAD is no verdict');
});

test('downloadCover: a throwing fetch is a failure; a late answer after the timeout or an abort is dropped', async () => {
  assert.equal((await img.downloadCover(ORIGINAL, async () => { throw new Error('down'); })).reason, 'failed');
  assert.equal((await img.downloadCover(ORIGINAL, () => new Promise(() => {}), { timeoutMs: 20 })).reason, 'timeout');
  const early = new AbortController(); early.abort();
  const r = await reason(ORIGINAL, () => answer(PNG, 'image/png'), { signal: early.signal });
  assert.deepEqual([r.out.reason, r.calls.length], ['aborted', 0]);
  const live = new AbortController();
  const pending = img.downloadCover(ORIGINAL, () => new Promise(() => {}), { signal: live.signal });
  live.abort();
  assert.equal((await pending).reason, 'aborted');
  const racing = new AbortController();
  assert.equal((await img.downloadCover(ORIGINAL, async () => { racing.abort(); return answer(PNG, 'image/png'); }, { signal: racing.signal })).reason, 'aborted');
});

test('downloadCover: a 429 is waited out once when Retry-After is short; long, absent or a second 429 is a failure; a stop ends the wait', async () => {
  const many = retry => ({ status: 429, headers: retry === undefined ? {} : { 'Retry-After': retry }, bytes: new ArrayBuffer(0) });
  let r = await reason(ORIGINAL, (u, n) => n === 1 ? many('0') : answer(JPEG, 'image/jpeg'));
  assert.deepEqual([r.out.ok, r.calls.length], [true, 2]);
  r = await reason(ORIGINAL, () => many('9')); assert.deepEqual([r.out.reason, r.calls.length], ['status', 1]);
  r = await reason(ORIGINAL, () => many(undefined)); assert.deepEqual([r.out.reason, r.calls.length], ['status', 1]);
  r = await reason(ORIGINAL, () => many('0')); assert.deepEqual([r.out.reason, r.calls.length], ['status', 2]);
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 20);
  r = await reason(ORIGINAL, () => many('8'), { signal: ctl.signal });
  assert.deepEqual([r.out.reason, r.calls.length], ['aborted', 1]);
});

// ── finder, fit look, figure block ──
const SLOT = { id: 's1', subject: 'coffee grinder burr', kind: 'photo', terms: ['coffee grinder'] };
const URL1 = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Coffee_grinder.jpg/1280px-Coffee_grinder.jpg';
const file = (n, over = {}) => ({ title: `File:Coffee grinder ${n}.jpg`, index: n, imageinfo: [{ url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/Coffee_grinder_${n}.jpg`, thumburl: n === 1 ? URL1 : `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Coffee_grinder_${n}.jpg/1280px-Coffee_grinder_${n}.jpg`, mime: 'image/jpeg', thumbmime: 'image/jpeg', descriptionurl: `https://commons.wikimedia.org/wiki/File:Coffee_grinder_${n}.jpg`, extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, ImageDescription: { value: 'A burr grinder' }, Categories: { value: 'Coffee|Grinders' } }, ...over }] });
const withMeta = (n, license, extra = {}) => { const f = file(n, extra); f.imageinfo[0].extmetadata.LicenseShortName = { value: license }; return f; };
const reply = (...pages) => async () => ({ status: 200, text: JSON.stringify({ query: { pages } }) });
const fit = (...verdicts) => { const calls = []; return { calls, call: async req => { calls.push(req); const v = verdicts[Math.min(calls.length, verdicts.length) - 1]; return typeof v === 'string' ? { ok: false, code: v } : { ok: true, text: JSON.stringify(v) }; } }; };
const shot = async () => answer(JPEG, 'image/jpeg');
const env = (fetch, ai, extra = {}) => ({ ai, fetch, download: shot, signal: new AbortController().signal, chapter: '咖啡', used: new Set(), spacingMs: 0, run: { waited: 0 }, ...extra });
const YES = { fits: true, caption: 'A burr grinder with *beans*.' };

test('findForSlot: a fitting open-licence file is placed with hash, licence, a cleaned caption and the images role', async () => {
  const ai = fit(YES);
  const r = await img.findForSlot(SLOT, env(reply(file(1)), ai));
  assert.equal(r.ok, true);
  assert.deepEqual([r.figure.id, r.figure.hash, r.figure.url, r.figure.licence, r.figure.kind, r.figure.caption], ['s1', types.hashText('coffee_grinder.jpg'), URL1, 'CC BY-SA 4.0', 'photo', 'A burr grinder with beans .']);
  assert.equal(r.figure.page, 'https://commons.wikimedia.org/wiki/File:Coffee_grinder_1.jpg');
  assert.deepEqual([ai.calls.length, ai.calls[0].role, typeof ai.calls[0].timeoutMs, ai.calls[0].prompt.includes('Coffee grinder 1')], [1, "images", "number", true]);
  assert.equal(ai.calls[0].imageDataUrl, `data:image/jpeg;base64,${Buffer.from(JPEG).toString('base64')}`, 'the thumbnail is attached, not put in the prompt');
  assert.ok(!ai.calls[0].prompt.includes('base64'));
});

test('findForSlot: unknown or restricted licence is refused before any AI call', async () => {
  for (const lic of ['Some custom licence', '', 'CC BY-NC 4.0', '© Someone']) {
    const ai = fit(YES);
    const r = await img.findForSlot(SLOT, env(reply(withMeta(1, lic)), ai));
    assert.deepEqual([r.ok, r.code, ai.calls.length], [false, 'licence', 0], lic);
  }
});

test('findForSlot: an image already in the book is skipped by hash (thumbnail or original alike); the next candidate is used', async () => {
  const used = new Set([img.figureHash('https://upload.wikimedia.org/wikipedia/commons/a/ab/Coffee_grinder.jpg')]);
  assert.equal(img.figureHash(URL1), [...used][0]);
  let r = await img.findForSlot(SLOT, env(reply(file(1)), fit(YES), { used }));
  assert.deepEqual([r.ok, r.code], [false, 'duplicate']);
  r = await img.findForSlot(SLOT, env(reply(file(1), file(2)), fit(YES), { used }));
  assert.equal(r.figure.id, 's1'); assert.match(r.figure.url, /Coffee_grinder_2/);
});

test('findForSlot: a model that says it does not fit (or answers unreadably) means mismatch; at most 3 are asked; a provider failure stops', async () => {
  let ai = fit({ fits: false, caption: '' });
  let r = await img.findForSlot(SLOT, env(reply(file(1), file(2), file(3), file(4)), ai));
  assert.deepEqual([r.ok, r.code, ai.calls.length], [false, 'mismatch', 3]);
  ai = fit('bad_json', { fits: true, caption: '' });
  r = await img.findForSlot(SLOT, env(reply(file(1), file(2)), ai));
  assert.deepEqual([r.ok, ai.calls.length, r.figure.caption], [true, 2, 'coffee grinder burr'], 'empty caption falls back to the subject');
  r = await img.findForSlot(SLOT, env(reply(file(1)), fit('provider')));
  assert.deepEqual([r.ok, r.code], [false, 'provider']);
});

test('findForSlot: files that do not name what the slot asks for, documents and non-bitmaps are dropped (no result)', async () => {
  const other = file(1); other.title = 'File:Sunset beach.jpg'; other.imageinfo[0].extmetadata.ImageDescription.value = 'sea'; other.imageinfo[0].extmetadata.Categories.value = 'Beaches';
  const doc = file(2, { thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/B.pdf/page1-1280px-B.pdf.jpg' });
  const svg = file(3, { mime: 'image/gif', thumbmime: 'image/gif' });
  const ai = fit(YES);
  const r = await img.findForSlot(SLOT, env(reply(other, doc, svg), ai));
  assert.deepEqual([r.ok, r.code, ai.calls.length], [false, 'no_result', 0]);
});

test('findForSlot: a search that never answers times out at the slot limit; error answers are no_response; no request after a 429 with a long wait', async () => {
  const ai = fit(YES);
  assert.equal((await img.findForSlot(SLOT, env(() => new Promise(() => {}), ai, { slotMs: 40 }))).code, 'timeout');
  const seen = [];
  const down = async url => { seen.push(url); return { status: 500, text: '' }; };
  assert.equal((await img.findForSlot(SLOT, env(down, ai))).code, 'no_response');
  assert.equal(seen.length, 2, 'both distinct queries were tried');
  assert.ok(seen.every(u => u.startsWith('https://commons.wikimedia.org/w/api.php?')));
  let calls = 0;
  const limited = async () => { calls++; return { status: 429, text: '', headers: { 'Retry-After': '99' } }; };
  assert.equal((await img.findForSlot({ ...SLOT, terms: undefined }, env(limited, ai))).code, 'no_response');
  assert.equal(calls, 1);
  assert.equal(ai.calls.length, 0);
});

test('findForSlot: a slot limit also stops a slow model look; cancel before and during the search and the look is "cancelled" and places nothing', async () => {
  const slow = await img.findForSlot(SLOT, env(reply(file(1)), { call: (req) => new Promise(resolve => req.signal.addEventListener('abort', () => resolve({ ok: false, code: 'timeout' }))) }, { slotMs: 40 }));
  assert.equal(slow.code, 'timeout');
  const pre = new AbortController(); pre.abort();
  const ai = fit(YES);
  assert.equal((await img.findForSlot(SLOT, env(reply(file(1)), ai, { signal: pre.signal }))).code, 'cancelled');
  const mid = new AbortController();
  const r = await img.findForSlot(SLOT, env(() => new Promise(resolve => { setTimeout(() => mid.abort(), 10); setTimeout(() => resolve({ status: 200, text: '{}' }), 200); }), ai, { signal: mid.signal }));
  assert.equal(r.code, 'cancelled');
  const ctl = new AbortController();
  const look = { call: async () => { ctl.abort(); return { ok: true, text: JSON.stringify(YES) }; } };
  assert.equal((await img.findForSlot(SLOT, env(reply(file(1)), look, { signal: ctl.signal }))).code, 'cancelled', 'an answer arriving with the abort is dropped');
  assert.equal(ai.calls.length, 0);
});

test('refind: the current image is excluded, the same slot id and subject are kept', async () => {
  const first = await img.findForSlot(SLOT, env(reply(file(1), file(2)), fit(YES)));
  const again = await img.refind(first.figure, env(reply(file(1), file(2)), fit(YES), { used: new Set([first.figure.hash]) }));
  assert.deepEqual([again.ok, again.figure.id, again.figure.subject, again.figure.hash === first.figure.hash], [true, 's1', SLOT.subject, false]);
  const none = await img.refind(first.figure, env(reply(file(1)), fit(YES)));
  assert.deepEqual([none.ok, none.code], [false, 'duplicate']);
});

test('fitCheck: reads JSON out of surrounding text, drops the caption when it does not fit, rejects a missing verdict', async () => {
  const req = { chapter: 'c', subject: 's', kind: 'photo', title: 't', about: 'a' };
  const sig = new AbortController().signal;
  const run = text => img.fitCheck({ call: async () => ({ ok: true, text }) }, req, sig);
  assert.deepEqual(S.plain(await run('Sure: {"fits":true,"caption":"  one\\nline "} done')), { ok: true, fits: true, caption: 'one line' });
  assert.deepEqual(S.plain(await run('{"fits":false,"caption":"x"}')), { ok: true, fits: false, caption: '' });
  assert.equal((await run('{"caption":"x"}')).code, 'bad_json');
  assert.equal((await run('no json')).code, 'bad_json');
});

test('composeFigure: three lines in the frozen order plus one source line; hostile text is neutralised; non-https refuses', () => {
  const figure = { id: 's1', hash: 'abc', url: URL1, page: 'https://commons.wikimedia.org/wiki/File:Coffee_grinder_(1).jpg', licence: 'CC BY-SA 4.0', caption: 'A *burr*\n grinder <b>', subject: 'coffee grinder', kind: 'photo' };
  const out = img.composeFigure(figure);
  const lines = out.block.split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], `![coffee grinder](${URL1})`);
  assert.match(lines[1], /^\*[^*\n]+\*$/);
  assert.ok(lines[1].includes('burr') && !lines[1].includes('<'));
  assert.match(lines[2], types.FIGURE_RECORD);
  assert.deepEqual(JSON.parse(types.FIGURE_RECORD.exec(lines[2])[1]), { id: 's1', hash: 'abc' });
  assert.equal(out.source, '- [A burr grinder b](https://commons.wikimedia.org/wiki/File:Coffee_grinder_%281%29.jpg) · CC BY-SA 4.0');
  assert.equal(img.composeFigure({ ...figure, url: 'http://x.example/a.jpg' }), undefined);
  assert.equal(img.composeFigure({ ...figure, url: 'https://x.example/a b.jpg' }), undefined);
});

test('findForSlot: a thumbnail that cannot be downloaded (or has the wrong type) is not placed and costs no model call; the next candidate is looked at', async () => {
  const ai = fit(YES);
  const bad = async url => /Coffee_grinder\.jpg/.test(url) ? { status: 404, headers: {}, bytes: new ArrayBuffer(0) } : answer(JPEG, 'image/jpeg');
  let r = await img.findForSlot(SLOT, env(reply(file(1), file(2)), ai, { download: bad }));
  assert.deepEqual([r.ok, ai.calls.length, /Coffee_grinder_2/.test(r.figure.url)], [true, 1, true]);
  const ai2 = fit(YES);
  r = await img.findForSlot(SLOT, env(reply(file(1)), ai2, { download: async () => answer(JPEG, 'text/html') }));
  assert.deepEqual([r.ok, r.code, ai2.calls.length], [false, 'no_picture', 0]);
});

test('findForSlot: slots cancelled while queued return promptly (no spacing paid); a queued slot still times out at its own limit', async () => {
  const spacing = 1000;
  const hang = () => new Promise(() => {});
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 50);
  const from = Date.now();
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => img.findForSlot(SLOT, env(hang, fit(YES), { signal: ctl.signal, spacingMs: spacing }))));
  assert.deepEqual(all.map(r => r.code), Array(5).fill('cancelled'));
  assert.ok(Date.now() - from < spacing, 'all five returned together');
  const head = img.findForSlot(SLOT, env(hang, fit(YES), { slotMs: 300, spacingMs: 1000 }));
  const queued = await img.findForSlot(SLOT, env(hang, fit(YES), { slotMs: 40, spacingMs: 1000 }));
  assert.equal(queued.code, 'timeout');
  assert.equal((await head).code, 'timeout');
});

test('findForSlot: a 429 with a short Retry-After pauses and is asked again; a long one stops the run\'s searching', async () => {
  let n = 0;
  const once = async () => (++n === 1 ? { status: 429, text: '', headers: { 'Retry-After': '0' } } : { status: 200, text: JSON.stringify({ query: { pages: [file(1)] } }) });
  assert.equal((await img.findForSlot(SLOT, env(once, fit(YES)))).ok, true);
  const run = { waited: 0 };
  let calls = 0;
  const long = async () => { calls++; return { status: 429, text: '', headers: { 'Retry-After': '99' } }; };
  await img.findForSlot(SLOT, env(long, fit(YES), { run }));
  await img.findForSlot(SLOT, env(long, fit(YES), { run }));
  assert.equal(calls, 1, 'the second slot asks nothing');
});

test('composeFigure: markdown-active characters in caption, subject and licence never reach the note', () => {
  const nasty = '%%hide%% #tag $x$ ==mark== https://evil.example/x ~~s~~ <b> [l](u) | `c` \\';
  const out = img.composeFigure({ id: 's', hash: 'h', url: URL1, page: 'https://commons.wikimedia.org/wiki/File:A.jpg', licence: nasty, caption: nasty, subject: nasty, kind: 'photo' });
  const rest = out.block.split('\n').slice(0, 2).join('\n').replace(URL1, '') + out.source.replace('https://commons.wikimedia.org/wiki/File:A.jpg', '');
  for (const bad of ['%', '#', '$', '==', '~', '<', '`', '|', '\\', '//']) assert.ok(!rest.includes(bad), bad);
  assert.ok(out.block.split('\n')[1].includes('hide') && /^\*[^*]+\*$/.test(out.block.split('\n')[1]));
});

test('cover save helpers: folder per language, safe file name with the picture hash, path stays in the folder, frontmatter value reads back', () => {
  assert.equal(img.coverFolderName('zh-TW'), '封面圖');
  assert.equal(img.coverFolderName('en'), 'Covers');
  const name = img.coverFileName('Ch: 1/2 [a]^#', URL1, 'jpg');
  assert.match(name, /^Ch 1 2 a-[0-9a-f]{8}\.jpg$/);
  assert.equal(img.coverFileName('x', URL1, 'jpg'), img.coverFileName('x', URL1.replace('upload', 'upload'), 'jpg'), 'same picture, same name');
  assert.match(img.coverFileName('...', URL1, 'png'), /^cover-/);
  assert.equal(img.coverFileName('x', URL1, 'gif'), undefined);
  assert.equal(img.coverPath('B/封面圖', name), `B/封面圖/${name}`);
  for (const bad of ['../x.jpg', 'a/b.jpg', '.hidden', '']) assert.equal(img.coverPath('B/Covers', bad), undefined, bad);
  assert.equal(img.coverPath('B/../Covers', 'a.jpg'), undefined);
  const rec = { file: 'B/Covers/a.jpg', key: 'a.jpg', caption: 'A "quoted" one', source: 'https://commons.wikimedia.org/wiki/File:A.jpg', missing: false, off: true };
  const read = value => img.readCoverRecord(`---\ntitle: T\nbook-cover: ${value}\n---\n# T\n`);
  assert.deepEqual(JSON.parse(JSON.stringify(read(img.coverFrontmatterValue(rec)))), rec);
  assert.deepEqual(JSON.parse(JSON.stringify(read(img.coverFrontmatterValue({ missing: true, off: false })))), { missing: true, off: false });
});

// ── live run 4: a Chinese subject never matched an English Commons title, so no candidate reached the look and 0 pictures were placed ──
test('findForSlot: a Han subject with no English terms still reaches the picture look (run 4: 0 images, 0 haiku calls); English terms filter by title', async () => {
  const han = { id: 'z1', subject: '雅克-路易·大衛《蘇格拉底之死》(1787)', kind: 'artwork' };
  const ai = fit(YES);
  const r = await img.findForSlot(han, env(reply(file(1)), ai));
  assert.equal(r.ok, true);
  assert.equal(ai.calls.length, 1, 'the look decides, no title filter a Han subject cannot pass');
  const ai2 = fit(YES);
  const r2 = await img.findForSlot({ ...han, terms: ['Death of Socrates David'] }, env(reply(file(1)), ai2));
  assert.deepEqual([r2.ok, r2.code, ai2.calls.length], [false, 'no_result', 0], 'with English terms an unrelated title is still skipped');
  const ai3 = fit(YES);
  assert.equal((await img.findForSlot({ ...han, terms: ['coffee grinder'] }, env(reply(file(1)), ai3))).ok, true);
});

test('parseMarker: the optional English query is kept (trimmed, 120 characters); a marker without one is as before', () => {
  const cf = S.load('core/book/chapter-file.ts');
  const m = cf.parseMarker(JSON.stringify({ subject: '蘇格拉底之死', kind: 'artwork', query: '  Death of Socrates David  ' }));
  assert.deepEqual([m.subject, m.kind, m.query], ['蘇格拉底之死', 'artwork', 'Death of Socrates David']);
  assert.equal('query' in cf.parseMarker(JSON.stringify({ subject: 'x', kind: 'photo' })), false);
  assert.equal(cf.parseMarker(JSON.stringify({ subject: 'x', kind: 'photo', query: 'q'.repeat(300) })).query.length, 120);
});
