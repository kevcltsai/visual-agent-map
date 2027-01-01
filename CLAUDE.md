# VAM (Obsidian plugin)

## Never
- Never test in the owner's own Obsidian or vault, and never write what stands in his notes, not even a number, into this public repo: code, tests, commits and PR texts all count. Make up examples.
- Never push with `--no-verify`, and never weaken a check, a limit or a test just to get green (a budget or list updated the way its check says is fine).
- Never delete something users have without the owner's own words. Hiding it is fine when a setting brings it back.
- Never show a money amount (US$, USD, 美元, 美金) for AI usage, in the interface, the README or release notes. VAM runs on the owner's own subscription, not a paid API, so a price is wrong and worries users. Show tokens and time only. `tests/steps-i18n-fixed-text.cjs` fails when interface text carries one.

## Commands
- First in a fresh clone or cloud session: `npm ci`. It installs the tools and also switches on the git hooks (`prepare`); without it a push goes out unchecked and fails in CI instead.
- `npm run test:affected`: runs the unit and integration tests a change can reach. A near-full selection (common for shared code) is refused locally; then the branch CI is the test run.
- `VAM_AFFECTED_TESTS=<test file> npm run test:unit` (or `test:integration`): run one test file.
- `npm run lint`, `npm run format:check`, `npm run check:i18n`: static checks. `lint` includes the usage budget (`scripts/check-prompt-budget.mjs`): it fails when a prompt gets clearly longer or a flow makes more AI calls. If the growth is intended, run `node scripts/check-prompt-budget.mjs --update`, commit `scripts/prompt-budget.json` and say in the PR why usage grows.
- `npm run build`: regenerates the bundles and type-checks.
- Whole test layers are refused locally on purpose (`npm test`, `npm run test:unit` or `test:integration` without a file, `npm run verify`, `npm run verify:fast`): CI runs the full suite on every pushed branch, so push and read CI instead.
- `git push` of a branch first runs `npm run test:push` (the fast tests, the ones that kept failing in CI, and as far as time allows the ones that name a file you changed, still hold a word you took away, or were red in this branch's last CI run; 4 to 8 minutes in the cloud): push with a 10-minute timeout. When it stops the push, fix what it names.
- `node scripts/merge-pr.mjs <number>`: the only way to merge a PR, never the merge API. It refuses a PR without a green full CI run or without the `checker` agent's pass on this very content (how: `deliver/merge.md` in vam-ai-team) and, when `main` moved since, checks the two together first, because two green PRs can break `main` together: up to 20 minutes, so run it in the background; one cut off merges nothing and says nothing. It wants lines in the PR text (`Tested:`, `Fixed:`, `Before:`, `Real AI:`, `Text:`, and the owner's own words with their `cmsg_…` id for whatever leaves the screen). What each one says: gate 4 of the `verify` skill; a refusal prints the format.
- Before calling a change done (live Obsidian check, CI, installing into the owner's vault): use the `verify` skill.
- In a live test, drive and read the app with `node scripts/obsidian-cdp.mjs --vault=<vault> <command> [then <command> ...]` (`open-map`, `click <selector> [text]`, `key`, `sleep`, `wait-for`, `look`, `screenshot`; no command prints the list) instead of writing a one-off script. `look` gives the screen's state in a few lines and saves the detail to a file; read a screenshot's `.preview.jpg`, never the full PNG.
- Every live test ends with `node scripts/test-harness.mjs --session=<name> --stop`: it closes the test Obsidian, saves notes, logs and screenshots to an evidence folder and removes the vault (`--keep` only to start the same one again). Leaving one open or behind fills the owner's disk.
- Need another checkout on the owner's Mac? `node scripts/test-cleanup.mjs --copy=<name>`, and `--copy-done=<name>` when finished. Never `git clone` there: a full clone takes about 2.5 GB, and neither it nor a hand-made worktree is ever cleaned up.

## Gotchas
- `experiences/visual-map/view.ts` (about 5k lines), `book-pipeline-run.ts` and `map-chat.ts` are too large to read whole: search for the symbol and read the surrounding range.
- The locale files `i18n/en.ts`, `i18n/zh-TW.ts` and `i18n/zh-CN.ts` are about 5k lines each: search for the key instead of reading the file. Add or change a key with `npm run i18n:set`; do not edit the three files by hand.
- The `.md` files under `core/steps/` and `ai/prompt-presets/` are prompts the product sends at runtime, not documentation.
- The affected-test selector fails closed: unknown, tooling or fixture changes select the full suite. Do not weaken it to save time.
- `test-deps.json` is local and gitignored; the test runner fetches it.

## Product rules
Most of these are checked by a program. The line here says what to do; the top of the named script says how, and its message says what is missing.
- Before designing or changing anything the user sees, read `PRODUCT.md` (one page). Its Reading Principles come first.
- Names: search `GLOSSARY.md` for the word before writing screen text, an AI reply, docs or a spec. A missing or unclear word is added there with the `domain-modeling` skill (in vam-ai-team).
- Before changing an existing screen or flow, run `node scripts/screens.mjs --update --to=<file outside the repo> --pictures=<folder outside the repo>` and write down what the user has there; afterwards run `node scripts/screens.mjs` and go through every `-` line. A new screen or menu gets its step there, a new kind of content its word in `tests/support-inventory-map.cjs`.
- The exported HTML looks like the map: what the map gains goes into `experiences/sharing/viewer` in the same change, best by sharing the map's own code. What is left out on purpose (editing, AI) goes in `scripts/html-parity.json` with its reason (`scripts/check-html-parity.mjs`).
- The same function does the same whichever entry starts it: call the one method it starts from. Functions, entries and allowed differences are in `scripts/entries.json` (`scripts/check-entries.mjs`; the rule: `interface/entries.md` in vam-ai-team).
- What moves, merges or removes cards never loses the words the user wrote over them (brackets, frames, text blocks, notes on pictures). List a new place that writes a map in `tests/steps-map-write-paths.cjs`.
- What an AI wrote goes into a note as text, through one of the doors named in `scripts/check-ai-writes.mjs`; list the place in `scripts/ai-writes.json`.
- A text that VAM puts on the map, a card or a bar by itself says how it goes away, all of them in one go: list it in `scripts/screen-marks.json` (`scripts/check-screen-marks.mjs`). What only tells something also needs a scene in `tests/steps-screen-marks.cjs`.
- A new limit (`MAX_…`, `…_LIMIT`, `slice(0, n)`) needs a `// Cut: …` comment above it (`scripts/check-quiet-limits.mjs`); new work that can be stopped (`new AbortController()`) a `// Stop: …` comment (`scripts/check-quiet-stops.mjs`).
- A bar that floats over the map belongs in `floatingControlRects()`. Choosing a card with the mouse leaves the map where it is, only dragging and the wheel move it; every arrangement of the map shows the same content (`tests/steps-screen-cover.cjs`, which does not try dragging or the wheel).
- Light and dark: everything is readable in both themes, with the numbers in `PRODUCT.md`; a page outside Obsidian brings every colour itself. `tests/steps-screen-contrast.cjs` measures it; `tests/fixtures/color/too-faint.json` takes no new lines. A new window or exported page fails until it is opened there or in `scripts/screens.mjs`. Nothing notices a new screen inside the map, so add its step yourself, and look at diagrams inside Obsidian, which are not measured.
- A text that sends the user to a button (按「X」, press “X”) names one that is there (`npm run check:i18n`).
