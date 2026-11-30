// Fault injection for tests (KF19): make the Nth matching call of a method fail, then restore it.
// Generalizes the failOnce spy of tests/steps-map-transaction-import.cjs. Works on any object whose method is called through the
// object: Obsidian vault.create/modify/process/createFolder, a repository method, or a StoreAdapter (write/rename/remove).

/**
 * Replaces target[name] so the `at`-th call whose arguments satisfy `when` throws `error` (other calls pass through).
 * The fault is a rejected promise (every faulted API is async). Returns { restore, matched, fired }: `matched` counts the calls `when` accepted, `fired` is true once the fault threw.
 */
function failNth(target, name, { at = 1, error = new Error('injected fault'), when = () => true } = {}) {
  const original = target[name];
  const own = Object.prototype.hasOwnProperty.call(target, name);
  const handle = { matched: 0, fired: false, restore() { if (own) target[name] = original; else delete target[name]; } };
  target[name] = function faulted(...args) {
    if (when(...args)) {
      handle.matched++;
      if (handle.matched === at) { handle.fired = true; return Promise.reject(error); }
    }
    return original.apply(this, args);
  };
  return handle;
}

/** A path predicate for `when`: the first argument (a path string, or an object with .path) contains `part` or matches a RegExp. */
function pathMatches(part) {
  return first => {
    const p = typeof first === 'string' ? first : first && first.path;
    return typeof p === 'string' && (part instanceof RegExp ? part.test(p) : p.includes(part));
  };
}

/** A StoreAdapter copy whose `method` (default write) fails at the Nth call whose path matches; the original is untouched. */
function faultingStoreAdapter(adapter, { method = 'write', at = 1, error, pathPart } = {}) {
  const copy = { ...adapter };
  const handle = failNth(copy, method, { at, error, when: pathPart === undefined ? () => true : pathMatches(pathPart) });
  return Object.assign(handle, { adapter: copy });
}

module.exports = { failNth, pathMatches, faultingStoreAdapter };
