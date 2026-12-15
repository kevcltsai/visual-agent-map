---
name: vam-verify
description: Verify a VAM plugin change before reporting it done. Runs the affected tests, a live check in an isolated Obsidian vault when the change is visible or operable in Obsidian, the CI check on the pushed commit, and the install into the owner's vault after merge.
---

Report every step with the command you ran and its result (exit code, pass/fail/skip counts). A step you did not run is reported as NOT RUN with the reason; never as passed.

1. **Tests**: `npm run test:affected` must pass. If it refuses because the selection is near-full, say so and rely on step 3 (CI runs the full suite).
2. **Live Obsidian**, when the change is visible or operable in Obsidian (UI, interaction, rendering, AI output the user sees): first make sure a unit or integration test that passes covers the flow, including what happens when it is stopped, undone, the selection or map changes, or the target content changes while it runs; then delegate to the `vam-tester` subagent. Only what a test cannot see (CSS cascade, real layout, focus, performance) goes to it uncovered. Give it a task name (lowercase letters, digits and hyphens, at most 32), what changed, the user flow to check and the expected result. It returns PASS, FAIL or BLOCKED per scenario with evidence. Put its result in your report as it is; unit, integration or CI results do not count as a live PASS, and without this step report "live Obsidian: NOT RUN".
3. **CI** on the pushed commit: `sh scripts/find-green-ci-run.sh <full commit sha>` prints the green full run's id (exit 0). If there is none, read the failure with `gh run view <run id> --log-failed`, fix it and push again.
4. **Owner's vault**, after the change is merged into `main`: from an up-to-date `main` checkout run `npm run test:ui:update -- --queue`. It installs now, or queues until the owner's Obsidian is idle; report which.
