// Entry point: `npm start` (or `npm run dev`). Loads .env through Node's
// --env-file-if-exists flag in the npm scripts; hosting variables win.
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { loadConfig, ConfigError, privateStorageProblem } from "./config.js";
import { createLogger } from "./logger.js";
import { createDatabase } from "./db.js";
import { createApp } from "./app.js";
import { createParticipantAuth } from "./auth/participant-auth.js";
import { createDatabaseParticipantStore } from "./auth/database-store.js";
import { createParticipantEnrollment } from "./auth/participant-enrollment.js";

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
// The fictional demo catalog is loaded only when selected (never in
// production; configuration refuses that combination).
const catalog =
  config.catalogSource === "demo"
    ? (await import("./catalog/demo-catalog.js")).createDemoCatalog()
    : (await import("./catalog/database-catalog.js")).createDatabaseCatalog(database.getClient);
const participantStore = config.catalogSource === "demo"
  ? await (await import("./auth/demo-store.js")).createDemoParticipantStore(config.demoPasswords)
  : createDatabaseParticipantStore(database.getClient);
const participantAuth = createParticipantAuth(participantStore, { isDemo: config.catalogSource === "demo" });
const participantEnrollment = createParticipantEnrollment(participantStore);
const demoEnrollmentStaff = config.demoEnrollmentStaffPassword
  ? await (await import("./auth/demo-enrollment-staff.js")).createDemoEnrollmentStaff(participantStore, config.demoEnrollmentStaffPassword)
  : null;
const app = createApp({ config, logger, checkDatabase: database.check, catalog, participantAuth, participantEnrollment, demoEnrollmentStaff });
const server = createServer(app);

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
  });
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("Shutting down", { signal });
  const forceExit = setTimeout(() => process.exit(1), 10000);
  forceExit.unref();
  server.close(async () => {
    await database.disconnect();
    process.exit(0);
  });
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
