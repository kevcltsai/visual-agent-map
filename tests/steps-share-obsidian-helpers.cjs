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

/** The helpers the page brings: what the real function adds to an empty page. */
function brought() {
  const { addObsidianHelpers } = load('experiences/sharing/viewer/obsidian-dom.ts');
  const view = { Element: class {} };
  addObsidianHelpers({ defaultView: view });
  return new Set([...Object.getOwnPropertyNames(view.Element.prototype), ...Object.getOwnPropertyNames(view)].filter(name => !['constructor', 'Element'].includes(name)));
}

/** `file:line name` of every use of something only obsidian.d.ts declares for the whole page, in these files. */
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
  const found = [];
  for (const file of files) {
    const source = program.getSourceFile(file);
    (function walk(node) {
      if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
      if (ts.isIdentifier(node) && ofObsidian(checker.getSymbolAtLocation(node)))
        found.push({ at: `${path.relative(root, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`, name: node.text });
      ts.forEachChild(node, walk);
    })(source);
  }
  return found;
}

test('every helper of Obsidian that the exported page\'s code uses is one the page brings', () => {
  const { metafile, outputFiles: [{ text: built }] } = buildSync({ entryPoints: [ENTRY], platform: 'browser', format: 'iife', metafile: true, external: [] });
  const files = Object.keys(metafile.inputs).map(file => path.resolve(process.cwd(), file)).filter(file => file.endsWith('.ts'));
  assert.ok(files.length > 50, 'the files the page is built from');
  // Helpers of three kinds the page has not: on an element, on a list, and for the whole page. The check must see each of them.
  const probe = path.join(root, 'experiences/sharing/viewer/probe-of-the-test.ts');
  const uses = usesOfObsidian([...files, probe], { [probe]: 'export const probe = (el: HTMLElement): unknown => [el.setText("x"), el.detach(), ["a"].last(), createFragment(), el.ownerDocument];\n' });
  const seen = uses.filter(({ at }) => at.includes('probe-of-the-test')).map(({ name }) => name);
  assert.deepEqual(seen, ['setText', 'detach', 'last', 'createFragment'], 'what Obsidian adds is recognised, what every browser has is not');
  const has = brought();
  assert.ok(has.has('createDiv') && has.has('addClass'), 'the helpers of the page were read');
  // The build leaves out what the page never calls: such a helper stands nowhere in it.
  const called = name => new RegExp(`\\b${name}\\(`).test(built);
  const missing = uses.filter(({ at, name }) => !at.includes('probe-of-the-test') && !has.has(name) && called(name)).map(({ at, name }) => `${at} ${name}`);
  assert.deepEqual(missing, [], 'add it to viewer/obsidian-dom.ts, or write it as every browser has it');
});
