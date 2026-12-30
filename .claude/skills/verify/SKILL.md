---
name: verify
description: Check a VAM plugin change yourself before handing it in. Four gates in order - finish the change, really open it and use it, try to break it, hand it in with what you saw. Anything broken goes back to gate 1. Use before saying a change works, before a merge, and before installing into the owner's vault.
---

**The order is fixed** (the owner, 2026-12-24):

1. **Finish the change.** First write down the task: what the user does, step by step, and what must happen.
2. **Really open it.** Use the changed screen in a real Obsidian.
3. **Try to break it.** Odd orders, interruptions, too much at once.
4. **Hand it in only when nothing broke**, with what you saw.

**Broken or out of place in gate 2 or 3?** Repair it yourself and go back to gate 1: leave a test for it, run the tests, then gates 2 and 3 again with the whole list, not only the step that failed, because a repair can break its neighbour. A red CI in gate 4 goes back to gate 1 too. Don't hand it to the owner and don't stop at reporting it. When the same fault is back after two repairs, stop guessing: use `diagnose` (vam-ai-team). Ask the owner only when the repair deletes something users have; the full list is 「誰決定」 in vam-ai-team's `CLAUDE.md`.

Report every gate with the command you ran and its result. What you did not run is NOT RUN with the reason, never passed.

## Gate 1: finish the change
- **Before the first line of code, list what is there** (the owner, 2026-12-28: 「你們開工之前 沒有先盤點 既有功能有哪一些, 修完之後 這些事不是還是一樣嗎」), for every change that touches an existing screen or flow, not only a redesign. `node scripts/screens.mjs --update --to=<file> --pictures=<folder>`, both outside the repo, lists what the screens show and offer; add by hand what it cannot see: keys, hover, dragging, what stays after stopping or going back, dialogs behind a second press, narrow windows. Take that from the running program, not from memory: PR 802's list was made by hand and had left out the very thing that got lost.
- Say how big the change is (the table in gate 3). A repaired fault gets a permanent test. Look for the same kind of fault in the other places it could stand and repair those too, then prove the test: `node scripts/fixed.mjs <test file> "<name>"` plays it on `main`'s program, where it must fail.
- Write the task and the expected result before testing; they are your list for gates 2 and 3.
- `npm run test:affected` must pass. When it refuses a near-full selection, say so and rely on the CI of gate 4.
- A passing unit or integration test covers the flow, also when it is stopped, undone, the selection or map changes, or the content changes while it runs. Only what a test cannot see (CSS, real layout, focus, speed) goes on uncovered.

## Gate 2: really open it
- Every change that can be seen or operated in Obsidian. A shared or exported page: open it in Chromium. Unit, integration or CI results are not a live pass.
- Delegate to the `vam-tester` subagent: a task name (lowercase letters, digits and hyphens, at most 32), what changed, the user flow, the expected result. It returns PASS, FAIL or BLOCKED per scenario with evidence; put that in your report as it is.
- Look at the screenshots yourself: out of place, covered, cut off, empty.
- **Then have the look checked, not only the function** (the owner, 2026-12-24):
  1. *A program measures.* `node scripts/wander.mjs --session=<name> --looks` walks a map in wide, middle and narrow windows, light and dark, takes a picture of every step and lists words cut off, out of their frame or covered, too small or too pale, buttons outside the window or out of reach of the keyboard. `--steps=<file>` walks through your own change instead (a list of steps, as `TOUR` in `scripts/wander/looks.mjs`). Run it on `main` too and pass that folder as `--before=`: what is new is yours, repair it.
  2. *Someone who did not make the change looks* at all pictures in order, for a new or redesigned view, a changed layout, a new control or a changed way through: a fresh subagent whose whole prompt is the text of `look.md` (next to this file), word for word, with only `<資料夾>` filled in. Its one question is fixed by the owner (2026-12-24): asked for problems, an AI will always find some. So add nothing: not what changed, not what you doubt, no kinds of faults, no number of findings. The folder's name gives nothing away either; take `looks.json` out of it first. One reader; two for a redesign.
  3. *Keep what was asked with what was answered.* Save the whole prompt exactly as sent and the whole answer, in one file with the date, the model and the commit, in vam-ai-team `research/<date>-<topic>/`, and name that file in the `Tested: looked` line. The same goes for what you send to `vam-tester` or to a design reviewer.
  4. Check each finding on the picture. Plainly broken and yours: back to gate 1. It would undo something the owner decided, or is a new direction: ask the owner. There before your change: write it down, do not start on it.
- It is not proven to find faults by itself. In the first exam the reader's questions had been written after seeing the answers: 11 of the 13 faults they hinted at were found, 1 of the 4 they did not, and there was no control group; the fixed question has no result yet. An answer without complaints is not a pass. Look yourself for messy lines, things that are missing, content that is the same on every card, buttons that disturb while reading, and things that disappear when the window gets narrower.

## Gate 3: try to break it
In the isolated vault, with real mouse and keys and replayed AI answers. How much depends on the change; when unsure, take the larger one.

| Change | At least |
|---|---|
| Text or colour | `--looks` on the changed screen; no reader, no random play |
| One button, one fault | 3 rounds of random play around it, one long task that uses it |
| Clicking, keyboard, switching views, scrolling | 10 rounds, one round of exploring, a Mac |
| AI output written into notes | as above, and compare every file before and after |
| Research, saving, layout, drawing the map, selecting many | **always a big map with many at once** |
| A new or redesigned view or flow | everything |

- **Prove the check first**: on the version before the fix it must hit the known fault by itself. If not, change the check.
- **Random play**: `node scripts/wander.mjs --session=<name> --seed=1 --rounds=3` presses whatever is on the screen and after each step asks whether anything changed that should not. It writes `found-<seed>.json` and screenshots; `--replay=<that file> --shrink` gives the shortest steps. Repeat a finding by hand before you call it a fault. Is it old? Play the same seed and options on `main` too; `node scripts/wander.mjs --old=<your found.json> --main=<that one>` says which faults `main` has and which are new.
- **Big map, many at once**: add `--cards=675 --many`. It starts 「全部研究」 for more than a hundred cards and plays while they run. The window may not stop answering for 2 seconds (the tool lists each time), and no card may stay "running" when the batch has ended (listed as 研究沒做完). On the version of that morning the tool finds 11 stops in 19 steps. The owner's own map has 675 cards; a batch on it froze Obsidian on 2026-12-24 while our long tasks used at most 60.
- **Long tasks**: on a map like a real one, from a goal to its end through many features: research twice, switch views, undo, close and reopen.
- **Exploring**: use it with a goal, change your mind, press the wrong thing, interrupt. Look at every screenshot and note each "why did that happen?", even without an error.
- **A Mac**: ⌘, trackpad, Mac fonts and window sizes count only when seen in a test Obsidian on a Mac, never in the owner's vault.

## Gate 4: hand it in
- **What you saw goes in the PR text**, in lines that `scripts/merge-pr.mjs` asks for. It refuses a product change without them:
  ```
  Tested: opened | <what you did> | <what you saw> | Linux or Mac
  Tested: looked | <how many pictures, who looked at them, the file with prompt and answer> | <what was found and what became of it>
  Tested: broke | <what you tried> | <what happened>
  Tested: big | <how many cards, how many at once> | <what happened>
  Tested: rounds | <how often you went through gates 2 and 3> | <what the last one found: nothing, or "4 old">
  Tested: old | <printed by --old, one line per old fault> | … | … | owner: <who keeps it>
  ```
  A fault `main` shows too with the same steps does not stop a merge when every one is listed with an owner (the owner of VAM, 2026-12-24); a new one does. `looked`, `broke` and `big` may be `not needed: <why>`. A change to keys, mouse or scrolling needs `Mac` in the first line, or `Tested: mac | not seen: <why>`. A change nobody can see in a running Obsidian: `Tested: none - <why>`. The script cannot tell whether the lines are true; you can.
- **What was there before**: go through the list of gate 1 on the finished program, item by item, and write one line each: `Before: <what was there> | same`, `| moved: <where>` or `| gone: 「<the owner's words>」 cmsg_…`; nothing touched: `Before: none - <why>`. A `-` line of `node scripts/screens.mjs` is something users lose: put it back, or hide it behind a new setting (`Hidden: <screen> | <items> | <the new item of the screen 設定>`), or ask the owner. An item gone from `tests/screen-inventory.json` needs `Gone: <screen> | <items> | 「<his words>」 | <cmsg_… id>`; a new name for a button: `Renamed: <old item> | <new item>`.
- **What was repaired**: `Fixed: <kind 1-6> | <where else the same could happen, and what you found there> | <test file> | <name of its test>` for each fault, or `Fixed: none - <why>` (kinds and the rest: `scripts/fixed.mjs`). The script plays the test on the old program and refuses one that passes there. What no test can see: `not provable: <why>` in place of the test.
- **Real AI**: `Real AI: <sheet name>` when it was run for the change (the sheet is made before the run, with `scripts/sheet.py` in vam-ai-team), or `Real AI: none` when the change touches a prompt or its text speaks of real AI. Other decisions need no sheet.
- **Texts on the screen**: every one added or rewritten needs a `Text:` line: why it is needed, which kind it is, the next step and how it goes away. One taken off: `Removed: <keys> | 「<his words>」 | <cmsg_… id>`; only written differently: `Reworded: <old keys> | <what replaced them>`.
- The script cannot tell whether the owner's words are real; copy them from the message.
- **CI** on the pushed commit: `sh scripts/find-green-ci-run.sh <full commit sha>` prints the green full run's id (exit 0). If there is none, read the failure with `gh run view <run id> --log-failed`, repair it and go back to gate 1.
- **Owner's vault**, right after the merge into `main` and by the thread that merged (who, when, and what if the Mac is off: `deliver/install.md` in vam-ai-team; exception: a release candidate goes in before it is merged, as `deliver/release.md` there says): from an up-to-date `main` checkout run `npm run test:ui:update -- --queue`. It waits only while something there would be lost (`deliver/install.md`) and for half a minute of quiet after that; report when it landed (its log). Merges meanwhile do not stop it once the full CI of its commit is green.
- Report one list by severity, one item per cause, each marked Linux, Mac or not seen. For every kind of test you left out, say why.

The team's full version, with scenarios and lessons, is `.claude/skills/verify/test-vam.md` in vam-ai-team; where the two differ, that one wins.
