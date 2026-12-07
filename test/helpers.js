import { createServer, request } from "node:http";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import { createApp } from "../src/app.js";
import { createDemoCatalog } from "../src/catalog/demo-catalog.js";

export const SKIPPED_DATABASE = Object.freeze({ status: "skipped", reason: "DATABASE_URL is not configured" });

export function testConfig(overrides = {}) {
  return loadConfig({ NODE_ENV: "test", ...overrides });
}

export function captureLogger() {
  const lines = [];
  const sink = {
    write(chunk) {
      lines.push(String(chunk));
      return true;
    },
  };
  return { logger: createLogger({ stdout: sink, stderr: sink }), lines, entries: () => lines.map((line) => JSON.parse(line)) };
}

export async function startTestServer({ checkDatabase = async () => SKIPPED_DATABASE, extraRoutes, logger, config, catalog, participantAuth, participantEnrollment, savedPrograms, professionalAuth, professionalEnrollment, staffWorkspaces, providerWorkspaces, approvedDemoWorkstation = false } = {}) {
  const app = createApp({
    config: config ?? testConfig(),
    logger: logger ?? createLogger({ silent: true }),
    checkDatabase,
    catalog: catalog ?? createDemoCatalog(),
    participantAuth,
    participantEnrollment,
    savedPrograms,
    professionalAuth,
    professionalEnrollment,
    staffWorkspaces,
    providerWorkspaces,
    approvedDemoWorkstation,
    extraRoutes,
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    port,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

// Sends a path exactly as written. fetch() normalizes "../" and "%2e%2e",
// which would hide traversal attempts from the server under test.
export function rawGet(port, rawPath, headers) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: rawPath, method: "GET", headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
}
