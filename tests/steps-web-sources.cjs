// Web sources a reply names that the run never opened (V3.3 #06, D5): only URLs new in this reply, not opened and not in any
// input, get the note-language marker; Quick opens nothing, so the same rule marks every URL it adds.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { markUnverifiedUrls, webUrlKey, webUrlsIn } = S.load('core/web-sources.ts');
const { translate, translateNote } = S.load('i18n.ts');

const M = '(source not verified)';
const MARKERS = [M, '（來源未驗證）', '（来源未验证）'];
const mark = (detail, known = [], verified = []) => markUnverifiedUrls(detail, known, M, MARKERS, verified);

test('a fabricated URL is marked after the link, after an autolink and after a bare URL (before its trailing punctuation)', () => {
  assert.equal(mark('See [Paper](https://fake.example/p).'), `See [Paper](https://fake.example/p) ${M}.`);
  assert.equal(mark('See <https://fake.example/p>'), `See <https://fake.example/p> ${M}`);
  assert.equal(mark('See https://fake.example/p.'), `See https://fake.example/p ${M}.`);
  assert.equal(mark('來源 https://fake.example/p。'), `來源 https://fake.example/p ${M}。`);
  assert.equal(mark('[^1]: [Title](https://fake.example/p "t")'), `[^1]: [Title](https://fake.example/p "t") ${M}`, 'a footnote definition');
  assert.equal(mark('[Wiki](https://en.wikipedia.org/wiki/Foo_(bar))'), `[Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) ${M}`, 'balanced parentheses');
});
test('a known URL is not marked: http/https, trailing slash, fragment and host case are the same URL', () => {
  for (const written of ['https://a.example/x', 'http://a.example/x', 'https://a.example/x/', 'https://A.example/x#part', 'http://a.example/x/#p'])
    assert.equal(mark(`[a](${written})`, ['https://a.example/x']), `[a](${written})`, written);
  assert.equal(webUrlKey('https://a.example/'), webUrlKey('http://a.example'));
  assert.notEqual(webUrlKey('https://a.example/x?q=1'), webUrlKey('https://a.example/x?q=2'), 'the query is part of the page');
  assert.notEqual(webUrlKey('https://a.example/x'), webUrlKey('https://a.example/y'));
});
test('code, images, embeds, HTML tags and reference definitions are left byte for byte; a URL already marked is not marked twice', () => {
  const text = [
    '```\nhttps://fake.example/code\n```',
    '`https://fake.example/inline`',
    '``https://fake.example/two``',
    'Run ``curl https://fake.example/`x` `` first',
    '![](https://fake.example/a.png)',
    '<iframe src="https://fake.example/embed"></iframe>',
    '[ref]: https://fake.example/ref',
    `[x](https://fake.example/x) ${M}`,
    'https://fake.example/y（來源未驗證）'
  ].join('\n');
  assert.equal(mark(text), text);
});
test('backticks that nothing closes are no code: the URL after them is still marked', () => {
  assert.equal(mark('``https://fake.example/p'), `\`\`https://fake.example/p ${M}`);
  assert.equal(mark('``a`` https://fake.example/p ``b``'), `\`\`a\`\` https://fake.example/p ${M} \`\`b\`\``);
});
test('the URL text of a link is one URL: [url](url) gets one marker', () => {
  assert.equal(mark('[https://fake.example/p](https://fake.example/p)'), `[https://fake.example/p](https://fake.example/p) ${M}`);
});
test('a marker never goes inside a link destination: nested brackets, nested parentheses and an apostrophe mark after the `)`', () => {
  assert.equal(mark('[[PDF] Report](https://f.example/r.pdf)'), `[[PDF] Report](https://f.example/r.pdf) ${M}`);
  assert.equal(mark('[t](https://x.example/a_(b_(c)))'), `[t](https://x.example/a_(b_(c))) ${M}`);
  assert.equal(mark("[t](https://x.example/p's)"), `[t](https://x.example/p's) ${M}`);
  assert.equal(mark("[t](https://x.example/p's)", ['https://x.example/p']), "[t](https://x.example/p's)", 'known by the plain URL run');
  for (const text of ['[t](https://x.example/a_(b_(c_(d))))', '[t](https://x.example/a_(b'])
    assert.equal(mark(text), text, 'a destination that cannot be read gets no marker');
});
test('a copied marker after a verified URL is removed (any locale); an unverified one is kept once', () => {
  assert.equal(mark(`[f](https://f.example/a) ${M} and https://f.example/b（來源未驗證）.`, [], ['https://f.example/a', 'https://f.example/b']), '[f](https://f.example/a) and https://f.example/b.');
  assert.equal(mark(`[f](https://f.example/a) ${M}`, ['https://f.example/a']), `[f](https://f.example/a) ${M}`, 'only known, not verified: kept');
  assert.equal(mark(`[f](https://f.example/a) ${M} (source not verified) text`, [], ['https://f.example/a']), `[f](https://f.example/a) (source not verified) text`, 'only the marker right after the URL');
});
test('a removed marker takes only same-line spaces: the next line stays its own line', () => {
  const text = `[f](https://f.example/a)\n（來源未驗證） next`;
  assert.equal(mark(text, [], ['https://f.example/a']), text);
  assert.equal(mark(`[f](https://f.example/a) \t${M}\nnext`, [], ['https://f.example/a']), '[f](https://f.example/a)\nnext');
});
test('an HTML link is a link: its href is checked, the marker goes after the </a>, never inside the tag or the text', () => {
  const link = '<a href="https://marketingprofs.com/6/chandon1.asp">MarketingProfs：Title</a>';
  assert.equal(mark(`[^1]: ${link}`), `[^1]: ${link} ${M}`, 'a footnote definition');
  assert.equal(mark(`See ${link}.`), `See ${link} ${M}.`);
  assert.equal(mark("<A class='x' HREF='https://f.example/p' target=\"_blank\">https://f.example/p</A>"), `<A class='x' HREF='https://f.example/p' target="_blank">https://f.example/p</A> ${M}`, 'single quotes, any case, URL as the text');
  assert.equal(mark(link, [], ['https://marketingprofs.com/6/chandon1.asp']), link, 'opened: plain');
  assert.equal(mark(link, ['http://marketingprofs.com/6/chandon1.asp/']), link, 'known: plain');
  assert.equal(mark(`${link} ${M} more`, [], ['https://marketingprofs.com/6/chandon1.asp']), `${link} more`, 'a copied marker after a verified HTML link is removed');
  assert.equal(mark(`${link}（來源未驗證）`), `${link}（來源未驗證）`, 'already marked: once');
  for (const text of ['<a href="https://f.example/p">no closing tag', '<a href="https://f.example/p">text\n</a>', '<a href="/local">x</a>', '<a data-href="https://f.example/p">x</a>'])
    assert.equal(mark(text), text, text);
});
test('webUrlsIn finds the URLs of any text without trailing punctuation', () => {
  assert.deepEqual([...webUrlsIn('a https://x.example/1, b [t](http://y.example/2) c <https://z.example/3>.')], ['https://x.example/1', 'http://y.example/2', 'https://z.example/3']);
});
test('the marker exists in the three dictionaries and is written in the note language', () => {
  assert.equal(translate('en', 'note.source_unverified'), '(source not verified)');
  assert.equal(translate('zh-TW', 'note.source_unverified'), '（來源未驗證）');
  assert.equal(translate('zh-CN', 'note.source_unverified'), '（来源未验证）');
  assert.equal(translateNote('zh-CN', 'note.source_unverified'), translateNote('zh-TW', 'note.source_unverified'), 'note text follows the note language, like note.source_unconfirmed_0');
});

// ---- AiTaskService behaviour: a fake runtime with web events ----
const { load } = require('./support-replay.cjs');
const { AiTaskService } = load('core/ai-task-service.ts');
const ctx = (extra = {}) => ({ title: 'Topic', summary: 'Sum', rules: '', detail: '', task: 'Do the task', ancestors: '', sourceContext: '', mode: 'task', researchMode: 'local', researchDepth: 'fast', visualMode: 'off', ...extra });
const standard = extra => ctx({ researchMode: 'research', researchDepth: 'normal', ...extra });
const openPage = url => ({ method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'openPage', url } } } });
const rig = (opened, detail) => {
  const runtime = { runTask: async (_prompt, _model, _effort, _schema, controls) => {
    for (const url of opened) controls.onWebSearchEvent?.(openPage(url));
    return JSON.stringify({ summary: 'S', detail, suggestions: [], visualReferences: [] });
  } };
  return new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => runtime, claudeRuntime: () => runtime });
};
const OPENED = 'https://opened.example/page';
const FAKE = 'https://fake.example/made-up';

test('AiTaskService: a Standard run marks only the URL it never opened; opened, previous-Detail, user-text and reference URLs stay plain', async () => {
  const detail = [`[o](${OPENED}/)`, `[f](${FAKE})`, '[p](http://prev.example/a#x)', '[u](https://user.example/b)', '[r](https://ref.example/c)', '[s](https://src.example/d)'].join('\n');
  const result = await rig([OPENED], detail).askModel(standard({
    detail: 'Old: https://prev.example/a', userTexts: 'Pasted https://user.example/b', sourceContext: 'Local https://src.example/d',
    referenceGroups: [{ id: 'g', name: 'G', location: 'L', documents: [{ path: 'r.md', content: 'see https://ref.example/c' }] }], referenceDelivery: 'direct'
  }), 'gpt-6-luna', 'low');
  const lines = result.detail.split('\n');
  assert.equal(lines.filter(line => line.includes(M)).length, 1, result.detail);
  assert.ok(lines.find(line => line.includes(FAKE)).endsWith(M));
});
test('AiTaskService: a url in planUserText is a known source; one only the plan brief names is still marked', async () => {
  const detail = ['[u](https://user.example/b)', '[m](https://model.example/made)'].join('\n');
  const result = await rig([OPENED], detail).askModel(standard({ planBrief: '- ask: read https://model.example/made', planUserText: 'Use https://user.example/b' }), 'gpt-6-luna', 'low');
  const lines = result.detail.split('\n');
  assert.ok(!lines.find(line => line.includes('user.example')).includes(M), 'the user\'s url stays plain');
  assert.ok(lines.find(line => line.includes('model.example')).endsWith(M), 'a url from the brief only is marked');
});
test('AiTaskService: a Quick run opens nothing, so every URL the model wrote is marked, and no other line is added', async () => {
  const result = await rig([], `A [one](${FAKE})\nB https://other.example/x`).askModel(ctx(), 'gpt-6-luna', 'low');
  assert.equal(result.detail, `A [one](${FAKE}) ${M}\nB https://other.example/x ${M}`);
});
test('AiTaskService: a top (append) reply is only the inserted fragment; a URL of the old Detail stays plain in it', async () => {
  const result = await rig([], `New [old](https://prev.example/a) and [new](${FAKE})`).askModel(ctx({ updateMode: 'top', detail: 'Old [x](https://prev.example/a) [y](https://prev2.example/b)' }), 'gpt-6-luna', 'low');
  assert.equal(result.detail, `New [old](https://prev.example/a) and [new](${FAKE}) ${M}`);
});
test('AiTaskService: a re-run keeps an earlier marker once and writes the marker in the note language', async () => {
  const prev = `[f](${FAKE}) ${M}`;
  assert.equal((await rig([], prev).askModel(ctx({ detail: prev }), 'gpt-6-luna', 'low')).detail, prev);
  const zh = await rig([], `[f](${FAKE})`).askModel(ctx({ language: 'zh-TW', outputLanguage: 'zh-CN' }), 'gpt-6-luna', 'low');
  assert.equal(zh.detail, `[f](${FAKE}) （來源未驗證）`);
});
test('AiTaskService: a rewrite that drops an earlier marker gets it back; a run that opens the page drops it for good', async () => {
  const prev = `[f](${FAKE}) ${M}`;
  assert.equal((await rig([], `[f](${FAKE})`).askModel(ctx({ detail: prev }), 'gpt-6-luna', 'low')).detail, prev, 'the previous Detail does not vouch for a URL it marked');
  assert.equal((await rig([FAKE], `[f](${FAKE})`).askModel(standard({ detail: prev }), 'gpt-6-luna', 'low')).detail, `[f](${FAKE})`, 'opened now: verified');
});
test('AiTaskService: a reply that copies the previous marker loses it once this run opened the page, and keeps it once otherwise', async () => {
  const prev = `See [f](${FAKE}) ${M}`;
  assert.equal((await rig([FAKE], prev).askModel(standard({ detail: prev }), 'gpt-6-luna', 'low')).detail, `See [f](${FAKE})`);
  assert.equal((await rig([], prev).askModel(standard({ detail: prev }), 'gpt-6-luna', 'low')).detail, prev);
});
test('AiTaskService: a URL the user, the task or a reference gave stays plain even if the previous Detail marked it', async () => {
  const prev = `[u](https://user.example/b) ${M}\n[t](https://task.example/c) ${M}\n[r](https://ref.example/d) ${M}\n[f](${FAKE}) ${M}`;
  const result = await rig([], prev).askModel(ctx({
    detail: prev, userTexts: 'Pasted https://user.example/b', task: 'Read https://task.example/c',
    referenceGroups: [{ id: 'g', name: 'G', location: 'L', documents: [{ path: 'r.md', content: 'see https://ref.example/d' }] }], referenceDelivery: 'direct'
  }), 'gpt-6-luna', 'low');
  assert.equal(result.detail, `[u](https://user.example/b)\n[t](https://task.example/c)\n[r](https://ref.example/d)\n[f](${FAKE}) ${M}`);
});
test('AiTaskService: an intermediate (not reader-facing) reply is not marked', async () => {
  const result = await rig([], `[f](${FAKE})`).askModel(ctx({ intermediateDetail: true }), 'gpt-6-luna', 'low');
  assert.equal(result.detail, `[f](${FAKE})`);
});

test('dropUnverifiedUrls: an unopened link goes (list line, inline text kept, bare, autolink, <a> text kept, marked ones too); known and verified links, code and images stay', () => {
  const { dropUnverifiedUrls } = S.load('core/web-sources.ts');
  const drop = (detail, known = [], verified = []) => dropUnverifiedUrls(detail, known, MARKERS, verified);
  assert.equal(drop('Intro\n- [Title](https://x.example/a)\n- https://x.example/b\n- keep https://k.example/c\nEnd'), 'Intro\n- keep\nEnd', 'list lines holding only a link are removed; other text stays');
  assert.equal(drop('See [the report](https://x.example/a) now.'), 'See the report now.');
  assert.equal(drop('Read https://x.example/a, then <https://x.example/b> done'), 'Read, then  done');
  assert.equal(drop('Text (https://x.example/a) and f() stays.'), 'Text and f() stays.', 'a dropped bare url takes its own brackets, not others');
  assert.equal(drop('See （https://x.example/a）。'), 'See。');
  assert.equal(drop('See <a href="https://x.example/a">the page</a> here'), 'See the page here');
  assert.equal(drop(`Mark [t](https://x.example/a) ${M} end`), 'Mark t end', 'a marker goes with its link');
  assert.equal(drop(`Raw https://x.example/a ${M}`).trim(), 'Raw', 'a marked bare url goes with its marker');
  const kept = 'A [t](https://k.example/1) and https://v.example/2 and `https://c.example/3` and ![i](https://i.example/4).';
  assert.equal(drop(kept, ['https://k.example/1'], ['https://v.example/2']), kept, 'known, verified, code and images are untouched');
  assert.equal(drop(`[t](https://v.example/2) ${M}`, [], ['https://v.example/2']), '[t](https://v.example/2)', 'a verified link loses a copied marker');
  assert.equal(drop('No links here'), 'No links here');
});

test('AiTaskService source check: undefined keeps today\'s marking; summary vouches searched urls; open drops unopened urls (same events and detail)', async () => {
  const SEARCHED = 'https://searched.example/hit';
  const searchEvent = { method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', query: 'q', urls: [SEARCHED] } } } };
  const run = async sourceCheck => {
    const runtime = { runTask: async (_p, _m, _e, _s, controls) => {
      controls.onWebSearchEvent?.(searchEvent);
      controls.onWebSearchEvent?.(openPage(OPENED));
      return JSON.stringify({ summary: 'S', detail: `[o](${OPENED})\n[s](${SEARCHED})\n- [f](${FAKE})\nend`, suggestions: [], visualReferences: [] });
    } };
    const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'en', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => runtime, claudeRuntime: () => runtime });
    return (await service.askModel(standard(sourceCheck ? { sourceCheck } : {}), 'gpt-6-luna', 'low')).detail;
  };
  assert.equal(await run(undefined), `[o](${OPENED})\n[s](${SEARCHED}) ${M}\n- [f](${FAKE}) ${M}\nend`);
  assert.equal(await run('summary'), `[o](${OPENED})\n[s](${SEARCHED})\n- [f](${FAKE}) ${M}\nend`);
  assert.equal(await run('open'), `[o](${OPENED})\ns\nend`, 'a searched-only link is not opened: its text stays, the list line of the unknown one goes, nothing is marked');
});

test('AiTaskService source check: a picture-book write (summary, searchOptional, zh note) keeps a url its web search returned unmarked and marks an invented one; the card default (summary) is the same as stating it', async () => {
  const SEARCHED = 'https://searched.example/hit';
  const searchEvent = { method: 'item/completed', params: { item: { type: 'webSearch', action: { type: 'search', query: 'q', urls: [SEARCHED] } } } };
  const runtime = { runTask: async (_p, _m, _e, _s, controls) => {
    controls.onWebSearchEvent?.(searchEvent);
    return JSON.stringify({ summary: 'S', detail: `[s](${SEARCHED})\n- [f](${FAKE})\nend`, suggestions: [], visualReferences: [] });
  } };
  const service = new AiTaskService({ pluginDirectory: () => '/plugin', language: () => 'zh-TW', defaultReasoning: () => 'low', exchangeLoggingEnabled: () => false, exchanges: () => null, codexRuntime: () => runtime, claudeRuntime: () => runtime });
  const zh = translateNote('zh-TW', 'note.source_unverified');
  const detail = (await service.askModel(standard({ outputLanguage: 'zh-TW', noContentLog: true, searchOptional: true, sourceCheck: 'summary' }), 'gpt-6-luna', 'low')).detail;
  assert.equal(detail, `[s](${SEARCHED})\n- [f](${FAKE}) ${zh}\nend`);
});
