---
name: vam-verify
description: Verify a VAM plugin change before reporting it done. Runs the affected tests, a live check in an isolated Obsidian vault when the change is visible or operable in Obsidian, the CI check on the pushed commit, and the install into the owner's vault after merge.
---

Report every step with the command you ran and its result (exit code, pass/fail/skip counts). A step you did not run is reported as NOT RUN with the reason; never as passed.

1. **Tests**: `npm run test:affected` must pass. If it refuses because the selection is near-full, say so and rely on step 3 (CI runs the full suite).
2. **Live Obsidian**, when the change is visible or operable in Obsidian (UI, interaction, rendering, AI output the user sees):
   - Start an isolated vault: `node scripts/test-harness.mjs --session=<task-name>` (`<task-name>`: lowercase letters, digits and hyphens, at most 32) (vault `/private/tmp/vam-e2e-<task-name>`, background Obsidian over CDP; nothing takes the screen). It builds and runs the affected tests itself, or reuses the commit's green full CI run once the commit is pushed.
   - Drive the affected flow: `node scripts/run-scenario.mjs <scenario.json> --vault=/private/tmp/vam-e2e-<task-name>`. Reuse or adapt a file in `scripts/scenarios/`; a fresh vault needs a `{"trust": true}` step before any plugin step. Exit 0 is PASS.
   - Stop it afterwards: `node scripts/test-harness.mjs --session=<task-name> --stop`.
   - Unit, integration or CI results do not count as a live PASS; without this step report "live Obsidian: NOT RUN".
3. **CI** on the pushed commit: `sh scripts/find-green-ci-run.sh <full commit sha>` prints the green full run's id (exit 0). If there is none, read the failure with `gh run view <run id> --log-failed`, fix it and push again.
4. **Owner's vault**, after the change is merged into `main`: from an up-to-date `main` checkout run `npm run test:ui:update -- --queue`. It installs now, or queues until the owner's Obsidian is idle; report which.
