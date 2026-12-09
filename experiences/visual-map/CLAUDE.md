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
- Search for all callers and related tests before changing an exported function or event contract.
- Read only the relevant translation keys and prompt/spec files. Avoid opening full dictionaries or unrelated AI step prompts.
- Run the focused test first, then `npm run test:affected` when the change spans modules.

## Module boundaries
- Treat `view.ts` as the view/lifecycle composition root, not a default home for new feature logic.
- Create a new module only when the code forms a cohesive responsibility or a stable boundary with a meaningful contract. Do not create a file just to hold one trivial wrapper or to avoid understanding the existing owner.
- Keep tightly coupled, single-use implementation details with their owning feature. Extract pure domain/data transformations when they can be tested independently and do not need view state.
- Prefer extending an existing feature module when the responsibility already belongs there; avoid parallel `*-helper`, `*-utils`, or `*-manager` files that split one concept by implementation style.
- A module should expose the smallest useful API. Keep implementation details private and avoid imports into another module's internals.
- Current extracted boundaries: `map-document-mutations.ts` owns map-document transformations; `map-push-hints.ts` owns DOM measurement hints consumed by layout; `book-pipeline-body-cleanup.ts` owns source-link conversion, image-body normalization, and the related safety checks.
- Before extraction, identify every caller and the state/lifecycle it depends on; add regression tests for behavior that crosses the boundary.
- `map-search-result-cache.ts` owns the query/map/note-identity cache for map search; keep result memoization out of the view lifecycle.
- `map-context.ts` owns plugin-only topic ancestry and canvas context projections. Keep these out of shared viewer graph primitives to preserve the share bundle boundary.
- `map-chat-action-presentation.ts` owns proposed action labels, resolved reference titles and result-line wording; the view only supplies current context and executes the actions.
