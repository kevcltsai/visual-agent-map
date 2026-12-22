import { join, win32 } from "node:path";
import type { ProcessEnvironment } from "./ai-runtime-service";

const newestFirst = (names: string[]): string[] =>
  [...names].sort((a, b) => b.localeCompare(a, "en", { numeric: true }));

/**
 * Where the desktop apps keep the command-line tool they bring along, for someone who installed only the app. The makers do not
 * document these places and have moved them before, so they are looked at last and more than one layout is tried.
 * macOS was checked on a real machine (2026-12); Windows comes from users' reports.
 */
export function desktopAppCandidates(
  tool: string,
  environment: ProcessEnvironment,
  windows: boolean,
  list: (directory: string) => string[]
): string[] {
  const path = (...parts: string[]): string => (windows ? win32.join(...parts) : join(...parts));
  const home = environment.HOME;
  const local = environment.LOCALAPPDATA;
  if (tool === "codex") {
    if (windows) {
      if (!local) return [];
      const bin = path(local, "OpenAI\\Codex\\bin");
      return [path(bin, "codex.exe"), ...list(bin).map(build => path(bin, build, "codex.exe"))];
    }
    return ["/Applications", ...(home ? [path(home, "Applications")] : [])].flatMap(apps => [
      path(apps, "ChatGPT.app/Contents/Resources/codex-cli/bin/codex"),
      path(apps, "ChatGPT.app/Contents/Resources/codex"),
      path(apps, "Codex.app/Contents/Resources/codex")
    ]);
  }
  if (tool !== "claude") return [];
  const roots: string[] = [];
  if (windows) {
    if (local)
      for (const parent of ["Claude-Data", "Packages"])
        for (const name of list(path(local, parent)).filter(entry => /^claude_/i.test(entry)))
          roots.push(path(local, parent, name, parent === "Packages" ? "LocalCache\\Roaming\\Claude" : ""));
    if (environment.APPDATA) roots.push(path(environment.APPDATA, "Claude"));
  } else if (home) roots.push(path(home, "Library/Application Support/Claude"));
  const program = windows ? "claude.exe" : "claude.app/Contents/MacOS/claude";
  // <version>/<program>, or one folder deeper: <version>/<build>/<program>.
  return roots.flatMap(root => {
    const versions = path(root, "claude-code");
    return newestFirst(list(versions)).flatMap(version => [
      path(versions, version, program),
      ...list(path(versions, version)).map(build => path(versions, version, build, program))
    ]);
  });
}
