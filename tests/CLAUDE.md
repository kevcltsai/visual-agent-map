# Test guidance

## Test layout
- `tests/suites/*.cjs` contains the main named suites, executed through `tests/run.cjs`.
- Standalone `.cjs`/`.mjs` tests directly under `tests/` are wired through `scripts/test-unit.mjs` or `scripts/test-integration.mjs`. Check those runner lists before adding a new standalone test.
- `tests/fixtures/` contains test input and regression data. `tests/snapshots/` contains expected baselines, including prompt snapshots.
- `tests/build.cjs` records dependency evidence used by the affected-test selector.

## Efficient test selection
1. Search for the closest existing test by symbol, behavior, assertion text, or suite name.
2. Run the narrowest supported test command for the changed behavior.
3. For normal source changes on a branch, prefer `npm run test:affected`; it selects mapped unit/integration tests. Its default report is bounded; use `-- --reasons` to print every reason, or `node scripts/test-affected.mjs --json` for the complete read-only plan.
4. Use `npm run test:unit` or `npm run test:integration` when the whole layer is relevant. Use `npm test` for full-suite verification when justified.
5. Runtime checks via `npm run test:runtime` require the managed/prepared Obsidian test vault; do not run them as a substitute for unit/integration tests.

The selector is deliberately conservative. Changes under `scripts/`, test infrastructure, `tests/fixtures/`, package/build configuration, or unknown/unmapped paths can select the full suite. If the selector falls back to full suite, do not bypass it or edit its dependency rules merely to save time.

## Editing tests and baselines
- Read the relevant test and the production behavior it asserts; do not read an entire large suite when a targeted search and line range is sufficient.
- Treat fixtures and snapshots as intentional test data. Change them only when the intended behavior or fixture contract changes, not to silence a failure.
- For prompt snapshot updates, inspect the focused prompt test and the exact snapshot before regenerating or changing a baseline.
- Keep tests deterministic; follow existing helpers and test-wiring conventions.
