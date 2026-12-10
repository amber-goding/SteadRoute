import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import * as fixtures from "../prisma/seed-data.js";
import { PROJECT_ROOT, PUBLIC_DIR } from "../src/config.js";
import { checkedInMigrationNames } from "../src/hosted/checks.js";
import { runSmoke } from "../scripts/lib/hosted-smoke.js";
import { migrationSql } from "../scripts/lib/migrations.js";
import { PREPARATION_EVIDENCE, REHEARSAL_PEOPLE, authenticatorCode } from "../scripts/lib/rehearsal-prepare.js";
import {
  DEFAULT_DATA_DIR, DEFAULT_PORTS, MARKER_KIND, RehearsalRefused, acquireLock, classifyDataDir, entryConfig, migrateRehearsalDatabase,
  newState, parseRehearsalArguments, rehearsalPaths, startRehearsal,
} from "../scripts/lib/rehearsal.js";
import { readLockOwner } from "../scripts/lib/rehearsal-lock.js";

// Deployment plan H7: the local three-workspace rehearsal launcher (scripts/rehearsal.js, scripts/lib/rehearsal.js). The
// in-process cases run the real launcher on a disposable rehearsal folder under the system temporary directory: real
// checked-in migrations on a persistent PGlite database, the real H4 initialization, both hosted entries on 127.0.0.1
// and the first-time preparation through the ordinary pages over HTTP. The browser walkthrough through the documented
// npm command is in test/browser/local-rehearsal.test.js. Nothing here touches .rehearsal/, .env or another folder.
const { ids } = fixtures;
const SAGUARO = ids.facilities.saguaro;
const temporary = (t, name) => {
  const dir = mkdtempSync(path.join(tmpdir(), `steadroute-${name}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};
const refusal = (pattern) => (error) => error instanceof RehearsalRefused && pattern.test(error.message);
// A process ID that no longer exists: a child that has already exited.
const exitedPid = () => spawnSync(process.execPath, ["-e", "0"]).pid;

describe("local rehearsal: arguments and folder safety", () => {
  it("parses the documented options, refuses unknown arguments without repeating them, and refuses unsafe combinations", () => {
    assert.deepEqual(parseRehearsalArguments([]), { dataDir: DEFAULT_DATA_DIR, webPort: DEFAULT_PORTS.web, docPort: DEFAULT_PORTS.doc, code: null, help: false });
    assert.equal(DEFAULT_DATA_DIR, path.join(PROJECT_ROOT, ".rehearsal", "main"));
    const parsed = parseRehearsalArguments(["--data", "some/folder", "--web-port", "0", "--doc-port", "0", "--code", "editor"]);
    assert.deepEqual([parsed.dataDir, parsed.webPort, parsed.docPort, parsed.code], [path.resolve("some/folder"), 0, 0, "editor"]);
    assert.throws(() => parseRehearsalArguments(["fictional-passphrase-typed-by-mistake"]), (error) => refusal(/argument 1 is not recognized/)(error) && !error.message.includes("fictional-passphrase"));
    assert.throws(() => parseRehearsalArguments(["--web-port", "3100", "--doc-port", "3100"]), refusal(/must differ/));
    assert.throws(() => parseRehearsalArguments(["--web-port", "70000"]), refusal(/port number/));
    assert.throws(() => parseRehearsalArguments(["--data"]), refusal(/needs a value/));
    assert.throws(() => parseRehearsalArguments(["--code", "coiii"]), refusal(/editor, reviewer, administrator or manager/), "DOC staff have no authenticator");
  });

  it("writes only into a new, empty or marked rehearsal folder, never into served directories, the repository outside .rehearsal or an unrelated folder", (t) => {
    const base = temporary(t, "rehearsal-folders");
    assert.equal(classifyDataDir(path.join(base, "not-created-yet")), "new");
    const empty = path.join(base, "empty");
    mkdirSync(empty);
    assert.equal(classifyDataDir(empty), "new");
    const unrelated = path.join(base, "unrelated");
    mkdirSync(unrelated);
    writeFileSync(path.join(unrelated, "notes.txt"), "someone else's file");
    assert.throws(() => classifyDataDir(unrelated), refusal(/not a SteadRoute rehearsal folder/));
    assert.deepEqual(readdirSync(unrelated), ["notes.txt"], "nothing was written into the unrelated folder");
    const foreign = path.join(base, "foreign");
    mkdirSync(foreign);
    writeFileSync(path.join(foreign, "rehearsal.json"), JSON.stringify({ kind: "something-else" }));
    assert.throws(() => classifyDataDir(foreign), refusal(/not a SteadRoute rehearsal folder/));
    assert.throws(() => classifyDataDir(path.join(PUBLIC_DIR, "rehearsal")), refusal(/outside the public assets/));
    assert.throws(() => classifyDataDir(PROJECT_ROOT), refusal(/must not be the repository/));
    assert.throws(() => classifyDataDir(path.dirname(PROJECT_ROOT)), refusal(/must not be the repository/));
    assert.throws(() => classifyDataDir(path.join(PROJECT_ROOT, "docs", "rehearsal-never-created")), refusal(/inside its \.rehearsal folder, which Git ignores/), "a tracked repository folder could commit credentials");
    assert.equal(classifyDataDir(path.join(PROJECT_ROOT, ".rehearsal", "never-created-by-tests")), "new", "classification writes nothing, even here");
    // A folder another launcher has locked and started filling is pending (the lock decides); under the caller's own lock
    // the same leftover content is refused, never reused.
    const pending = path.join(base, "pending");
    mkdirSync(path.join(pending, "rehearsal.lock"), { recursive: true });
    mkdirSync(path.join(pending, "private"));
    assert.equal(classifyDataDir(pending), "pending");
    assert.throws(() => classifyDataDir(pending, { underLock: true }), refusal(/not a SteadRoute rehearsal folder/));
  });
  it("builds each entry's hosted configuration only from the rehearsal's own values, whatever the process environment holds", (t) => {
    const dir = temporary(t, "rehearsal-config");
    const state = newState();
    const saved = { ...process.env };
    t.after(() => {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
    });
    // Labeled test values: a local development database and demo settings that must play no part.
    Object.assign(process.env, { DATABASE_URL: "postgresql://someone:else@db.example.invalid/dev", DEMO_SAGUARO_PASSWORD: "fictional local demo", NODE_ENV: "development" });
    const web = entryConfig("web", state, rehearsalPaths(dir), 0);
    const doc = entryConfig("doc", state, rehearsalPaths(dir), 0);
    for (const config of [web, doc]) {
      assert.deepEqual([config.nodeEnv, config.isHostedDemo, config.catalogSource, config.host], ["production", true, "database", "127.0.0.1"]);
      assert.match(config.databaseUrl, /^postgresql:\/\/local-rehearsal@localhost\//, "the never-connected loopback placeholder, not the environment's database");
    }
    assert.deepEqual([web.hostedSurface, web.surfaceSecret, doc.hostedSurface, doc.surfaceSecret], ["web", state.presenterKey, "doc", state.workstationSecret]);
    assert.equal(new Set([state.mfaKey, state.presenterKey, state.workstationSecret]).size, 3);
  });
});

// Everything under a folder, without following links: names, kinds, sizes and modification times; and file contents
// for small files. Used to show that a refusal wrote nothing.
function snapshot(dir) {
  const out = [];
  const walk = (relative) => {
    for (const name of readdirSync(path.join(dir, relative)).sort()) {
      const child = path.join(relative, name);
      const stats = lstatSync(path.join(dir, child));
      const kind = stats.isSymbolicLink() ? "link" : stats.isDirectory() ? "dir" : "file";
      out.push([child, kind, stats.size, stats.mtimeMs, kind === "file" && stats.size < 4096 ? readFileSync(path.join(dir, child), "utf8") : null]);
      if (kind === "dir") walk(child);
    }
  };
  walk("");
  return JSON.stringify(out);
}
const junction = (target, link) => symlinkSync(target, link, "junction");

describe("local rehearsal: physical destinations (links, junctions, hard links)", () => {
  it("follows links and junctions for the folder itself: refused into the repository outside .rehearsal or into public assets, allowed elsewhere", async (t) => {
    const base = temporary(t, "rehearsal-links");
    // Labeled test fixture: a target inside the repository's ignored test-results folder, created and removed here.
    const inRepository = path.join(PROJECT_ROOT, "test-results", `rehearsal-link-target-${process.pid}-${Date.now()}`);
    mkdirSync(inRepository, { recursive: true });
    t.after(() => rmSync(inRepository, { recursive: true, force: true }));
    junction(inRepository, path.join(base, "to-repository"));
    assert.throws(() => classifyDataDir(path.join(base, "to-repository")), refusal(/inside its \.rehearsal folder/));
    await assert.rejects(startRehearsal({ dataDir: path.join(base, "to-repository", "main"), webPort: 0, docPort: 0 }), refusal(/inside its \.rehearsal folder/));
    assert.deepEqual(readdirSync(inRepository), [], "nothing was written behind the link");
    const publicBefore = snapshot(PUBLIC_DIR);
    junction(PUBLIC_DIR, path.join(base, "to-public"));
    assert.throws(() => classifyDataDir(path.join(base, "to-public", "rehearsal")), refusal(/The rehearsal folder must be outside the public assets directory/));
    assert.equal(snapshot(PUBLIC_DIR), publicBefore);
    const elsewhere = path.join(base, "elsewhere");
    mkdirSync(elsewhere);
    junction(elsewhere, path.join(base, "to-elsewhere"));
    assert.equal(classifyDataDir(path.join(base, "to-elsewhere")), "new", "a folder may itself be a link to an allowed place");
  });

  it("refuses a reused rehearsal folder whose managed entries resolve elsewhere, before any secret, lock, log, runtime or database file is written", async (t) => {
    const base = temporary(t, "rehearsal-reused");
    let n = 0;
    // A marked rehearsal folder with its private settings, as a reused folder would have.
    const reused = () => {
      const dir = path.join(base, `reused-${n += 1}`);
      mkdirSync(path.join(dir, "private"), { recursive: true });
      writeFileSync(path.join(dir, "rehearsal.json"), JSON.stringify({ kind: MARKER_KIND, version: 1 }));
      writeFileSync(path.join(dir, "private", "secrets.json"), JSON.stringify({ ...newState(), prepared: true }));
      return dir;
    };
    const outsideDir = () => {
      const dir = path.join(base, `outside-${n += 1}`);
      mkdirSync(dir);
      writeFileSync(path.join(dir, "existing.txt"), "someone else's file");
      return dir;
    };
    const cases = [
      ["the private folder is a junction", (dir, outside) => { rmSync(path.join(dir, "private"), { recursive: true }); writeFileSync(path.join(outside, "secrets.json"), JSON.stringify({ ...newState(), prepared: true })); junction(outside, path.join(dir, "private")); }, /private in the rehearsal folder is a link or junction/],
      ["the logs folder is a junction", (dir, outside) => junction(outside, path.join(dir, "logs")), /logs in the rehearsal folder is a link or junction/],
      ["the private storage folder is a junction", (dir, outside) => junction(outside, path.join(dir, "private-storage")), /private-storage in the rehearsal folder is a link or junction/],
      ["a junction inside the database folder", (dir, outside) => { mkdirSync(path.join(dir, "database")); junction(outside, path.join(dir, "database", "base")); }, /database.base in the rehearsal folder is a link or junction/],
      ["the secrets file is hard-linked to another file", (dir, outside) => { rmSync(path.join(dir, "private", "secrets.json")); linkSync(path.join(outside, "existing.txt"), path.join(dir, "private", "secrets.json")); }, /secrets\.json in the rehearsal folder is hard-linked/],
      ["the credentials file is hard-linked to another file", (dir, outside) => linkSync(path.join(outside, "existing.txt"), path.join(dir, "private", "credentials.txt")), /credentials\.txt in the rehearsal folder is hard-linked/],
      ["a file stands where the lock folder belongs", (dir) => writeFileSync(path.join(dir, "rehearsal.lock"), "not a lock"), /rehearsal\.lock in the rehearsal folder must be a directory/],
    ];
    for (const [name, arrange, pattern] of cases) {
      const dir = reused();
      const outside = outsideDir();
      arrange(dir, outside);
      const before = [snapshot(dir), snapshot(outside)];
      assert.throws(() => classifyDataDir(dir), refusal(pattern), name);
      await assert.rejects(startRehearsal({ dataDir: dir, webPort: 0, docPort: 0 }), refusal(pattern), name);
      assert.deepEqual([snapshot(dir), snapshot(outside)], before, `${name}: nothing was written in the folder or behind the link`);
      assert.equal(readFileSync(path.join(outside, "existing.txt"), "utf8"), "someone else's file");
    }
    // The authenticator helper reads the private settings only through the same check.
    const dir = reused();
    junction(outsideDir(), path.join(dir, "logs"));
    const helper = spawnSync(process.execPath, ["scripts/rehearsal.js", "--data", dir, "--code", "editor"], { cwd: PROJECT_ROOT, encoding: "utf8" });
    assert.equal(helper.status, 1);
    assert.match(helper.stderr, /logs in the rehearsal folder is a link or junction/);
  });
});

// One competing launcher, in its own process: it waits until the shared start instant, tries to take the lock, and
// prints OWNER (then holds the lock until told to release it) or REFUSED with the refusal.
const LOCK_CHILD = `
import { acquireLock } from "./scripts/lib/rehearsal-lock.js";
import { rehearsalPaths } from "./scripts/lib/rehearsal-paths.js";
const [dir, startAt] = process.argv.slice(1);
while (Date.now() < Number(startAt)) {}
try {
  const release = await acquireLock(rehearsalPaths(dir), { waitMs: 2000 });
  process.stdout.write("OWNER\\n");
  process.stdin.once("data", () => { release(); process.stdout.write("RELEASED\\n"); process.exit(0); });
} catch (error) {
  process.stdout.write("REFUSED " + error.name + " " + error.message.replace(/\\s+/g, " ") + "\\n");
  process.exit(0);
}`;
async function lockRace(t, dir, count) {
  const startAt = Date.now() + 1500;
  const racers = Array.from({ length: count }, () => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", LOCK_CHILD, dir, String(startAt)], { cwd: PROJECT_ROOT, stdio: ["pipe", "pipe", "pipe"] });
    const racer = { child, out: "", err: "" };
    child.stdout.setEncoding("utf8").on("data", (chunk) => (racer.out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (racer.err += chunk));
    racer.exit = new Promise((resolve) => child.on("exit", resolve));
    return racer;
  });
  // A failed assertion must not leave an owner holding the lock (and the test process) open.
  t.after(() => {
    for (const racer of racers) if (racer.child.exitCode === null) racer.child.kill();
  });
  const deadline = Date.now() + 30000;
  while (racers.some((r) => !/^(OWNER|REFUSED)/m.test(r.out))) {
    if (Date.now() > deadline) assert.fail(`racers did not finish: ${racers.map((r) => r.out + r.err).join(" | ")}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return racers;
}

describe("local rehearsal: folder lock", () => {
  it("in one process: refuses a second owner, releases only its own lock, replaces a stale lock, and never removes an uncertain one", async (t) => {
    const dir = temporary(t, "rehearsal-lock");
    const paths = rehearsalPaths(dir);
    const release = await acquireLock(paths);
    const owner = readLockOwner(paths);
    assert.equal(owner.pid, process.pid);
    await assert.rejects(acquireLock(paths), refusal(new RegExp(`Another rehearsal process \\(PID ${process.pid}\\)`)));
    assert.deepEqual(readLockOwner(paths), owner, "the refused launcher left the owner's lock as it was");
    // Labeled test fixture: another owner's token in place. Releasing never removes a lock it does not own.
    writeFileSync(paths.lockOwner, JSON.stringify({ ...owner, token: "f".repeat(32) }));
    release();
    assert.equal(readLockOwner(paths).token, "f".repeat(32));
    rmSync(paths.lock, { recursive: true });

    // Stale: the owner process has exited. Replaced through the takeover step, which is gone afterwards.
    mkdirSync(paths.lock);
    writeFileSync(paths.lockOwner, JSON.stringify({ pid: exitedPid(), token: "e".repeat(32), startedAt: "2026-12-09T00:00:00.000Z" }));
    const again = await acquireLock(paths);
    assert.equal(readLockOwner(paths).pid, process.pid);
    assert.equal(existsSync(paths.lockTakeover), false);
    again();
    assert.equal(existsSync(paths.lock), false);

    // Uncertain: a lock whose owner cannot be read is refused and left exactly as it is.
    mkdirSync(paths.lock);
    await assert.rejects(acquireLock(paths, { waitMs: 300 }), refusal(/owner cannot be read[\s\S]*delete .*rehearsal\.lock.* yourself/));
    assert.deepEqual(readdirSync(paths.lock), [], "an uncertain lock is never removed or filled in");
    writeFileSync(paths.lockOwner, "{ not json");
    await assert.rejects(acquireLock(paths, { waitMs: 300 }), refusal(/owner cannot be read/));
    assert.equal(readFileSync(paths.lockOwner, "utf8"), "{ not json");
    rmSync(paths.lock, { recursive: true });

    // A stale lock beside an interrupted takeover: refused, both left for a person to remove.
    mkdirSync(paths.lock);
    const stale = JSON.stringify({ pid: exitedPid(), token: "d".repeat(32), startedAt: "2026-12-09T00:00:00.000Z" });
    writeFileSync(paths.lockOwner, stale);
    mkdirSync(paths.lockTakeover);
    await assert.rejects(acquireLock(paths, { waitMs: 300 }), refusal(/replacement of a stale lock in .* did not finish/));
    assert.equal(readFileSync(paths.lockOwner, "utf8"), stale);
    assert.equal(existsSync(paths.lockTakeover), true);
    rmSync(paths.lockTakeover, { recursive: true });
    rmSync(paths.lock, { recursive: true });

    // A live process that is not a rehearsal (a reused process ID) is never treated as stale.
    mkdirSync(paths.lock);
    const reused = JSON.stringify({ pid: process.ppid, token: "c".repeat(32), startedAt: "2026-12-09T00:00:00.000Z" });
    writeFileSync(paths.lockOwner, reused);
    await assert.rejects(acquireLock(paths), refusal(/process ID was reused/));
    assert.equal(readFileSync(paths.lockOwner, "utf8"), reused);
  });

  it("across processes: simultaneous launches on a free, a stale and an uncertain lock give at most one owner, and the others leave its lock intact", { timeout: 180000 }, async (t) => {
    const base = temporary(t, "rehearsal-lock-race");
    for (const [round, setup] of [["free 1", null], ["free 2", null], ["free 3", null], ["stale 1", "stale"], ["stale 2", "stale"]]) {
      const dir = path.join(base, round.replace(" ", "-"));
      mkdirSync(dir);
      const paths = rehearsalPaths(dir);
      if (setup === "stale") {
        mkdirSync(paths.lock);
        writeFileSync(paths.lockOwner, JSON.stringify({ pid: exitedPid(), token: "b".repeat(32), startedAt: "2026-12-09T00:00:00.000Z" }));
      }
      const racers = await lockRace(t, dir, 6);
      const owners = racers.filter((r) => /^OWNER/m.test(r.out));
      assert.equal(owners.length, 1, `${round}: exactly one owner (${racers.map((r) => r.out.trim()).join(" | ")})`);
      const [owner] = owners;
      for (const loser of racers.filter((r) => r !== owner)) {
        assert.match(loser.out, new RegExp(`^REFUSED RehearsalRefused Another rehearsal process \\(PID ${owner.child.pid}\\)`, "m"), `${round}: the loser names the owner`);
        await loser.exit;
      }
      // Every loser has exited; the owner's lock is still its own, and no takeover is left behind.
      assert.equal(readLockOwner(paths)?.pid, owner.child.pid, `${round}: the owner's lock is intact`);
      assert.equal(existsSync(paths.lockTakeover), false);
      owner.child.stdin.write("release\n");
      await owner.exit;
      assert.match(owner.out, /RELEASED/);
      assert.equal(existsSync(paths.lock), false, `${round}: the owner released it`);
    }
    // An uncertain lock: every simultaneous launcher refuses, and the lock is left exactly as it was.
    const dir = path.join(base, "uncertain");
    mkdirSync(path.join(dir, "rehearsal.lock"), { recursive: true });
    const racers = await lockRace(t, dir, 6);
    for (const racer of racers) {
      assert.match(racer.out, /^REFUSED RehearsalRefused .*owner cannot be read/m);
      await racer.exit;
    }
    assert.deepEqual(readdirSync(dir), ["rehearsal.lock"]);
    assert.deepEqual(readdirSync(path.join(dir, "rehearsal.lock")), []);
  });

  it("three launchers started at once on a new folder: one owns the database and prepares it, the others refuse without touching its lock or state", { timeout: 300000 }, async (t) => {
    const dir = path.join(temporary(t, "rehearsal-launch-race"), "rehearsal");
    const paths = rehearsalPaths(dir);
    const launchers = Array.from({ length: 3 }, () => {
      const child = spawn(process.execPath, ["scripts/rehearsal.js", "--data", dir, "--web-port", "0", "--doc-port", "0"], { cwd: PROJECT_ROOT, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      const launcher = { child, out: "", err: "", exited: null };
      child.stdout.setEncoding("utf8").on("data", (chunk) => (launcher.out += chunk));
      child.stderr.setEncoding("utf8").on("data", (chunk) => (launcher.err += chunk));
      launcher.exit = new Promise((resolve) => child.on("exit", (code) => resolve((launcher.exited = code))));
      return launcher;
    });
    t.after(() => {
      for (const l of launchers) if (l.exited === null) l.child.kill();
    });
    const deadline = Date.now() + 240000;
    while (!launchers.some((l) => l.out.includes("Ready.")) || launchers.filter((l) => l.exited !== null).length < 2) {
      if (Date.now() > deadline || launchers.filter((l) => l.exited !== null).length === 3) assert.fail(launchers.map((l) => `${l.exited}: ${l.out} ${l.err}`).join("\n---\n"));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const owner = launchers.find((l) => l.out.includes("Ready."));
    const losers = launchers.filter((l) => l !== owner);
    for (const loser of losers) {
      assert.equal(loser.exited, 1);
      assert.match(loser.err, new RegExp(`Another rehearsal process \\(PID ${owner.child.pid}\\)`), loser.err);
      assert.doesNotMatch(loser.out, /Creating a new rehearsal|Ready\./);
    }
    assert.equal(readLockOwner(paths)?.pid, owner.child.pid, "the owner's lock is intact after the losers exited");
    const state = JSON.parse(readFileSync(paths.secrets, "utf8"));
    assert.equal(state.prepared, true, "only the owner created and prepared the rehearsal");
    owner.child.stdin.write("stop\n");
    assert.equal(await owner.exit, 0, owner.err);
    assert.equal(existsSync(paths.lock), false);
    assert.deepEqual(JSON.parse(readFileSync(paths.secrets, "utf8")), state, "the owner's state was never overwritten");
  });
});

describe("local rehearsal: migrations on the persistent PGlite database", () => {
  it("applies pending checked-in migrations in order with Prisma's SHA-256 checksums, upgrades an older rehearsal, and refuses an unfinished migration", async (t) => {
    const dir = temporary(t, "rehearsal-migrate");
    const engine = await PGlite.create({ dataDir: dir });
    let open = true;
    t.after(() => open && engine.close());
    const names = checkedInMigrationNames();
    assert.deepEqual(await migrateRehearsalDatabase(engine, { names: names.slice(0, 5) }), { applied: 5, total: 5 });
    assert.deepEqual(await migrateRehearsalDatabase(engine, { names }), { applied: names.length - 5, total: names.length }, "an older rehearsal gets only the newer migrations");
    assert.deepEqual(await migrateRehearsalDatabase(engine, { names }), { applied: 0, total: names.length });
    const rows = (await engine.query(`SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished FROM "_prisma_migrations" ORDER BY started_at, migration_name`)).rows;
    assert.deepEqual(rows.map((row) => row.name).sort(), names);
    assert.ok(rows.every((row) => row.finished));
    const first = rows.find((row) => row.name === names[0]);
    assert.equal(first.checksum, createHash("sha256").update(await migrationSql(names[0])).digest("hex"));
    // Labeled test fixture: a migration that started and never finished.
    await engine.query(`INSERT INTO "_prisma_migrations" (id, checksum, migration_name) VALUES ('fixture-unfinished', 'x', '29991231000000_fixture')`);
    await assert.rejects(migrateRehearsalDatabase(engine, { names }), refusal(/failed or did not finish/));
    await engine.close();
    open = false;
  });
});

describe("local rehearsal: one process, two hosted entries, one fictional database", () => {
  it("creates, prepares through the ordinary pages, serves both entries, restarts without resetting, and refuses unsafe reuse", async (t) => {
    const dir = path.join(temporary(t, "rehearsal-run"), "rehearsal");
    const paths = rehearsalPaths(dir);
    const said = [];
    const first = await startRehearsal({ dataDir: dir, webPort: 0, docPort: 0, say: (line) => said.push(line) });
    let running = first;
    t.after(() => running?.stop());
    assert.equal(first.firstRun, true);
    assert.match(said.join("\n"), /Applied \d+ checked-in migration\(s\)[\s\S]*Created the fictional baseline[\s\S]*Preparation finished/);
    const { db } = first;

    // The private state holds every prepared credential; the terminal lines and the log hold none of them.
    const state = JSON.parse(readFileSync(paths.secrets, "utf8"));
    assert.equal(state.prepared, true);
    for (const [key, person] of Object.entries(REHEARSAL_PEOPLE)) {
      const saved = state.people[key];
      assert.equal(saved.email, person.email);
      assert.ok(saved.password.length >= 12 && saved.password.length <= 64, `${key} has a professional passphrase`);
      assert.equal(!!saved.setupKey, person.authenticator, `${key} authenticator setup matches its entry`);
      if (person.authenticator) assert.ok(saved.recoveryCodes.length > 0);
    }
    const secrets = [state.mfaKey, state.presenterKey, state.workstationSecret, state.adminPassword,
      ...Object.values(state.people).flatMap((p) => [p.password, p.setupKey, ...(p.recoveryCodes ?? [])]).filter(Boolean)];
    const credentials = readFileSync(paths.credentials, "utf8");
    assert.ok(credentials.includes(first.urls.web) && credentials.includes(first.urls.doc) && credentials.includes(state.people.coiii.password));
    assert.match(credentials, new RegExp(`/participant/sign-in/${SAGUARO}`));
    assert.match(credentials, /not stored anywhere by the rehearsal/, "Participant C's password is never recorded");
    for (const secret of secrets) assert.equal(said.join("\n").includes(secret), false, "no secret in the terminal lines");
    // The application log is read after each clean stop below, once its stream has been flushed and closed.
    const assertLogClean = (expectedLines) => {
      const log = readFileSync(paths.log, "utf8");
      const entries = log.trim().split("\n").map((line) => JSON.parse(line));
      for (const message of expectedLines) assert.ok(entries.some((entry) => entry.message === message), `the log is complete through "${message}"`);
      for (const secret of secrets) assert.equal(log.includes(secret), false, "no secret in the application log");
    };

    // Each person exists through enrollment with the roles the walkthrough needs and nothing else.
    const roles = async (key) => (await db.accessAssignment.findMany({ where: { account: { organizationalEmail: REHEARSAL_PEOPLE[key].email }, status: "ACTIVE" } }))
      .map((a) => [a.permissionGroup, a.facilityId ?? a.programId ?? a.organizationId ?? a.scopeType]);
    assert.deepEqual(await roles("coiii"), [["COIII", SAGUARO]]);
    assert.deepEqual(await roles("supervisor"), [["SUPERVISOR", SAGUARO]]);
    assert.deepEqual(await roles("reviewer"), [["DESIGNATED_REVIEWER", "PLATFORM"]]);
    // The Canyon Path manager and editor cover the whole Canyon Path organization: Canyon Path Residence and any program the
    // manager records later (first-time listing publication).
    assert.deepEqual(await roles("manager"), [["PROVIDER_MANAGER", ids.organizations.canyon]]);
    assert.deepEqual(await roles("editor"), [["LISTING_EDITOR", ids.organizations.canyon]]);
    for (const [key, person] of Object.entries(REHEARSAL_PEOPLE)) {
      const account = await db.account.findUnique({ where: { organizationalEmail: person.email }, include: { professionalCredential: true } });
      assert.equal(account.status, "ACTIVE", key);
      assert.equal(account.isFictional, true, key);
      assert.equal(!!account.professionalCredential.confirmedAt, person.authenticator, `${key}: authenticator confirmed only for web roles`);
    }
    const cases = await db.professionalAccessCase.findMany({ where: { purpose: "INVITE" } });
    assert.equal(cases.length, 5);
    for (const c of cases) assert.deepEqual([c.status, c.evidence, c.authorityContact], ["DONE", PREPARATION_EVIDENCE.evidence, PREPARATION_EVIDENCE.contact], c.recipient);
    // Participant C stays pending; nothing prepared is left signed in or authorized.
    const c = await db.account.findUnique({ where: { id: ids.accounts.participantC }, include: { participantCredential: true } });
    assert.deepEqual([c.status, c.participantCredential], ["PENDING", null]);
    assert.equal(await db.participantAccessCode.count(), 0);
    assert.equal(await db.workstationGrant.count(), 0, "the preparation's DOC browser grant was revoked");
    assert.equal(await db.professionalSession.count(), 0, "every prepared session signed out");
    assert.equal(await db.presenterSession.count(), 0, "the presenter signed out of the mailbox");

    // The read-only smoke check passes against both entries and changes nothing; swapping the entries fails it.
    const counts = async () => JSON.stringify(await Promise.all(["account", "accessAssignment", "professionalSession", "professionalChallenge", "participantSession",
      "participantSignInAttempt", "workstationGrant", "presenterSession", "demoOutboxMessage", "listingVersion", "participantSavedProgram", "participantInquiryDraft"].map((model) => db[model].count())));
    const before = await counts();
    const smoke = await runSmoke(first.urls);
    assert.deepEqual(smoke.filter((r) => !r.ok), [], "every smoke check passes");
    assert.equal(await counts(), before, "the smoke check wrote nothing");
    const swapped = await runSmoke({ web: first.urls.doc, doc: first.urls.web });
    assert.ok(swapped.filter((r) => !r.ok).length >= 8, "the checks tell the two entries apart");

    // While it runs, a second launcher on the same folder is refused before opening the database.
    await assert.rejects(startRehearsal({ dataDir: dir, webPort: 0, docPort: 0 }), refusal(/Another rehearsal process/));

    // A clean stop removes the runtime file and the lock and keeps the data; a restart resets nothing.
    await first.stop();
    running = null;
    assert.equal(existsSync(paths.runtime), false);
    assert.equal(existsSync(paths.lock), false);
    assertLogClean(["Local rehearsal starting", "Local rehearsal ready", "Local rehearsal stopping"]);
    const secondSaid = [];
    const second = await startRehearsal({ dataDir: dir, webPort: 0, docPort: 0, say: (line) => secondSaid.push(line) });
    running = second;
    assert.equal(second.firstRun, false);
    assert.match(secondSaid.join("\n"), /nothing is reset/);
    assert.doesNotMatch(secondSaid.join("\n"), /Created the fictional baseline|Preparing|Applied/);
    assert.deepEqual(JSON.parse(readFileSync(paths.secrets, "utf8")), state, "the same secrets and credentials");
    assert.equal(await second.db.professionalAccessCase.count({ where: { purpose: "INVITE" } }), 5, "no second preparation");
    await second.stop();
    running = null;
    assertLogClean(["Local rehearsal ready", "Local rehearsal stopping"]);

    // Labeled test fixture: a folder whose first-time preparation never finished is refused, and nothing is changed.
    writeFileSync(paths.secrets, JSON.stringify({ ...state, prepared: false }));
    await assert.rejects(startRehearsal({ dataDir: dir, webPort: 0, docPort: 0 }), refusal(/preparation did not finish/));
    assert.equal(existsSync(paths.lock), false, "the refusal released the lock");
    assert.equal(existsSync(paths.runtime), false);

    // The authenticator helper prints a current code, never the setup key, and needs no running rehearsal.
    writeFileSync(paths.secrets, JSON.stringify(state));
    const helper = spawnSync(process.execPath, ["scripts/rehearsal.js", "--data", dir, "--code", "editor"], { cwd: PROJECT_ROOT, encoding: "utf8" });
    assert.equal(helper.status, 0, helper.stderr);
    const shown = /authenticator code (\d{6})/.exec(helper.stdout)?.[1];
    assert.ok(shown);
    assert.ok([authenticatorCode(state.people.editor.setupKey), authenticatorCode(state.people.editor.setupKey, Date.now() - 30000)].includes(shown));
    assert.equal(helper.stdout.includes(state.people.editor.setupKey), false);
  });

  it("refuses a taken port before writing anything, so the new folder stays empty and usable", async (t) => {
    const dir = path.join(temporary(t, "rehearsal-port"), "rehearsal");
    const blocker = createServer();
    await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    t.after(() => new Promise((resolve) => blocker.close(resolve)));
    const taken = blocker.address().port;
    for (const ports of [{ webPort: taken, docPort: 0 }, { webPort: 0, docPort: taken }]) {
      await assert.rejects(startRehearsal({ dataDir: dir, ...ports }), refusal(new RegExp(`Port ${taken} on 127.0.0.1 is already in use`)));
      assert.deepEqual(readdirSync(dir), [], "nothing was written, the lock included");
      assert.equal(classifyDataDir(dir), "new", "a later start can still create the rehearsal here");
    }
  });
});

describe("local rehearsal: the npm command", () => {
  it("prints help and refuses an unknown argument through npm run demo:rehearse", () => {
    const run = (args) => spawnSync(`npm run --silent demo:rehearse -- ${args}`, { cwd: PROJECT_ROOT, encoding: "utf8", shell: true });
    const help = run("--help");
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: npm run demo:rehearse/);
    const bad = run("not-an-option");
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /argument 1 is not recognized/);
    assert.equal(bad.stderr.includes("not-an-option"), false);
  });
});
