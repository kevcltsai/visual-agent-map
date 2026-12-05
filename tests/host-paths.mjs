// scripts/check-host-paths.mjs (KNOWN_FAILURES KF-004).
import assert from "node:assert/strict";
import { test } from "node:test";
import { findHostPaths } from "../scripts/check-host-paths.mjs";

test("a file holding the machine's home directory is flagged with its line; fake paths and short homes are not", () => {
  const files = { "tests/a.cjs": "const p = '/Users/dev1/Projects/vam/fixture.json';\n", "tests/b.cjs": "x\nconst p = '/Users/me/Vault';\n" };
  const read = (f) => files[f];
  assert.deepEqual(findHostPaths(Object.keys(files), read, "/Users/dev1").map((l) => l.split(":").slice(0, 2).join(":")), ["tests/a.cjs:1"]);
  assert.deepEqual(findHostPaths(Object.keys(files), read, "/Users/other"), []);
  assert.deepEqual(findHostPaths(Object.keys(files), read, "/root"), []);
});
