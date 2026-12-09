---
paths:
  - "tests/snapshots/**"
  - "tests/fixtures/**"
---

# Test data: snapshots and fixtures

These directories are data/baselines, not general documentation. Do not enumerate or read them wholesale.

- Start from the failing test and identify the exact fixture or snapshot path it uses.
- Read only that specific file or the smallest relevant section.
- Treat existing data as intentional regression coverage. Do not rewrite, normalize, or regenerate it unless the behavior/fixture contract is intentionally changing.
- Changes under `tests/fixtures/` are treated by the affected-test selector as potentially affecting the full suite; run the prescribed test flow rather than assuming one test is enough.
