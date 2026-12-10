import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ids } from "../prisma/seed-data.js";
import { PROJECT_ROOT } from "../src/config.js";
import { MARKER_KIND } from "../scripts/lib/rehearsal.js";
import {
  DESTINATIONS, REHEARSAL_KIND, SECONDARY, chromeUserDataDir, createSwitcherServer, destinationUrl, findChrome, launchArgs, presenterWindowArgs, readChromeProfiles, readRehearsalAddresses,
  resolveProfile,
} from "../scripts/lib/presenter-switcher.js";
import { parseSwitcherArguments, startSwitcher } from "../scripts/lib/presenter-switcher-command.js";

// The presenter's workspace switcher for the local rehearsal (scripts/lib/presenter-switcher.js): its rules for Chrome's
// profile list, the running rehearsal's addresses and the exact Chrome arguments, and its HTTP page with a recorded
// launcher standing in for Chrome. Everything is fictional and local; nothing here starts Chrome.
const SAGUARO = ids.facilities.saguaro;
const PROFILES = { "Profile 1": "SR Participant", "Profile 2": "SR Canyon Path editor", "Profile 3": "SR DOC workstation", "Profile 4": "SR SteadRoute reviewer", Default: "Person 1" };
const FOLDER = Object.fromEntries(Object.entries(PROFILES).map(([folder, name]) => [name, folder]));

function chromeData(profiles = PROFILES, extra = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "steadroute-switcher-chrome-"));
  const cache = Object.fromEntries(Object.entries(profiles).map(([folder, name]) => [folder, { name, gaia_name: "not read", user_name: "not read" }]));
  writeFileSync(path.join(dir, "Local State"), JSON.stringify({ profile: { info_cache: cache }, ...extra }));
  return dir;
}
function rehearsalFolder({ web = "http://127.0.0.1:3100", doc = "http://127.0.0.1:3101", pid = process.pid, kind = REHEARSAL_KIND, write = true } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "steadroute-switcher-rehearsal-"));
  if (write) writeFileSync(path.join(dir, "runtime.json"), JSON.stringify({ kind, web, doc, pid, startedAt: new Date().toISOString() }));
  return dir;
}

describe("switcher rules", () => {
  it("uses the rehearsal's own marker kind", () => assert.equal(REHEARSAL_KIND, MARKER_KIND));

  it("names the four workspaces in the guide's Chrome profiles, with addresses that reuse a session or show the normal sign-in", () => {
    assert.deepEqual(DESTINATIONS.map((d) => [d.label, d.profile, d.entry, d.path]), [
      ["Participant", "SR Participant", "web", "/participant"],
      ["Provider", "SR Canyon Path editor", "web", "/provider"],
      ["DOC workstation", "SR DOC workstation", "doc", "/professional"],
      ["Publication reviewer", "SR SteadRoute reviewer", "web", "/provider/reviews"],
    ]);
    assert.deepEqual(SECONDARY.map((d) => [d.profile, d.entry, d.path]), [["SR Participant", "web", `/participant/sign-in/${SAGUARO}`]]);
    // Each profile name is one of the four the presenter guide has Amber create.
    const guide = readFileSync(path.join(PROJECT_ROOT, "docs", "LOCAL_REHEARSAL.md"), "utf8");
    for (const d of [...DESTINATIONS, ...SECONDARY]) assert.ok(guide.includes(`**${d.profile}**`), d.profile);
  });

  it("opens one address in one existing profile and passes nothing else to Chrome", () => {
    const addresses = { web: "http://127.0.0.1:3100", doc: "http://127.0.0.1:3101" };
    assert.deepEqual(DESTINATIONS.map((d) => launchArgs(FOLDER[d.profile], destinationUrl(addresses, d))), [
      ["--profile-directory=Profile 1", "http://127.0.0.1:3100/participant"],
      ["--profile-directory=Profile 2", "http://127.0.0.1:3100/provider"],
      ["--profile-directory=Profile 3", "http://127.0.0.1:3101/professional"],
      ["--profile-directory=Profile 4", "http://127.0.0.1:3100/provider/reviews"],
    ]);
    // A chosen Chrome data folder is named on every launch, so the profile folder means the profile read from that list.
    assert.deepEqual(launchArgs("Profile 2", "http://127.0.0.1:3100/provider", "D:\\Rehearsal Chrome"), ["--user-data-dir=D:\\Rehearsal Chrome", "--profile-directory=Profile 2", "http://127.0.0.1:3100/provider"]);
    assert.deepEqual(presenterWindowArgs("http://127.0.0.1:3109", "Profile 5", "D:\\Rehearsal Chrome"), ["--user-data-dir=D:\\Rehearsal Chrome", "--profile-directory=Profile 5", "--app=http://127.0.0.1:3109/"]);
    assert.deepEqual(presenterWindowArgs("http://127.0.0.1:3109", null, null), ["--app=http://127.0.0.1:3109/"]);
  });

  it("reads only Chrome's profile names and refuses a missing, duplicated or unreadable profile list", () => {
    const list = readChromeProfiles(chromeData());
    assert.equal(resolveProfile(list, "SR DOC workstation").folder, "Profile 3");
    assert.deepEqual([...list.profiles.keys()].sort(), Object.values(PROFILES).sort(), "only display names are kept");
    assert.match(resolveProfile(list, "SR Presenter").problem, /No Chrome profile is named "SR Presenter"/);
    const twice = readChromeProfiles(chromeData({ ...PROFILES, "Profile 9": "SR Participant" }));
    assert.match(resolveProfile(twice, "SR Participant").problem, /More than one Chrome profile/);
    assert.match(readChromeProfiles(mkdtempSync(path.join(tmpdir(), "steadroute-switcher-empty-"))).problem, /not found/);
    const broken = mkdtempSync(path.join(tmpdir(), "steadroute-switcher-broken-"));
    writeFileSync(path.join(broken, "Local State"), "{ not json");
    assert.match(readChromeProfiles(broken).problem, /could not be read/);
    assert.match(resolveProfile(readChromeProfiles(broken), "SR Participant").problem, /could not be read/);
    // A folder name that isn't a plain profile folder is ignored.
    assert.equal(readChromeProfiles(chromeData({ "..\\elsewhere": "SR Participant" })).profiles.size, 0);
  });

  it("finds Chrome and its profile list in the standard places, or the given ones", () => {
    const env = { LOCALAPPDATA: "C:\\Users\\fictional\\AppData\\Local", ProgramFiles: "C:\\Program Files" };
    assert.equal(chromeUserDataDir({ platform: "win32", env }), path.join(env.LOCALAPPDATA, "Google", "Chrome", "User Data"));
    const found = findChrome({ platform: "win32", env, exists: (file) => file === path.join(env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe") });
    assert.equal(found, path.join(env.ProgramFiles, "Google", "Chrome", "Application", "chrome.exe"));
    assert.equal(findChrome({ platform: "win32", env, exists: () => false }), null);
    assert.equal(findChrome({ override: "D:\\chrome.exe", exists: () => true }), "D:\\chrome.exe");
  });

  it("opens only a running rehearsal's loopback addresses", () => {
    assert.deepEqual(readRehearsalAddresses(rehearsalFolder()), { web: "http://127.0.0.1:3100", doc: "http://127.0.0.1:3101" });
    assert.match(readRehearsalAddresses(rehearsalFolder({ write: false })).problem, /not running/);
    assert.match(readRehearsalAddresses(rehearsalFolder(), { isAlive: () => false }).problem, /not running/);
    for (const over of [{ web: "http://example.org:3100" }, { doc: "https://127.0.0.1:3101" }, { web: "http://localhost:3100" }, { web: "http://127.0.0.1:3100/path" }, { doc: "http://127.0.0.1:0" }]) {
      assert.match(readRehearsalAddresses(rehearsalFolder(over)).problem, /not loopback/, JSON.stringify(over));
    }
    assert.match(readRehearsalAddresses(rehearsalFolder({ kind: "something-else" })).problem, /not a SteadRoute rehearsal/);
  });

  it("never reads the rehearsal's private folder", () => {
    const source = ["lib/presenter-switcher.js", "lib/presenter-switcher-command.js", "switcher.js"].map((file) => readFileSync(path.join(PROJECT_ROOT, "scripts", file), "utf8")).join("\n");
    assert.doesNotMatch(source, /credentials\.txt|secrets\.json|paths\.private|paths\.credentials|paths\.secrets|setupKey|readState|getSetCookie/);
  });
});

// The switcher page with a recorded launcher in place of Chrome.
async function switcher(t, { profiles = chromeData(), folder = rehearsalFolder(), chromePath = "C:\\fictional\\chrome.exe", launched = true } = {}) {
  const calls = [];
  const s = createSwitcherServer({ dataDir: folder, chromePath, readProfiles: () => readChromeProfiles(profiles), launch: async (program, args) => { calls.push([program, args]); return launched; } });
  const origin = await s.listen(0);
  t.after(s.close);
  const get = (headers = {}) => fetch(origin + "/", { headers });
  const tokenOf = async () => /name="token" value="([^"]+)"/.exec(await (await get()).text())[1];
  const open = async (key, { token, headers = {} } = {}) => {
    const response = await fetch(`${origin}/open/${key}`, { method: "POST", body: new URLSearchParams({ token: token ?? await tokenOf() }), headers: { Origin: origin, "Sec-Fetch-Site": "same-origin", ...headers }, redirect: "manual" });
    return { status: response.status, text: await response.text(), headers: response.headers };
  };
  return { origin, calls, get, open, tokenOf, server: s.server };
}

// Sends raw bytes to the switcher and returns its status code (0 when it only closed the connection), so malformed
// requests a normal client would never send can be tried.
function rawRequest(port, text, { abortAfter = false } = {}) {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    let reply = "";
    const done = () => resolve(Number(/^HTTP\/1\.1 (\d{3})/.exec(reply)?.[1] ?? 0));
    socket.setTimeout(5000, () => socket.destroy());
    socket.on("data", (chunk) => (reply += chunk.toString("latin1")));
    socket.on("close", done);
    socket.on("error", () => {});
    socket.write(text, () => { if (abortAfter) setTimeout(() => socket.destroy(), 50); });
  });
}
// Malformed requests: targets that are not a plain path, an unparseable request, tokens that differ in byte length or
// carry broken escapes, an oversized body and a body cut off mid-request.
async function sendMalformed(origin, token) {
  const port = Number(new URL(origin).port);
  const host = `127.0.0.1:${port}`;
  const statuses = {};
  for (const [name, target] of [["absolute", `http://${host}/`], ["broken absolute", "http://[/"], ["asterisk", "*"], ["double slash", "//evil.example/"], ["control", "/open/\x7fprovider"]]) {
    statuses[name] = await rawRequest(port, `GET ${target} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
  }
  statuses.garbage = await rawRequest(port, "\x00\x01\x02 not http at all\r\n\r\n");
  const post = async (body) => (await fetch(`${origin}/open/provider`, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin, "Sec-Fetch-Site": "same-origin" } })).status;
  statuses.wideToken = await post(`token=${encodeURIComponent("\u00e9".repeat(token.length))}`);
  statuses.brokenEscape = await post("token=%E0%A4%A&token=%ZZ");
  statuses.repeatedToken = await post(`token=${"x".repeat(token.length)}&token=${token}`);
  statuses.oversized = await post(`token=${token}&pad=${"y".repeat(4096)}`);
  statuses.cutOff = await rawRequest(port, `POST /open/provider HTTP/1.1\r\nHost: ${host}\r\nOrigin: ${origin}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: 200\r\n\r\ntoken=${token.slice(0, 5)}`, { abortAfter: true });
  return statuses;
}
const REFUSED = Object.freeze({
  absolute: 400, "broken absolute": 400, asterisk: 400, "double slash": 400, control: 400, garbage: 400, wideToken: 403, brokenEscape: 403, repeatedToken: 403, oversized: 413, cutOff: 0,
});

describe("switcher page", () => {
  it("offers the four workspaces on 127.0.0.1, sets no cookie and shows no credential", async (t) => {
    const s = await switcher(t);
    assert.equal(s.server.address().address, "127.0.0.1");
    const response = await s.get();
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.match(response.headers.get("content-security-policy"), /default-src 'none'/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    for (const label of ["Participant", "Provider", "DOC workstation", "Publication reviewer", "Participant sign-in (Saguaro)"]) {
      assert.match(html, new RegExp(`<button type="submit" aria-describedby="[a-z-]+-about">${label.replace(/[()]/g, "\\$&")}</button>`), label);
    }
    assert.doesNotMatch(html, /<button[^>]* disabled/);
    assert.doesNotMatch(html, /password|passphrase|setup key|recovery code/i);
  });

  it("opens each workspace in its own profile, with exactly that profile and address", async (t) => {
    const s = await switcher(t);
    for (const key of ["participant", "provider", "doc", "reviewer", "participant-sign-in"]) {
      const result = await s.open(key);
      assert.equal(result.status, 200, key);
      assert.match(result.text, /Opened .* in the Chrome profile/);
    }
    assert.deepEqual(s.calls.map(([, args]) => args), [
      ["--profile-directory=Profile 1", "http://127.0.0.1:3100/participant"],
      ["--profile-directory=Profile 2", "http://127.0.0.1:3100/provider"],
      ["--profile-directory=Profile 3", "http://127.0.0.1:3101/professional"],
      ["--profile-directory=Profile 4", "http://127.0.0.1:3100/provider/reviews"],
      ["--profile-directory=Profile 1", `http://127.0.0.1:3100/participant/sign-in/${SAGUARO}`],
    ]);
    assert.ok(s.calls.every(([program]) => program === "C:\\fictional\\chrome.exe"));
  });

  it("opens nothing for another site, another host name, a stale page or an unknown workspace", async (t) => {
    const s = await switcher(t);
    const token = await s.tokenOf();
    assert.equal((await s.open("provider", { token: "x".repeat(token.length) })).status, 403);
    assert.equal((await s.open("provider", { token: "" })).status, 403);
    assert.equal((await s.open("provider", { token, headers: { Origin: "https://attacker.example" } })).status, 403);
    assert.equal((await s.open("provider", { token, headers: { "Sec-Fetch-Site": "cross-site" } })).status, 403);
    assert.equal((await s.open("administrator", { token })).status, 404);
    // A request naming another host (DNS rebinding) is refused, for the page too (the page carries the token).
    const port = new URL(s.origin).port;
    const rebound = await new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/", headers: { Host: `attacker.example:${port}` } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on("error", reject);
      req.end();
    });
    assert.equal(rebound, 403);
    assert.equal(s.calls.length, 0, "nothing was opened");
  });

  it("explains instead of opening when a profile is missing, the rehearsal isn't running, Chrome is missing or can't start", async (t) => {
    const noProfile = await switcher(t, { profiles: chromeData({ "Profile 1": "SR Participant" }) });
    const refused = await noProfile.open("reviewer");
    assert.equal(refused.status, 409);
    assert.match(refused.text, /No Chrome profile is named &quot;SR SteadRoute reviewer&quot;/);
    assert.match(await (await noProfile.get()).text(), /<button type="submit" disabled aria-describedby="reviewer-about">/);
    assert.equal(noProfile.calls.length, 0);

    const stopped = await switcher(t, { folder: rehearsalFolder({ write: false }) });
    const notRunning = await stopped.open("participant");
    assert.equal(notRunning.status, 409);
    assert.match(notRunning.text, /The rehearsal is not running/);
    assert.equal(stopped.calls.length, 0);

    const noChrome = await switcher(t, { chromePath: null });
    assert.equal((await noChrome.open("doc")).status, 409);
    assert.equal(noChrome.calls.length, 0);

    const failing = await switcher(t, { launched: false });
    const failed = await failing.open("doc");
    assert.equal(failed.status, 502);
    assert.match(failed.text, /Chrome could not be started/);
  });

  it("refuses malformed requests and keeps running, then still opens a workspace for its own page", async (t) => {
    const s = await switcher(t);
    const token = await s.tokenOf();
    assert.deepEqual(await sendMalformed(s.origin, token), REFUSED);
    assert.equal(s.calls.length, 0, "nothing was opened");
    assert.equal((await s.get()).status, 200, "the page is still served");
    assert.equal((await s.open("provider", { token })).status, 200, "a real button still works");
    assert.equal(s.calls.length, 1);
  });

  it("opens the switcher window and every workspace in the selected Chrome data folder, one profile each", async (t) => {
    const selected = chromeData({ ...PROFILES, "Profile 5": "SR Presenter" });
    const fakeChrome = path.join(mkdtempSync(path.join(tmpdir(), "steadroute-switcher-program-")), "chrome.exe");
    writeFileSync(fakeChrome, "not a program; the launcher is recorded, never run");
    const calls = [];
    const options = parseSwitcherArguments(["--data", rehearsalFolder(), "--port", "0", "--chrome", fakeChrome, "--chrome-data", selected]);
    const started = await startSwitcher(options, { launch: async (program, args) => { calls.push([program, args]); return true; } });
    t.after(started.switcher.close);
    assert.ok(started.lines.includes(`  Chrome data:    ${selected}`));
    // The switcher window: the selected folder's "SR Presenter" profile, as an app window.
    assert.deepEqual(calls, [[fakeChrome, [`--user-data-dir=${selected}`, "--profile-directory=Profile 5", `--app=${started.address}/`]]]);
    // Each workspace: the same selected folder, and that workspace's own profile in it.
    const token = /name="token" value="([^"]+)"/.exec(await (await fetch(started.address + "/")).text())[1];
    const press = (key) => fetch(`${started.address}/open/${key}`, { method: "POST", body: new URLSearchParams({ token }), headers: { Origin: started.address, "Sec-Fetch-Site": "same-origin" } });
    for (const key of ["participant", "provider", "doc", "reviewer"]) assert.equal((await press(key)).status, 200, key);
    assert.deepEqual(calls.slice(1).map(([, args]) => args.slice(0, 2)), [
      [`--user-data-dir=${selected}`, "--profile-directory=Profile 1"],
      [`--user-data-dir=${selected}`, "--profile-directory=Profile 2"],
      [`--user-data-dir=${selected}`, "--profile-directory=Profile 3"],
      [`--user-data-dir=${selected}`, "--profile-directory=Profile 4"],
    ]);
    assert.equal(new URL(calls[3][1][2]).port, "3101", "the DOC button still opens the DOC entry, whose workstation gate is unchanged");

    // A folder without an "SR Presenter" profile: the window opens in that folder's last-used profile.
    const plainDir = chromeData();
    const plain = await startSwitcher({ ...options, chromeData: plainDir }, { launch: async (program, args) => { calls.push([program, args]); return true; } });
    t.after(plain.switcher.close);
    assert.deepEqual(calls.at(-1)[1], [`--user-data-dir=${plainDir}`, `--app=${plain.address}/`]);
  });

  it("starts and stops through the documented command without opening a window", async (t) => {
    const folder = rehearsalFolder();
    const child = spawn(process.execPath, ["scripts/switcher.js", "--data", folder, "--port", "0", "--no-open", "--chrome-data", chromeData()], { cwd: PROJECT_ROOT, stdio: ["pipe", "pipe", "pipe"] });
    t.after(() => child.kill());
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (out += chunk));
    const deadline = Date.now() + 20000;
    while (!/Switcher page:\s+(http:\/\/127\.0\.0\.1:\d+)\//.test(out) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    const origin = /Switcher page:\s+(http:\/\/127\.0\.0\.1:\d+)\//.exec(out)[1];
    const html = await (await fetch(origin + "/")).text();
    assert.match(html, /Rehearsal workspace switcher/);
    // Malformed requests are refused and the command keeps running (an uncaught failure would end this process).
    const token = /name="token" value="([^"]+)"/.exec(html)[1];
    assert.deepEqual(await sendMalformed(origin, token), REFUSED);
    assert.equal(child.exitCode, null, "still running");
    assert.match(await (await fetch(origin + "/")).text(), /Rehearsal workspace switcher/);
    assert.doesNotMatch(out, /password|secret|token/i);
    child.stdin.write("stop\n");
    const code = await new Promise((resolve) => child.on("exit", resolve));
    assert.equal(code, 0);
    assert.match(out, /Switcher stopped\./);
  });
});

