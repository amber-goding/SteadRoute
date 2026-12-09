// Exclusive ownership of a local rehearsal folder (deployment plan H7). The persistent PGlite database must never be
// opened by two processes, so exactly one launcher may own a folder at a time, even when several start at once.
//
// - The lock is the directory rehearsal.lock, created with mkdir, which the file system grants to exactly one caller.
//   The owner then publishes owner.json ({ pid, token, startedAt }) by renaming a complete file into place, so a reader
//   never sees half of it.
// - Another launcher that finds the lock reads owner.json, waiting briefly if it is not there yet (its owner may be
//   between the two steps). A live owner process (or its own process) means refusal. A lock whose owner cannot be
//   read (no owner.json, an unreadable one, or a file in the lock's place) is UNCERTAIN and is never removed
//   automatically: the launcher refuses and says how to remove it by hand once no rehearsal is running.
// - A lock whose owner process has exited is STALE. It is replaced only inside a second exclusive step: the launcher
//   creates rehearsal.lock-takeover with mkdir, re-reads owner.json, and removes the lock only if it still holds the
//   same token (a new owner always has a new random token, so a live lock is never removed), then removes the takeover
//   directory and competes for the lock again with mkdir like everyone else. A takeover directory that does not go
//   away is also uncertain and refused.
// - Releasing removes the lock only while owner.json still holds the releasing launcher's own token.
//
// A process ID that the operating system has reused looks alive, so such a lock is refused rather than replaced; the
// message explains how to remove it by hand. Nothing here removes anything that is not a rehearsal lock.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RehearsalRefused, managedPathProblem, rehearsalPaths } from "./rehearsal-paths.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

// The lock's owner, or null when it cannot be read (absent, unreadable, malformed or not a directory).
export function readLockOwner(paths) {
  try {
    const owner = JSON.parse(readFileSync(paths.lockOwner, "utf8"));
    return Number.isInteger(owner?.pid) && typeof owner?.token === "string" && owner.token.length >= 16 ? owner : null;
  } catch {
    return null;
  }
}

// Acquires the folder's lock or throws RehearsalRefused. Returns `release()`. `waitMs` bounds how long an owner that
// is still publishing owner.json, or a takeover in progress, is waited for. Options exist for the tests.
export async function acquireLock(paths, { pid = process.pid, alive = processAlive, waitMs = 3000, pollMs = 50, now = () => new Date() } = {}) {
  const token = randomBytes(16).toString("hex");
  const lockDir = paths.lock;
  const manual = `If no rehearsal is running in any window, delete ${lockDir} (and ${paths.lockTakeover} if it exists) yourself, then start again.`;

  async function waitForOwner() {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const owner = readLockOwner(paths);
      if (owner) return owner;
      if (Date.now() >= deadline) return null;
      await sleep(pollMs);
    }
  }

  // Replaces a stale lock inside the exclusive takeover step. Returns when the lock is gone or changed; the caller
  // then competes for it again.
  async function takeOver(stale) {
    const deadline = Date.now() + waitMs;
    for (;;) {
      try {
        mkdirSync(paths.lockTakeover);
        break;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        if (Date.now() >= deadline) throw new RehearsalRefused(`Another launcher's replacement of a stale lock in ${paths.dataDir} did not finish. ${manual}`);
        await sleep(pollMs);
        // Another launcher is replacing it; when it is done, compete again.
        if (!existsSync(paths.lockTakeover)) return;
      }
    }
    try {
      const current = readLockOwner(paths);
      if (current?.token === stale.token && !alive(current.pid)) rmSync(lockDir, { recursive: true, force: true });
    } finally {
      rmSync(paths.lockTakeover, { recursive: true, force: true });
    }
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const problem = managedPathProblem(paths.dataDir);
    if (problem) throw new RehearsalRefused(problem);
    try {
      mkdirSync(lockDir);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const owner = await waitForOwner();
      if (!owner) throw new RehearsalRefused(`${paths.dataDir} has a rehearsal lock whose owner cannot be read, so another launcher may be starting or one stopped abnormally. Nothing was changed. ${manual}`);
      if (owner.pid === pid || alive(owner.pid)) {
        throw new RehearsalRefused(`Another rehearsal process (PID ${owner.pid}) is using ${paths.dataDir}. Stop it first (Ctrl+C in its window), or choose another folder with --data. If that process is not a rehearsal, its process ID was reused: ${manual}`);
      }
      await takeOver(owner);
      continue;
    }
    // This launcher created the lock: publish its owner record whole, then confirm it.
    const temporary = path.join(lockDir, `owner.${token}.tmp`);
    writeFileSync(temporary, JSON.stringify({ pid, token, startedAt: now().toISOString() }), { flag: "wx" });
    renameSync(temporary, paths.lockOwner);
    if (readLockOwner(paths)?.token !== token) throw new RehearsalRefused(`The rehearsal lock in ${paths.dataDir} changed while it was being taken. ${manual}`);
    return function release() {
      if (readLockOwner(paths)?.token === token) rmSync(lockDir, { recursive: true, force: true });
    };
  }
  throw new RehearsalRefused(`Could not lock ${paths.dataDir} after several attempts. ${manual}`);
}

export { rehearsalPaths };
