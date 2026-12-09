'use strict';
// Source-level tests read the text of experiences/visual-map/view.ts. PR #276 moves feature code out of that file into
// controller classes (experiences/visual-map/**, any file whose class constructor takes the view). viewSource() gives those tests the code
// that used to be view.ts, in its old shape: view.ts plus each controller's class body, with `this.view.x` and
// `this.<controller field>.x` written as `this.x`, every member back at its old position, and the members that were
// private in the view marked private again.
// Transitional: a test that is rewritten to read its owning module directly should stop using it.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const VIEW = 'experiences/visual-map/view.ts';
const SHARED = 'experiences/visual-map/view-shared.ts';
const ORIGINALLY_PRIVATE = new Set(require('./support-view-private.json'));
// Member order of the class in view.ts before PR #276, so a slice "from member A to member B" still covers A's text.
const ORDER = new Map(require('./support-view-order.json').map((name, index) => [name, index]));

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
  const start = text.search(CONTROLLER);
  if (start < 0) return '';
  const end = text.lastIndexOf('\n}');
  return text.slice(text.indexOf('\n', start + 1) + 1, end + 1);
}

const MEMBER = /^ {2}(?:(?:private|public|protected|static|async|readonly|get|set|override|declare)\s+)*(#?[A-Za-z_$][\w$]*)\s*[(<:=!?;]/;
/** Splits a class body into member chunks (a leading comment stays with its member), each with the member name. */
function chunks(body) {
  const lines = body.split('\n');
  const out = [];
  let current = null, pendingComment = [];
  for (const line of lines) {
    const isStart = /^ {2}[^\s)}\]]/.test(line);
    const isComment = /^ {2}(?:\/\*\*|\/\/|\/\*)/.test(line);
    if (isStart && isComment) {
      if (current) { out.push(current); current = null; }
      pendingComment.push(line);
      continue;
    }
    if (pendingComment.length && /^ {3}\*|^ {2}\/\//.test(line) && !current) { pendingComment.push(line); continue; }
    if (isStart) {
      if (current) out.push(current);
      const name = (line.match(MEMBER) ?? [])[1] ?? null;
      current = { name, lines: [...pendingComment, line] };
      pendingComment = [];
      continue;
    }
    if (!current) current = { name: null, lines: [...pendingComment] }, pendingComment = [];
    current.lines.push(line);
  }
  if (current) out.push(current);
  if (pendingComment.length) out.push({ name: null, lines: pendingComment });
  return out;
}

let cached;
function viewSource() {
  if (cached) return cached;
  const view = fs.readFileSync(path.join(root, VIEW), 'utf8');
  const fields = [...view.matchAll(/^ {2}get (\w+)\(\): \w+ \{\n {4}return \(this\._\w+ \?\?= new \w+\(this\)\);$/gm)].map(m => m[1]);
  const classStart = view.search(/^export class VisualAgentMapView\b[^\n]*\{\n/m);
  const bodyStart = view.indexOf('\n', classStart) + 1;
  const bodyEnd = view.indexOf('\n}\n', bodyStart) + 1;
  const parts = [...chunks(view.slice(bodyStart, bodyEnd))];
  for (const file of controllerFiles()) parts.push(...chunks(controllerBody(fs.readFileSync(path.join(root, file), 'utf8'))));
  const rank = name => (name !== null && ORDER.has(name) ? ORDER.get(name) : -1);
  const ordered = parts.map((part, index) => ({ part, index })).sort((a, b) => rank(a.part.name) - rank(b.part.name) || a.index - b.index).map(({ part }) => part.lines.join('\n'));
  let text = view.slice(0, bodyStart) + ordered.join('\n') + '\n' + view.slice(bodyEnd);
  if (fs.existsSync(path.join(root, SHARED))) text += '\n' + fs.readFileSync(path.join(root, SHARED), 'utf8').replace(/^import [^\n]*\n/gm, '');
  text = text.replace(/\bthis\.view\./g, 'this.').replace(/\bthis\.view\b(?![\w$])/g, 'this');
  if (fields.length) text = text.replace(new RegExp(`\\bthis\\.(?:${fields.join('|')})\\.`, 'g'), 'this.');
  text = text.replace(/^( {2})((?:static |async |readonly |get |set |override )*)([A-Za-z_#]\w*)(?=\s*[(<:=!?])/gm, (all, indent, mods, name) =>
    ORIGINALLY_PRIVATE.has(name) && !/^private /.test(mods) ? `${indent}private ${mods}${name}` : all);
  cached = text;
  return text;
}

module.exports = { viewSource, controllerFiles };
