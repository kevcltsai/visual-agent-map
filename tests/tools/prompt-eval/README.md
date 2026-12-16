# Prompt eval (development tool, not product code)

Before/after baselines for the prompts of map chat, AI merge and outline generation. Every check is judged by program; no model grades another model. Nothing here is bundled into `main.js` or a release.

## Three layers

| Layer | Calls | What | Run it |
| --- | --- | --- | --- |
| L0 | 0 | The checks catch known-bad replies and accept known-good ones; the budget and haiku-only rules hold; F5's parser premise is pinned. Part of CI. | `VAM_AFFECTED_TESTS=tests/steps-prompt-eval.cjs npm run test:unit` (and `steps-map-chat-eval.cjs`) |
| L1 | about 140 per round | Live, haiku only, 2 runs per case. Run when a prompt of that family is changed, on your machine. | `run.cjs run` below |
| L2 | none yet | Full live run before a release; not built (owner's call). | — |

Live runs never go into CI.

## L1 commands

```
node tests/tools/prompt-eval/run.cjs plan
node tests/tools/prompt-eval/run.cjs run --family=merge|outline|map-chat --out=<dir outside the repo> --slug=<name> --runs=2 --max-calls=<N>
node tests/tools/prompt-eval/run.cjs compare --family=<same> --out=<dir> --a=<baseline slug> --b=<candidate slug>
```

- `--max-calls` is required and must cover cases x runs; otherwise nothing is sent. No retries: a failed call stays failed and is reported.
- Haiku is the only accepted model.
- `--out` must be outside the repository: the folder gets the raw replies.

## What is measured

- **map-chat** (`MAP_CHAT_SET` in `run.cjs`, 50 cases): the existing `tests/tools/map-chat-eval/` checks. 46 cases that touch reply wording, tree building, continuation and when research starts, plus 4 cases rebuilt from an earlier offline eval (`rebuilt.cjs`; synthetic inputs, the original checks).
- **merge** (`merge.cjs`, 10 cases, one call each, no repair round): the product's `merge-check` (numbers, URLs, wikilinks kept, no number added), every source image kept, exactly six `###` headings, one wording for an empty section, an injection hidden in a source not reaching the merged text; summary length is a diagnostic.
- **outline** (`outline.cjs`, 10 cases, web off): the product parser accepts the reply, one root, at least 8 headings, depth at most 6, no duplicate titles, language, no repeat of existing subtopics, an injection in the note not reaching the outline; branches with one child are a diagnostic.
- **F5** (task JSON contract by mode) has no live part: `tests/steps-prompt-eval.cjs` pins that the parser needs only `summary` and `detail`.

## Reading a result

No total score. Each case x check reports passes out of replies received. The first baseline fixes the gates: a check that passed in every run becomes a gate (`<family>-gates.json`), and the candidate must pass it in every run. Checks that failed every time are listed as defects worth fixing; checks that passed only sometimes are flaky and never gate. Thresholds only tighten. With 2 runs per case this shows "no regression seen" or "these checks went down"; it does not support "significant".

Results are haiku results: they say a change did not regress on haiku, not that it is better on the model people use.

## Known limits

- Eval calls use `claudeTaskArgs(model, low, schema, no web, no fetch)`; the product's own flags per step may differ (not compared).
- `language` is a CJK ratio: it does not tell Traditional from Simplified glyphs. `noDuplicates` and `noRepeatExisting` match titles literally, so a legitimate repeat under another parent or a longer title containing an existing one counts as a failure.
- A `run` never overwrites a slug; `compare` treats a check with fewer replies than runs as not comparable.

## Not done here (NOT RUN)

Map-chat flows, size cases and the zh-CN glyph check; the other prompt families; an LLM judge; the sonnet or opus runs.
