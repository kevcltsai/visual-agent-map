import { relative, resolve } from "node:path";
export default async function* report(source) {
  for await (const { type, data } of source) {
    if (type !== "test:complete" || data.nesting !== 0 || !data.file || !Number.isFinite(data.details?.duration_ms)) continue;
    if (resolve(data.name) !== resolve(data.file)) continue;
    yield JSON.stringify({ file: relative(process.cwd(), data.file), durationMs: data.details.duration_ms, passed: data.details.passed }) + "\n";
  }
}
