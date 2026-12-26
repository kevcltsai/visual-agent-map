const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test, root } = require('../support.cjs');
test('the ribbon icon is a plain Obsidian one: nothing moves it or draws beside it, so it stays where the user put it', () => {
  const main = fs.readFileSync(path.join(root, 'main.ts'), 'utf8');
  assert.match(main, /this\.ribbonIcon = this\.addRibbonIcon\("brain-circuit"/);
  const uses = main.match(/.*\bribbonIcon\b.*/g).map(line => line.trim());
  assert.equal(uses.length, 3, `declared, added and renamed with the language, nothing else: ${uses.join(' | ')}`);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'styles.css'), 'utf8'), /ribbon/);
});
