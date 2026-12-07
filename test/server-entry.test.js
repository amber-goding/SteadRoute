// Starts the real entry point (src/server.js) as a child process with a
// minimal, explicit environment, so no developer .env or shell variable
// leaks into the result.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROJECT_ROOT } from "../src/config.js";
import { DEMO_DOC_NUMBER, DEMO_FACILITIES } from "../src/auth/demo-store.js";

function baseEnv(extra) {
  const env = { PATH: process.env.PATH };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  return { ...env, ...extra };
}

function startEntry(env) {
  const child = spawn(process.execPath, ["src/server.js"], { cwd: PROJECT_ROOT, env: baseEnv(env), stdio: ["ignore", "pipe", "pipe"] });
  const output = { stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("data", (chunk) => (output.stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => (output.stderr += chunk));
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, output, exited };
}

async function waitFor(predicate, { timeoutMs = 15000, intervalMs = 50 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("Timed out waiting for condition");
}

describe("entry point", () => {
  it("binds the fictional DOC workstation and outside entry separately in the normal app", async () => {
    const storage = mkdtempSync(path.join(os.tmpdir(), "steadroute-entry-"));
    const password = randomBytes(20).toString("hex");
    const { child, output, exited } = startEntry({
      PORT: "0", DEMO_WORKSTATION_PORT: "0", DEMO_ENROLLMENT_STAFF_PASSWORD: password, PRIVATE_STORAGE_DIR: storage,
    });
    try {
      const urlFrom = (message) => waitFor(() => output.stdout.split("\n").filter(Boolean)
        .map((line) => JSON.parse(line)).find((entry) => entry.message === message)?.url);
      const outside = await urlFrom("SteadRoute listening");
      const signIn = await urlFrom("Fictional DOC workstation listening");
      assert.notEqual(new URL(signIn).origin, outside);
      const page = await fetch(signIn);
      const csrf = (await page.text()).match(/name="csrf" value="([a-f0-9]+)"/)[1];
      const signedIn = await fetch(signIn, {
        method: "POST", redirect: "manual", headers: { Cookie: page.headers.getSetCookie()[0].split(";")[0] },
        body: new URLSearchParams({ email: "coiii@saguaro.example", password, csrf }),
      });
      assert.equal(signedIn.headers.get("location"), "/staff/queue");
      const cookie = signedIn.headers.getSetCookie().find((value) => value.startsWith("demo-doc-steadroute-professional=")).split(";")[0];
      const queue = (origin) => fetch(new URL("/staff/queue", origin), { headers: { Cookie: cookie } });
      assert.match(await (await queue(signIn)).text(), /Saguaro example 01/);
      assert.equal((await queue(outside)).status, 403);
      assert.ok(!output.stdout.includes(password));
    } finally {
      child.kill();
      await exited;
      rmSync(storage, { recursive: true, force: true });
    }
  });

  it("starts, serves the homepage and health, and creates private storage", async () => {
    const storage = path.join(mkdtempSync(path.join(os.tmpdir(), "steadroute-entry-")), "private");
    const { child, output } = startEntry({ NODE_ENV: "development", PORT: "0", HOST: "127.0.0.1", PRIVATE_STORAGE_DIR: storage });
    try {
      const listening = await waitFor(() =>
        output.stdout
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
          .find((entry) => entry.message === "SteadRoute listening"),
      );
      assert.equal(listening.database, "not configured");
      assert.match(listening.url, /^http:\/\/127\.0\.0\.1:\d+$/);

      const home = await fetch(`${listening.url}/`);
      assert.equal(home.status, 200);
      assert.match(await home.text(), /Participant access/);
      const health = await fetch(`${listening.url}/health`);
      assert.equal(health.status, 200);
      assert.deepEqual(await health.json(), { status: "ok", checks: { database: { status: "skipped", reason: "DATABASE_URL is not configured" } } });
      assert.ok(existsSync(storage), "private storage directory created at startup");

      // Request logs carry the path but never the query string.
      await fetch(`${listening.url}/?doc=000417A`);
      await waitFor(() => output.stdout.includes('"path":"/"'));
      assert.ok(!output.stdout.includes("000417A"), "query strings are not logged");
    } finally {
      child.kill();
      rmSync(path.dirname(storage), { recursive: true, force: true });
    }
  });

  it("starts participant access through the normal server entry point with an optional demo passphrase", async () => {
    const storage = mkdtempSync(path.join(os.tmpdir(), "steadroute-entry-"));
    const secret = `demo ${randomBytes(16).toString("hex")}`;
    const { child, output } = startEntry({ PORT: "0", PRIVATE_STORAGE_DIR: storage, DEMO_SAGUARO_PASSWORD: secret });
    try {
      const listening = await waitFor(() => output.stdout.split("\n").filter(Boolean)
        .map((line) => JSON.parse(line)).find((entry) => entry.message === "SteadRoute listening"));
      const url = `${listening.url}/participant/sign-in/${DEMO_FACILITIES[0].id}`;
      const form = await fetch(url);
      const csrf = (await form.text()).match(/name="csrf" value="([a-f0-9]{64})"/)?.[1];
      assert.ok(csrf);
      const response = await fetch(url, {
        method: "POST", redirect: "manual", headers: { Cookie: form.headers.get("set-cookie").split(";")[0] },
        body: new URLSearchParams({ csrf, docNumber: DEMO_DOC_NUMBER, password: secret }),
      });
      assert.equal(response.status, 303);
      const session = response.headers.getSetCookie().find((cookie) => /^steadroute-participant=[\w-]{43};/.test(cookie));
      const workspace = await fetch(`${listening.url}/participant`, { headers: { Cookie: session.split(";")[0] } });
      assert.equal(workspace.status, 200);
      assert.match(await workspace.text(), /My workspace/);
      assert.ok(!(output.stdout + output.stderr).includes(secret));
    } finally {
      child.kill();
      rmSync(storage, { recursive: true, force: true });
    }
  });

  it("refuses to start with invalid configuration and never prints secret values", async () => {
    const secret = "topsecret-value-123";
    const { output, exited } = startEntry({ PORT: "not-a-port", DATABASE_URL: `mysql://admin:${secret}@db.invalid/app` });
    const code = await exited;
    assert.equal(code, 1);
    assert.match(output.stderr, /SteadRoute could not start/);
    assert.match(output.stderr, /PORT must be a whole number/);
    assert.match(output.stderr, /DATABASE_URL must use the postgresql:\/\/ scheme/);
    assert.ok(!(output.stderr + output.stdout).includes(secret));
  });

  it("refuses to start in production without a database", async () => {
    const { output, exited } = startEntry({ NODE_ENV: "production", PORT: "0" });
    assert.equal(await exited, 1);
    assert.match(output.stderr, /DATABASE_URL is required when NODE_ENV is production/);
  });

  it("exits with a clear log entry when the port is already in use", async () => {
    const blocker = createServer();
    await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const { port } = blocker.address();
    const storage = mkdtempSync(path.join(os.tmpdir(), "steadroute-entry-"));
    try {
      const { output, exited } = startEntry({ PORT: String(port), HOST: "127.0.0.1", PRIVATE_STORAGE_DIR: storage });
      assert.equal(await exited, 1);
      const entry = output.stderr
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
        .find((e) => e.message === "Server could not start");
      assert.equal(entry?.errorCode, "EADDRINUSE");
    } finally {
      blocker.close();
      rmSync(storage, { recursive: true, force: true });
    }
  });
});
