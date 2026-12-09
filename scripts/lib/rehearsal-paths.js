// The local rehearsal folder's layout and where its files may physically live (deployment plan H7). Shared by the
// launcher (scripts/lib/rehearsal.js), its lock (scripts/lib/rehearsal-lock.js) and the smoke check, which must not
// load the database engine just to find the running entries.
//
// The rehearsal writes generated credentials, a database and logs. Every destination is checked by its PHYSICAL
// location, with symbolic links and Windows junctions followed by the same resolver that guards the private storage
// directory (src/config.js physicalPath and privateStorageProblem), before anything is written there:
// - The folder itself must be outside the public assets and views directories in both its typed and its physical
//   location, must not be the repository or one of its parents, and, if it is inside the repository at all, must be
//   inside the repository's own .rehearsal directory, which Git ignores. A folder may itself be a link (for example to
//   another drive) only when its target satisfies the same rules.
// - Inside the folder, every entry the rehearsal manages must resolve to exactly its own place in the folder: no
//   link or junction, no hard-linked file, and the expected kind (file or directory). The managed directories are
//   scanned the same way, so a reused folder cannot redirect a database, credential or log write elsewhere.
// An unverifiable location is a refusal, never a pass.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import path from "node:path";
import { PROJECT_ROOT, UnverifiablePathError, physicalPath, privateStorageProblem } from "../../src/config.js";

export const DEFAULT_DATA_DIR = path.join(PROJECT_ROOT, ".rehearsal", "main");
export const LOCK_DIR_NAME = "rehearsal.lock";
export const TAKEOVER_DIR_NAME = "rehearsal.lock-takeover";

export class RehearsalRefused extends Error {
  constructor(message) {
    super(message);
    this.name = "RehearsalRefused";
  }
}

export function rehearsalPaths(dataDir) {
  const privateDir = path.join(dataDir, "private");
  const logs = path.join(dataDir, "logs");
  const lock = path.join(dataDir, LOCK_DIR_NAME);
  return {
    dataDir, privateDir, logs, lock,
    marker: path.join(dataDir, "rehearsal.json"),
    database: path.join(dataDir, "database"),
    secrets: path.join(privateDir, "secrets.json"),
    credentials: path.join(privateDir, "credentials.txt"),
    log: path.join(logs, "rehearsal.log"),
    storage: path.join(dataDir, "private-storage"),
    runtime: path.join(dataDir, "runtime.json"),
    lockOwner: path.join(lock, "owner.json"),
    lockTakeover: path.join(dataDir, TAKEOVER_DIR_NAME),
  };
}

// The entries the rehearsal writes, relative to the folder, with their kind. Directories marked `scan` are walked.
// `volatile` entries (the lock and the takeover step) are created and removed by competing launchers.
const MANAGED = Object.freeze([
  ["rehearsal.json", "file"], ["runtime.json", "file"],
  [LOCK_DIR_NAME, "dir", true, true], [TAKEOVER_DIR_NAME, "dir", true, true],
  ["private", "dir", true], [path.join("private", "secrets.json"), "file"], [path.join("private", "credentials.txt"), "file"],
  ["logs", "dir", true], [path.join("logs", "rehearsal.log"), "file"],
  ["database", "dir", true], ["private-storage", "dir", true],
]);
const SCAN_LIMIT = 50000;
const PRE_LOCK_ATTEMPTS = 5;
const PRE_LOCK_PAUSE_MS = 40;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const samePath = (a, b) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);
const inside = (child, parent) => {
  const relative = path.relative(parent, child);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
};
const vanished = (target) => {
  try {
    lstatSync(target);
    return false;
  } catch (error) {
    return error?.code === "ENOENT";
  }
};
function resolved(target) {
  try {
    return { physical: physicalPath(target) };
  } catch (error) {
    if (error instanceof UnverifiablePathError) return { problem: error.reason };
    throw error;
  }
}

// A problem with the rehearsal folder's own location (typed and physical), or null. Writes nothing.
export function rehearsalFolderProblem(dataDir) {
  const lexical = path.resolve(dataDir);
  const folder = resolved(dataDir);
  const root = resolved(PROJECT_ROOT);
  if (folder.problem || root.problem) return `The rehearsal folder's physical location could not be verified (${folder.problem ?? root.problem}).`;
  const roots = [PROJECT_ROOT, root.physical];
  const candidates = [lexical, folder.physical];
  if (candidates.some((candidate) => roots.some((repository) => inside(repository, candidate)))) {
    return "The rehearsal folder must not be the repository or one of its parent folders (links and junctions are followed).";
  }
  const served = privateStorageProblem(dataDir, "The rehearsal folder");
  if (served) return served;
  if (candidates.some((candidate) => roots.some((repository) => inside(candidate, repository) && !inside(candidate, path.join(repository, ".rehearsal"))))) {
    return "Inside the repository, a rehearsal folder must be inside its .rehearsal folder, which Git ignores (links and junctions are followed). Use --data .rehearsal\\<name> or a folder outside the repository.";
  }
  return null;
}

// A problem with any managed entry inside an existing rehearsal folder, or null. Writes nothing.
//
// Under the caller's own lock (`underLock`), nothing else writes in the folder, so every managed entry is checked and
// every managed directory, the lock's included, is walked. Before the lock is held, competing launchers may be creating
// or removing the lock and takeover directories, and a running owner may be writing its database: the lock entries are
// then only required not to be links and to be directories, managed directories are walked only while no lock exists,
// and a problem is re-checked a few times in case it was a change in progress. A persistent problem is reported either way.
export function managedPathProblem(dataDir, { underLock = false } = {}) {
  if (underLock) return scanManaged(dataDir, { deep: true, volatileFull: true });
  let problem = null;
  for (let attempt = 0; attempt < PRE_LOCK_ATTEMPTS; attempt += 1) {
    const deep = !existsSync(path.join(dataDir, LOCK_DIR_NAME)) && !existsSync(path.join(dataDir, TAKEOVER_DIR_NAME));
    problem = scanManaged(dataDir, { deep, volatileFull: false });
    if (!problem) return null;
    pause(PRE_LOCK_PAUSE_MS);
  }
  return problem;
}

function scanManaged(dataDir, { deep, volatileFull }) {
  const folder = resolved(dataDir);
  if (folder.problem) return `The rehearsal folder's physical location could not be verified (${folder.problem}).`;
  let scanned = 0;
  const check = (relative, kind) => {
    const full = path.join(dataDir, relative);
    let stats;
    try {
      stats = lstatSync(full);
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      return `${relative} in the rehearsal folder could not be checked (${error?.code ?? "lstat failed"}).`;
    }
    if (stats.isSymbolicLink()) return `${relative} in the rehearsal folder is a link or junction. The rehearsal writes only to its own folder.`;
    const own = resolved(full);
    // A lock or takeover entry that a competing launcher removed while it was being checked is simply absent.
    if (own.problem && vanished(full)) return null;
    if (own.problem || !samePath(own.physical, path.join(folder.physical, relative))) {
      return `${relative} in the rehearsal folder resolves to another location (links and junctions are followed). The rehearsal writes only to its own folder.`;
    }
    if (kind === "dir" && !stats.isDirectory()) return `${relative} in the rehearsal folder must be a directory.`;
    if (kind === "file" && !stats.isFile()) return `${relative} in the rehearsal folder must be a regular file.`;
    if (stats.isFile() && stats.nlink > 1) return `${relative} in the rehearsal folder is hard-linked to another file. The rehearsal writes only to its own files.`;
    return null;
  };
  const walk = (relative) => {
    let entries;
    try {
      entries = readdirSync(path.join(dataDir, relative), { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      return `${relative} in the rehearsal folder could not be read (${error?.code ?? "readdir failed"}).`;
    }
    for (const entry of entries) {
      scanned += 1;
      if (scanned > SCAN_LIMIT) return `The rehearsal folder holds more than ${SCAN_LIMIT} entries, so it was not checked. Use a new folder.`;
      const child = path.join(relative, entry.name);
      const problem = check(child, entry.isDirectory() ? "dir" : "any") ?? (entry.isDirectory() ? walk(child) : null);
      if (problem) return problem;
    }
    return null;
  };
  // Before the lock: a lock entry must not be a link and must be a directory; anything else about it is the lock's
  // business (scripts/lib/rehearsal-lock.js), and an entry that is changing is not an error.
  const volatileCheck = (relative) => {
    let stats;
    try {
      stats = lstatSync(path.join(dataDir, relative));
    } catch {
      return null;
    }
    if (stats.isSymbolicLink()) return `${relative} in the rehearsal folder is a link or junction. The rehearsal writes only to its own folder.`;
    if (!stats.isDirectory()) return `${relative} in the rehearsal folder must be a directory.`;
    return null;
  };
  for (const [relative, kind, scan, volatile] of MANAGED) {
    if (volatile && !volatileFull) {
      const problem = volatileCheck(relative);
      if (problem) return problem;
      continue;
    }
    const problem = check(relative, kind);
    if (problem) return problem;
    if (scan && deep) {
      let isDir = false;
      try {
        isDir = lstatSync(path.join(dataDir, relative)).isDirectory();
      } catch { /* absent: nothing to scan */ }
      const nested = isDir ? walk(relative) : null;
      if (nested) return nested;
    }
  }
  return null;
}

// Refuses unless `file` is one of the folder's own managed files at its own physical place (checked just before each
// write, in case anything changed since the folder was checked).
export function assertOwnFile(dataDir, file) {
  const relative = path.relative(dataDir, file);
  const folder = resolved(dataDir);
  const own = resolved(file);
  if (folder.problem || own.problem || relative.startsWith("..") || !samePath(own.physical, path.join(folder.physical, relative))) {
    throw new RehearsalRefused(`${relative} in the rehearsal folder resolves to another location, so nothing was written there.`);
  }
  try {
    const stats = lstatSync(file);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.nlink > 1) throw new RehearsalRefused(`${relative} in the rehearsal folder is not one of its own regular files, so nothing was written there.`);
  } catch (error) {
    if (error instanceof RehearsalRefused) throw error;
    if (error?.code !== "ENOENT") throw new RehearsalRefused(`${relative} in the rehearsal folder could not be checked (${error?.code ?? "lstat failed"}).`);
  }
}
