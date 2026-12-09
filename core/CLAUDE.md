# Core module guidance

`core/` owns reusable domain behavior: business rules, persistence/repository operations, orchestration, and services used by the UI and AI workflows.

## Before changing core logic
- Search for the target symbol and its callers; inspect the public interface and the nearest implementation together.
- Check whether the behavior already belongs to a focused submodule (for example `core/book-pipeline/`, `core/argument-map/`, `core/blocks/`, or `core/steps/`) before adding another root-level module.
- Keep UI rendering and Obsidian view lifecycle out of core. Pass host capabilities through the existing ports/adapters pattern where the surrounding code uses it.
- Preserve cancellation, admission/locking, recovery, and persistence invariants when changing workflows. Trace the complete affected path rather than reading unrelated services.
- `core/steps/**/*.md` files may be runtime prompt/spec inputs. Read only the prompt for the step being changed; do not bulk-load the prompt directory.
- Prefer focused tests mapped to the changed module. Use `npm run test:affected` when working on a branch; changes to scripts, fixtures, package/tooling, or test infrastructure may correctly trigger the full suite.
