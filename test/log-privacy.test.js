// Regression: logs must never contain error messages, query strings or
// connection details. Logs keep the error name, code, call-site frames and a
// request reference.
import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { startTestServer, captureLogger, testConfig } from "./helpers.js";
import { stackFrames, safeErrorFields } from "../src/log-safety.js";
import { createDatabase } from "../src/db.js";
import { loadConfig, PROJECT_ROOT } from "../src/config.js";

const SECRET = "pw-should-never-be-logged-7731";
const PERSON = "Jordan Example";
const DOC = "000417A";

describe("log privacy", () => {
  let server;
  let capture;
  let consoleError;

  before(async () => {
    capture = captureLogger();
    // Development environment on purpose: Express's own default error
    // logging is active outside "test", so a fallback to it would show up.
    consoleError = mock.method(console, "error", () => {});
    server = await startTestServer({
      config: testConfig({ NODE_ENV: "development" }),
      logger: capture.logger,
      extraRoutes(app) {
        app.get("/__test/failure", () => {
          throw new Error(`Lookup failed for ${PERSON} (${DOC}) using postgresql://app:${SECRET}@db.invalid/app`);
        });
        app.get("/__test/async-failure", async () => {
          await Promise.resolve();
          throw Object.assign(new Error(`async ${SECRET}`), { code: "E_SIMULATED" });
        });
        app.get("/__test/after-headers", (req, res) => {
          res.status(200).type("text/plain").write("partial response");
          throw new Error(`late failure ${SECRET} ${PERSON}`);
        });
      },
    });
  });

  after(async () => {
    consoleError.mock.restore();
    await server.close();
  });

  const allLogs = () => capture.lines.join("");

  it("logs the reference, name and frames of a failure but never its message", async () => {
    const res = await fetch(`${server.baseUrl}/__test/failure?doc=${DOC}&name=${encodeURIComponent(PERSON)}`);
    assert.equal(res.status, 500);
    const reference = res.headers.get("x-request-id");
    const entry = capture.entries().find((e) => e.message === "Unhandled request error" && e.requestId === reference);
    assert.ok(entry, "failure logged under the page reference");
    assert.equal(entry.errorName, "Error");
    assert.equal(entry.path, "/__test/failure", "path without the query string");
    assert.ok(Array.isArray(entry.stackFrames) && entry.stackFrames.length > 0, "call-site frames kept for debugging");
    assert.ok(entry.stackFrames.every((frame) => frame.startsWith("at ")));
    assert.ok(!("stack" in entry) && !("errorMessage" in entry), "no raw stack or message field");
    for (const forbidden of [SECRET, PERSON, DOC, "postgresql://"]) {
      assert.ok(!allLogs().includes(forbidden), `logs must not contain ${forbidden}`);
    }
  });

  it("keeps an error code but not the message for async failures", async () => {
    const res = await fetch(`${server.baseUrl}/__test/async-failure`);
    assert.equal(res.status, 500);
    const entry = capture.entries().find((e) => e.requestId === res.headers.get("x-request-id") && e.message === "Unhandled request error");
    assert.equal(entry.errorCode, "E_SIMULATED");
    assert.ok(!allLogs().includes(SECRET));
  });

  it("handles failures after headers were sent without Express's default full-error logging", async () => {
    // The handler closes the connection. Depending on timing the client sees
    // either a truncated body or a closed socket, never a completed response.
    const result = await fetch(`${server.baseUrl}/__test/after-headers`).then(
      (res) => res.text().then(() => "completed", () => "cut off"),
      () => "cut off",
    );
    assert.equal(result, "cut off", "a partly sent response is not completed as if successful");
    const entry = capture.entries().find((e) => e.message === "Request failed after the response started");
    assert.ok(entry, "logged by SteadRoute's handler");
    assert.ok(entry.stackFrames.length > 0);
    assert.ok(!allLogs().includes(SECRET) && !allLogs().includes(PERSON));
    const consoleOutput = consoleError.mock.calls.map((call) => call.arguments.map(String).join(" ")).join("\n");
    assert.ok(!consoleOutput.includes(SECRET), "Express default handler did not print the error");
    assert.equal(consoleError.mock.callCount(), 0, "nothing written through console.error");
  });

  it("never logs database connection details when the health check fails", async () => {
    const dbCapture = captureLogger();
    const database = createDatabase(loadConfig({ NODE_ENV: "test", DATABASE_URL: `postgresql://nobody:${SECRET}@127.0.0.1:1/none` }), dbCapture.logger);
    try {
      assert.deepEqual(await database.check({ timeoutMs: 3000 }), { status: "fail" });
    } finally {
      await database.disconnect();
    }
    const logged = dbCapture.lines.join("");
    assert.match(logged, /Database health check failed/);
    assert.ok(!logged.includes(SECRET) && !logged.includes("nobody") && !logged.includes("127.0.0.1:1"));
  });
});

describe("stack frame extraction", () => {
  it("drops multi-line messages even when a line looks like a frame", () => {
    const error = new Error(`first line\n    at fake (${SECRET}.js:1:1)\nthird ${PERSON}`);
    const frames = stackFrames(error);
    assert.ok(frames.length > 0);
    assert.ok(frames.every((frame) => !frame.includes(SECRET) && !frame.includes(PERSON)));
  });

  it("makes frames relative to the project so local account paths are not logged", () => {
    const frames = stackFrames(new Error("x"));
    assert.ok(frames.some((frame) => frame.includes("/test/log-privacy.test.js") || frame.includes("\\test\\log-privacy.test.js")));
    assert.ok(frames.every((frame) => !frame.includes(PROJECT_ROOT) && !frame.includes(PROJECT_ROOT.replaceAll("\\", "/"))));
  });

  it("tolerates values that are not errors", () => {
    assert.deepEqual(safeErrorFields("plain string"), { errorName: "string", errorCode: undefined, stackFrames: [] });
    assert.deepEqual(stackFrames(null), []);
  });
});
