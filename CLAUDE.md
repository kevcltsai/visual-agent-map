# VAM project guide

## Goal
Keep changes local and the working context small. Do not explore the whole repository by default. Find the smallest relevant entry point, trace only the required callers/dependencies, and read targeted line ranges rather than entire large files.

## Project map
- `main.ts`: Obsidian plugin entry point; registers views, commands, settings, and feature integrations. Follow imports to the owning module before editing.
- `experiences/visual-map/`: Main VAM map experience and its UI/feature modules. `view.ts` is a very large composition root; do not read it end-to-end.
- `core/`: Domain logic, services, persistence/workflow orchestration, and reusable business rules. Prefer placing domain behavior here rather than expanding UI composition files.
- `core/steps/`: Individual AI workflow steps and their prompt/spec files. Read only the step involved in the task; prompt files here can be runtime inputs, not merely documentation.
- `ai/`: AI provider/runtime integration, prompt presets, formatting, and AI-related utilities.
- `experiences/sharing/`: Share/export and ebook viewer implementations. The browser viewer sources live under `viewer/` and `ebook/`.
- `experiences/markdown-context/`, `experiences/book-figures/`, `experiences/mermaid-zoom/`: Separate Obsidian experiences/integrations.
- `tests/suites/` and selected files directly under `tests/`: Automated tests. `tests/fixtures/` and `tests/snapshots/` are test inputs/baselines.
- `scripts/`: Build, test, verification, and development tooling.

## How to navigate a task
1. Identify the user-visible behavior and likely owning experience/service.
2. Search for the exact command, label, function, error text, or data field. Inspect imports/callers to confirm the path; do not guess from filenames alone. Use `rg -l -F -- 'symbol' core experiences ai ui` to list matching files first, then `rg -n -F -- 'symbol' path/to/owner.ts` and read only the necessary range. Include root files or `i18n/` when relevant.
3. Read the smallest relevant source ranges. For large files (especially `experiences/visual-map/view.ts`, `map-chat.ts`, and `book-pipeline-run.ts`), search for symbols first and fetch only the surrounding sections.
4. Check the nearest existing test and its setup. Reuse established patterns; avoid scanning all suites or fixtures.
5. Put the change in the module that owns the behavior, then run the narrowest meaningful test. Expand verification only when the change crosses module boundaries or the targeted test cannot cover it. Before removing a view method, search its name in both production and tests (including test stubs); preserve a thin port if callers replace or invoke it.
6. If the owner is one of the oversized files pinned in `tests/suites/architecture.cjs` (for example `view.ts`), do not add the new logic there: first move the related existing code into its own feature module, then change it there. The size test fails when a pinned file grows.

## Commands
- `npm run test:affected`: preferred change-aware unit/integration test runner for a working branch.
- `npm run test:unit`: full unit layer.
- `npm run test:integration`: full integration layer.
- `npm run test:runtime`: Obsidian runtime checks; requires a prepared test vault/runtime.
- `npm test`: full test harness; use when the change warrants full coverage.
- `npm run lint`, `npm run format:check`, `npm run check:i18n`: focused quality checks.
- `npm run build`: regenerates production bundles and type-checks.
- `npm run verify:fast`: lint, formatting, i18n, unit tests, and generated-artifact checks.
- `npm run verify`: broader verification including the full test suite.
- `npm run verify:push`: optional local diagnosis of lint, format, i18n, typecheck, build and artifacts. Feature pre-push only checks workflow syntax; full CI remains the merge gate. Main/tag pushes without matching green full CI still run local full verification.

The default test-selection report prints the total and at most 12 representative reasons for a selective plan. Use `npm run test:affected -- --reasons` for full execution reasons, or `node scripts/test-affected.mjs --json` for the full read-only plan. Output truncation never changes the selected tests.

The affected-test selector intentionally fails closed: missing/stale dependency data, unknown changed files, infrastructure/fixture/tooling changes, or selector errors can select the full suite. Do not weaken this behavior just to reduce test time. The local `test-deps.json` is ignored and may be fetched by the runner.

For development-efficiency comparisons, use `VAM_TEST_DEPS_FILE=/path/to/recorded/test-deps.json node scripts/test-affected.mjs --audit-deps` on both full-CI dependency tables. Compare the same input paths; file counts are a proxy, not elapsed time. `node scripts/dev-metrics.mjs --summary` reports local recorded stage timings, not end-to-end task duration or agent tokens. Compare matched development tasks with actual agent usage and elapsed time before claiming savings; retain failed or retried attempts in the cost. The CI gate also prints per-runner test-layer timing and an estimated critical path from completed part durations (parallel parts use the maximum, sequential layers are added). This excludes setup, bundles, artifact upload and gate time; use actual workflow timings for end-to-end CI comparisons.

## Context and change discipline
- `.rgignore` excludes test snapshots, fixtures and agent worktrees from default ripgrep discovery (not from Git, builds or tests). For intentional fixture inspection use `rg --no-ignore -n -F -- 'key' tests/fixtures/exact-path`; do not globally disable ignores. `git grep` does not honor `.rgignore`: use explicit paths or `git grep -n -F -- 'symbol' -- . ':!tests/snapshots/**' ':!tests/fixtures/**'`.
- Do not read generated bundles, snapshots, large fixtures, complete translation dictionaries, or unrelated prompt collections unless the task specifically requires them.
- Do not edit generated files by hand. Change their source and use the documented build command.
- For translations, search the specific key and update only the required locales.
- For AI behavior, distinguish product/runtime prompts in `core/steps/` and `ai/prompt-presets/` from Claude Code project instructions in `CLAUDE.md` and `.claude/rules/`.
- Do not make unrelated cleanup/refactors while addressing a feature request. Moving the code you must change out of an oversized file is related, not unrelated.
- Do not claim tests passed unless they were actually run; report any skipped checks and why.
