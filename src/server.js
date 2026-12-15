// Entry point: `npm start` (or `npm run dev`). Loads .env through Node's
// --env-file-if-exists flag in the npm scripts; hosting variables win.
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { loadConfig, ConfigError, privateStorageProblem } from "./config.js";
import { createLogger } from "./logger.js";
import { createDatabase } from "./db.js";
import { createApp } from "./app.js";
import { createParticipantAuth } from "./auth/participant-auth.js";
import { createParticipantEnrollment } from "./auth/participant-enrollment.js";
import { participantCookies } from "./auth/participant-cookies.js";
import { createSavedPrograms } from "./participant/saved-programs.js";
import { createProfessionalAuth } from "./auth/professional-auth.js";
import { createProfessionalDatabaseStore } from "./auth/professional-database.js";
import { createDatabaseServices } from "./services.js";
import { startDeliverySchedule } from "./delivery/schedule.js";

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  if (error instanceof ConfigError) {
    process.stderr.write(`SteadRoute could not start.\n${error.message}\nSee .env.example for the expected variables.\n`);
    process.exit(1);
  }
  throw error;
}

const logger = createLogger();
mkdirSync(config.privateStorageDir, { recursive: true });
// Re-check the physical location now that the directory exists, in case a
// link or junction appeared between validation and creation.
const storageProblem = privateStorageProblem(config.privateStorageDir);
if (storageProblem) {
  process.stderr.write(`SteadRoute could not start.\nInvalid configuration:\n  - ${storageProblem}\n`);
  process.exit(1);
}

const database = createDatabase(config, logger);
// Hosted fictional demonstration: refuse to serve unless every checked-in migration is applied and every record is
// fictional. A database that cannot be checked also stops startup; the host's restart policy retries.
let checkHosted;
if (config.isHostedDemo) {
  const { hostedStartupProblems, createHostedHealthChecks } = await import("./hosted/checks.js");
  const problems = await hostedStartupProblems(database.getClient, { logger });
  if (problems.length > 0) {
    process.stderr.write(`SteadRoute could not start.\nHosted fictional demonstration guard:\n${problems.map((problem) => `  - ${problem}`).join("\n")}\n`);
    await database.disconnect();
    process.exit(1);
  }
  checkHosted = createHostedHealthChecks(database.getClient, { logger });
}
const mfaKey = config.professionalMfaKey ? Buffer.from(config.professionalMfaKey, "base64url") : null;
let built;
if (config.catalogSource === "demo") {
  // The fictional demo catalog and in-memory participant store are loaded only when selected (never in production;
  // configuration refuses that combination). Unchanged by the shared database builder.
  // The demonstration presents the core fictional programs plus the additional fictional listings.
  const { extended } = await import("../prisma/seed-data-extended.js");
  const catalog = (await import("./catalog/demo-catalog.js")).createDemoCatalog({ data: extended });
  const participantStore = await (await import("./auth/demo-store.js")).createDemoParticipantStore(config.demoPasswords);
  const participantAuth = createParticipantAuth(participantStore, { isDemo: true });
  const participantEnrollment = createParticipantEnrollment(participantStore);
  const savedPrograms = createSavedPrograms({ store: participantStore, auth: participantAuth, catalog, cookies: participantCookies(config), logger });
  let professionalAuth = null;
  if (config.demoEnrollmentStaffPassword) {
    const { createDemoProfessionalStore } = await import("./auth/professional-demo.js");
    const store = await createDemoProfessionalStore(config.demoEnrollmentStaffPassword, participantStore.consumeAttempt);
    professionalAuth = createProfessionalAuth(store, { isDemo: true, workstationOnly: true });
  } else if (mfaKey) {
    const store = createProfessionalDatabaseStore(database.getClient, participantStore.consumeAttempt);
    professionalAuth = createProfessionalAuth(store, { key: mfaKey });
  }
  built = { catalog, participantAuth, participantEnrollment, savedPrograms, professionalAuth };
} else if (config.isHostedDemo) {
  // Every database-backed service from the one Prisma client (plan H2), with the surface's own sign-in rules and, on the
  // DOC address, the presenter-authorized workstation grant (H3), and on the web address the presenter mailbox over the
  // simulated outbox (H5). src/app.js decides what each surface mounts; participant activation on doc waits for H6.
  const { createHostedServices } = await import("./hosted/services.js");
  try {
    built = await createHostedServices({ config, getClient: database.getClient, db: await database.getClient(), logger });
  } catch (error) {
    // Name and code only: driver messages can include connection details.
    logger.error("Hosted services could not be composed", { errorName: error?.name, errorCode: error?.code });
    process.stderr.write("SteadRoute could not start.\nThe hosted services could not be composed from the database.\n");
    await database.disconnect();
    process.exit(1);
  }
} else {
  // Standard: the catalog, participant access and saved programs, and MFA professional sign-in when its key is set.
  // The workspaces and enrollment are not composed here; src/app.js serves them only in the local demonstrations.
  built = createDatabaseServices({ getClient: database.getClient, cookies: participantCookies(config), logger, mfaKey });
}
const { professionalAuth } = built;
const services = { config, logger, checkDatabase: database.check, checkHosted, ...built };
const server = createServer(createApp(services));
const workstation = professionalAuth?.workstationOnly
  ? createServer(createApp({ ...services, approvedDemoWorkstation: true }))
  : null;

server.on("error", (error) => {
  logger.error("Server could not start", { errorName: error.name, errorCode: error.code });
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const { port } = server.address();
  logger.info("SteadRoute listening", {
    url: `http://${config.host}:${port}`,
    environment: config.nodeEnv,
    database: database.configured ? "configured" : "not configured",
    catalog: config.catalogSource === "demo" ? "fictional demo fixtures" : "database",
    ...(config.isHostedDemo && { profile: config.deploymentProfile, surface: config.hostedSurface }),
  });
});
if (workstation) {
  workstation.on("error", (error) => {
    logger.error("Demo workstation could not start. Check DEMO_WORKSTATION_PORT.", { errorCode: error.code });
    process.exit(1);
  });
  workstation.listen(config.demoWorkstationPort, "127.0.0.1", () => {
    logger.info("Fictional DOC workstation listening", { url: `http://127.0.0.1:${workstation.address().port}/professional/sign-in` });
  });
}

// Approved applications and questions are delivered by the database-backed delivery step; this timer retries the held and
// backing-off ones (src/delivery/schedule.js). Only where the staff workspaces are composed.
const stopDeliverySchedule = built.staffWorkspaces?.deliverDue ? startDeliverySchedule({ deliverDue: built.staffWorkspaces.deliverDue, logger }) : () => {};

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  stopDeliverySchedule();
  logger.info("Shutting down", { signal });
  const forceExit = setTimeout(() => process.exit(1), 10000);
  forceExit.unref();
  const listeners = workstation ? [server, workstation] : [server];
  Promise.all(listeners.map((listener) => new Promise((resolve) => listener.close(resolve)))).then(async () => {
    await database.disconnect();
    process.exit(0);
  });
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
