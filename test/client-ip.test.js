// The single client-address helper behind every network rate limit (deployment plan H1, G7). Forwarding headers are
// untrusted in every profile until a trusted ingress is explicitly established and verified; Railway's edge behavior is
// not exercised here and stays unverified until a hosted rehearsal.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import path from "node:path";
import { describe, it, before, after } from "node:test";
import { clientIp } from "../src/client-ip.js";
import { PROJECT_ROOT } from "../src/config.js";
import { createDemoParticipantStore, DEMO_FACILITIES } from "../src/auth/demo-store.js";
import { createParticipantAuth } from "../src/auth/participant-auth.js";
import { hostedTestEnv, startTestServer, testConfig } from "./helpers.js";

const SOCKET = "10.9.8.7";
const fakeRequest = (headers = {}) => ({ headers, socket: { remoteAddress: SOCKET } });
const standard = testConfig();
const hosted = testConfig(hostedTestEnv("web"));
assert.equal(hosted.isHostedDemo, true);

describe("client address helper", () => {
  it("uses the socket address in every profile, whatever forwarding headers claim", () => {
    const claims = [{}, { "x-real-ip": "203.0.113.5" }, { "x-real-ip": "2001:db8::1" }, { "x-forwarded-for": "203.0.113.5" },
      { forwarded: "for=192.0.2.1" }, { "x-forwarded-for": "203.0.113.5", "x-real-ip": "198.51.100.2", forwarded: "for=192.0.2.1" },
      { "x-real-ip": "not-an-address" }, { "x-real-ip": "203.0.113.5, 198.51.100.2" }, { "x-real-ip": "" }];
    for (const headers of claims) assert.equal(clientIp(fakeRequest(headers)), SOCKET, JSON.stringify(headers));
    assert.equal(clientIp({ headers: {}, socket: {} }), "unknown");
  });

  it("is the only source of network addresses in the application code", () => {
    const files = [];
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory() && entry.name !== "generated") walk(full);
        else if (entry.isFile() && entry.name.endsWith(".js")) files.push(full);
      }
    };
    walk(path.join(PROJECT_ROOT, "src"));
    const offenders = files.filter((file) => {
      const source = readFileSync(file, "utf8");
      return /\breq\.ips?\b/.test(source) || /\.(?:set|enable)\(\s*["'`]trust proxy/.test(source) || /["'`]x-(?:forwarded-for|real-ip)["'`]/i.test(source) || /headers\.forwarded\b/.test(source);
    }).map((file) => path.relative(PROJECT_ROOT, file));
    assert.deepEqual(offenders, []);
  });
});

// Real rate limiting through the participant sign-in route: 60 attempts per network address per 15 minutes.
describe("network rate limit keyed by the client address helper", () => {
  const FIXED = new Date("2026-12-08T12:00:00Z");
  const facility = DEMO_FACILITIES[0].id;
  const servers = {};

  before(async () => {
    for (const [name, config, checkHosted] of [
      ["standard", standard, undefined],
      ["hosted", hosted, async () => ({ schema: { status: "pass" }, fictionalData: { status: "pass" } })],
    ]) {
      const store = await createDemoParticipantStore([`fictional ${randomBytes(8).toString("hex")}`, `fictional ${randomBytes(8).toString("hex")}`]);
      const auth = createParticipantAuth(store, { clock: () => FIXED, isDemo: true });
      servers[name] = await startTestServer({ config, checkHosted, participantAuth: auth });
    }
  });
  after(async () => {
    for (const server of Object.values(servers)) await server.close();
  });

  // One sign-in form per server; a failed attempt keeps the same form token. The password is too short to verify, so
  // each attempt consumes the network allowance without a memory-hard check.
  async function signInForm(server) {
    const form = await fetch(`${server.baseUrl}/participant/sign-in/${facility}`);
    const cookie = form.headers.getSetCookie().find((value) => /steadroute-participant-login=/.test(value)).split(";")[0];
    const csrf = (await form.text()).match(/name="csrf" value="([a-f0-9]{64})"/)[1];
    return { cookie, csrf };
  }
  function attempt(server, form, headers = {}) {
    return fetch(`${server.baseUrl}/participant/sign-in/${facility}`, {
      method: "POST", redirect: "manual", headers: { Cookie: form.cookie, ...headers },
      body: new URLSearchParams({ csrf: form.csrf, docNumber: "0000001", password: "short" }),
    }).then(async (response) => { await response.arrayBuffer(); return response.status; });
  }
  // Two separate X-Real-IP header lines on the wire, which Node joins into one value.
  function attemptWithRepeatedHeader(server, form, values) {
    const body = new URLSearchParams({ csrf: form.csrf, docNumber: "0000001", password: "short" }).toString();
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: server.port, method: "POST", path: `/participant/sign-in/${facility}` }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      });
      req.setHeader("Cookie", form.cookie);
      req.setHeader("Content-Type", "application/x-www-form-urlencoded");
      req.setHeader("X-Real-IP", values);
      req.on("error", reject);
      req.end(body);
    });
  }

  it("hosted: every attempt counts against the socket address, so a changing X-Real-IP or X-Forwarded-For cannot escape the limit", async () => {
    const server = servers.hosted;
    const form = await signInForm(server);
    for (let i = 0; i < 60; i += 1) {
      const headers = [{ "X-Real-IP": `203.0.113.${i}` }, { "X-Forwarded-For": `198.51.100.${i}` }, {}][i % 3];
      assert.equal(await attempt(server, form, headers), 401, `attempt ${i + 1}`);
    }
    for (const headers of [{ "X-Real-IP": "203.0.113.250" }, { "X-Forwarded-For": "198.51.100.250" }, { Forwarded: "for=192.0.2.250" }, {}]) {
      assert.equal(await attempt(server, form, headers), 429, JSON.stringify(headers));
    }
    assert.equal(await attemptWithRepeatedHeader(server, form, ["203.0.113.251", "203.0.113.252"]), 429, "a repeated header changes nothing");
  });

  it("standard: every attempt counts against the socket address, whatever forwarding headers claim", async () => {
    const server = servers.standard;
    const form = await signInForm(server);
    for (let i = 0; i < 60; i += 1) {
      const headers = i % 2 === 0 ? { "X-Real-IP": `203.0.113.${i}` } : { "X-Forwarded-For": `198.51.100.${i}` };
      assert.equal(await attempt(server, form, headers), 401, `attempt ${i + 1}`);
    }
    assert.equal(await attempt(server, form, { "X-Real-IP": "203.0.113.200", "X-Forwarded-For": "198.51.100.200" }), 429);
  });
});
