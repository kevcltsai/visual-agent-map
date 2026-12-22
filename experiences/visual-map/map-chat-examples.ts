// The opening screen's example tiles as plain data (no Obsidian import), so tests and onboarding/coverage.json can list them.
/**
 * The opening screen's examples (owner 2026-11-23: two; 2026-12-02: a third, break a topic down to atomic concepts; 2026-12-03:
 * a fourth, build up from the bottom): picture, book, atomic, bottom-up, each shown as a small picture of its result; `slot` is the blank the field selects.
 */
export const MAP_CHAT_EXAMPLES = [
  {
    book: false,
    thumb: "image",
    label: "ui.map_chat_example_image",
    prompt: "ui.map_chat_example_image_prompt",
    slot: "ui.map_chat_example_image_slot"
  },
  {
    book: true,
    thumb: "book",
    label: "ui.map_chat_example_book",
    prompt: "ui.map_chat_example_book_prompt",
    slot: "ui.map_chat_example_book_slot"
  },
  {
    book: false,
    thumb: "atomic",
    label: "ui.map_chat_example_atomic",
    prompt: "ui.map_chat_example_atomic_prompt",
    slot: "ui.map_chat_example_atomic_slot"
  },
  {
    book: false,
    thumb: "bottomup",
    label: "ui.map_chat_example_bottomup",
    prompt: "ui.map_chat_example_bottomup_prompt",
    slot: "ui.map_chat_example_bottomup_slot"
  }
] as const;
