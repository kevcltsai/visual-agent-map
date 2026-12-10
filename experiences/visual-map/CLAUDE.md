# Visual Map experience guidance

This directory contains the main VAM map experience: view composition, canvas/map interactions, chat UI, research and book workflows, note editing, and feature-specific controllers.

## Navigation
- Start from the feature-specific module named by the behavior, then trace its imports/callers into `view.ts` only if the integration point is there.
- `view.ts` is a very large composition root. Never read it from beginning to end for routine work. Search the relevant method, event, command, or label and inspect a narrow range around it.
- Map Chat spans UI modules here and domain/service modules under `core/map-chat-*.ts`; follow the specific action through both layers instead of assuming all chat behavior lives in one file.
- Book pipeline UI/orchestration is split across `book-pipeline-*.ts` modules here and domain/step logic under `core/book-pipeline/` and `core/steps/book-pipeline/`.
- Canvas/map data operations are often separated into focused modules such as `canvas-items.ts`, layout, selection, search, export, and transaction modules. Reuse the existing owner rather than adding another large block to `view.ts`.

## Change discipline
- Keep rendering, interaction, persistence, and AI workflow responsibilities in their existing layers.
- Before moving code, identify event wiring, lifecycle ownership, and shared state dependencies; do not perform mechanical line-based splits.
- Search for all callers and related tests before changing a function or event contract, including private view methods called or stubbed by wiring tests. Keep the thin view port when it is a wiring seam.
- Read only the relevant translation keys and prompt/spec files. Avoid opening full dictionaries or unrelated AI step prompts.
- Run the focused test first, then `npm run test:affected` when the change spans modules.
