---
paths:
  - "core/steps/**/parse*.ts"
  - "core/repository-frontmatter.ts"
  - "experiences/visual-map/outline-import*.ts"
  - "experiences/visual-map/external-sources.ts"
---

# Parsing model output and external formats

- Before writing or changing a parser, sample the real data with a read-only script that counts the shapes it meets, and base the rules and fixtures on those samples rather than on the spec's description. Report the counts.
- Fixtures use real prefixes and shapes. After the change, the script's numbers should match the parser's (for example, how many records it accepts and rejects).
