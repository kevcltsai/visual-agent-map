// One map, several books: each book keeps its own progress record; a map with one book reads and saves as before.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('./support.cjs');
const { core } = S;
const books = S.load('core/book-pipeline/books.ts');
const model = S.load('core/book-pipeline/model.ts');
const machine = S.load('core/book-pipeline/machine.ts');

const plain = v => JSON.parse(JSON.stringify(v));
const record = (runId, order) => plain(machine.newBookPipeline({ runId, order, now: '2026-12-20T00:00:00.000Z' }));
const baseMap = extra => ({ version: 1, id: 'm1', title: 'T', nodes: [], viewport: { x: 0, y: 0, zoom: 1 }, ...extra });

test('a one-book map is the first book and gains no new key', () => {
  const map = baseMap({ bookPipeline: record('r1', ['a']) });
  assert.deepEqual(plain(books.bookIds(map)), ['book-1']);
  assert.equal(books.activeBookId(map), 'book-1');
  assert.deepEqual(plain(books.bookRecord(map, 'book-1')), plain(map.bookPipeline));
  assert.equal('bookPipelines' in map, false);
  assert.equal(books.activateBook(map, 'book-1'), true);
  assert.equal('activeBookId' in map, false);
});

test('a second book parks the first; each keeps its own progress; switching back restores it', () => {
  const map = baseMap({ bookPipeline: record('r1', ['a', 'b']) });
  const id = books.addBook(map);
  assert.equal(id, 'book-2');
  assert.equal(map.bookPipeline, undefined);
  assert.equal(model.readBookPipeline(map).kind, 'absent');
  map.bookPipeline = record('r2', ['x']);
  assert.deepEqual(plain(books.bookIds(map)), ['book-2', 'book-1']);
  assert.deepEqual(plain(model.readBookPipeline(books.bookView(map, 'book-1')).data.order), ['a', 'b']);
  assert.deepEqual(plain(model.readBookPipeline(books.bookView(map, 'book-2')).data.order), ['x']);
  assert.equal(books.activateBook(map, 'nope'), false);
  assert.equal(books.activateBook(map, 'book-1'), true);
  assert.equal(map.bookPipeline.runId, 'r1');
  assert.equal(map.bookPipelines['book-2'].runId, 'r2');
  assert.equal(books.activateBook(map, 'book-2'), true);
  assert.equal('bookPipelines' in map && 'book-2' in map.bookPipelines, false);
  assert.equal(map.bookPipelines['book-1'].runId, 'r1');
});

test('setBookRecord writes the active book to bookPipeline and another to the parked ones; removing the last parked book drops the key', () => {
  const map = baseMap({ bookPipeline: record('r1', ['a']) });
  books.addBook(map);
  books.setBookRecord(map, 'book-2', record('r2', ['x']));
  books.setBookRecord(map, 'book-1', record('r1b', ['a']));
  assert.equal(map.bookPipeline.runId, 'r2');
  assert.equal(map.bookPipelines['book-1'].runId, 'r1b');
  books.removeBook(map, 'book-1');
  assert.equal('bookPipelines' in map, false);
});

test('an unreadable parked record is kept exactly as saved through a save and a switch', () => {
  const odd = { v: 99, mystery: [1, 2] };
  const map = baseMap({ bookPipeline: odd });
  books.addBook(map);
  const back = core.parseMap(core.serializeMap(map));
  assert.deepEqual(plain(back.bookPipelines['book-1']), odd);
  books.activateBook(back, 'book-1');
  assert.deepEqual(plain(back.bookPipeline), odd);
  assert.equal(model.readBookPipeline(back).kind, 'unusable');
});

test('a map with several books survives parse and serialize', () => {
  const map = baseMap({ bookPipeline: record('r1', ['a']) });
  books.addBook(map);
  map.bookPipeline = record('r2', ['x']);
  const back = core.parseMap(core.serializeMap(map));
  assert.deepEqual(plain(back), plain(map));
});
