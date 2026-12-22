---
name: vam-onboarding
description: Keep the shipped beginner examples true to the product. Use when a change adds, removes or renames something the user can do through AI chat, when the onboarding coverage test fails, before a release, or when asked to add or change an example scenario.
---

Report every step with the command you ran and its result. A step you did not run is reported as NOT RUN with the reason; never as passed. Read `scenarios.md` in this folder before changing a script.

Stage 1 of the plan: one scenario (`understand-topic`, zh-TW only). Steps marked "stage 2" are not yet in force.

1. **Affected?** List the ids in `onboarding/coverage.json` your change touches (chat action kinds, map run actions, first-screen tiles). If none and `VAM_AFFECTED_TESTS=tests/onboarding-coverage.cjs npm run test:unit` passes, report "examples not affected" and stop.
2. **Coverage table.** Every id is either `shown` by a scenario or `notShown` with one of the fixed reasons (`advanced`, `housekeeping`, `internal`, `no-room`). A new ability is `notShown` unless it fits the scenario rules and replaces an existing sentence. Never raise the sentence limit (8 per scenario).
3. **Cheapest fix that is enough**, in this order: table only; interface text (`npm run i18n:set`); the format of fixed replies; re-record one scenario.
4. **Re-recording spends the owner's AI quota.** Say first which scenario, why, and how many calls you expect, and wait for the owner's go-ahead. Record in an isolated harness vault with `--live`, never in the owner's vault. Save the replies in replay format and write `RECORDING.md` (date, plugin version, model, calls, usage).
5. **Rebuild** `onboarding/<scenario>/built.zh-TW.json` by replaying the fixed replies. No AI call is made in this step. (Stage 2: en and zh-CN, plus a rebuild comparison.)
6. **Checks**: `onboarding-coverage` test; print the sizes of every scenario; content (no local paths, accounts or model names; pictures self-made or public domain; no real people or brands; researched cards carry sources); zero-call check (open the example in a guarded vault, scroll the conversation, press "do this with my topic", `calls.log` stays empty). (Stage 2: size limits and the beginner check.)
7. Run the product's own `vam-verify` for the change itself.
