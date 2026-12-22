// The feedback survey and the problem report: who is invited and when, what is sent, and how it leaves VAM.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 22, 10).getTime();
const plain = value => JSON.parse(JSON.stringify(value));
const map = (title, daysAgo, topicCount = 9) => ({ title, mapPath: `Agent Workspace/Mind Maps/${title}/Map.md`, topicCount, modified: NOW - daysAgo * DAY });
const LONG_USER = [map('Macro', 1), map('Stocks', 9), map('Allocation', 30)];

const rules = load('core/feedback/invitation.ts');

test('invited: three maps worked on, edited on three days at least two weeks apart', () => {
  assert.equal(rules.invitationDue({}, LONG_USER, NOW), true);
});

test('never invited: too few maps, maps only tried out, or all of them made within days', () => {
  assert.equal(rules.invitationDue({}, [], NOW), false);
  assert.equal(rules.invitationDue({}, LONG_USER.slice(1), NOW), false, 'two maps');
  assert.equal(rules.invitationDue({}, [LONG_USER[0], LONG_USER[1], map('Tried', 30, 4)], NOW), false, 'the third has four cards');
  assert.equal(rules.invitationDue({}, [map('a', 0), map('b', 1), map('c', 13)], NOW), false, '13 days');
  assert.equal(rules.invitationDue({}, [map('a', 0), map('b', 0), map('c', 30)], NOW), false, 'two separate days');
});

test('files that a sync gave one date: the days this device counted decide, and only after two weeks', () => {
  const synced = [map('a', 0), map('b', 0), map('c', 0)];
  let state = {};
  for (const daysAgo of [14, 7, 1]) state = rules.countUseDay(state, NOW - daysAgo * DAY);
  assert.equal(rules.invitationDue(state, synced, NOW), false, '13 days between the first and the last');
  state = rules.countUseDay(state, NOW);
  assert.equal(rules.invitationDue(state, synced, NOW), true);
  assert.equal(rules.countUseDay(state, NOW + 1000), state, 'a day is counted once');
});

test('"No thanks" and a handed-over survey are final; putting it off brings it back once, after two weeks', () => {
  const later = days => NOW + days * DAY;
  assert.equal(rules.invitationDue({ closed: true }, LONG_USER, later(400)), false);
  const first = rules.invitationShown({}, NOW);
  assert.equal(rules.invitationDue(first, LONG_USER, later(13)), false);
  assert.equal(rules.invitationDue(first, LONG_USER, later(14)), true);
  const second = rules.invitationShown(first, later(14));
  assert.equal(rules.invitationDue(second, LONG_USER, later(400)), false, 'twice at most');
});

test('the saved state: broken fields are dropped, "closed" survives a save and load', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts', { obsidian });
  assert.equal('feedback' in settingsFromSaved({}), false);
  assert.equal('feedback' in settingsFromSaved({ feedback: ['x'] }), false);
  assert.deepEqual(
    plain(settingsFromSaved({ feedback: { closed: true, asked: -1, days: 'many', lastAsked: 'yesterday', firstSeen: '2026-12-01', title: 'Macro', answers: { use: { picked: ['book', 'x'] }, first: { picked: ['words'] }, end: 'got', most: 'book', wish: { picked: ['x'], text: 'faster' } } } }).feedback),
    { firstSeen: '2026-12-01', closed: true, answers: { use: { picked: ['book'] }, wish: { picked: [], text: 'faster' } } }
  );
});

// Everything in one bundle, so the interface language and the windows share one module state.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const notices = [];
const opened = [];
const Modal = class extends dom.makeModal({ focusFirst: true }) { open() { opened.push(this); super.open(); } };
const Notice = dom.makeNotice(notices);
const root = path.resolve(__dirname, '..');
const bundle = (() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-feedback-'));
  const entry = path.join(dir, 'entry.ts');
  const files = ['ui/feedback/feedback-control.ts', 'ui/feedback/press-recorder.ts', 'core/feedback/message.ts', 'core/feedback/questions.ts', 'core/feedback/delivery.ts', 'core/feedback/error-text.ts', 'core/feedback/diagnostics.ts', 'core/feedback/zip.ts', 'i18n.ts'];
  fs.writeFileSync(entry, files.map(file => `export * from ${JSON.stringify(path.join(root, file))};`).join('\n'));
  // The pause before the next question is only for the eye.
  try { return load(path.relative(root, entry), { obsidian: { ...obsidian, Modal, Notice } }, { setTimeout: fn => { fn(); return 0; } }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
const { t, setUiLanguage } = bundle;
const LANGUAGES = ['zh-TW', 'zh-CN', 'en'];
const ZIP = { name: 'vam-report.zip', bytes: bundle.zipFiles([{ name: 'log.txt', text: '紀錄' }], new Date(NOW)) };

/** The receiver as it is deployed (tools/feedback-receiver/Code.gs), on stand-ins for Google's services. */
function receiver() {
  const g = { mails: [], cache: new Map(), props: new Map(), down: false, issues: [], github: 201 };
  const context = vm.createContext({
    console: { error() {} },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: text => ({ text, setMimeType() { return this; } }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'mailbox@example.com' }) },
    Utilities: { base64Decode: text => [...Buffer.from(text, 'base64')], newBlob: (bytes, type, name) => ({ bytes, type, name }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: key => g.cache.get(key) ?? null, put: (key, value) => g.cache.set(key, value) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: key => g.props.get(key) ?? null, setProperty: (key, value) => g.props.set(key, value) }) },
    UrlFetchApp: { fetch: (url, options) => {
      if (g.github === 0) throw new Error('unreachable');
      if (g.github === 201) g.issues.push(plain({ url, key: options.headers.Authorization, ...JSON.parse(options.payload) }));
      return { getResponseCode: () => g.github, getContentText: () => JSON.stringify({ html_url: `https://github.test/issues/${g.issues.length}` }) };
    } },
    MailApp: {
      getRemainingDailyQuota: () => { if (g.denied) throw new Error('You do not have permission to call MailApp.getRemainingDailyQuota'); return 100; },
      sendEmail: mail => { if (g.down) throw new Error('mail down'); g.mails.push(plain(mail)); }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'tools/feedback-receiver/Code.gs'), 'utf8'), context);
  g.context = context;
  g.post = contents => JSON.parse(context.doPost({ postData: { contents } }).text);
  return g;
}

function harness(options = {}) {
  setUiLanguage(options.language ?? 'zh-TW');
  opened.length = 0; notices.length = 0;
  const h = { computer: options.computer ?? { value: null }, state: options.state ?? {}, saves: 0, logs: [], failures: [], busy: false, reads: 0, now: NOW, receiver: receiver(), offline: false, posted: [] };
  let id = 0;
  const post = async (url, body) => {
    if (h.offline) throw new Error('net::ERR_INTERNET_DISCONNECTED');
    h.posted.push(body);
    const text = JSON.stringify(h.receiver.post(body));
    if (h.loseAnswer) { h.loseAnswer = false; throw new Error('connection reset'); }
    return { status: 200, text };
  };
  const ports = {
    app: {}, version: () => '0.40.0', state: () => h.state,
    saveState: async state => { if (h.failSave) throw new Error('disk full'); h.saves++; h.state = plain(state); },
    shared: { read: () => h.computer.value, write: state => { h.computer.value = plain(state); } },
    maps: async () => { h.reads++; h.onRead?.(); return options.maps ?? LONG_USER; },
    busy: () => h.busy, attachment: () => ZIP, recordFailure: raw => h.failures.push(raw),
    wait: async () => {}, now: () => h.now, log: line => h.logs.push(line),
    delivery: options.nowhere ? null : new bundle.ServiceDelivery('https://receiver.test/exec', post, () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}`)
  };
  // A new control is a new Obsidian session over the same saved state.
  h.session = () => (h.control = new bundle.FeedbackControl(ports));
  h.session();
  return h;
}
const top = () => opened.at(-1);
const allText = modal => [modal.titleEl, modal.contentEl].flatMap(el => dom.findAll(el, () => true)).map(el => el.text).filter(Boolean).join('\n');
const buttonOf = (modal, key) => dom.button(modal.contentEl, t(key));
const settle = async () => { for (let i = 0; i < 5; i++) await dom.tick(); };
const press = (modal, key) => { const el = buttonOf(modal, key); assert.ok(el, `button ${key}`); el.click(); return settle(); };
const choose = (modal, id, code) => { const el = dom.find(modal.contentEl, item => item.dataset?.choice === `${id}-${code}`); assert.ok(el, `${id}-${code} on "${modal.titleEl.text}"`); el.click(); };
const type = (modal, tag, value) => { const el = dom.find(modal.contentEl, item => item.tag === tag); assert.ok(el, tag); el.value = value; el.input(); };

test('while there is nowhere to send to: no invitation, no report window, and the maps are not read', async () => {
  const h = harness({ nowhere: true });
  await h.control.mapOpened();
  h.control.report();
  assert.equal(h.control.available, false);
  assert.equal(opened.length + h.reads + h.saves, 0);
});

test('opening VAM: someone who does not qualify sees nothing, and no invitation is counted', async () => {
  const h = harness({ maps: LONG_USER.slice(1) });
  await h.control.mapOpened();
  assert.equal(opened.length, 0);
  assert.equal(h.state.asked, undefined);
  await h.control.mapOpened();
  assert.equal(h.reads, 1, 'the maps are read once per session');
});

test('no invitation while AI runs, also when it starts while the maps are read; the next opening asks', async () => {
  const h = harness();
  h.busy = true;
  await h.control.mapOpened();
  assert.equal(opened.length, 0);
  h.busy = false;
  h.onRead = () => { h.busy = true; };
  await h.control.mapOpened();
  assert.equal(opened.length, 0);
  assert.equal(h.state.asked, undefined, 'an invitation nobody saw is not counted');
  h.onRead = undefined; h.busy = false;
  await h.control.mapOpened();
  assert.equal(opened.length, 1);
  await h.control.mapOpened();
  assert.equal(opened.length, 1, 'once per session');
});

test('Enter on the opening page begins the survey: it never declines by accident', async () => {
  const h = harness();
  await h.control.mapOpened();
  assert.equal(dom.focusedNow(), buttonOf(top(), 'ui.feedback_hello_start'));
  assert.equal(h.state.closed, undefined);
});

test('"No thanks" ends it for good: later sessions do not even read the maps', async () => {
  const h = harness();
  await h.control.mapOpened();
  await press(top(), 'ui.feedback_decline');
  assert.equal(top().isOpen, false);
  assert.equal(h.state.closed, true);
  opened.length = 0;
  for (const days of [1, 14, 400]) { h.now = NOW + days * DAY; h.session(); await h.control.mapOpened(); }
  assert.equal(opened.length, 0);
  assert.equal(h.reads, 1);
});

/** From the opening page to the first question, then the answers in turn; a page that waits is moved on. */
const begin = modal => press(modal, 'ui.feedback_hello_start');
const answer = async (modal, id, ...codes) => {
  for (const code of codes) choose(modal, id, code);
  await settle();
  if (dom.find(modal.contentEl, el => el.dataset?.choice === `${id}-${codes[0]}`)) await press(modal, 'ui.feedback_next');
};

test('closed half-way: the answers wait unsent for one more invitation after two weeks, which goes on from them; then never again', async () => {
  const h = harness();
  await h.control.mapOpened();
  await begin(top());
  await answer(top(), 'use', 'map');
  await answer(top(), 'want', 'learn');
  top().close(); await settle();
  assert.equal(top().isOpen, true, 'it asks first');
  assert.equal(top().titleEl.text, t('ui.feedback_leave_0', 2));
  await press(top(), 'ui.feedback_leave_go');
  assert.equal(top().isOpen, false);
  assert.equal(h.posted.length, 0);
  assert.deepEqual(h.state.answers, { use: { picked: ['map'] }, want: { picked: ['learn'] } });
  opened.length = 0;
  h.now = NOW + 13 * DAY; h.session(); await h.control.mapOpened();
  assert.equal(opened.length, 0);
  h.now = NOW + 14 * DAY; h.session(); await h.control.mapOpened();
  assert.equal(opened.length, 1);
  assert.equal(top().titleEl.text, t('ui.feedback_q_end'));
  top().close(); top().close(); await settle();
  assert.equal(top().isOpen, false, 'closing the page that asks is leaving');
  h.now = NOW + 60 * DAY; h.session(); await h.control.mapOpened();
  assert.equal(opened.length, 1);
});

test('leaving: with nothing answered it just closes; otherwise the given answers can be sent, or the survey goes on', async () => {
  const h = harness();
  await h.control.mapOpened();
  await begin(top());
  top().close(); await settle();
  assert.equal(top().isOpen, false);
  assert.equal(h.state.closed, undefined);
  h.now = NOW + 14 * DAY; h.session(); await h.control.mapOpened();
  await begin(top());
  await answer(top(), 'use', 'map');
  top().close();
  await press(top(), 'ui.feedback_leave_stay');
  assert.equal(top().titleEl.text, t('ui.feedback_q_want'));
  top().close();
  const send = dom.button(top().contentEl, t('ui.feedback_leave_send_0', 1));
  send.click(); await settle();
  assert.match(h.receiver.mails[0].body, /\(use=map\)/);
  assert.equal(h.state.closed, true);
  top().close();
  assert.equal(top().isOpen, false, 'after sending it closes at once');
});

test('an invitation that cannot be remembered is not shown', async () => {
  // This day is already counted, so the first thing to save is the invitation.
  const h = harness({ state: { firstSeen: '2026-12-22', lastSeen: '2026-12-22', days: 1 } });
  h.failSave = true;
  await h.control.mapOpened();
  assert.equal(opened.length, 0);
  assert.match(h.logs.join(), /disk full/);
  assert.equal(h.computer.value.asked, undefined, 'nor does it count for the other vaults');
});

const SECRET = 'My-secret-plan';
/** Someone who used everything, made a book last and found its content the hardest part: the longest way. */
const PRESSES = [['use', 'map', 'research', 'chat', 'image', 'book', 'share'], ['last', 'book'], ['want', 'learn'], ['end', 'got'], ['book', 'part'], ['fix', 'shallow', 'voice'], ['hard', 'deep'], ['deep', 'long', 'miss'], ['change', 'no']];
test('the whole survey in each language: the mail holds the answers and the own words, and no map name', async () => {
  for (const language of LANGUAGES) {
    const h = harness({ language, maps: [map(SECRET, 1), map(`${SECRET}-2`, 9), map(`${SECRET}-3`, 30)] });
    await h.control.mapOpened();
    const modal = top();
    assert.ok(allText(modal).includes(t('ui.feedback_hello_who')));
    await begin(modal);
    for (const [id, ...codes] of PRESSES) {
      if (id === 'want') type(modal, 'textarea', '總體經濟');
      await answer(modal, id, ...codes);
    }
    assert.equal(modal.titleEl.text, t('ui.feedback_q_wish'));
    assert.ok(allText(modal).includes(t('ui.feedback_survey_note')), 'what is sent is said before Send');
    type(modal, 'textarea', '研究時告訴我還要多久');
    await press(modal, 'ui.feedback_email_survey');
    type(modal, 'input', 'reader@example.org');
    await press(modal, 'ui.feedback_send');
    assert.ok(allText(modal).includes(t('ui.feedback_sent')), allText(modal));
    const [mail] = h.receiver.mails;
    assert.equal(mail.to, 'mailbox@example.com');
    assert.equal(mail.replyTo, 'reader@example.org');
    assert.equal(mail.subject, '[VAM 問卷] v0.40.0');
    assert.equal(mail.attachments, undefined);
    for (const [id, ...codes] of PRESSES) for (const code of codes) assert.ok(mail.body.includes(`(${id}=${code})`), `${id}=${code}`);
    assert.ok(mail.body.includes('弄懂一個主題 (want=learn)\n總體經濟'), mail.body);
    assert.ok(mail.body.includes('研究時告訴我還要多久'));
    for (const secret of [SECRET, 'Agent Workspace', 'Map.md']) assert.ok(!h.posted[0].includes(secret));
    assert.equal(h.state.closed, true);
    assert.equal(h.state.answers, undefined, 'nothing is kept once it was sent');
    modal.close(); await settle();
    assert.equal(h.state.answers, undefined);
  }
});

test('own words alone are an answer, a page can be skipped, and a page that names a problem waits for a word', async () => {
  const h = harness();
  await h.control.mapOpened();
  await begin(top());
  const title = key => assert.equal(top().titleEl.text, t(key));
  assert.equal(buttonOf(top(), 'ui.feedback_next').disabled, true, 'the first page needs an answer');
  type(top(), 'textarea', '只裝了，還沒用');
  await press(top(), 'ui.feedback_next');
  title('ui.feedback_q_want');
  await press(top(), 'ui.feedback_skip');
  choose(top(), 'end', 'stuck'); await settle();
  title('ui.feedback_q_hard');
  choose(top(), 'hard', 'trouble'); await settle();
  title('ui.feedback_q_hard');
  type(top(), 'textarea', '等到睡著');
  await press(top(), 'ui.feedback_next');
  title('ui.feedback_q_trouble');
  await press(top(), 'ui.feedback_back');
  choose(top(), 'hard', 'none');
  await press(top(), 'ui.feedback_next');
  title('ui.feedback_q_change');
  await press(top(), 'ui.feedback_skip');
  title('ui.feedback_q_wish');
  await press(top(), 'ui.feedback_send');
  const [mail] = h.receiver.mails;
  assert.ok(mail.body.startsWith('你用 VAM 做過哪些事？\n只裝了，還沒用\n\n'), mail.body);
  assert.ok(mail.body.includes('都很順 (hard=none)\n等到睡著'));
  assert.ok(!mail.body.includes('want='), 'a skipped question is left out');
});

test('every way through: 10 questions at most, and the number shown never grows', () => {
  const { surveyQuestions, surveyLength, surveyOptions, withAnswer, MOST_QUESTIONS } = bundle;
  const uses = ['map', 'research', 'chat', 'image', 'book', 'share'];
  let ways = 0;
  const walk = (answers, index, shown) => {
    const question = surveyQuestions(answers)[index];
    if (!question) { ways++; assert.ok(index <= MOST_QUESTIONS, JSON.stringify(answers)); return; }
    const length = surveyLength(answers);
    assert.ok(length <= shown, `${question.id}: ${shown} became ${length}`);
    const deciding = ['last', 'end', 'book', 'hard'].includes(question.id);
    const codes = surveyOptions(question, answers).map(([code]) => code).slice(0, deciding ? undefined : 1);
    for (const code of codes) walk(withAnswer(answers, question.id, { picked: [code] }), index + 1, length);
    if (deciding || !codes.length) walk(withAnswer(answers, question.id, { picked: [], text: 'x' }), index + 1, length);
  };
  for (let mask = 1; mask < 64; mask++) walk(withAnswer({}, 'use', { picked: uses.filter((_, bit) => (mask >> bit) & 1) }), 1, MOST_QUESTIONS);
  assert.ok(ways > 1000);
});

test('nobody is asked about what they did not do, and a changed answer takes its follow-ups with it', () => {
  const { surveyQuestions, surveyOptions, withAnswer, SURVEY_QUESTIONS } = bundle;
  const ids = answers => plain(surveyQuestions(answers).map(({ id }) => id));
  const give = (answers, id, ...picked) => withAnswer(answers, id, { picked });
  let answers = give({}, 'use', 'map');
  assert.deepEqual(ids(answers), ['use', 'want', 'end', 'map', 'next', 'hard', 'change', 'why', 'wish']);
  assert.deepEqual(ids(give(answers, 'end', 'forgot')), ['use', 'want', 'end', 'why', 'wish'], 'nothing more about a time they forgot');
  assert.ok(!ids(give(answers, 'use', 'map', 'share')).includes('next'), 'it would be one question too many');
  answers = give(give(give(give(answers, 'use', 'map', 'image'), 'last', 'map'), 'map', 'glance'), 'why', 'when');
  assert.deepEqual(plain(surveyOptions(SURVEY_QUESTIONS[1], answers).map(([code]) => code)), ['map', 'image']);
  answers = give(give(answers, 'hard', 'first'), 'first', 'words', 'off');
  assert.equal(give(answers, 'hard', 'obey').first, undefined);
  answers = give(answers, 'use', 'image', 'book');
  assert.deepEqual([answers.last, answers.map, answers.why], [undefined, undefined, undefined], 'about the map and the book they had not made');
  assert.ok(!ids(give(give(answers, 'last', 'book'), 'book', 'plan')).includes('fix'), 'nothing to change in a book not written');
  assert.equal(give(answers, 'use').use, undefined, 'nothing left = not answered');
  for (const language of LANGUAGES) {
    setUiLanguage(language);
    for (const { text, options, hint } of SURVEY_QUESTIONS) for (const key of [text, ...(hint ? [hint] : []), ...(options ?? []).map(option => option[1])]) assert.notEqual(t(key), key);
  }
});

test('"nothing" never stands beside another choice', () => {
  const { toggled } = bundle;
  assert.deepEqual([...toggled(['shallow', 'voice'], 'none')], ['none']);
  assert.deepEqual([...toggled(['none'], 'shallow')], ['shallow']);
  assert.deepEqual([...toggled(['shallow', 'voice'], 'shallow')], ['voice']);
});

test('the report: one field and Send; the ZIP goes along, and a failure that was on screen is put into the record', async () => {
  const h = harness();
  h.control.report(`EACCES: permission denied, open '/Users/kim/${SECRET}.md'`);
  const modal = top();
  assert.equal(h.failures.length, 1);
  assert.equal(dom.findAll(modal.contentEl, el => ['textarea', 'input'].includes(el.tag)).length, 1);
  assert.equal(buttonOf(modal, 'ui.feedback_send').disabled, true);
  type(modal, 'textarea', '一直轉圈');
  await press(modal, 'ui.feedback_send');
  const [mail] = h.receiver.mails;
  assert.deepEqual(JSON.parse(h.posted[0]).issue, { text: '一直轉圈', error: 'EACCES' });
  assert.equal(mail.subject, '[VAM 回報] v0.40.0');
  assert.match(mail.body, /^一直轉圈\n/);
  assert.equal(mail.replyTo, undefined);
  assert.deepEqual(mail.attachments[0].bytes, [...ZIP.bytes]);
  assert.ok(!h.posted[0].includes(SECRET));
  h.control.report();
  assert.equal(dom.find(top().contentEl, el => el.tag === 'textarea').value, '', 'the next report starts empty');
});

test('no connection: the words stay, also after closing the window, and trying again sends them once', async () => {
  const h = harness();
  h.offline = true;
  h.control.report();
  type(top(), 'textarea', '研究卡住');
  await press(top(), 'ui.feedback_send');
  assert.ok(allText(top()).includes(t('ui.feedback_send_failed')));
  top().close();
  h.control.report();
  assert.equal(dom.find(top().contentEl, el => el.tag === 'textarea').value, '研究卡住');
  h.offline = false;
  // The mail went out, only its answer was lost: the second try must not become a second mail.
  h.loseAnswer = true;
  await press(top(), 'ui.feedback_send');
  await press(top(), 'ui.feedback_send_again');
  assert.equal(h.posted.length, 2);
  assert.equal(h.receiver.mails.length, 1);
  assert.ok(allText(top()).includes(t('ui.feedback_sent')));
});

test('words added while a report is on its way stay for the next one', async () => {
  const h = harness();
  h.control.report();
  type(top(), 'textarea', '研究卡住');
  buttonOf(top(), 'ui.feedback_send').click();
  type(top(), 'textarea', '研究卡住，重開就好');
  await settle();
  assert.equal(h.receiver.mails.length, 1);
  h.control.report();
  assert.equal(dom.find(top().contentEl, el => el.tag === 'textarea').value, '研究卡住，重開就好');
});

test('a survey that could not be sent and was closed: the next session offers it again with its answers', async () => {
  const h = harness();
  await h.control.mapOpened();
  await press(top(), 'ui.feedback_hello_start');
  choose(top(), 'use', 'map');
  h.offline = true;
  top().close();
  dom.findAll(top().contentEl, el => el.tag === 'button').find(el => el.text === t('ui.feedback_leave_send_0', 1)).click();
  await settle();
  assert.ok(allText(top()).includes(t('ui.feedback_send_failed')));
  top().close();
  await settle();
  assert.equal(h.state.asked, undefined);
  assert.deepEqual(plain(h.state.answers), { use: { picked: ['map'] } });
  h.offline = false;
  h.session();
  await h.control.mapOpened();
  assert.equal(opened.length, 2);
});

test('a survey closed while it is being sent, which then fails: it still comes back with its answers', async () => {
  const h = harness();
  await h.control.mapOpened();
  await begin(top());
  choose(top(), 'use', 'map');
  h.offline = true;
  top().close();
  dom.button(top().contentEl, t('ui.feedback_leave_send_0', 1)).click();
  top().close();
  await settle();
  assert.equal(top().isOpen, false);
  h.offline = false;
  h.session();
  await h.control.mapOpened();
  assert.equal(opened.length, 2);
  assert.equal(top().titleEl.text, t('ui.feedback_q_want'));
});

test('several vaults on one computer: one that was asked, declined or answered speaks for the others', async () => {
  const computer = { value: null };
  const a = harness({ computer });
  await a.control.mapOpened();
  assert.equal(opened.length, 1);
  assert.deepEqual(computer.value, { asked: 1, lastAsked: '2026-12-22' }, 'no answers and nothing about the vault');
  const other = async (days, state = {}) => { const h = harness({ computer, state }); h.now = NOW + days * DAY; await h.control.mapOpened(); return h; };
  await other(13);
  assert.equal(opened.length, 0, 'the other vault waits the two weeks too');
  await other(14);
  assert.equal(opened.length, 1);
  await other(400);
  assert.equal(opened.length, 0, 'twice at most, all vaults together');

  computer.value = null;
  const b = harness({ computer });
  await b.control.mapOpened();
  await press(top(), 'ui.feedback_decline');
  assert.equal(computer.value.closed, true);
  await other(400);
  assert.equal(opened.length, 0);
});

test('several vaults: an answer from before they shared anything counts, and without the shared record each vault goes by its own', async () => {
  const computer = { value: null };
  const done = harness({ computer, state: { asked: 1, lastAsked: '2026-12-22', closed: true } });
  await done.control.mapOpened();
  assert.equal(computer.value.closed, true);
  const second = harness({ computer });
  await second.control.mapOpened();
  assert.equal(opened.length + second.reads, 0);
  for (const value of ['broken', null, { asked: 'x', closed: 1 }]) {
    const own = harness({ computer: { value }, state: { closed: true } });
    await own.control.mapOpened();
    assert.equal(opened.length, 0, 'its own state still counts');
    await harness({ computer: { value } }).control.mapOpened();
    assert.equal(opened.length, 1);
  }
});

test('several vaults: a survey that could not be sent comes back in its own vault only, also after a save and load', async () => {
  const computer = { value: null };
  const h = harness({ computer });
  await h.control.mapOpened();
  await begin(top());
  choose(top(), 'use', 'map');
  h.offline = true;
  top().close();
  dom.button(top().contentEl, t('ui.feedback_leave_send_0', 1)).click();
  await settle();
  top().close();
  await settle();
  const saved = plain(rules.normalizeFeedbackState(h.state));
  assert.equal(saved.unsent, true);
  const other = harness({ computer });
  await other.control.mapOpened();
  assert.equal(opened.length, 0);
  const again = harness({ computer, state: saved });
  await again.control.mapOpened();
  assert.equal(opened.length, 1);
  assert.equal(top().titleEl.text, t('ui.feedback_q_want'), 'it goes on from the kept answers');
  assert.equal(rules.normalizeFeedbackState(again.state).unsent, undefined);
  assert.equal(computer.value.asked, 1);
});

test('an address with a mistake is pointed out and nothing is sent', async () => {
  const h = harness();
  h.control.report();
  type(top(), 'textarea', 'x');
  await press(top(), 'ui.feedback_email_open');
  type(top(), 'input', 'reader@example');
  await press(top(), 'ui.feedback_send');
  assert.ok(allText(top()).includes(t('ui.feedback_email_wrong')));
  assert.equal(h.posted.length, 0);
});

test('only the receiver\'s own "ok" counts as sent: an error page or a refusal keeps the words', async () => {
  for (const answer of [{ status: 200, text: '<html>Sorry, unable to open the file</html>' }, { status: 200, text: '{"ok":false,"problem":"full"}' }, { status: 500, text: '{"ok":true}' }]) {
    const delivery = new bundle.ServiceDelivery('https://receiver.test/exec', async () => answer, () => 'id');
    await assert.rejects(delivery.send({ kind: 'report', subject: 's', body: 'b', replyTo: '' }), answer.text);
  }
});

test('the receiver without the permission to send: it says so, and opens no issue for a report nobody gets', () => {
  const g = receiver();
  g.props.set('GITHUB_KEY', 'key');
  g.denied = true;
  const answer = g.post(JSON.stringify({ format: 1, id: '00000000-0000-4000-8000-000000000001', kind: 'report', subject: 's v0.40.0', body: 'x', replyTo: '', issue: { text: 'x', error: '' } }));
  assert.deepEqual(answer, { ok: false, problem: 'failed: permission' });
  assert.equal(g.issues.length, 0);
  assert.equal(g.mails.length, 0);
});

test('a receiver that answers but does not take it: nobody is told to check the connection, and the log says why', async () => {
  const h = harness();
  h.receiver.down = true;
  h.control.report();
  type(top(), 'textarea', '研究卡住');
  await press(top(), 'ui.feedback_send');
  assert.ok(allText(top()).includes(t('ui.feedback_send_not_taken')));
  assert.ok(!allText(top()).includes(t('ui.feedback_send_failed')));
  h.receiver.down = false;
  await press(top(), 'ui.feedback_send_again');
  assert.equal(h.receiver.mails.length, 1);

  const lines = [];
  const message = { kind: 'report', subject: 's', body: SECRET, replyTo: '' };
  const refused = new bundle.ServiceDelivery('https://receiver.test/exec', async () => ({ status: 200, text: '{"ok":false,"problem":"failed"}' }), () => 'id', line => lines.push(line));
  await assert.rejects(refused.send(message));
  const offline = new bundle.ServiceDelivery('https://receiver.test/exec', async () => { throw new Error('ERR ' + SECRET); }, () => 'id', line => lines.push(line));
  await assert.rejects(offline.send(message));
  assert.deepEqual(lines, ['feedback: not taken over (200, failed)', 'feedback: receiver not reached']);
});

test('the receiver: refuses what VAM does not send, writes only to its own mailbox, and stops at 80 mails a day', () => {
  const g = receiver();
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const good = { format: 1, id: id(1), kind: 'report', subject: '[VAM 回報] v0.40.0', body: 'x', replyTo: '' };
  const send = change => g.post(JSON.stringify({ ...good, ...change }));
  assert.equal(g.post('').problem, 'size');
  assert.equal(g.post('x'.repeat(3000001)).problem, 'size');
  assert.equal(g.post('not json').problem, 'format');
  for (const change of [{ format: 2 }, { kind: 'constructor' }, { id: '../x' }, { body: ' ' }, { body: 5 }]) assert.equal(send(change).problem, 'format', JSON.stringify(change));
  assert.equal(send({ attachment: { name: 'x.exe', base64: 'TVqQ' } }).problem, 'attachment');
  assert.equal(g.mails.length, 0);
  assert.equal(send({ to: 'victim@example.org', replyTo: 'a@b.co\nBcc: victim@example.org', subject: 'Buy now' }).ok, true);
  assert.deepEqual([g.mails[0].to, g.mails[0].subject, g.mails[0].replyTo], ['mailbox@example.com', '[VAM 回報]', undefined]);
  g.down = true;
  assert.deepEqual(send({ id: id(2) }), { ok: false, problem: 'failed: Error' });
  g.down = false;
  assert.equal(send({ id: id(2) }).ok, true, 'a mail that failed is not remembered as sent');
  for (let n = 3; n <= 80; n++) assert.equal(send({ id: id(n) }).ok, true);
  assert.equal(send({ id: id(81) }).problem, 'full');
  assert.equal(g.mails.length, 80);
});

test('a report becomes a public issue: the words, the version and the kind of error, and nothing private', () => {
  const g = receiver();
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const send = (n, change = {}) => g.post(JSON.stringify({ format: 1, id: id(n), kind: 'report', subject: '[VAM 回報] v0.40.0', body: 'x', replyTo: 'kim@example.com', issue: { text: '一直轉圈', error: 'EACCES' }, ...change }));
  assert.equal(send(1).ok, true);
  assert.equal(g.issues.length, 0, 'no key stored: mail only');
  g.props.set('GITHUB_KEY', 'KEY');
  const text = '一直轉圈，我是 kim@example.com 電話 0912-345-678\n開 /Users/kim/Vault/Fed rate.md 或 C:\\kim\\a b.md，預算表.xlsx 見 https://example.com/x?k=1\n# @someone 看 #12 ![x](y) <img src=z> sk-abcdefghijklmnop';
  assert.equal(send(2, { issue: { text, error: 'EACCES' } }).ok, true);
  const [issue] = g.issues;
  assert.equal(issue.url, 'https://api.github.com/repos/kevcltsai/visual-agent-map/issues');
  assert.equal(issue.title, '一直轉圈，我是 [email] 電話 [number]');
  for (const secret of ['kim', '0912', 'Fed rate', '預算表', 'example.com', 'abcdefghijkl', '@someone', '#12', '![', '<img', 'KEY']) assert.ok(!(issue.title + issue.body).includes(secret), `${secret} in ${issue.body}`);
  const masked = plain(['[[離婚計畫]] 當掉', 'budget.csv, photo.webp', 'Projects/Client A/Offer letter.md 打不開', '在 /opt/data/kev/x 裡', '/Users/test/secret.md', '研究 and/or 展開 1/2'].map(g.context.withoutPrivate));
  assert.deepEqual(masked, ['[note] 當掉', '[file], [file]', '[path] 打不開', '在 [path] 裡', '[path]', '研究 and/or 展開 1/2']);
  for (const kept of ['一直轉圈', 'Error: EACCES', 'VAM 0.40.0']) assert.ok(issue.body.includes(kept), kept);
  assert.ok(g.mails.at(-1).body.includes('https://github.test/issues/1'), 'the mail links the issue');
  assert.equal(send(3, { kind: 'survey', subject: '[VAM 問卷] v0.40.0' }).ok, true);
  assert.equal(g.issues.length, 1, 'survey answers are never public');
  g.down = true;
  assert.equal(send(4).ok, false);
  g.down = false;
  assert.equal(send(4).ok, true);
  assert.equal(g.issues.length, 2, 'the second try of a mail that failed opens no second issue');
  for (const answer of [0, 403]) { g.github = answer; assert.equal(send(5 + answer).ok, true, 'GitHub fails: the report still arrives'); }
  assert.match(g.mails.at(-1).body, /沒有開成 GitHub issue：403/);
  g.github = 201;
  g.context.stopIssues();
  assert.equal(send(6).ok, true);
  assert.equal(g.issues.length, 2, 'stopped');
  g.context.startIssues();
  for (let n = 10; n < 25; n++) assert.equal(send(n).ok, true);
  assert.equal(g.issues.length + 2, 10, 'ten a day, the two failed tries included');
  assert.equal(g.mails.length, 22, 'every report arrived as mail');
});

test('the ZIP opens with the usual tools and holds every file as written', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-zip-'));
  try {
    const files = [{ name: 'log.txt', text: '第一行\nsecond' }, { name: 'environment.json', text: '{"vam":"0.40.0"}' }];
    fs.writeFileSync(path.join(dir, 'r.zip'), bundle.zipFiles(files, new Date(NOW)));
    const script = 'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps({n:z.read(n).decode() for n in z.namelist()}))';
    const read = JSON.parse(execFileSync('python3', ['-c', script, path.join(dir, 'r.zip')], { encoding: 'utf8' }));
    assert.deepEqual(read, Object.fromEntries(files.map(({ name, text }) => [name, text])));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an error in the record: VAM\'s own wording and code positions, never a note, a name or a path', () => {
  const raws = [
    `ENOENT: no such file or directory, open '/Users/kim/Vault/Agent Workspace/${SECRET}/Notes/Fed rate.md'`,
    `Unexpected token '這', "${SECRET} 這張卡片" is not valid JSON`,
    `C:\\Users\\kim\\${SECRET}.md is locked`,
    `usage limit reached for ${SECRET}`,
    `SECRETPLAN ${SECRET} exit code 1`,
    `Cannot read properties of undefined (reading '${SECRET}')`
  ];
  const stack = `Error: ${SECRET}\n    at MapRepository.save (/Users/kim/Vault/.obsidian/plugins/visual-agent-map/main.js:12:34)\n    at ${SECRET} 這張 (/Users/kim/x.js:1:2)\n    at async run (app.js:5:6)`;
  for (const language of LANGUAGES) {
    setUiLanguage(language);
    const text = bundle.diagnosticText(raws.map(raw => ({ at: '2026-12-22T02:00:00.000Z', kind: 'log', text: raw, stack })));
    for (const secret of [SECRET, 'kim', 'Vault', 'Fed rate', '這張', 'SECRETPLAN']) assert.ok(!text.includes(secret), `${language}: ${secret}`);
    for (const kept of ['ENOENT', 'is not valid JSON', 'provider: quota', 'exit code 1', 'Cannot read properties of undefined', 'at MapRepository.save (VAM:12:34)', 'at … (other:1:2)', 'at async run (Obsidian:5:6)']) assert.ok(text.includes(kept), `${language}: ${kept} in ${text}`);
assert.match(bundle.describeError(t('ui.codex_app_server_exit_code_0', 1)), /^ui\.codex_app_server_exit_code_0: .*1$/);
    assert.ok(!bundle.describeError(t('ui.codex_app_server_exit_code_0', SECRET)).includes(SECRET));
    assert.ok(bundle.describeError(`log：${t('log.exchange_log_save_failed_0', SECRET)}`).startsWith('log.exchange_log_save_failed_0: '));
  }
});

test('the record: survives a restart, keeps the newest 400 lines and starts over when its file is broken', async () => {
  const files = new Map();
  const adapter = { exists: async p => files.has(p), read: async p => files.get(p), write: async (p, data) => void files.set(p, data), remove: async p => void files.delete(p), rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); } };
  const first = new bundle.DiagnosticRecord(() => NOW);
  await first.keepIn(adapter, 'diagnostics.json');
  first.add('press', 'ui.research'); first.log({ timestamp: 0, level: 'error', message: 'broken', stack: 'Error\n    at a (b.js:1:1)' }); first.log({ timestamp: 0, level: 'info', message: 'fine' });
  await first.flush();
  const second = new bundle.DiagnosticRecord(() => NOW);
  second.add('start', 'VAM 0.40.0');
  await second.keepIn(adapter, 'diagnostics.json');
  assert.deepEqual(plain(second.list().map(({ kind, text }) => [kind, text])), [['press', 'ui.research'], ['log', 'broken'], ['start', 'VAM 0.40.0']]);
  for (let i = 0; i < 500; i++) second.add('press', String(i));
  assert.equal(second.list().length, 400);
  files.set('diagnostics.json', '{broken');
  const third = new bundle.DiagnosticRecord(() => NOW);
  await third.keepIn(adapter, 'diagnostics.json');
  assert.equal(third.list().length, 0);
});

test('a pressed button is recorded by its name in the code, never by what it shows', () => {
  setUiLanguage('zh-TW');
  const press = ({ text = '', style, menu = false }) => {
    const control = { textContent: text, getAttribute: () => null, closest: () => (style ? { classList: [style] } : null), matches: selector => (selector === '.menu-item' ? menu : style === 'vam-node') };
    return bundle.pressName({ closest: () => control });
  };
  assert.match(press({ text: t('ui.feedback_send'), style: 'vam-feedback-modal' }), /ui\.feedback_send.* in \.vam-feedback-modal$/);
  assert.equal(press({ text: SECRET, style: 'vam-map-switcher' }), '.vam-map-switcher');
  assert.equal(press({ text: t('ui.feedback_menu'), style: 'vam-node' }), '.vam-node', 'a card is never read');
  assert.equal(press({ text: t('ui.feedback_menu'), menu: true }), 'menu: ui.feedback_menu');
  assert.equal(press({ text: SECRET, menu: true }), null, 'another plugin\'s menu');
  assert.equal(press({ text: t('ui.feedback_send') }), null, 'outside VAM');
  assert.equal(bundle.pressName({ closest: () => null }), null);
});

test('AI work: any one running job, also between two calls, counts as busy', () => {
  const { aiWorkRunning } = load('ui/feedback/plugin-feedback.ts', { obsidian });
  const { ShallowExpansionCoordinator } = load('experiences/visual-map/expansion-batch.ts', { obsidian });
  const idle = () => {
    const activeTasks = new Map(), expansionBatches = new Map([['a', { status: 'completed' }]]);
    return { activeTasks, expansionBatches, expansionCoordinator: new ShallowExpansionCoordinator(activeTasks, expansionBatches), running: new Set(), chartJobs: new Map(), quickExpandPending: new Set(), bookPipelineRuns: { drives: new Map(), isRunning(path) { return path === null && this.drives.size > 0; }, notesJobs: new Map() }, views: () => [{ aiWorking: () => false }] };
  };
  assert.equal(aiWorkRunning(idle()), false);
  for (const change of [
    p => p.activeTasks.set('chat', {}), p => p.running.add('a.md'), p => p.chartJobs.set('a.md', {}), p => p.quickExpandPending.add('a.md'),
    p => p.expansionBatches.set('b', { status: 'running' }), p => p.bookPipelineRuns.drives.set('m', {}), p => p.bookPipelineRuns.notesJobs.set('m', {}), p => { p.views = () => [{ aiWorking: () => true }]; }
  ]) { const plugin = idle(); change(plugin); assert.equal(aiWorkRunning(plugin), true, String(change)); }
});
