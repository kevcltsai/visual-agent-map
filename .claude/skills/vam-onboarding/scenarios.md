# Example scenarios (rules for `vam-onboarding`)

Source of truth for the plan: vam-ai-team `assets/marcus/2026-12-22-onboarding-skill-spec.md` (section 6).

Four small scenarios, one per first-screen tile; a feature change then touches one scenario, not one big story. Only `understand-topic` exists so far.

## Rules for every scenario
- The title says what the person ends up with, never a feature name. Title and tile share one interface text key.
- At most 12 cards, 8 user sentences, 2 pictures.
- The first sentence is the one the tile fills into the input box today (same text key, with the example topic).
- At least once, the AI lists what it plans to change first and only the Apply button changes the map.
- The last sentence chains several steps in one go ("one sentence can hand over several steps").
- Every sentence is something that person would naturally say next. Delete a sentence that exists only to show a feature.
- Topics: everyday, stable facts, no health or money advice, no real people or brands.
- Pictures: self-made or public domain, no text inside, attached by the script. The AI never searches the web for them.
- Researched cards never depend on fixed note sections: the first research writes 4 to 8 sections chosen by the AI template and always ends with sources and the update log. The example ships its own AI-template note, and the open-questions section appears only when something is undecided; the example text says "shown only if there is something open". (From visual-agent-map PR 683, default template becomes the AI template; check against the merged code before recording.)
- A new ability replaces one sentence, or is marked `no-room` in `coverage.json`.

## `understand-topic` (tile: atomic, "break down to atomic concepts")
Topic: why some coffee tastes sour. Sentences (adjust to the tree actually produced when recording):
1. Break "why some coffee tastes sour" into a mind map, one layer at a time (the tile's sentence).
2. Break "roasting" down one more layer.
3. Research "extraction time", with sources.
4. "History of coffee" is off topic, delete it.
5. "Water temperature" and "water quality" are the same thing, merge them.
6. "Roasting" affects "extraction time", connect the two.
7. Combine the researched cards into one conclusion.
8. Research the rest, tidy the layout, then tell me which card has the weakest evidence (one sentence, several steps).

## Replies
`onboarding/<scenario>/replies.<lang>.json` holds the fixed AI replies in the replay format of `scripts/provider-replay.mjs`. They are recorded once from a real run (costs the owner's quota, ask first) and replayed to rebuild the example; the example's AI answers are never invented by hand unless the owner agreed to that fallback.
