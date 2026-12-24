// Opens a session vault in an Obsidian for Linux on a screen nobody sees (the harness itself opens Obsidian only on a Mac).
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { connectCdp, trustExpression, waitForInstance } from "../obsidian-cdp.mjs";
import { stampVault } from "../test-cleanup.mjs";
import { assertSessionOwner, prepareObsidianProfile, prepareTestVault } from "../test-harness.mjs";

const pidFile = vault => join(vault, ".vam-app", "wander.pid");

export async function openOnLinux(vault, program) {
  if (!program || !existsSync(program)) throw new Error("Set VAM_OBSIDIAN to an unpacked Obsidian for Linux (the .deb from obsidian.md/download, `dpkg-deb -x`), for example .../opt/Obsidian/obsidian.");
  prepareTestVault({ vault });
  stampVault(vault); // No real AI here: the stand-in below answers.
  const guard = join(vault, ".obsidian", "vam-provider-guard"), claude = join(guard, "claude");
  copyFileSync(fileURLToPath(new URL("stand-in.mjs", import.meta.url)), join(guard, "stand-in.mjs"));
  writeFileSync(claude, `#!/bin/sh\nexec '${process.execPath}' '${join(guard, "stand-in.mjs")}' "$@"\n`);
  chmodSync(claude, 0o755);
  const profile = prepareObsidianProfile(vault, null), home = join(profile, "home");
  mkdirSync(home, { recursive: true });
  const log = openSync(join(profile, "stderr.log"), "a");
  const child = spawn("xvfb-run", ["-a", "-s", "-screen 0 2600x1200x24", program, "--no-sandbox", `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--password-store=basic", "--disable-gpu", "--no-proxy-server"], { detached: true, stdio: ["ignore", log, log], env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config") } });
  child.unref();
  writeFileSync(pidFile(vault), String(child.pid));
  await waitForInstance(vault, 60_000);
  const cdp = await connectCdp(vault);
  await cdp.evaluate(trustExpression);
  cdp.close();
  await delay(2000);
}

/** Closes the Obsidian opened above and removes its vault. */
export async function closeOnLinux(vault) {
  if (!existsSync(vault)) return;
  assertSessionOwner(vault);
  if (existsSync(pidFile(vault))) {
    // The whole group: xvfb-run, its screen and Obsidian.
    try { process.kill(-Number(readFileSync(pidFile(vault), "utf8"))); } catch { /* Already closed. */ }
    await delay(1500);
  }
  rmSync(vault, { recursive: true, force: true });
}
