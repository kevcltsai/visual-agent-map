---
paths:
  - "main.js"
  - "experiences/sharing/viewer-bundle.generated.ts"
---

# Generated artifacts

These files are committed build outputs, not the source of truth. Do not read or edit them during ordinary feature work.

- `main.js` is produced by the production esbuild configuration from the TypeScript source tree.
- `experiences/sharing/viewer-bundle.generated.ts` is produced by `scripts/build-viewer.mjs` from `experiences/sharing/viewer/*`, `experiences/sharing/ebook/*`, and `styles.css`.
- Change the source files, then run `npm run build` when bundle regeneration is required.
- Inspect a generated file only when debugging a bundling/output discrepancy or verifying generated output. Do not hand-edit it.
