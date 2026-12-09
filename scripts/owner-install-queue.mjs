// Owner-vault install without waiting in the foreground. `test-harness.mjs --update-current --queue` installs at once when the
// owner's Obsidian has no AI work running; when it has, the same install is handed to a detached process that waits for idle
// (up to QUEUED_WAIT_MS) and the caller goes on. The queued install is pinned: it installs only the commit it was queued for, from a
// clean worktree, and only while it is still the newest queued install, so a later candidate or a later edit is never installed by it.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { lockDir } from "./heavy-lock.mjs";

export const QUEUED_WAIT_MS = 12 * 60 * 60 * 1000;
const TICKET = "owner-install-queue.json";

export const ticketPath = (env = process.env) => join(lockDir(env), TICKET);

/** Records this install as the newest queued one; any older queued install then gives up. Returns the ticket. */
export function writeTicket({ commit, worktree, env = process.env, now = () => new Date() }) {
  const dir = lockDir(env);
  mkdirSync(dir, { recursive: true });
  const ticket = { token: randomBytes(8).toString("hex"), commit, worktree, queuedAt: now().toISOString() };
  const staging = join(dir, `${TICKET}.${ticket.token}`);
  writeFileSync(staging, JSON.stringify(ticket));
  renameSync(staging, join(dir, TICKET));
  return ticket;
}

export function readTicket(env = process.env) {
  try { return JSON.parse(readFileSync(ticketPath(env), "utf8")); } catch { return null; }
}

/**
 * Why a queued install must not go ahead (null when it may): a newer install was queued, the worktree moved to another commit,
 * or it has uncommitted changes. `git` answers `rev-parse HEAD` and `status --porcelain` for the worktree.
 */
export function queuedInstallBlocked({ token, commit, ticket = readTicket(), git }) {
  if (!ticket || ticket.token !== token) return "a newer install was queued after this one";
  if (git("rev-parse", "HEAD").trim() !== commit) return `the worktree is no longer at ${commit.slice(0, 9)}`;
  if (git("status", "--porcelain").trim()) return "the worktree has uncommitted changes";
  return null;
}

/** Starts the detached install that waits for the owner to be idle; returns where it logs. */
export function queueOwnerInstall({ root, env = process.env, spawnDetached = spawn }) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const commit = git("rev-parse", "HEAD").trim();
  if (git("status", "--porcelain").trim()) throw new Error("Refusing to queue an owner install from a worktree with uncommitted changes: commit first.");
  const ticket = writeTicket({ commit, worktree: root, env });
  const log = join(lockDir(env), `owner-install-${commit.slice(0, 9)}-${ticket.token}.log`);
  if (!existsSync(lockDir(env))) mkdirSync(lockDir(env), { recursive: true });
  const fd = openSync(log, "a");
  const child = spawnDetached(process.execPath, [join(root, "scripts/test-harness.mjs"), "--update-current", "--wait-idle", `--queued=${ticket.token}:${commit}`], {
    cwd: root,
    detached: true,
    stdio: ["ignore", fd, fd],
    env: { ...env, VAM_WAIT_IDLE_TIMEOUT_MS: String(QUEUED_WAIT_MS) }
  });
  child.unref();
  return { queued: true, commit, token: ticket.token, log, pid: child.pid };
}
