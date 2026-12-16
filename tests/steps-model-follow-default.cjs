// The share dialog's "follow default" model entry. (The same entry on a topic is gone: a topic never carries a model.)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the follow-default model strings exist, and the share dialog still offers the choice', () => {
  assert.match(read('experiences/sharing/share-modal.ts'), /FOLLOW_DEFAULT_MODEL, t\("ui\.follow_default_model", host\.modelLabel\(host\.defaultModel\(\)\)\)/);
  for (const lang of ['en', 'zh-TW', 'zh-CN']) assert.match(read(`i18n/${lang}.ts`), /"ui\.follow_default_model": ".*\{0\}/);
});
