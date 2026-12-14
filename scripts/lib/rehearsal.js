// The local three-workspace rehearsal (deployment plan H7): the hosted web and DOC entries, composed exactly as
// src/server.js composes them in the hosted fictional demonstration profile (H1-H6), served on loopback from ONE
// process against ONE isolated fictional database in a rehearsal folder.
//
// Why one process: no real PostgreSQL server is available on this computer, and the PGlite engine that stands in for
// it has a single connection and cannot be shared by two processes. Both entries therefore share one PGlite engine,
// persisted to the rehearsal folder, through one Prisma client. Each entry still gets its own configuration (surface,
// secret and port), its own services and its own Express app, so every surface rule is the hosted one. Real
// PostgreSQL, two separate processes and Railway's proxy are not exercised here.
//
// Rehearsal folder (default .rehearsal/main, untracked):
//   rehearsal.json         marker: identifies the folder as a SteadRoute rehearsal (no secrets)
//   database/              the persistent PGlite database
//   private/secrets.json   generated secrets and fictional credentials (never printed or logged)
//   private/credentials.txt the same, for the presenter to read privately, rewritten at each start
//   logs/rehearsal.log     the application's JSON log lines (paths and statuses only, never credentials or codes)
//   private-storage/       the configured private storage directory (unused by the current features)
//   runtime.json           the running entries' addresses and process ID, removed at a clean stop
//   rehearsal.lock         held while a rehearsal process uses the folder
//
// Nothing here reads .env or the process environment's database settings, deletes or resets a database, contacts a
// network service other than the two loopback entries, or sends mail.
import { createHash, randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "../../src/generated/prisma/client.ts";
import { loadConfig } from "../../src/config.js";
import { createLogger } from "../../src/logger.js";
import { createApp } from "../../src/app.js";
import { checkedInMigrationNames, createHostedHealthChecks, hostedStartupProblems } from "../../src/hosted/checks.js";
import { createHostedServices } from "../../src/hosted/services.js";
import { migrationSql } from "./migrations.js";
import { initializeHostedDemo, reportLines } from "./hosted-init.js";
import { addDemoListings } from "./hosted-listings.js";
import { REHEARSAL_PEOPLE, newPassphrase, prepareRehearsal } from "./rehearsal-prepare.js";
import { DEFAULT_DATA_DIR, LOCK_DIR_NAME, RehearsalRefused, TAKEOVER_DIR_NAME, assertOwnFile, managedPathProblem, rehearsalFolderProblem, rehearsalPaths } from "./rehearsal-paths.js";
import { acquireLock } from "./rehearsal-lock.js";
import * as fixtures from "../../prisma/seed-data.js";

export { DEFAULT_DATA_DIR, RehearsalRefused, acquireLock, rehearsalPaths };
export const DEFAULT_PORTS = Object.freeze({ web: 3100, doc: 3101 });
export const MARKER_KIND = "steadroute-local-rehearsal";
export const SAGUARO_ID = fixtures.ids.facilities.saguaro;
export const PARTICIPANT_C_DOC = fixtures.accounts.find((a) => a.id === fixtures.ids.accounts.participantC).docNumber;
// The hosted profile requires a DATABASE_URL. Nothing ever connects to this loopback placeholder: the composition
// receives the in-process PGlite client instead (getClient below).
const LOCAL_DATABASE_URL = "postgresql://local-rehearsal@localhost/steadroute_rehearsal_pglite";
const ARIZONA_TIME = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Phoenix" });

export const USAGE = [
  "Usage: npm run demo:rehearse [-- options]",
  "  --data <folder>     rehearsal folder (default .rehearsal/main); a new folder starts a new rehearsal",
  "  --web-port <port>   web entry port on 127.0.0.1 (default 3100)",
  "  --doc-port <port>   DOC entry port on 127.0.0.1 (default 3101)",
  "  --code <person>     print the current authenticator code for editor, reviewer, administrator or manager, then exit",
  "  --help              show this help",
].join("\n");

const refuse = (message) => { throw new RehearsalRefused(message); };

function port(value, name) {
  if (!/^\d{1,5}$/.test(value ?? "") || Number(value) > 65535) refuse(`${name} must be a port number from 0 to 65535.`);
  return Number(value);
}

// An unrecognized argument is refused without repeating its text.
export function parseRehearsalArguments(argv) {
  const options = { dataDir: DEFAULT_DATA_DIR, webPort: DEFAULT_PORTS.web, docPort: DEFAULT_PORTS.doc, code: null, help: false };
  const value = (i, name) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) refuse(`${name} needs a value. ${USAGE.split("\n")[0]}`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help") options.help = true;
    else if (arg === "--data") options.dataDir = path.resolve(value(i, "--data")), i += 1;
    else if (arg === "--web-port") options.webPort = port(value(i, "--web-port"), "--web-port"), i += 1;
    else if (arg === "--doc-port") options.docPort = port(value(i, "--doc-port"), "--doc-port"), i += 1;
    else if (arg === "--code") options.code = value(i, "--code"), i += 1;
    else refuse(`argument ${i + 1} is not recognized (its text is not shown). Run npm run demo:rehearse -- --help.`);
  }
  if (options.webPort !== 0 && options.webPort === options.docPort) refuse("--web-port and --doc-port must differ.");
  if (options.code !== null && !["editor", "reviewer", "administrator", "manager"].includes(options.code)) {
    refuse("--code takes editor, reviewer, administrator or manager.");
  }
  return options;
}

// "new" for a folder this run will create, "existing" for a rehearsal folder. Refuses any other folder, so an
// arbitrary directory is never written into, and refuses any folder whose own location, or any of whose managed
// entries, resolves somewhere it must not (scripts/lib/rehearsal-paths.js). Writes nothing. A folder holding only a
// lock is "new". Before the lock is held, a folder another launcher has locked is "pending": the lock decides who
// continues. Under the caller's own lock (`underLock`), anything but a marked or empty folder is refused, so an
// interrupted first start is never silently reused.
export function classifyDataDir(dataDir, { underLock = false } = {}) {
  const folderProblem = rehearsalFolderProblem(dataDir);
  if (folderProblem) refuse(`${folderProblem} Nothing was changed.`);
  const paths = rehearsalPaths(dataDir);
  if (!existsSync(dataDir)) return "new";
  const managed = managedPathProblem(dataDir, { underLock });
  if (managed) refuse(`${managed} Nothing was changed.`);
  if (existsSync(paths.marker)) {
    let marker;
    try {
      marker = JSON.parse(readFileSync(paths.marker, "utf8"));
    } catch {
      refuse(`${dataDir} has an unreadable rehearsal marker. Nothing was changed.`);
    }
    if (marker?.kind !== MARKER_KIND) refuse(`${dataDir} is not a SteadRoute rehearsal folder. Nothing was changed.`);
    return "existing";
  }
  if (readdirSync(dataDir).every((name) => name === LOCK_DIR_NAME || name === TAKEOVER_DIR_NAME)) return "new";
  if (!underLock && existsSync(paths.lock)) return "pending";
  refuse(`${dataDir} already holds files but is not a SteadRoute rehearsal folder. Choose a new folder with --data. Nothing was changed.`);
}

// Writes one of the folder's own files by replacing it whole, so an interrupted write never leaves half a file. The
// destination is checked just before the write (assertOwnFile), and the temporary file is new (never an existing entry).
function writeWhole(paths, file, text) {
  assertOwnFile(paths.dataDir, file);
  const temporary = `${file}.${randomBytes(8).toString("hex")}.tmp`;
  writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
  renameSync(temporary, file);
}

const randomSecret = () => randomBytes(32).toString("base64url");

export function readState(paths) {
  try {
    return JSON.parse(readFileSync(paths.secrets, "utf8"));
  } catch {
    refuse(`The rehearsal's private settings (${paths.secrets}) are missing or unreadable, so this rehearsal cannot continue. Nothing was changed. Start a new rehearsal with --data <new folder>.`);
  }
}
// Replaces the rehearsal's private state whole. Also used by the one-click preview to record which steps of its
// application example are done (scripts/lib/preview-application.js).
export const writeState = (paths, state) => writeWhole(paths, paths.secrets, `${JSON.stringify(state, null, 2)}\n`);

// The machine-readable private state of a new rehearsal: three random secrets for the hosted configuration and the H4
// administrator's passphrase. People's credentials are added as the preparation creates them.
export function newState(now = new Date()) {
  return {
    kind: MARKER_KIND, version: 1, createdAt: now.toISOString(), prepared: false,
    mfaKey: randomSecret(), presenterKey: randomSecret(), workstationSecret: randomSecret(),
    people: {}, adminPassword: newPassphrase(),
  };
}

// The PGlite engine persisted to the rehearsal folder, and one Prisma client on it.
export async function openRehearsalDatabase(paths) {
  mkdirSync(paths.database, { recursive: true });
  const engine = await PGlite.create({ dataDir: paths.database });
  const db = new PrismaClient({ adapter: new PrismaPGlite(engine) });
  return {
    engine, db,
    close: async () => {
      await db.$disconnect().catch(() => {});
      await engine.close();
    },
  };
}

// Applies the checked-in migrations that are not yet applied, in order, and records each in Prisma's migration history
// with the SHA-256 of its SQL, as `prisma migrate deploy` would. (Prisma's own CLI cannot reach an in-process PGlite
// engine.) A failed or unfinished migration stops the rehearsal; nothing is rolled back or retried automatically.
export async function migrateRehearsalDatabase(engine, { names = checkedInMigrationNames() } = {}) {
  await engine.exec(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL,
    "finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
  const rows = (await engine.query(`SELECT migration_name AS name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM "_prisma_migrations"`)).rows;
  if (rows.some((row) => !row.finished && !row.rolledBack)) {
    refuse("A migration in this rehearsal database failed or did not finish, so it cannot be used. Nothing was changed. Start a new rehearsal with --data <new folder>.");
  }
  const applied = new Set(rows.filter((row) => row.finished && !row.rolledBack).map((row) => row.name));
  const pending = names.filter((name) => !applied.has(name));
  if (applied.size === 0) {
    const [{ count }] = (await engine.query(`SELECT count(*)::int AS count FROM pg_tables WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'`)).rows;
    if (count > 0) refuse("This rehearsal database has tables but no migration history, so it cannot be used. Nothing was changed.");
  }
  for (const name of pending) {
    const sql = await migrationSql(name);
    const checksum = createHash("sha256").update(sql).digest("hex");
    const [{ id }] = (await engine.query(`INSERT INTO "_prisma_migrations" (id, checksum, migration_name) VALUES (gen_random_uuid()::text, $1, $2) RETURNING id`, [checksum, name])).rows;
    await engine.exec(sql);
    await engine.query(`UPDATE "_prisma_migrations" SET finished_at = now(), applied_steps_count = 1 WHERE id = $1`, [id]);
  }
  return { applied: pending.length, total: names.length };
}

// The hosted configuration of one entry. Built only from values generated for this rehearsal, never from the process
// environment, so .env and any local DEMO_* settings play no part.
export function entryConfig(surface, state, paths, listenPort) {
  return loadConfig({
    NODE_ENV: "production", DEPLOYMENT_PROFILE: "hosted-fictional-demo", HOSTED_DEMO_SURFACE: surface,
    DATABASE_URL: LOCAL_DATABASE_URL, PROFESSIONAL_MFA_KEY: state.mfaKey, HOST: "127.0.0.1", PORT: String(listenPort),
    PRIVATE_STORAGE_DIR: paths.storage,
    ...(surface === "web" ? { HOSTED_DEMO_PRESENTER_KEY: state.presenterKey } : { HOSTED_DEMO_WORKSTATION_SECRET: state.workstationSecret }),
  });
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Timed out"), { code: "ETIMEDOUT" })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function listen(server, listenPort, surface) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error?.code === "EADDRINUSE"
        ? new RehearsalRefused(`Port ${listenPort} on 127.0.0.1 is already in use, so the ${surface} entry cannot start. Is another rehearsal running? Choose a free port with --${surface}-port.`)
        : error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(listenPort, "127.0.0.1");
  });
}

// The presenter's private reference, rewritten at each start with the current addresses.
export function credentialsText(state, urls, paths) {
  const lines = [
    "SteadRoute local rehearsal: PRIVATE fictional credentials",
    "Keep this file off the projector. Do not paste it into chat, email, the repository or a screenshot.",
    `Rehearsal folder: ${paths.dataDir}`,
    `Created: ${state.createdAt}`,
    "",
    `Web entry (participant, provider, reviewer):  ${urls.web}`,
    `DOC workstation entry (facility staff):       ${urls.doc}`,
    "",
    "DOC workstation setup secret (paste at the DOC entry's /workstation page in the DOC workstation browser profile):",
    `  ${state.workstationSecret}`,
    "Presenter mailbox key (web entry /demo-presenter/mailbox; only for recovery messages, not needed for the demo):",
    `  ${state.presenterKey}`,
    "",
  ];
  for (const [key, person] of Object.entries(REHEARSAL_PEOPLE)) {
    const saved = state.people[key];
    lines.push(person.label);
    lines.push(`  Signs in at: ${person.entry === "doc" ? `${urls.doc} (DOC workstation browser profile only; password, no authenticator)` : `${urls.web}/professional/sign-in (password, then authenticator code)`}`);
    lines.push(`  Email:    ${person.email}`);
    lines.push(`  Password: ${saved?.password ?? "(not created yet)"}`);
    if (person.authenticator) {
      lines.push(`  Authenticator setup key: ${saved?.setupKey ?? "(not set up yet)"}`);
      if (saved?.setupKey) {
        lines.push(`    Add it to an authenticator app as a time-based (TOTP) account, or run off the projector: npm run demo:rehearse -- --code ${key}${paths.dataDir === DEFAULT_DATA_DIR ? "" : ` --data "${paths.dataDir}"`}`);
        lines.push(`  Recovery codes (each replaces one authenticator code once): ${(saved.recoveryCodes ?? []).join("  ")}`);
      }
    }
    lines.push("");
  }
  lines.push(
    `Participant C: DOC number ${PARTICIPANT_C_DOC} at the Saguaro facility.`,
    `  Participant entry (bookmark in the participant profile): ${urls.web}/participant/sign-in/${SAGUARO_ID}`,
    "  C's password is the one you choose during the first live activation. It is not stored anywhere by the rehearsal.",
    "  If you forget it, the Saguaro COIII issues a reset code (Reset password) and C chooses a new one.",
    "",
  );
  return lines.join("\n");
}

// Starts both entries. `say(line)` receives short progress lines for the terminal (never secrets). Returns the entry
// addresses and `stop()`, which closes the listeners, the database and the lock. Throws RehearsalRefused for anything
// unsafe, before the database is changed whenever possible.
export async function startRehearsal({ dataDir = DEFAULT_DATA_DIR, webPort = DEFAULT_PORTS.web, docPort = DEFAULT_PORTS.doc, say = () => {}, logStream } = {}) {
  const paths = rehearsalPaths(dataDir);
  // Early refusals, before anything exists: the folder's own location and, for a reused folder, every managed entry.
  classifyDataDir(dataDir);
  mkdirSync(dataDir, { recursive: true });
  // The folder exists now; check where it physically is again before the lock is written into it.
  const created = rehearsalFolderProblem(dataDir);
  if (created) refuse(created);
  const releaseLock = await acquireLock(paths);
  // The listeners close first (no request reaches a closed database), then everything else in reverse order of setup.
  const listeners = [];
  const cleanups = [releaseLock];
  const cleanup = async () => {
    for (const close of listeners.splice(0)) await close();
    for (const step of cleanups.splice(0).reverse()) await step();
  };
  try {
    // Under the lock, the folder's state is decided again: a launcher that looked earlier may have been overtaken by
    // another that created (and even stopped) this rehearsal in the meantime, whose state must never be overwritten.
    const firstRun = classifyDataDir(dataDir, { underLock: true }) === "new";
    // Both ports are taken first, before anything is written, so a port conflict leaves a new folder empty. Until the
    // entries are composed below, each answers 503.
    const handlers = {};
    const urls = {};
    for (const [surface, listenPort] of [["web", webPort], ["doc", docPort]]) {
      const server = createServer((req, res) => {
        if (handlers[surface]) return handlers[surface](req, res);
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "5" });
        res.end("The SteadRoute rehearsal is starting.\n");
      });
      const actual = await listen(server, listenPort, surface);
      listeners.push(() => new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }));
      urls[surface] = `http://127.0.0.1:${actual}`;
    }
    mkdirSync(paths.privateDir, { recursive: true });
    mkdirSync(paths.logs, { recursive: true });
    mkdirSync(paths.storage, { recursive: true });
    // Every managed entry, now that the folders exist, before any secret, marker, log or database file is written.
    const placed = managedPathProblem(dataDir, { underLock: true });
    if (placed) refuse(`${placed} Nothing was written.`);
    let state;
    if (firstRun) {
      state = newState();
      writeState(paths, state);
      writeWhole(paths, paths.marker, `${JSON.stringify({ kind: MARKER_KIND, version: 1, createdAt: state.createdAt, note: "SteadRoute local rehearsal folder. Fictional data only. Secrets are in private/." }, null, 2)}\n`);
      say(`Creating a new rehearsal in ${dataDir}`);
    } else {
      state = readState(paths);
      say(`Opening the existing rehearsal in ${dataDir} (nothing is reset)`);
    }

    if (!logStream) assertOwnFile(dataDir, paths.log);
    const stream = logStream ?? createWriteStream(paths.log, { flags: "a" });
    if (!logStream) cleanups.push(() => new Promise((resolve) => stream.end(resolve)));
    const logger = createLogger({ stdout: stream, stderr: { write: (line) => { stream.write(line); process.stderr.write(line); return true; } } });
    logger.info("Local rehearsal starting", { firstRun });

    const database = await openRehearsalDatabase(paths);
    cleanups.push(database.close);
    const { engine, db } = database;
    const migrated = await migrateRehearsalDatabase(engine);
    if (migrated.applied > 0) say(`Applied ${migrated.applied} checked-in migration(s) (${migrated.total} in total).`);

    // H4: on the first run, the fictional baseline and the administrator's passphrase; afterwards, verification only.
    const check = await initializeHostedDemo({ db, check: true });
    if (check.status === "fresh" && !firstRun) {
      refuse("This rehearsal folder's database is empty, although the folder was set up before. Nothing was written. Start a new rehearsal with --data <new folder>.");
    }
    const report = check.status === "fresh" ? await initializeHostedDemo({ db, readAdminPassword: async () => state.adminPassword }) : check;
    if (report.problems.length > 0) refuse(`The H4 baseline check found problems:\n${reportLines(report).join("\n")}`);
    if (report.status === "initialized") say("Created the fictional baseline (H4 initialization).");
    // This local preview shows the fuller fictional directory: the additional listings are added once, to this folder's
    // own private database only (never to a hosted one), dated to match the baseline.
    const listings = await addDemoListings({ db });
    if (listings.written) say(`Added ${listings.listings} more fictional listings to the preview.`);
    // Normal day-60 freshness applies on the real clock (PRD section 9). Publishing a change does not renew it.
    if (report.earliestExpiry) say(`Fictional listings stay in search until ${ARIZONA_TIME.format(report.earliestExpiry)} MST (day 60 after their last confirmation).`);
    if (report.freshFixtureListings < report.publishedFixtureListings) {
      say(`Warning: ${report.publishedFixtureListings - report.freshFixtureListings} fictional listing(s) have passed day 60 and left search. For a fresh baseline, start a new rehearsal with --data <new folder>.`);
    }

    const getClient = async () => db;
    const problems = await hostedStartupProblems(getClient, { logger });
    if (problems.length > 0) refuse(`The hosted startup guard refused this database:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    const checkDatabase = async () => {
      try {
        await withTimeout(db.$queryRaw`SELECT 1`, 3000);
        return { status: "pass" };
      } catch (error) {
        logger.warn("Database health check failed", { errorName: error?.name, errorCode: error?.code });
        return { status: "fail" };
      }
    };
    const checkHosted = createHostedHealthChecks(getClient, { logger });
    for (const surface of ["web", "doc"]) {
      const config = entryConfig(surface, state, paths, Number(new URL(urls[surface]).port));
      const services = await createHostedServices({ config, getClient, db, logger });
      handlers[surface] = createApp({ config, logger, checkDatabase, checkHosted, ...services });
    }

    if (!state.prepared) {
      if (!firstRun) refuse("This rehearsal's first-time preparation did not finish, so its accounts are incomplete. Nothing was changed. Start a new rehearsal with --data <new folder> (the old folder stays as it is until you delete it yourself).");
      say("Preparing fictional staff, provider and reviewer accounts offscreen through the ordinary enrollment pages...");
      await prepareRehearsal({
        web: urls.web, doc: urls.doc, presenterKey: state.presenterKey, workstationSecret: state.workstationSecret, adminPassword: state.adminPassword,
        record: async (key, details) => {
          state.people[key] = { ...state.people[key], ...details };
          writeState(paths, state);
        },
      });
      state.prepared = true;
      writeState(paths, state);
      say("Preparation finished. Participant C stays pending for the live activation.");
    }
    writeWhole(paths, paths.credentials, credentialsText(state, urls, paths));
    writeWhole(paths, paths.runtime, `${JSON.stringify({ kind: MARKER_KIND, web: urls.web, doc: urls.doc, pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`);
    cleanups.push(() => rmSync(paths.runtime, { force: true }));
    logger.info("Local rehearsal ready", { web: urls.web, doc: urls.doc });

    let stopping = null;
    // `db` is returned for the automated tests' read-only checks. The rehearsal command never uses it; the one-click
    // workspace preview reads it and sets the two fictional channel settings of its application example
    // (scripts/lib/preview-application.js).
    return {
      urls, paths, firstRun, db,
      stop: () => {
        stopping ??= (async () => {
          logger.info("Local rehearsal stopping");
          await cleanup();
        })();
        return stopping;
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
