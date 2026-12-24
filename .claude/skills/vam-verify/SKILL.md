---
name: vam-verify
description: Verify a VAM plugin change before reporting it done. Runs the affected tests, a live check in an isolated Obsidian vault when the change is visible or operable in Obsidian (for a big change also long tasks and unscripted play), the CI check on the pushed commit, and the install into the owner's vault after merge.
---

Report every step with the command you ran and its result (exit code, pass/fail/skip counts). A step you did not run is reported as NOT RUN with the reason; never as passed.

**Size it first**, and say which size you chose. When unsure, take the larger one.
- **Text or colour**: the steps below, and look at the screen it changes.
- **Small** (one button, one fault): the steps below, a permanent test for the fault, 3 rounds of random play around the change, and one long task that uses it.
- **Clicking, keyboard, switching views, scrolling**: as small, with 10 or more rounds of random play, one round of exploring, and a Mac.
- **AI output written into notes**: as the line above, plus a before-and-after comparison of every file.
- **Big** (a new or redesigned view or flow): everything under "Beyond the script".

1. **Tests**: `npm run test:affected` must pass. If it refuses because the selection is near-full, say so and rely on step 3 (CI runs the full suite).
2. **Live Obsidian**, when the change is visible or operable in Obsidian (UI, interaction, rendering, AI output the user sees): first make sure a unit or integration test that passes covers the flow, including what happens when it is stopped, undone, the selection or map changes, or the target content changes while it runs; then delegate to the `vam-tester` subagent. Only what a test cannot see (CSS cascade, real layout, focus, performance) goes to it uncovered. Give it a task name (lowercase letters, digits and hyphens, at most 32), what changed, the user flow to check and the expected result. It returns PASS, FAIL or BLOCKED per scenario with evidence. Put its result in your report as it is; unit, integration or CI results do not count as a live PASS, and without this step report "live Obsidian: NOT RUN".
3. **CI** on the pushed commit: `sh scripts/find-green-ci-run.sh <full commit sha>` prints the green full run's id (exit 0). If there is none, read the failure with `gh run view <run id> --log-failed`, fix it and push again.
4. **Owner's vault**, after the change is merged into `main`: from an up-to-date `main` checkout run `npm run test:ui:update -- --queue`. It queues until the owner's Obsidian has been quiet for 5 minutes; report when it landed (its log). Merges meanwhile do not stop it once the full CI of its commit is green.

## Beyond the script (part of step 2)

Fixed scenarios find only what someone expected. In the isolated vault, with real mouse and keyboard events and replayed AI answers:

- **Prove the check first.** Run it on the version before the fix: it must hit the known fault by itself. If it does not, change the check; until then it shows nothing.
- **Long tasks.** On a map like a real one (dozens of cards, long notes, cards researched more than once), go from a goal to its end through many features: research twice, switch views, undo, close and reopen.
- **Random play.** Act on whatever is on the screen in random order, and keep the order so a fault can be replayed. After each step ask whether anything changed that this action should not change: view, selection, reading place, text, files. Repeat a finding by hand before you report it. The tool: `node scripts/wander.mjs --session=<name> --seed=1 --rounds=3` (it writes `found-<seed>.json` and screenshots), then `--replay=<that file> --shrink` for the shortest steps.
- **Exploring.** Use it with a goal, change your mind, press the wrong thing, interrupt. Look at every screenshot and note each "why did that happen?", even without an error.
- **A Mac.** ⌘, trackpad, Mac fonts and window sizes count only when seen in a test Obsidian on a Mac, never in the owner's vault.

Report one list by severity, one item per cause, each marked Linux, Mac or not seen. For every kind of test you left out, say why.

The team's full version, with scenarios and lessons, is `shared/how-we-test.md` in vam-ai-team; where the two differ, that one wins.
