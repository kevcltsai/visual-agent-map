---
paths:
  - "main.js"
  - "experiences/sharing/viewer-bundle.generated.ts"
---

# Generated artifacts

These are build outputs, not committed (both are in `.gitignore`) and not the source of truth. Do not read or edit them during ordinary feature work.

- `main.js` is produced by the production esbuild configuration from the TypeScript source tree.
- `experiences/sharing/viewer-bundle.generated.ts` is produced by `scripts/build-viewer.mjs` from `experiences/sharing/viewer/*`, `experiences/sharing/ebook/*`, and `styles.css`.
- `npm run build` makes both (with the typecheck); `test:unit`, `test:integration` and `tests/support.cjs` make them without the typecheck (`scripts/build-bundle.mjs`). Never commit them.
- The release copy of `main.js` is built from the tag by `.github/workflows/release.yml` and attested there.
- Inspect a generated file only when debugging a bundling/output discrepancy. Do not hand-edit it.
