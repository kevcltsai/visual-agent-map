// The exported page runs code of the map (experiences/visual-map/levels/ and what it uses), but has no Obsidian. Obsidian adds helpers to every
// element, list, text and window (`setText`, `createDiv`, `last` …): one the page does not have stops the drawing halfway, and the reader sees one
// card and an empty list. So every helper that code can call must be among those the page brings (viewer/obsidian-dom.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ts = require('typescript');
const { load } = require('./support.cjs');
const { buildSync } = require('./build.cjs');

const root = path.resolve(__dirname, '..');
const ENTRY = path.join(root, 'experiences/sharing/viewer/index.ts');

/** What the page brings, on an element and for the whole window: what the real function adds to an empty page. */
function brought() {
  const { addObsidianHelpers } = load('experiences/sharing/viewer/obsidian-dom.ts');
  const view = { Element: class {} };
  addObsidianHelpers({ defaultView: view });
  const names = (from, but) => new Set(Object.getOwnPropertyNames(from).filter(name => name !== but));
  return { element: names(view.Element.prototype, 'constructor'), window: names(view, 'Element'), other: new Set() };
}

/** Every use in these files of something only obsidian.d.ts declares for every page. `on`: an element, the window, or something else (a list, a fragment). */
function usesOfObsidian(files, overlay = {}) {
  const { options } = ts.parseJsonConfigFileContent(ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile).config, ts.sys, root);
  const host = ts.createCompilerHost({ ...options, noEmit: true });
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (file, ...more) => (overlay[file] === undefined ? getSourceFile.call(host, file, ...more) : ts.createSourceFile(file, overlay[file], ts.ScriptTarget.Latest, true));
  host.fileExists = file => overlay[file] !== undefined || fileExists.call(host, file);
  host.readFile = file => overlay[file] ?? readFile.call(host, file);
  const program = ts.createProgram([...files, path.join(root, 'node_modules/obsidian/obsidian.d.ts')], { ...options, noEmit: true }, host);
  const checker = program.getTypeChecker();
  // Its module exports are imported, and the build of the page refuses that import: only what it declares for every page counts.
  const ofObsidian = symbol => !!symbol?.declarations?.length && symbol.declarations.every(at => {
    if (!at.getSourceFile().fileName.endsWith('/obsidian/obsidian.d.ts')) return false;
    for (let up = at.parent; up; up = up.parent) if (ts.isModuleDeclaration(up) && up.flags & ts.NodeFlags.GlobalAugmentation) return true;
    return false;
  });
  const element = checker.getDeclaredTypeOfSymbol(checker.resolveName('Element', undefined, ts.SymbolFlags.Interface, false));
  const ownerOf = node => {
    const from = ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent.expression : null;
    if (!from) return 'window';
    return checker.isTypeAssignableTo(checker.getNonNullableType(checker.getTypeAtLocation(from)), element) ? 'element' : 'other';
  };
  const found = [];
  for (const file of files) {
    const source = program.getSourceFile(file);
    (function walk(node) {
      if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
      if (ts.isIdentifier(node) && ofObsidian(checker.getSymbolAtLocation(node)))
        found.push({ at: `${path.relative(root, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, name: node.text, on: ownerOf(node) });
      ts.forEachChild(node, walk);
    })(source);
  }
  return found;
}

test('every helper of Obsidian that the exported page\'s code uses is one the page brings', () => {
  const { metafile, outputFiles: [{ text: built }] } = buildSync({ entryPoints: [ENTRY], platform: 'browser', format: 'iife', metafile: true, external: [] });
  const files = Object.keys(metafile.inputs).map(file => path.resolve(process.cwd(), file)).filter(file => file.endsWith('.ts'));
  assert.ok(files.length > 50, 'the files the page is built from');
  // One of each kind, and names the page has in another place only: the check must see them all.
  const probe = path.join(root, 'experiences/sharing/viewer/probe-of-the-test.ts');
  const lines = [
    ['el.detach()', 'element detach'], ['el?.createDiv()', 'element createDiv'], ['el.createSvg("g")', 'element createSvg'], ['createSvg("g")', 'window createSvg'],
    ['createDiv()', 'window createDiv'], ['activeDocument.body', 'window activeDocument'], ['new DocumentFragment().createEl("p")', 'other createEl'], ['["a"].last()', 'other last'], ['el.ownerDocument', null]
  ];
  const uses = usesOfObsidian([...files, probe], { [probe]: `export const probe = (el: HTMLElement): unknown => [${lines.map(([code]) => code).join(', ')}];\n` });
  const ofProbe = ({ at }) => at.includes('probe-of-the-test');
  assert.deepEqual(uses.filter(ofProbe).map(({ on, name }) => `${on} ${name}`), lines.flatMap(([, seen]) => seen ?? []), 'what Obsidian adds is recognised, what every browser has is not');
  const has = brought();
  const lacks = ({ on, name }) => !has[on].has(name);
  assert.deepEqual(uses.filter(use => ofProbe(use) && lacks(use)).map(({ on, name }) => `${on} ${name}`),
    ['element detach', 'element createSvg', 'window createDiv', 'window activeDocument', 'other createEl', 'other last'], 'a helper counts only where the page has it');
  // The build leaves out what the page never uses: such a helper stands nowhere in it.
  const stands = ({ name }) => new RegExp(`\\b${name}\\b`).test(built);
  const missing = uses.filter(use => !ofProbe(use) && lacks(use) && stands(use)).map(({ at, on, name }) => `${at} ${name} (${on})`);
  assert.deepEqual(missing, [], 'add it to viewer/obsidian-dom.ts, or write it as every browser has it');
});
