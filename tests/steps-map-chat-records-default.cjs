// Conversations are saved by default (owner 2026-12-23): who gets it turned on by an update, and whose off stays (ui/map-chat-records-default.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load, obsidian } = require('./support.cjs');
const dom = require('./support-dom.cjs');

const Notice = dom.makeNotice([]);
const { adoptMapChatRecords } = load(
  'ui/map-chat-records-default.ts',
  { obsidian: { ...obsidian, Notice } },
  { createFragment: dom.createFragment, window: { setTimeout, clearTimeout } }
);

async function start(settings, folders = []) {
  Notice.all.length = 0;
  const all = folders.map(path => new obsidian.TFolder(path));
  const host = {
    settings, saves: 0,
    app: { vault: { getAllLoadedFiles: () => all } },
    saveSettings: async () => { host.saves++; },
    setMapChatRecords: async on => { settings.mapChatRecords = on; settings.mapChatRecordsChosen = true; }
  };
  await adoptMapChatRecords(host);
  return host;
}

test('off and never touched: turned on without a notice; the user\'s own off then stays', async () => {
  const { settings } = await start({ mapChatRecords: false }, ['Agent Workspace/Topics/a/Chats']);
  assert.equal(settings.mapChatRecords, true);
  assert.equal(settings.mapChatRecordsChosen, undefined, 'not the user\'s own choice');
  assert.equal(Notice.all.length, 0);
  await start(Object.assign(settings, { mapChatRecords: false, mapChatRecordsChosen: true }));
  assert.equal(settings.mapChatRecords, false);
  assert.equal(Notice.all.length, 0);
});

test('off with a records folder: the user had it on and turned it off, so it stays off, silently, and is not looked up again', async () => {
  const { settings, saves } = await start({ mapChatRecords: false }, ['Agent Workspace/Topics/a/Chats/records']);
  assert.equal(settings.mapChatRecords, false);
  assert.equal(settings.mapChatRecordsChosen, true);
  assert.equal(saves, 1);
  assert.equal(Notice.all.length, 0);
});

test('on already, or a new install: nothing is changed or said', async () => {
  const { settings, saves } = await start({ mapChatRecords: true });
  assert.equal(settings.mapChatRecords, true);
  assert.equal(saves, 0);
  assert.equal(Notice.all.length, 0);
});
