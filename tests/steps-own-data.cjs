// Tests that were written for maps whose notes hold everything, played again on maps that keep the data of their cards themselves
// (`fixture()` in support.cjs): whatever they check of notes, undo, moves, copies, locks and merges holds there too. A file that looks at
// a property such notes no longer have cannot stand here. Try any other one with VAM_TEST_OWN_DATA=1 node --test tests/<file>.
process.env.VAM_TEST_OWN_DATA = '1';
for (const file of ['branch-split', 'card-inline-edit', 'clipboard-cut', 'cross-map-search', 'follow-name', 'image-root', 'kf-commit', 'map-copy',
  'map-delete', 'map-file-renamed', 'map-transaction-attachment', 'map-transaction-create', 'map-transaction-view', 'merge-filename', 'note-removal',
  'note-undo', 'note-writeback', 'orphan-note', 'recently-removed', 'relocate-links', 'removed-branch', 'rename-during-write', 'undo-create',
  'undo-scope', 'vault-write-recovery']) require(`./steps-${file}.cjs`);
