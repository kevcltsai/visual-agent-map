// Which suites of tests/suites each part of tests/run.cjs runs. Used by tests/run.cjs itself and by the split of the CI run (test-integration.mjs).
// Plain CommonJS without packages: the CI gate loads it without `npm ci`.
const seconds = require('../scripts/test-seconds.json');
const DEFAULT_SECONDS = 1; // a suite that is not in the list yet

function shards(suites, layer, count) {
  const known = seconds[layer] ?? seconds.integration, weight = suite => known[suite] ?? DEFAULT_SECONDS;
  const loads = Array.from({ length: count }, () => ({ seconds: 0, suites: [] }));
  for (const suite of suites.slice().sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const lightest = loads.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    lightest.seconds += weight(suite); lightest.suites.push(suite);
  }
  return loads;
}
module.exports = { shards, shardOf: (suites, layer, index, count) => shards(suites, layer, count)[index - 1].suites };
