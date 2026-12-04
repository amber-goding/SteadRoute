// Validated runtime configuration. Error messages name the variable and the
// rule, never the supplied value, so connection strings cannot leak to logs.
import { lstatSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validParticipantPassword, validProfessionalPassword } from "./auth/secrets.js";
import { isCommonPassword } from "./auth/password-policy.js";

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PUBLIC_DIR = path.join(PROJECT_ROOT, "public");
export const VIEWS_DIR = path.join(PROJECT_ROOT, "views");

const NODE_ENVS = ["development", "test", "production"];
const CATALOG_SOURCES = ["demo", "database"];

export class ConfigError extends Error {
  constructor(problems) {
    super(`Invalid configuration:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

function isInside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function present(value) {
  return value !== undefined && value !== "";
}

// A path whose physical location cannot be established. Callers must refuse
// it rather than fall back to the lexical path.
export class UnverifiablePathError extends Error {
  constructor(reason) {
    super(`Physical location could not be verified (${reason}).`);
    this.name = "UnverifiablePathError";
    this.reason = reason;
  }
}

// Resolves where a path physically lives, following symbolic links and
// Windows junctions. Only a genuinely absent entry (lstat ENOENT: nothing at
// all, not even a link) counts as a not-yet-created descendant; its nearest
// existing ancestor is resolved and the missing segments are appended,
// because that is where mkdir would create it. Everything else throws
// UnverifiablePathError: a dangling or looping link (lstat succeeds but
// realpath fails), permission or I/O errors, or an existing ancestor that is
// not a directory.
export function physicalPath(target) {
  let current = path.resolve(target);
  const missing = [];
  for (;;) {
    try {
      lstatSync(current);
      break;
    } catch (error) {
      if (error?.code !== "ENOENT") throw new UnverifiablePathError(error?.code ?? "lstat failed");
      const parent = path.dirname(current);
      if (parent === current) throw new UnverifiablePathError("no existing ancestor");
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
  let resolved;
  try {
    resolved = realpathSync.native(current);
  } catch (error) {
    throw new UnverifiablePathError(error?.code ?? "realpath failed");
  }
  if (missing.length > 0) {
    let isDirectory;
    try {
      isDirectory = statSync(resolved).isDirectory();
    } catch (error) {
      throw new UnverifiablePathError(error?.code ?? "stat failed");
    }
    if (!isDirectory) throw new UnverifiablePathError("an existing ancestor is not a directory");
  }
  return path.join(resolved, ...missing);
}

// Checks both the lexical and the physical location against the public and
// views directories. Returns a problem message or null; an unverifiable
// location is a problem, never a pass. Also used after the directory is
// created at startup.
export function privateStorageProblem(storageDir) {
  const lexical = path.resolve(storageDir);
  let physical;
  let publicDirs;
  let viewDirs;
  try {
    physical = physicalPath(storageDir);
    publicDirs = [PUBLIC_DIR, physicalPath(PUBLIC_DIR)];
    viewDirs = [VIEWS_DIR, physicalPath(VIEWS_DIR)];
  } catch (error) {
    if (error instanceof UnverifiablePathError) {
      return `PRIVATE_STORAGE_DIR could not be verified: its physical location could not be resolved (${error.reason}). Use an accessible directory without broken links.`;
    }
    throw error;
  }
  try {
    if (!statSync(physical).isDirectory()) return "PRIVATE_STORAGE_DIR must be a directory, not a file.";
  } catch (error) {
    if (error?.code !== "ENOENT") return `PRIVATE_STORAGE_DIR could not be verified (${error?.code ?? "stat failed"}).`;
    // Not created yet: physicalPath already verified its existing ancestor.
  }
  for (const candidate of [lexical, physical]) {
    if (publicDirs.some((dir) => isInside(candidate, dir) || isInside(dir, candidate))) {
      return "PRIVATE_STORAGE_DIR must be outside the public assets directory and must not contain it (links and junctions are followed).";
    }
    if (viewDirs.some((dir) => isInside(candidate, dir))) {
      return "PRIVATE_STORAGE_DIR must be outside the views directory (links and junctions are followed).";
    }
  }
  return null;
}

export function loadConfig(env = process.env) {
  const problems = [];

  const nodeEnv = present(env.NODE_ENV) ? env.NODE_ENV : "development";
  if (!NODE_ENVS.includes(nodeEnv)) {
    problems.push(`NODE_ENV must be one of: ${NODE_ENVS.join(", ")}.`);
  }
  const isProduction = nodeEnv === "production";

  let port = 3000;
  if (present(env.PORT)) {
    const parsed = /^\d{1,5}$/.test(env.PORT) ? Number(env.PORT) : NaN;
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
      port = parsed;
    } else {
      problems.push("PORT must be a whole number from 0 to 65535 (0 picks a free port).");
    }
  }

  let host = isProduction ? "0.0.0.0" : "127.0.0.1";
  if (present(env.HOST)) {
    if (/\s/.test(env.HOST)) {
      problems.push("HOST must be a hostname or IP address without spaces.");
    } else {
      host = env.HOST;
    }
  }

  let databaseUrl = null;
  if (present(env.DATABASE_URL)) {
    let parsed = null;
    try {
      parsed = new URL(env.DATABASE_URL);
    } catch {
      problems.push("DATABASE_URL is not a valid connection URL.");
    }
    if (parsed) {
      if (parsed.protocol === "postgresql:" || parsed.protocol === "postgres:") {
        databaseUrl = env.DATABASE_URL;
      } else {
        problems.push("DATABASE_URL must use the postgresql:// scheme.");
      }
    }
  } else if (isProduction) {
    problems.push("DATABASE_URL is required when NODE_ENV is production.");
  }

  // Where search reads listings. "demo" serves the fictional fixtures from
  // memory so local demonstrations work without a database; it is refused in
  // production. "database" reads published listings through Prisma.
  let catalogSource = isProduction ? "database" : "demo";
  if (present(env.CATALOG_SOURCE)) {
    if (CATALOG_SOURCES.includes(env.CATALOG_SOURCE)) catalogSource = env.CATALOG_SOURCE;
    else problems.push(`CATALOG_SOURCE must be one of: ${CATALOG_SOURCES.join(", ")}.`);
  }
  if (catalogSource === "demo" && isProduction) {
    problems.push("CATALOG_SOURCE=demo serves fictional fixtures and is for development and tests only; production must use the database.");
  }
  if (catalogSource === "database" && !present(env.DATABASE_URL) && !isProduction) {
    problems.push("CATALOG_SOURCE=database requires DATABASE_URL.");
  }

  const demoPasswordKeys = ["DEMO_SAGUARO_PASSWORD", "DEMO_JUNIPER_PASSWORD"];
  const demoPasswords = demoPasswordKeys.map((key) => present(env[key]) ? env[key] : null);
  if (demoPasswords.some((password) => password !== null) && (isProduction || catalogSource !== "demo")) {
    problems.push("Demo participant passwords may only be set with the local demo catalog.");
  }
  demoPasswords.forEach((password, index) => {
    if (password !== null && !validParticipantPassword(password)) {
      problems.push(`${demoPasswordKeys[index]} must contain 8 to 64 characters.`);
    }
  });
  if (demoPasswords[0] !== null && demoPasswords[0] === demoPasswords[1]) {
    problems.push("The two demo participant passwords must be different.");
  }
  const demoEnrollmentStaffPassword = present(env.DEMO_ENROLLMENT_STAFF_PASSWORD) ? env.DEMO_ENROLLMENT_STAFF_PASSWORD : null;
  const demoWorkstationPort = Number(env.DEMO_WORKSTATION_PORT || 3001);
  if (present(env.DEMO_WORKSTATION_PORT) && (!/^\d{1,5}$/.test(env.DEMO_WORKSTATION_PORT) || demoWorkstationPort > 65535)) {
    problems.push("DEMO_WORKSTATION_PORT must be a whole number from 0 to 65535.");
  }
  if (demoEnrollmentStaffPassword !== null) {
    if (port !== 0 && port === demoWorkstationPort) problems.push("DEMO_WORKSTATION_PORT must differ from PORT.");
    if (isProduction || catalogSource !== "demo" || !["127.0.0.1", "::1", "localhost"].includes(host)) {
      problems.push("DEMO_ENROLLMENT_STAFF_PASSWORD requires the demo catalog on a local loopback address.");
    }
    if (!validProfessionalPassword(demoEnrollmentStaffPassword)) {
      problems.push("DEMO_ENROLLMENT_STAFF_PASSWORD must contain 12 to 64 characters.");
    } else if (isCommonPassword(demoEnrollmentStaffPassword)) {
      problems.push("DEMO_ENROLLMENT_STAFF_PASSWORD must be a less common passphrase.");
    }
    if (demoPasswords.includes(demoEnrollmentStaffPassword)) {
      problems.push("DEMO_ENROLLMENT_STAFF_PASSWORD must differ from the participant passphrases.");
    }
  }
  const professionalMfaKey = present(env.PROFESSIONAL_MFA_KEY) ? env.PROFESSIONAL_MFA_KEY : null;
  if (professionalMfaKey !== null) {
    const key = Buffer.from(professionalMfaKey, "base64url");
    if (catalogSource !== "database" || key.length !== 32 || key.toString("base64url") !== professionalMfaKey || key.every((byte) => byte === 0)) {
      problems.push("PROFESSIONAL_MFA_KEY requires database mode and a random 32-byte key encoded in base64url.");
    }
  }

  const requestedStorageDir = path.resolve(PROJECT_ROOT, present(env.PRIVATE_STORAGE_DIR) ? env.PRIVATE_STORAGE_DIR : "private-storage");
  const storageProblem = privateStorageProblem(requestedStorageDir);
  if (storageProblem) problems.push(storageProblem);
  // Later storage code uses the physical location that was validated.
  const privateStorageDir = storageProblem ? null : physicalPath(requestedStorageDir);

  if (problems.length > 0) {
    throw new ConfigError(problems);
  }

  const config = {
    nodeEnv,
    isProduction,
    isTest: nodeEnv === "test",
    port,
    demoWorkstationPort,
    host,
    hasDatabase: databaseUrl !== null,
    catalogSource,
    privateStorageDir,
    publicDir: PUBLIC_DIR,
    viewsDir: VIEWS_DIR,
  };
  // Non-enumerable so that logging or serializing the config never prints it.
  Object.defineProperty(config, "databaseUrl", { value: databaseUrl, enumerable: false });
  Object.defineProperty(config, "demoPasswords", { value: Object.freeze(demoPasswords), enumerable: false });
  Object.defineProperty(config, "demoEnrollmentStaffPassword", { value: demoEnrollmentStaffPassword, enumerable: false });
  Object.defineProperty(config, "professionalMfaKey", { value: professionalMfaKey, enumerable: false });
  return Object.freeze(config);
}
