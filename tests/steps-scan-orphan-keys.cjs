// scripts/scan-orphan-keys.mjs lists notes that have a VAM marker but no agent-map-id, and writes nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('scan-orphan-keys lists stripped notes and leaves the vault untouched', () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'orphan-scan-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true }); fs.writeFileSync(path.join(vault, rel), text); };
  put('T/Notes/stripped.md', '---\nagent-map-node: true\ntopic-id: abc\ntopic-state: active\n---\nbody');
  put('T/Notes/intact.md', '---\nagent-map-node: true\nagent-map-id: abc\ntopic-id: abc\n---\nbody');
  put('T/Notes/plain.md', '---\ntitle: x\n---\nbody');
  put('.obsidian/hidden.md', '---\nagent-map-node: true\ntopic-id: z\n---\n');
  const snap = () => fs.readdirSync(vault, { recursive: true }).sort().map(f => { const p = path.join(vault, f); return fs.statSync(p).isFile() ? `${f}:${fs.readFileSync(p, 'utf8')}:${fs.statSync(p).mtimeMs}` : f; }).join('\n');
  const before = snap();
  const out = execFileSync('node', [path.join(__dirname, '..', 'scripts', 'scan-orphan-keys.mjs'), `--vault=${vault}`, '--json'], { encoding: 'utf8' });
  const rows = JSON.parse(out);
  assert.deepEqual(rows.map(r => r.path), ['T/Notes/stripped.md']);
  assert.deepEqual(rows[0].missing, ['agent-map-id', 'agent-map-references']);
  assert.equal(snap(), before, 'read-only');
  fs.rmSync(vault, { recursive: true });
});
