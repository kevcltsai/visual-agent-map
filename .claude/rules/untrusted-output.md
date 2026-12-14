---
paths:
  - "experiences/sharing/**"
  - "experiences/mermaid-zoom/**"
  - "core/title-safety.ts"
  - "core/book-pipeline/body-safety.ts"
  - "experiences/visual-map/living-node-reader.ts"
  - "ui/modals/note-style-editor-modal.ts"
---

# Untrusted content that becomes output

Model output, note text, web pages and imported files are untrusted here.

- Turn them into DOM, layout or executable output through an allow-list (tags, attributes, URL schemes), never a deny-list sanitizer.
- Judge safety on the final output the reader gets (DOM, rebuilt HTML), not on the input string.
- A sanitizer, parser, privacy or sharing gate only gets stricter. If one must be relaxed, keep it to the narrowest case, add a test showing the bypass is still blocked, and list it for the owner.
- Before merging, get a review from someone who did not write the change (`/code-review` or a fresh subagent).
