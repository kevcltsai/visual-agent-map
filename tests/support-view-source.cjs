'use strict';
// Source-level tests read the text of experiences/visual-map/view.ts. PR #276 moves feature code out of that file into
// controller classes (experiences/visual-map/**, any file whose class constructor takes the view). viewSource() gives those tests the code
// that used to be view.ts, in its old shape: view.ts plus each controller's class body, with `this.view.x` and
// `this.<controller field>.x` written as `this.x`, and the members that were private in the view marked private again.
// Transitional: a test that is rewritten to read its owning module directly should stop using it.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const VIEW = 'experiences/visual-map/view.ts';
const SHARED = 'experiences/visual-map/view-shared.ts';
const ORIGINALLY_PRIVATE = new Set(require('./support-view-private.json'));

/** Files under experiences/visual-map/ that hold a controller split out of the view (its constructor takes the view). */
function controllerFiles() {
  const out = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walk(rel);
      else if (entry.name.endsWith('.ts') && CONTROLLER.test(fs.readFileSync(path.join(root, rel), 'utf8'))) out.push(rel);
    }
  };
  walk('experiences/visual-map');
  return out;
}
const CONTROLLER = /\n {2}constructor\(private readonly view: VisualAgentMapView\) \{\}\n/;

/** The class body of a controller file: everything after `constructor(private readonly view: ...) {}` up to the last `}`. */
function controllerBody(text) {
  const start = text.search(/\n {2}constructor\(private readonly view: VisualAgentMapView\) \{\}\n/);
  if (start < 0) return '';
  const end = text.lastIndexOf('\n}');
  return text.slice(text.indexOf('\n', start + 1), end);
}

let cached;
function viewSource() {
  if (cached) return cached;
  const view = fs.readFileSync(path.join(root, VIEW), 'utf8');
  const fields = [...view.matchAll(/^ {2}get (\w+)\(\): \w+ \{\n {4}return \(this\._\w+ \?\?= new \w+\(this\)\);$/gm)].map(m => m[1]);
  let text = view;
  for (const file of controllerFiles()) text = text.replace(/\n\}\n([^}]*)$/, `\n${controllerBody(fs.readFileSync(path.join(root, file), 'utf8'))}\n}\n$1`);
  if (fs.existsSync(path.join(root, SHARED))) text += '\n' + fs.readFileSync(path.join(root, SHARED), 'utf8').replace(/^import [^\n]*\n/gm, '');
  text = text.replace(/\bthis\.view\./g, 'this.');
  if (fields.length) text = text.replace(new RegExp(`\\bthis\\.(?:${fields.join('|')})\\.`, 'g'), 'this.');
  text = text.replace(/^( {2})((?:static |async |readonly |get |set |override )*)([A-Za-z_#]\w*)(?=\s*[(<:=!?])/gm, (all, indent, mods, name) =>
    ORIGINALLY_PRIVATE.has(name) && !/^private /.test(mods) ? `${indent}private ${mods}${name}` : all);
  cached = text;
  return text;
}

module.exports = { viewSource, controllerFiles };
