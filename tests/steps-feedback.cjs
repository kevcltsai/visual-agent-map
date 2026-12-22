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
  assert.equal(rules.canAskLater(first), true);
  assert.equal(rules.invitationDue(first, LONG_USER, later(13)), false);
  assert.equal(rules.invitationDue(first, LONG_USER, later(14)), true);
  const second = rules.invitationShown(first, later(14));
  assert.equal(rules.canAskLater(second), false);
  assert.equal(rules.invitationDue(second, LONG_USER, later(400)), false, 'twice at most');
});

test('the saved state: broken fields are dropped, "closed" survives a save and load', () => {
  const { settingsFromSaved } = load('settings-from-saved.ts', { obsidian });
  assert.equal('feedback' in settingsFromSaved({}), false);
  assert.equal('feedback' in settingsFromSaved({ feedback: ['x'] }), false);
  assert.deepEqual(
    plain(settingsFromSaved({ feedback: { closed: true, asked: -1, days: 'many', lastAsked: 'yesterday', firstSeen: '2026-12-01', title: 'Macro' } }).feedback),
    { firstSeen: '2026-12-01', closed: true }
  );
});

// Everything in one bundle, so the interface language and the windows share one module state.
const notices = [];
const menus = [];
const Setting = class {
  constructor(parent) { this.el = parent.createDiv({ cls: 'setting-item' }); }
  setName() { return this; } setDesc() { return this; }
  addButton(build) { const el = this.el.createEl('button'); build({ setButtonText(text) { el.setText(text); return this; }, onClick(fn) { el.addEventListener('click', fn); return this; } }); return this; }
};
const Menu = class {
  constructor() { this.rows = []; menus.push(this); }
  addItem(build) { const row = {}; const item = { setTitle(v) { row.title = v; return item; }, setChecked(v) { row.checked = v; return item; }, onClick(fn) { row.click = fn; return item; } }; build(item); this.rows.push(row); return this; }
  showAtPosition() {}
};
const opened = [];
const Modal = class extends dom.makeModal() { open() { opened.push(this); super.open(); } };
const Notice = dom.makeNotice(notices);
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const bundle = (() => {
  const root = path.resolve(__dirname, '..');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vam-feedback-'));
  const entry = path.join(dir, 'entry.ts');
  const from = file => JSON.stringify(path.join(root, file));
  fs.writeFileSync(entry, ['ui/feedback/feedback-control.ts', 'core/feedback/message.ts', 'core/feedback/questions.ts', 'core/feedback/delivery.ts', 'core/feedback/error-text.ts', 'i18n.ts'].map(file => `export * from ${from(file)};`).join('\n'));
  try { return load(path.relative(root, entry), { obsidian: { ...obsidian, Modal, Notice, Setting, Menu } }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})();
const { t, setUiLanguage, FEEDBACK_QUESTIONS } = bundle;
const LANGUAGES = ['zh-TW', 'zh-CN', 'en'];

function harness(options = {}) {
  setUiLanguage(options.language ?? 'zh-TW');
  opened.length = 0; notices.length = 0; menus.length = 0;
  const h = { state: options.state ?? {}, saves: 0, links: [], copied: [], logs: [], busy: false, reads: 0, now: NOW };
  const ports = {
    app: {}, state: () => h.state,
    saveState: async state => { if (h.failSave) throw new Error('disk full'); h.saves++; h.state = plain(state); },
    maps: async () => { h.reads++; h.onRead?.(); return options.maps ?? LONG_USER; },
    busy: () => h.busy,
    reportContext: () => ({ version: '0.40.0', obsidianVersion: '1.13.7', system: 'macOS', aiTool: { name: 'Claude Code', found: false } }),
    lastError: () => options.lastError,
    copy: async text => { if (h.failCopy) throw new Error('denied'); h.copied.push(text); },
    openLink: url => h.links.push(url), wait: async () => {}, now: () => h.now, log: line => h.logs.push(line)
  };
  ports.delivery = options.delivery ?? new bundle.MailDraftDelivery(url => h.links.push(url));
  // A new control is a new Obsidian session over the same saved state.
  h.session = () => (h.control = new bundle.FeedbackControl(ports));
  h.session();
  return h;
}
const top = () => opened.at(-1);
const allText = modal => [modal.titleEl, modal.contentEl].flatMap(el => dom.findAll(el, () => true)).map(el => el.text).filter(Boolean).join('\n');
const press = (modal, key, ...values) => { const el = dom.findAll(modal.contentEl, item => item.tag === 'button' && item.text === t(key, ...values))[0]; assert.ok(el, `button ${key}`); el.click(); return dom.tick(); };
const has = (modal, key) => dom.findAll(modal.contentEl, item => item.tag === 'button' && item.text === t(key) && !item.hasClass('is-hidden')).length > 0;
const choose = (modal, id, code) => { const el = dom.findAll(modal.contentEl, item => item.dataset?.choice === `${id}-${code}`)[0]; assert.ok(el, `${id}-${code}`); el.click(); };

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

test('"Ask me in two weeks" and closing the window: one more invitation, without that button, then never again', async () => {
  for (const put_off of [modal => press(modal, 'ui.feedback_later'), modal => modal.close()]) {
    const h = harness();
    await h.control.mapOpened();
    await put_off(top());
    opened.length = 0;
    h.now = NOW + 13 * DAY; h.session(); await h.control.mapOpened();
    assert.equal(opened.length, 0);
    h.now = NOW + 14 * DAY; h.session(); await h.control.mapOpened();
    assert.equal(opened.length, 1);
    assert.equal(has(top(), 'ui.feedback_later'), false, 'it would promise a third time');
    top().close();
    h.now = NOW + 60 * DAY; h.session(); await h.control.mapOpened();
    assert.equal(opened.length, 1);
  }
});

test('an invitation that cannot be remembered is not shown', async () => {
  const h = harness();
  h.failSave = true;
  await h.control.mapOpened();
  assert.equal(opened.length, 0);
  assert.match(h.logs.join(), /disk full/);
});

// The mail word for word: the last text block (the first one is in the interface language).
const exact = modal => dom.findAll(modal.contentEl, el => el.hasClass?.('vam-feedback-preview')).at(-1).text;
const SECRET = 'My-secret-plan';
async function answered(options = {}) {
  const h = harness({ maps: [map(SECRET, 1), map(`${SECRET}-2`, 9), map(`${SECRET}-3`, 30)], ...options });
  await h.control.mapOpened();
  const modal = top();
  choose(modal, 'purpose', 'detour');
  await press(modal, 'ui.feedback_next');
  choose(modal, 'next', 'related'); choose(modal, 'where', 'new_map'); choose(modal, 'where', 'ai_chat');
  await press(modal, 'ui.feedback_next');
  choose(modal, 'without', 'very_disappointed'); choose(modal, 'compared', 'structure'); choose(modal, 'features', 'research');
  await press(modal, 'ui.feedback_next');
  choose(modal, 'wish', 'export'); choose(modal, 'problems', 'waiting');
  return { h, modal };
}

test('the first page names the latest map; what is sent never holds a map name, a path or a note, in any language', async () => {
  for (const language of LANGUAGES) {
    const { h, modal } = await answered({ language });
    await press(modal, 'ui.feedback_review');
    const shown = exact(modal);
    await press(modal, 'ui.feedback_mail_send');
    const link = new URL(h.links[0]);
    assert.equal(link.protocol, 'mailto:');
    assert.equal(link.pathname, 'visualagentmap@gmail.com');
    assert.equal(link.searchParams.get('body').replace(/\r\n/g, '\n'), shown, `${language}: the mail is exactly the text on screen`);
    assert.equal(link.searchParams.get('subject'), shown.split('\n')[0]);
    for (const secret of [SECRET, 'Agent Workspace', 'Map.md', '/']) assert.ok(!decodeURIComponent(h.links[0]).includes(secret), `${language}: ${secret}`);
    assert.match(shown, /detour\n.*related\n.*new map, ai chat/);
    // The user has done their part: VAM does not invite again.
    assert.equal(h.state.closed, true);
    assert.equal(modal.titleEl.text, t('ui.feedback_mail_done_title'));
  }
  const h = harness({ maps: [map(SECRET, 3), ...LONG_USER.slice(1)] });
  await h.control.mapOpened();
  assert.ok(allText(top()).includes(SECRET));
});

test('every answer has a wording and a line in each language; even with every option ticked and the text field full of Chinese, the mail fits its link', async () => {
  for (const language of LANGUAGES) {
    setUiLanguage(language);
    const choices = {};
    for (const question of Object.values(FEEDBACK_QUESTIONS)) {
      for (const key of [question.text, question.label, ...question.options.map(option => option[1])]) assert.notEqual(t(key), key);
      assert.equal(new Set(question.options.map(([code]) => code)).size, question.options.length);
      choices[question.id] = question.multi ? question.options.map(([code]) => code) : [question.options.map(([code]) => code).sort((a, b) => b.length - a.length)[0]];
    }
    const mail = new bundle.MailDraftDelivery(() => {});
    for (const [without] of FEEDBACK_QUESTIONS.without.options) {
      const message = bundle.surveyMessage({ choices: { ...choices, without: [without] }, willing: true, more: '字'.repeat(80) }, '0.40.10');
      assert.equal(mail.accepts(message), true, `${language} ${without}: ${bundle.mailLink(message).length}`);
    }
  }
});

test('the preview in the interface language and the mail say the same, line by line', () => {
  setUiLanguage('zh-TW');
  const answers = { choices: { purpose: ['detour'], problems: ['notes_lost', 'waiting'] }, willing: true, more: '謝謝' };
  const seen = bundle.surveyPreview(answers, '0.40.0').split('\n');
  const sent = bundle.surveyMessage(answers, '0.40.0').body.split('\n');
  assert.equal(seen.length, sent.length);
  assert.ok(seen.includes('碰過的問題：等太久、筆記被改掉或不見 (waiting, notes lost)'), seen.join('|'));
  assert.ok(sent.includes('Problems met: waiting, notes lost'));
  assert.ok(sent.includes('Anything else: 謝謝'));
});

test('too long for a mail link: no send button, the copy button takes its place and nothing is opened', async () => {
  const links = [];
  const mail = new bundle.MailDraftDelivery(url => links.push(url));
  mail.accepts = () => false;
  const { h, modal } = await answered({ delivery: mail });
  await press(modal, 'ui.feedback_review');
  const shown = exact(modal);
  assert.equal(has(modal, 'ui.feedback_mail_send'), false);
  assert.ok(allText(modal).includes(t('ui.feedback_too_long')));
  h.failCopy = true;
  await press(modal, 'ui.feedback_copy');
  assert.equal(notices.at(-1), t('ui.feedback_copy_failed'));
  assert.notEqual(h.state.closed, true, 'a failed copy is not a finished survey');
  h.failCopy = false;
  await press(modal, 'ui.feedback_copy');
  assert.deepEqual(h.copied, [shown]);
  assert.deepEqual(links, []);
  assert.ok(allText(modal).includes(t('ui.feedback_copied_0', 'visualagentmap@gmail.com')));
});

test('the follow-up question goes with the answer before it, and only the asked one is sent', () => {
  const { toggleChoice, surveyPages, surveyMessage } = bundle;
  setUiLanguage('en');
  let choices = toggleChoice({}, 'without', 'very_disappointed');
  assert.deepEqual(plain(surveyPages({}))[1], ['without', 'features']);
  assert.deepEqual(plain(surveyPages(choices))[1], ['without', 'compared', 'features']);
  choices = toggleChoice(choices, 'compared', 'sources');
  choices = toggleChoice(choices, 'without', 'rarely_use');
  assert.deepEqual(plain(surveyPages(choices))[1], ['without', 'why_less', 'features']);
  for (const code of ['slow', 'setup', 'start']) choices = toggleChoice(choices, 'why_less', code);
  assert.deepEqual(plain(choices.why_less), ['slow', 'setup'], 'two at most');
  const { body } = surveyMessage({ choices, willing: false, more: '' }, '0.40.0');
  assert.ok(!body.includes('sources'));
  choices = toggleChoice(toggleChoice({}, 'problems', 'waiting'), 'problems', 'none');
  assert.deepEqual(plain(choices.problems), ['none']);
  assert.deepEqual(plain(toggleChoice(choices, 'problems', 'layout').problems), ['layout']);
});

test('from the menu: nothing to decline, nothing saved, an empty survey cannot be sent, answers survive closing', async () => {
  const h = harness();
  h.control.open();
  await press(top(), 'ui.feedback_home_survey');
  await dom.tick();
  let modal = top();
  assert.equal(has(modal, 'ui.feedback_decline'), false);
  for (const key of ['ui.feedback_next', 'ui.feedback_next', 'ui.feedback_next', 'ui.feedback_review']) await press(modal, key);
  assert.equal(has(modal, 'ui.feedback_mail_send'), false);
  assert.equal(has(modal, 'ui.feedback_copy'), false);
  await press(modal, 'ui.feedback_edit');
  choose(modal, 'wish', 'mobile');
  modal.close();
  assert.equal(h.saves, 0);
  h.control.open();
  await press(top(), 'ui.feedback_home_survey');
  await dom.tick();
  modal = top();
  for (const key of ['ui.feedback_next', 'ui.feedback_next', 'ui.feedback_next']) await press(modal, key);
  assert.equal(dom.findAll(modal.contentEl, el => el.dataset?.choice === 'wish-mobile')[0].attrs['aria-pressed'], 'true');
});

test('another way of sending needs no change to the windows: a direct delivery asks for an address and sends in VAM', async () => {
  const sent = [];
  const direct = { asksReplyAddress: true, accepts: () => true, send: async message => { sent.push(message); }, words: () => ({ send: 'Send now', where: 'To the VAM service', done: { title: 'Sent', text: 'Thank you' }, copied: 'Copied' }) };
  const { h, modal } = await answered({ delivery: direct });
  const [willing] = dom.findAll(modal.contentEl, el => el.type === 'checkbox');
  willing.checked = true; willing.change();
  const address = dom.find(modal.contentEl, el => el.hasClass?.('vam-feedback-address'));
  assert.equal(address.hasClass('is-hidden'), false);
  address.value = 'me@example.com'; address.input();
  await press(modal, 'ui.feedback_review');
  dom.findAll(modal.contentEl, el => el.text === 'Send now')[0].click();
  await dom.tick();
  assert.match(sent[0].body, /me@example\.com/);
  assert.deepEqual(h.links, []);
  assert.equal(modal.titleEl.text, 'Sent');
});

test('an error in a report: VAM\'s own wording with the values taken out, never the text around it', () => {
  const { safeErrorText } = bundle;
  const raws = [
    `ENOENT: no such file or directory, open '/Users/kim/Vault/Agent Workspace/${SECRET}/Notes/Fed rate.md'`,
    `Unexpected token '這', "${SECRET} 這張卡片" is not valid JSON`,
    `C:\\Users\\kim\\${SECRET}.md is locked`,
    `usage limit reached for ${SECRET}`,
    `SECRETPLAN ${SECRET} exit code 1`
  ];
  for (const language of LANGUAGES) {
    setUiLanguage(language);
    for (const raw of raws) {
      const safe = safeErrorText(raw, language);
      for (const secret of [SECRET, 'kim', 'Vault', 'Fed rate', '這張卡片', 'SECRETPLAN']) assert.ok(!safe.includes(secret), `${language}: ${secret} in ${safe}`);
    }
    assert.match(safeErrorText(raws[0], language), /ENOENT/);
    assert.ok(safeErrorText(raws[1], language).includes(t('ui.feedback_report_error_unknown')));
    assert.ok(safeErrorText(raws[3], language).includes(t('error.plain_reason_quota')));
    // A message with a value in it is recognized and keeps its wording only.
    const known = safeErrorText(`log：${t('log.exchange_log_save_failed_0', SECRET)}`, language);
    assert.equal(known, t('log.exchange_log_save_failed_0', '…'));
  }
});

test('the problem report shows each line as it is sent; an unticked one stays out', async () => {
  const h = harness({ lastError: `open /Users/kim/${SECRET}.md` });
  h.control.reportProblem({ error: `EACCES: permission denied, open '/Users/kim/${SECRET}.md'`, feature: 'ui.feedback_report_feature_chat' });
  const modal = top();
  const rows = dom.findAll(modal.contentEl, el => el.hasClass?.('vam-feedback-check'));
  assert.equal(rows.length, 5);
  assert.ok(!allText(modal).includes(SECRET) && !allText(modal).includes('kim'));
  const what = dom.findAll(modal.contentEl, el => el.tag === 'textarea')[0];
  what.value = '一直轉圈'; what.input();
  const all = exact(modal).split('\n').slice(-5);
  const box = dom.findAll(rows[2], el => el.type === 'checkbox')[0];
  box.checked = false; box.change();
  const shown = exact(modal);
  await press(modal, 'ui.feedback_mail_send');
  const body = new URL(h.links[0]).searchParams.get('body');
  assert.equal(body.replace(/\r\n/g, '\n'), shown);
  assert.ok(body.includes('一直轉圈'));
  assert.ok(!all.some(text => /[\u4e00-\u9fff]/.test(text)), 'the fixed lines of the mail are English');
  all.forEach((text, i) => assert.equal(body.includes(text), i !== 2, text));
  assert.match(body, /EACCES/);
});

test('the public GitHub report: prefilled when it fits a link, copied when it does not', async () => {
  const h = harness();
  h.control.reportProblem();
  await press(top(), 'ui.feedback_report_github');
  assert.match(h.links[0], /^https:\/\/github\.com\/kevcltsai\/visual-agent-map\/issues\/new\?title=.+&body=.+/);
  h.control.reportProblem();
  const what = dom.findAll(top().contentEl, el => el.tag === 'textarea')[0];
  what.value = '字'.repeat(200); what.input();
  assert.equal(has(top(), 'ui.feedback_mail_send'), false);
  await press(top(), 'ui.feedback_report_github');
  assert.equal(h.copied.length, 1);
  assert.ok(!h.links[1].includes('&body='));
  assert.equal(notices.at(-1), t('ui.feedback_report_github_pasted'));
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
