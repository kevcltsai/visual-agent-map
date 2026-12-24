---
name: verify
description: Check a VAM plugin change yourself before handing it in. Four gates in order - finish the change, really open it and use it, try to break it, hand it in with what you saw. Anything broken goes back to gate 1. Use before saying a change works, before a merge, and before installing into the owner's vault.
---

**The order is fixed** (the owner, 2026-12-24):

1. **Finish the change.** First write down the task: what the user does, step by step, and what must happen.
2. **Really open it.** Use the changed screen in a real Obsidian.
3. **Try to break it.** Odd orders, interruptions, too much at once.
4. **Hand it in only when nothing broke**, with what you saw.

**Broken or out of place in gate 2 or 3?** Repair it yourself and go back to gate 1: leave a test for it, run the tests, then gates 2 and 3 again with the whole list, not only the step that failed, because a repair can break its neighbour. A red CI in gate 4 goes back to gate 1 too. Don't hand it to the owner and don't stop at reporting it. When the same fault is back after two repairs, stop guessing: use `find-the-real-cause` (vam-ai-team). Ask the owner only when the repair takes away or changes something users have.

Report every gate with the command you ran and its result. What you did not run is NOT RUN with the reason, never passed.

## Gate 1: finish the change
- Say how big the change is (the table in gate 3). A repaired fault gets a permanent test.
- Write the task and the expected result before testing; they are your list for gates 2 and 3.
- `npm run test:affected` must pass. When it refuses a near-full selection, say so and rely on the CI of gate 4.
- A passing unit or integration test covers the flow, also when it is stopped, undone, the selection or map changes, or the content changes while it runs. Only what a test cannot see (CSS, real layout, focus, speed) goes on uncovered.

## Gate 2: really open it
- Every change that can be seen or operated in Obsidian. A shared or exported page: open it in Chromium. Unit, integration or CI results are not a live pass.
- Delegate to the `vam-tester` subagent: a task name (lowercase letters, digits and hyphens, at most 32), what changed, the user flow, the expected result. It returns PASS, FAIL or BLOCKED per scenario with evidence; put that in your report as it is.
- Look at the screenshots yourself: out of place, covered, cut off, empty.

## Gate 3: try to break it
In the isolated vault, with real mouse and keys and replayed AI answers. How much depends on the change; when unsure, take the larger one.

| Change | At least |
|---|---|
| Text or colour | look at the changed screen; no random play needed |
| One button, one fault | 3 rounds of random play around it, one long task that uses it |
| Clicking, keyboard, switching views, scrolling | 10 rounds, one round of exploring, a Mac |
| AI output written into notes | as above, and compare every file before and after |
| Research, saving, layout, drawing the map, selecting many | **always a big map with many at once** |
| A new or redesigned view or flow | everything |

- **Prove the check first**: on the version before the fix it must hit the known fault by itself. If not, change the check.
- **Random play**: `node scripts/wander.mjs --session=<name> --seed=1 --rounds=3` presses whatever is on the screen and after each step asks whether anything changed that should not. It writes `found-<seed>.json` and screenshots; `--replay=<that file> --shrink` gives the shortest steps. Repeat a finding by hand before you call it a fault.
- **Big map, many at once**: add `--cards=675 --many`. It starts 「全部研究」 for more than a hundred cards and plays while they run. The window may not stop answering for 2 seconds (the tool lists each time), and no card may stay "running" when the batch has ended (listed as 研究沒做完). On the version of that morning the tool finds 11 stops in 19 steps. The owner's own map has 675 cards; a batch on it froze Obsidian on 2026-12-24 while our long tasks used at most 60.
- **Long tasks**: on a map like a real one, from a goal to its end through many features: research twice, switch views, undo, close and reopen.
- **Exploring**: use it with a goal, change your mind, press the wrong thing, interrupt. Look at every screenshot and note each "why did that happen?", even without an error.
- **A Mac**: ⌘, trackpad, Mac fonts and window sizes count only when seen in a test Obsidian on a Mac, never in the owner's vault.

## Gate 4: hand it in
- **What you saw goes in the PR text**, in lines that `scripts/merge-pr.mjs` asks for. It refuses a product change without them:
  ```
  Tested: opened | <what you did> | <what you saw> | Linux or Mac
  Tested: broke | <what you tried> | <what happened>
  Tested: big | <how many cards, how many at once> | <what happened>
  Tested: rounds | <how often you went through gates 2 and 3> | <what the last one found: nothing>
  ```
  `broke` and `big` may be `not needed: <why>`. A change nobody can see in a running Obsidian: `Tested: none - <why>`. The script cannot tell whether the lines are true; you can.
- **CI** on the pushed commit: `sh scripts/find-green-ci-run.sh <full commit sha>` prints the green full run's id (exit 0). If there is none, read the failure with `gh run view <run id> --log-failed`, repair it and go back to gate 1.
- **Owner's vault**, after the merge into `main`: from an up-to-date `main` checkout run `npm run test:ui:update -- --queue`. It queues until the owner's Obsidian has been quiet for 5 minutes; report when it landed (its log). Merges meanwhile do not stop it once the full CI of its commit is green.
- Report one list by severity, one item per cause, each marked Linux, Mac or not seen. For every kind of test you left out, say why.

The team's full version, with scenarios and lessons, is `shared/how-we-test.md` in vam-ai-team; where the two differ, that one wins.
