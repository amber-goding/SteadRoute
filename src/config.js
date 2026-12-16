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
export const STANDARD_PROFILE = "standard";
export const HOSTED_DEMO_PROFILE = "hosted-fictional-demo";
const DEPLOYMENT_PROFILES = [STANDARD_PROFILE, HOSTED_DEMO_PROFILE];
// web: the public demonstration address. doc: the simulated approved DOC workstation address. Chosen only by this
// server setting, never by anything in a request.
export const HOSTED_SURFACES = Object.freeze(["web", "doc"]);
const LOOPBACK_DATABASE_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

// The hosted fictional demonstration's database TLS rule (deployment plan H1), shared by the hosted profile's
// configuration check and the H4 initialization command (scripts/lib/hosted-init-command.js). `url` is a parsed
// postgresql:// URL. A database on this computer may omit TLS only when the URL's host is loopback and no `host` or
// `hostaddr` query value overrides it (the driver connects to a `host` query value instead of the URL's host). Any
// other target needs exactly one `sslmode`, spelled `verify-full`: the driver verifies the certificate and host name for
// that mode, and silently uses the last of repeated values, so a repeated or differently spelled mode is refused.
export function hostedDatabaseTlsAccepted(url) {
  const params = url.searchParams;
  const loopback = LOOPBACK_DATABASE_HOSTS.includes(url.hostname.toLowerCase()) && !params.has("host") && !params.has("hostaddr");
  const sslModes = params.getAll("sslmode");
  return loopback || (sslModes.length === 1 && sslModes[0] === "verify-full");
}
// Each hosted surface holds only its own secret: the presenter console key on web (deployment plan H5) and the DOC
// workstation setup secret on doc (H3). Neither grants an application role.
export const SURFACE_SECRETS = Object.freeze({ web: "HOSTED_DEMO_PRESENTER_KEY", doc: "HOSTED_DEMO_WORKSTATION_SECRET" });
const MIN_SECRET_LENGTH = 32;
const MAX_SECRET_LENGTH = 512;
const MIN_SECRET_VARIETY = 12;

// A problem message for a surface secret, or null. Names the variable and the rule, never the value.
function surfaceSecretProblem(name, value, others) {
  if (value.length < MIN_SECRET_LENGTH || value.length > MAX_SECRET_LENGTH) return `${name} must contain ${MIN_SECRET_LENGTH} to ${MAX_SECRET_LENGTH} characters.`;
  if (!/^[!-~]+$/.test(value)) return `${name} must use visible ASCII characters only, without spaces.`;
  if (new Set(value).size < MIN_SECRET_VARIETY) return `${name} looks too repetitive; generate a random value (for example 32 random bytes in base64url).`;
  if (others.some((other) => other === value)) return `${name} must differ from PROFESSIONAL_MFA_KEY and every other secret.`;
  return null;
}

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
// created at startup, and (with its own label) for the local rehearsal folder
// (scripts/lib/rehearsal-paths.js).
export function privateStorageProblem(storageDir, label = "PRIVATE_STORAGE_DIR") {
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
      return `${label} could not be verified: its physical location could not be resolved (${error.reason}). Use an accessible directory without broken links.`;
    }
    throw error;
  }
  try {
    if (!statSync(physical).isDirectory()) return `${label} must be a directory, not a file.`;
  } catch (error) {
    if (error?.code !== "ENOENT") return `${label} could not be verified (${error?.code ?? "stat failed"}).`;
    // Not created yet: physicalPath already verified its existing ancestor.
  }
  for (const candidate of [lexical, physical]) {
    if (publicDirs.some((dir) => isInside(candidate, dir) || isInside(dir, candidate))) {
      return `${label} must be outside the public assets directory and must not contain it (links and junctions are followed).`;
    }
    if (viewDirs.some((dir) => isInside(candidate, dir))) {
      return `${label} must be outside the views directory (links and junctions are followed).`;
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

  let deploymentProfile = STANDARD_PROFILE;
  if (present(env.DEPLOYMENT_PROFILE)) {
    if (DEPLOYMENT_PROFILES.includes(env.DEPLOYMENT_PROFILE)) deploymentProfile = env.DEPLOYMENT_PROFILE;
    else problems.push(`DEPLOYMENT_PROFILE must be one of: ${DEPLOYMENT_PROFILES.join(", ")}.`);
  }
  const isHostedDemo = deploymentProfile === HOSTED_DEMO_PROFILE;

  let databaseUrl = null;
  let parsedDatabaseUrl = null;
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
        parsedDatabaseUrl = parsed;
      } else {
        problems.push("DATABASE_URL must use the postgresql:// scheme.");
      }
    }
  } else if (isProduction) {
    problems.push("DATABASE_URL is required when NODE_ENV is production.");
  }

  // The hosted fictional demonstration: two Railway services (web and doc) from one image on one fictional database.
  // It keeps every production protection and adds its own requirements. Startup also refuses non-fictional records and
  // an unmigrated database (src/hosted/checks.js); those need the database, so they are not configuration checks.
  let hostedSurface = null;
  let surfaceSecret = null;
  if (isHostedDemo) {
    if (nodeEnv !== "production") problems.push(`DEPLOYMENT_PROFILE=${HOSTED_DEMO_PROFILE} requires NODE_ENV=production.`);
    if (!present(env.HOSTED_DEMO_SURFACE)) {
      problems.push(`HOSTED_DEMO_SURFACE is required with DEPLOYMENT_PROFILE=${HOSTED_DEMO_PROFILE} (one of: ${HOSTED_SURFACES.join(", ")}).`);
    } else if (!HOSTED_SURFACES.includes(env.HOSTED_DEMO_SURFACE)) {
      problems.push(`HOSTED_DEMO_SURFACE must be one of: ${HOSTED_SURFACES.join(", ")}.`);
    } else {
      hostedSurface = env.HOSTED_DEMO_SURFACE;
    }
    if (!present(env.PROFESSIONAL_MFA_KEY)) problems.push(`PROFESSIONAL_MFA_KEY is required with DEPLOYMENT_PROFILE=${HOSTED_DEMO_PROFILE}.`);
    if (hostedSurface) {
      const required = SURFACE_SECRETS[hostedSurface];
      const other = SURFACE_SECRETS[hostedSurface === "web" ? "doc" : "web"];
      if (!present(env[required])) {
        problems.push(`${required} is required on the ${hostedSurface} surface.`);
      } else {
        const problem = surfaceSecretProblem(required, env[required], [env.PROFESSIONAL_MFA_KEY, env.DATABASE_URL]);
        if (problem) problems.push(problem);
        else surfaceSecret = env[required];
      }
      if (env[other] !== undefined) problems.push(`${other} belongs only to the ${hostedSurface === "web" ? "doc" : "web"} surface; remove it from this service.`);
    }
    // Local demonstration settings never reach a hosted service, whatever their value. Names only, never values.
    const demoKeys = Object.keys(env).filter((key) => key.startsWith("DEMO_")).sort();
    if (demoKeys.length > 0) {
      problems.push(`DEPLOYMENT_PROFILE=${HOSTED_DEMO_PROFILE} refuses local demonstration settings: remove ${demoKeys.join(", ")}.`);
    }
    // Verified TLS to the database. Only a database on this computer (loopback, no host override) may omit it.
    if (parsedDatabaseUrl) {
      if (!hostedDatabaseTlsAccepted(parsedDatabaseUrl)) {
        problems.push(`DEPLOYMENT_PROFILE=${HOSTED_DEMO_PROFILE} requires DATABASE_URL to use sslmode=verify-full (only a loopback database may omit it).`);
      }
    }
  } else {
    for (const name of ["HOSTED_DEMO_SURFACE", ...Object.values(SURFACE_SECRETS)]) {
      if (present(env[name])) problems.push(`${name} is only valid with DEPLOYMENT_PROFILE=${HOSTED_DEMO_PROFILE}.`);
    }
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
    deploymentProfile,
    isHostedDemo,
    hostedSurface,
    workstationOrigin: hostedSurface === "web" && /^[a-z0-9-]+\.up\.railway\.app$/.test(env.RAILWAY_SERVICE_STEADROUTE_DOC_URL ?? "")
      ? "https://" + env.RAILWAY_SERVICE_STEADROUTE_DOC_URL : null,
    privateStorageDir,
    publicDir: PUBLIC_DIR,
    viewsDir: VIEWS_DIR,
  };
  // Non-enumerable so that logging or serializing the config never prints it.
  Object.defineProperty(config, "databaseUrl", { value: databaseUrl, enumerable: false });
  Object.defineProperty(config, "demoPasswords", { value: Object.freeze(demoPasswords), enumerable: false });
  Object.defineProperty(config, "demoEnrollmentStaffPassword", { value: demoEnrollmentStaffPassword, enumerable: false });
  Object.defineProperty(config, "professionalMfaKey", { value: professionalMfaKey, enumerable: false });
  // The hosted surface's own secret: the DOC workstation setup secret on doc (src/hosted/workstation.js, H3), and the
  // presenter mailbox key on web (src/hosted/presenter.js, H5).
  Object.defineProperty(config, "surfaceSecret", { value: surfaceSecret, enumerable: false });
  return Object.freeze(config);
}
