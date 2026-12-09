// The command-line behavior of scripts/hosted-demo-init.js (deployment plan H4), as a function the tests can drive with
// their own database client and input stream. It returns the process exit code: 0 done, 1 refused by the database
// checks or failed, 2 refused before connecting (arguments or environment).
//
// Inputs: --target <database name> (must repeat the database named in DATABASE_URL) and optional --check; the
// environment's DEPLOYMENT_PROFILE and DATABASE_URL (never .env, which this command does not read). The administrator
// passphrase is read only when a fresh baseline will be created: typed twice at a hidden prompt on a terminal, or the
// first line of piped input. It is never an argument or environment variable and is never printed.
import { hostedDatabaseTlsAccepted } from "../../src/config.js";
import { InitializationRefused, initializeHostedDemo, reportLines } from "./hosted-init.js";

export const USAGE = "Usage: npm run hosted-demo:init -- --target <database name> [--check]";

class CommandRefused extends Error {}
const refuse = (message) => { throw new CommandRefused(message); };

// An unrecognized argument is refused without repeating it, in case a passphrase was typed there by mistake.
export function parseArguments(argv) {
  const options = { target: null, check: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") options.check = true;
    else if (arg === "--help") options.help = true;
    else if (arg === "--target" && i + 1 < argv.length && !argv[i + 1].startsWith("--")) options.target = argv[++i];
    else if (arg.startsWith("--target=")) options.target = arg.slice("--target=".length);
    else refuse(`argument ${i + 1} is not recognized (its text is not shown). The passphrase is never an argument. ${USAGE}`);
  }
  if (!options.help && !options.target) refuse(`name the target database with --target. ${USAGE}`);
  return options;
}

// The target database name, from the environment only. The connection string is never printed.
export function readTarget(env, target) {
  if (env.DEPLOYMENT_PROFILE !== "hosted-fictional-demo") refuse("set DEPLOYMENT_PROFILE=hosted-fictional-demo in this command's environment to confirm the hosted fictional demonstration target.");
  const value = env.DATABASE_URL?.trim();
  if (!value) refuse("DATABASE_URL is not set in this command's environment. This command does not read .env.");
  let url;
  try {
    url = new URL(value);
  } catch {
    refuse("DATABASE_URL is not a PostgreSQL connection URL. (Its value is not shown.)");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) refuse("DATABASE_URL is not a PostgreSQL connection URL. (Its value is not shown.)");
  if (!url.hostname || url.hostname.toLowerCase() === "host") refuse("DATABASE_URL has no real host (the .env.example placeholder is not a database).");
  let database;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  } catch {
    refuse("DATABASE_URL has an unreadable database name.");
  }
  if (!database) refuse("DATABASE_URL names no database.");
  if (database !== target) refuse("--target does not match the database named in DATABASE_URL.");
  // The hosted profile's own rule: verified TLS unless the database is on this computer with no host override.
  if (!hostedDatabaseTlsAccepted(url)) refuse("DATABASE_URL must use exactly one sslmode=verify-full, as the hosted profile requires (only a loopback database with no host or hostaddr override may omit it).");
  return { url: value, database };
}

function hiddenPrompt(stdin, stdout, question) {
  return new Promise((resolve, reject) => {
    let value = "";
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    const finish = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
    };
    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") { finish(); resolve(value); return; }
        if (ch === "\u0003" || ch === "\u0004") { finish(); reject(new InitializationRefused("Cancelled. Nothing was written.")); return; }
        if (ch === "\u007f" || ch === "\b") value = [...value].slice(0, -1).join("");
        else value += ch;
      }
    }
    stdin.on("data", onData);
  });
}

async function firstLine(stdin) {
  let text = "";
  stdin.setEncoding?.("utf8");
  for await (const chunk of stdin) {
    text += chunk;
    if (text.includes("\n")) break;
  }
  return text.split("\n")[0].replace(/\r$/, "");
}

function passphraseReader(stdin, stdout) {
  return async () => {
    if (!stdin.isTTY) return firstLine(stdin);
    const first = await hiddenPrompt(stdin, stdout, "Passphrase for the fictional first administrator (not shown): ");
    const second = await hiddenPrompt(stdin, stdout, "Enter it again: ");
    if (first !== second) throw new InitializationRefused("The two entries did not match. Nothing was written.");
    return first;
  };
}

// `connect(url)` returns a Prisma client for the target (src/db.js createPrismaClient in the real command).
export async function runCommand({ argv, env, stdin, stdout, stderr, connect, clock }) {
  let options;
  let target;
  try {
    options = parseArguments(argv);
    if (options.help) {
      stdout.write(`${USAGE}\n`);
      return 0;
    }
    target = readTarget(env, options.target);
  } catch (error) {
    if (!(error instanceof CommandRefused)) throw error;
    stderr.write(`Hosted demo initialization refused: ${error.message}\nNothing was written.\n`);
    return 2;
  }
  stdout.write(`Hosted fictional demonstration initialization${options.check ? " (check only; nothing will be written)" : ""}. Target database: ${target.database}.\n`);
  let db;
  try {
    db = await connect(target.url);
    const report = await initializeHostedDemo({ db, readAdminPassword: passphraseReader(stdin, stdout), check: options.check, ...(clock && { clock }) });
    stdout.write(`${reportLines(report).join("\n")}\n`);
    return report.problems.length > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof InitializationRefused) {
      stderr.write(`Hosted demo initialization refused: ${error.message}\n`);
    } else {
      // Name and code only: driver messages can include connection details.
      stderr.write(`Hosted demo initialization could not complete (${error?.name ?? "Error"}${error?.code ? `, ${error.code}` : ""}). A baseline transaction that did not finish was rolled back; run the command again (or with --check) to see the database's state.\n`);
    }
    return 1;
  }
}
