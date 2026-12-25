# VAM (Obsidian plugin)

## Commands
- First in a fresh clone or cloud session: `npm ci`. It installs the tools and also switches on the git hooks (`prepare`); without it a push goes out unchecked and fails in CI instead.
- `npm run test:affected`: runs the unit and integration tests a change can reach. A near-full selection (common for shared code) is refused locally; then the branch CI is the test run.
- `VAM_AFFECTED_TESTS=<test file> npm run test:unit` (or `test:integration`): run one test file.
- `npm run lint`, `npm run format:check`, `npm run check:i18n`: static checks. `lint` includes the usage budget (`scripts/check-prompt-budget.mjs`): it fails when a prompt gets clearly longer or a flow makes more AI calls. If the growth is intended, run `node scripts/check-prompt-budget.mjs --update`, commit `scripts/prompt-budget.json` and say in the PR why usage grows.
- `npm run build`: regenerates the bundles and type-checks.
- Whole test layers are refused locally on purpose (`npm test`, `npm run test:unit` or `test:integration` without a file, `npm run verify`, `npm run verify:fast`): CI runs the full suite on every pushed branch, so push and read CI instead.
- `git push` of a branch first runs `npm run test:push` (the fast tests and the ones that kept failing in CI; about 4 minutes in the cloud): push with a 10-minute timeout. When it stops the push, fix what it names; never use `--no-verify`.
- Merge a PR only with `node scripts/merge-pr.mjs <number>`, never with the merge API directly. It refuses a PR without a green full CI run and, when `main` moved since, checks the two together first (4 to 6 minutes; use a 10-minute timeout): two PRs that are each green can break `main` together. Real AI needs a sheet: write `Real AI: <sheet name>` when it was run for the change (the sheet is made before the run, with `scripts/sheet.py` in vam-ai-team), or `Real AI: none` when the change touches a prompt or its text speaks of real AI. A text taken off the screen needs the owner's own words: `Removed: <keys> | 「<his words>」 | <cmsg_… id>`; one that was only written differently: `Reworded: <old keys> | <what replaced them>`. Other decisions need no sheet. It also wants the `Tested:` lines of the `verify` skill: what you saw when you opened it, what you tried to break it, a last round that found nothing. Every text it adds or rewrites on the screen needs a `Text:` line in the PR text that says why it is needed, which kind it is, the next step and how it goes away (the refusal prints the format).
- Before calling a change done (live Obsidian check, CI, installing into the owner's vault): use the `verify` skill.

- In a live test, drive and read the app with `node scripts/obsidian-cdp.mjs --vault=<vault> <command> [then <command> ...]` (`open-map`, `click <selector> [text]`, `key`, `sleep`, `wait-for`, `look`, `screenshot`; no command prints the list) instead of writing a one-off script. `look` gives the screen's state in a few lines and saves the detail to a file; read a screenshot's `.preview.jpg`, never the full PNG.
- Every live test ends with `node scripts/test-harness.mjs --session=<name> --stop`: it closes the test Obsidian, saves notes, logs and screenshots to an evidence folder and removes the vault (`--keep` only to start the same one again). Leaving one open or behind fills the owner's disk.
- Need another checkout on the owner's Mac? `node scripts/test-cleanup.mjs --copy=<name>`, and `--copy-done=<name>` when finished. Never `git clone` there: a full clone takes about 2.5 GB, and neither it nor a hand-made worktree is ever cleaned up.

## Gotchas
- `experiences/visual-map/view.ts` (about 6k lines), `book-pipeline-run.ts` and `map-chat.ts` are too large to read whole: search for the symbol and read the surrounding range.
- The locale files `i18n/en.ts`, `i18n/zh-TW.ts` and `i18n/zh-CN.ts` are about 4k lines each: search for the key instead of reading the file. Add or change a key with `npm run i18n:set`; do not edit the three files by hand.
- The `.md` files under `core/steps/` and `ai/prompt-presets/` are prompts the product sends at runtime, not documentation.
- The affected-test selector fails closed: unknown, tooling or fixture changes select the full suite. Do not weaken it to save time.
- `test-deps.json` is local and gitignored; the test runner fetches it.

## Product rules
- Before designing or changing anything the user sees, read `PRODUCT.md` (one page). Its Reading Principles come first.
- The exported HTML looks like the map (WYSIWYG): what the map gains goes into `experiences/sharing/viewer` in the same change, best by sharing the map's own code. `scripts/check-html-parity.mjs` (part of `npm run lint`) fails otherwise; what is left out on purpose (editing, AI) is in `scripts/html-parity.json` with its reason.
- A text that VAM puts on the map, a card or a bar by itself must say how it goes away, all of them in one go: `scripts/check-screen-marks.mjs` (part of `npm run lint`) stops an unlisted one and says where to list it (`scripts/screen-marks.json`). What only tells something also needs a scene in `tests/steps-screen-marks.cjs`, which puts 1, 16 and 100 there and tries every button. After changing one of these, `node scripts/break-tests.mjs` breaks the program on purpose to see that they notice (about a minute; the push check runs it then).
- Never show a money amount (US$, USD, 美元, 美金) for AI usage, in the interface, the README or release notes. VAM runs on the owner's own subscription, not a paid API, so a price is wrong and worries users. Show tokens and time only. `tests/steps-i18n-fixed-text.cjs` fails when interface text carries one.
