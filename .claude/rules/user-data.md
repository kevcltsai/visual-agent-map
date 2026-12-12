---
paths:
  - "repository.ts"
  - "settings-from-saved.ts"
  - "core/repository-*.ts"
  - "ai/note-style-*.ts"
  - "experiences/markdown-context/**"
  - "experiences/visual-map/{chat-action-writer,chat-image-writes,living-node-markdown,map-transaction,math-repair,book-open-issues-file}.ts"
---

# Writing the user's notes and stored data

- Before rewriting a user's note, list what must stay byte-for-byte unchanged (code spans and blocks, footnotes, links, the user's own wording) and make that list a test. Add a no-op test (content VAM does not own comes back unchanged) and an idempotence test (running twice changes nothing more).
- Removing or replacing user content keeps a recoverable copy.
- Changing a stored format, path or setting: back up first, keep old data readable (test with an old-format fixture), and make the migration safe to run twice.
- Before merging, get a review from someone who did not write the change (`/code-review` or a fresh subagent).
