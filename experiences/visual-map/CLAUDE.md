# Visual Map experience guidance

This directory contains the main VAM map experience: view composition, canvas/map interactions, chat UI, research and book workflows, note editing, and feature-specific controllers.

## Navigation
- Start from the feature-specific module named by the behavior, then trace its imports/callers into `view.ts` only if the integration point is there.
- `view.ts` is a very large composition root. Never read it from beginning to end for routine work. Search the relevant method, event, command, or label and inspect a narrow range around it.
- Map Chat spans UI modules here (`map-chat*.ts` and `chat-*.ts`) and domain/service modules under `core/map-chat-*.ts`; follow the specific action through both layers instead of assuming all chat behavior lives in one file.
- Book pipeline UI/orchestration is split across `book-*.ts`, `run-*.ts`, `structure-*.ts` and other modules here (see below) and domain/step logic under `core/book-pipeline/` and `core/steps/book-pipeline/`.
- Canvas/map data operations are often separated into focused modules such as `canvas-items.ts`, layout, selection, search, export, and transaction modules. Reuse the existing owner rather than adding another large block to `view.ts`.

## Where to look
Code that used to sit in the large files:
- Chat: `map-chat.ts` is the panel. One turn from message to undo step is `chat-turns.ts` (its parts are private: ask it, not them). Sending: `chat-controller.ts`; request: `chat-request.ts`; applying a reply: `chat-reply-*.ts`; card actions it starts: `chat-action-start.ts`; note and picture writes: `chat-action-writer.ts`, `chat-write-gate.ts`, `chat-image-writes.ts`; plan and comparison cards: `chat-plan-card.ts`.
- Book run: `book-pipeline-run.ts` keeps start, stop, resume and the step loop. Planning: `run-plan.ts`, `run-global.ts`, `neighbour-plans.ts`, `plan-edit.ts`; structure changes: `structure-write.ts`, `structure-undo.ts`; proofreading: `proof-step.ts`, `run-proof.ts`; card writes: `run-writes.ts`; pictures and figures: `book-chapter-pictures.ts`, `book-picture-search.ts`, `book-figure-compose.ts`.
- AI text into a note: every feature writes through `ai-note-write.ts` (checks, backup, guarded write, undo facts, other windows' histories); it only hands over what to write.
- Written into the cards behind a finished map: `background-card-writes.ts` runs it (Stop, closed map, busy chat, undo step); `quick-points.ts` and `parent-conclusions.ts` only choose the cards and say what is asked and written; `conclude-map.ts` tells the user.
- Research and synthesis: `topic-run.ts` holds the runs. The research of one card, start to last write: `card-research.ts` (stages, outcome, undo records). Steps: `research-proof.ts`, `research-image.ts`, `research-charts.ts`, `research-write.ts`, `research-guard.ts`; integrate and combine: `integrate-*.ts`, `selection-synthesis*.ts`, `topic-integration.ts`; topic chat: `topic-chat-*.ts`.
- View: card face, editing, sizing, menus and drag: `card-*.ts`; drawing and layout: `map-canvas.ts`, `map-layout.ts`, `edge-layer.ts`, `relation-lines.ts`, `canvas-*.ts`; camera and input: `map-camera.ts`, `pan-select.ts`, `keyboard-nav.ts`; map writes and outside changes: `map-write.ts`, `map-sync.ts`, `map-disk-sync.ts`, `map-files.ts`.
- Undo: `history-travel.ts`, `note-undo.ts`, `chat-undo.ts`, `structure-undo.ts`; the history itself is `map-history.ts` at the repository root.
- Moved out of `main.ts`: `model-choices.ts`, `note-style-host.ts`, `book-chapter-jobs.ts`, `book-note-view.ts`, `book-cleanup.ts`, `../markdown-context/markdown-context-ai.ts`.

## Change discipline
- Keep rendering, interaction, persistence, and AI workflow responsibilities in their existing layers.
- Before moving code, identify event wiring, lifecycle ownership, and shared state dependencies; do not perform mechanical line-based splits.
- Search for all callers and related tests before changing an exported function or event contract.
- Read only the relevant translation keys and prompt/spec files. Avoid opening full dictionaries or unrelated AI step prompts.
- Run the focused test first, then `npm run test:affected` when the change spans modules.
