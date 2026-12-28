# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

People who use Obsidian to research, learn, plan, write, or compare decisions. The primary interface language is Traditional Chinese; English and Simplified Chinese are also supported. They work on desktop Obsidian, usually with a mind map open beside the Markdown notes it is built from.

## Product Purpose

Visual Agent Map turns a complex subject into a visual map the user can see and operate. AI researches, expands, synthesizes, and reorganizes; the person keeps direction and judgement. Success is a map whose structure helps the user understand and connect a topic, with the knowledge kept as readable, portable Markdown.

## Positioning

Every card on the map is a real Markdown note in the user's own vault, not a chat transcript. AI acts on those notes and the map directly, so what the user builds stays theirs, searchable and reusable outside the plugin.

## Operating Context

- Runs inside Obsidian desktop as a custom view: a canvas of topic cards with a toolbar (top left), zoom and layout controls (bottom right), and topic notes opened in the right sidebar.
- AI runs through the user's local Claude Code CLI or Codex App Server; the user picks the model.
- The map AI chat lets the user operate the map in plain language: build a map from one sentence, edit and move topics, run research, edit referenced notes. It is intended to become the tool's first window: the place a user starts.
- Changes from chat are applied at once. Large operations (many actions, many research runs, expanding many cards, finding many covers) are shown as a plan first and applied on one confirmation. Deleting a branch the user asked to delete normally needs no plan, as one undo brings it back; it does with automatic apply on, or once the conversation has read web research or data sources. The first build on an empty map needs no plan: it only adds, and one undo takes it back.

## Capabilities and Constraints

- Must follow Obsidian CSS variables and themes, in light and dark mode, and native Obsidian interaction conventions. Everything can be read in both modes, everywhere VAM shows it: in Obsidian, on the exported page and in the illustrated book, diagrams and charts included. Against what is behind it, a text has a contrast of at least 4.5 (a large one 3), a line, an arrow or the bar of a chart at least 3.
- The toolbar, and the actions of a selected card, stay available alongside the chat.
- Chat replies are rendered by a restricted Markdown renderer: no images, embeds, or HTML from model output.
- Model output and note content are treated as untrusted data.

## Reading Principles

These come first. When another line in this file, or a new idea, conflicts with them, they win.

1. **Every card is a pyramid.** Its top is one sentence: the card's conclusion. Each layer below gives more: key points, a longer text, then the full note. Never drop the conclusion or a layer to make a screen simpler.
2. **Two levels at a time.** People read a level together with the one below it; the level after that shows titles only. Going one step down moves this window down. Showing everything at once is the user's choice, not the default.
3. **A card is for reading.** Controls appear when a card is selected or pointed at, and leave again. No permanent numbers, badges or buttons on a card. Show a state through the card's look and a legend, and never reuse a colour or border that already has a meaning.
4. **Keep the screen quiet.** Show only what the user can act on, and say what to do next and where. Prefer showing it without text; put details behind an info button; give every notice a way to go away.
5. **Spend the user's effort only where it counts.** For each read, choice, click and wait: remove it, else let VAM do it, else set a good default, and only then ask. Less is not the goal: keep what helps the user understand.

## Product Principles

1. One sentence is enough to start; no prior learning of the controls is required.
2. The chat never covers the map or the card being read.
3. The user can always see what the AI changed: the result lines in the chat are the source of truth, and changed cards may be highlighted until the user has seen them.
4. Follow Obsidian's native conventions instead of inventing a separate interface style.
5. Keyboard and screen-reader use work throughout.

## Accessibility & Inclusion

Full keyboard operation and screen-reader support for the chat and its controls (labels, pressed and expanded states, focus that never jumps away from the input). Traditional Chinese text and IME composition must never be interrupted.
