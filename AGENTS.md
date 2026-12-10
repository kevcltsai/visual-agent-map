# VAM coding agent entry point

Read `CLAUDE.md` for the shared project map, navigation, editing and verification rules. It is the canonical guide for all coding agents, not just Claude.

Start with the user-visible behavior, then search the exact symbol in the likely owning directories. List matching filenames before reading content; use targeted line ranges and the nearest relevant tests. Do not read the entire repository, generated bundles, unrelated translations, snapshots or fixtures. `.rgignore` limits default ripgrep discovery; explicitly inspect test data only when the owning test requires it. Keep complete CI and existing architecture/compatibility gates intact.
