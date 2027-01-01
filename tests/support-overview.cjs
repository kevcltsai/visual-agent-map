// Zoomed far out a card shows its title and a few marks; what else stands on it is hidden by name (styles.css), because "all but the title"
// makes the wheel stop on a big map. Four kinds of things were forgotten there one after the other, each found by someone looking: so every
// test that builds a card in the stand-in DOM (support-dom.cjs) looks at what it put there, and fails at its end for one that is not named.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { afterEach } = require('node:test');
const css = fs.readFileSync(path.join(__dirname, '../styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, selector, body]) => /^\s*\.vam-viewport\.is-zoom-overview \.vam-node > :is\(\.vam-node-header,/.test(selector) && /visibility:\s*hidden/.test(body));
assert.ok(rule, 'the rule that hides by name');
/** What the overview hides, and what is meant to stay: the title, what differs in a compared tree, a proof, and the shape of the card. */
const hidden = new Set(rule[1].match(/\.vam-[a-z-]+/g).map(name => name.slice(1)).filter(name => !['vam-viewport', 'vam-node'].includes(name)));
const stays = new Set(['vam-card-title', 'vam-card-title-input', 'vam-change-tag', 'vam-proof-tag', 'vam-depth-sheets', 'vam-depth-shape', 'vam-done-glow', 'vam-kind-shape']);
/** Only in the window that edits a card's cover, which has no zoom. */
const elsewhere = new Set(['vam-card-frame-width']);
const put = [];
/** `part` was put into `card`. Its names may come a moment later, so it is looked at when the test ends. */
function onCard(card, part) { if (/(^|\s)vam-node(\s|$)/.test(card.cls ?? '')) put.push([card, part]); }
/** The cards of the reading page and of the examples are never zoomed. */
const unnamed = pairs => [...new Set(pairs.filter(([card, part]) => card.children.includes(part) && part.tag !== 'svg' && !/vam-(read|example)-card/.test(card.cls))
  .filter(([, { cls }]) => !cls.split(/\s+/).some(name => hidden.has(name) || stays.has(name) || elsewhere.has(name))).map(([, { tag, cls }]) => `${tag}.${cls}`))];
afterEach(() => assert.deepEqual(unnamed(put.splice(0)), [], 'stands on a card and is not named in the overview rule in styles.css (is-zoom-overview .vam-node > :is(…)), nor in `stays` in tests/support-overview.cjs'));
module.exports = { hidden, stays, elsewhere, onCard, unnamed };
