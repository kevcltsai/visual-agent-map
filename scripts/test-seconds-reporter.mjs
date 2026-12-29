// Reporter for `node --test`: one line per test file with the seconds it took, for the split of the CI run (scripts/test-seconds.json).
export default async function* (events) {
  for await (const { type, data } of events) if (type === "test:summary" && data.file) yield `${JSON.stringify([data.file, Math.round(data.duration_ms / 100) / 10])}\n`;
}
