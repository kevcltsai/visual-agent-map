// The language of a new book: the start card's choice, the map's remembered one, the language of the titles, the interface's (revises #519).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./support.cjs');

const { bookLanguage, newBookConfig, titlesLanguage } = load('core/book-pipeline/run-models.ts');
const map = outputLanguage => ({ outputLanguage });
const ZH_TITLES = ['咖啡的世界', '產地與品種', '研磨與萃取', '烘焙的學問'];

test('Chinese root and chapters in an English interface: the book is Chinese', () => {
  assert.equal(bookLanguage({ map: map(undefined), titles: ZH_TITLES, ui: 'en' }), 'zh-TW');
  assert.equal(newBookConfig({}, { language: 'en' }, { titles: ZH_TITLES }).language, 'zh-TW');
});

test('English titles in a Chinese interface: the book is English', () => {
  const titles = ['The history of coffee', 'Where beans grow', 'How to brew'];
  assert.equal(bookLanguage({ map: map(undefined), titles, ui: 'zh-TW' }), 'en');
});

test('the start card choice wins over the map, the titles and the interface', () => {
  assert.equal(bookLanguage({ chosen: 'en', map: map('zh-TW'), titles: ZH_TITLES, ui: 'zh-TW' }), 'en');
  assert.equal(bookLanguage({ chosen: 'en', map: map(undefined), titles: ZH_TITLES, ui: 'zh-CN' }), 'en');
});

test('the map remembered language still wins over the titles and the interface (#519)', () => {
  assert.equal(bookLanguage({ map: map('en'), titles: ZH_TITLES, ui: 'zh-TW' }), 'en');
  assert.equal(bookLanguage({ map: map('ja'), titles: ZH_TITLES, ui: 'en' }), 'ja');
});

test('an unknown remembered value is ignored', () => {
  assert.equal(bookLanguage({ map: map('xx'), titles: ZH_TITLES, ui: 'en' }), 'zh-TW');
});

test('titles that say nothing fall back to the interface language', () => {
  assert.equal(bookLanguage({ map: map(undefined), titles: [], ui: 'zh-CN' }), 'zh-CN');
  assert.equal(bookLanguage({ map: map(undefined), titles: ['', '123', '2024'], ui: 'en' }), 'en');
});

test('mixed titles: the language most of them are written in wins; a tie goes to the first (the root)', () => {
  assert.equal(titlesLanguage(['咖啡的世界', '產地與品種', 'Espresso basics and the history of it', '烘焙的學問']), 'zh-TW');
  assert.equal(titlesLanguage(['The history of coffee', 'How to brew at home', '咖啡的世界']), 'en');
  assert.equal(titlesLanguage(['咖啡的世界', 'The history of coffee']), 'zh-TW');
  assert.equal(titlesLanguage(['The history of coffee', '咖啡的世界']), 'en');
});
