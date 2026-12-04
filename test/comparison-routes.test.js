import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ids } from "../prisma/seed-data.js";
import { createDemoCatalog, DEMO_AS_OF } from "../src/catalog/demo-catalog.js";
import { captureLogger, startTestServer } from "./helpers.js";

const { canyon, riverbend, desert, mesa } = ids.programLocations;
const applied = "place=86442&radius=25&maxWeekly=300&unknownCost=1&sort=cost";
const names = (html) => Array.from(html.matchAll(/class="result-card__title"[^>]*>([^<]+)</g), (match) => match[1]);
const state = (html) => /name="comparison" value="([^"]+)"/.exec(html)?.[1] ?? "";

async function post(server, path, fields) {
  const res = await fetch(server.baseUrl + path, { method: "POST", body: new URLSearchParams(fields), redirect: "manual" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  return res.text();
}

describe("program comparison", () => {
  it("adds three programs, offers an explicit replacement, and returns to the same sorted search", async () => {
    const capture = captureLogger();
    const server = await startTestServer({ logger: capture.logger });
    try {
      const start = await post(server, "/search", Object.fromEntries(new URLSearchParams(applied)));
      const sorted = names(start);
      assert.deepEqual(sorted, ["Riverbend Transition House", "Canyon Path Residence", "Desert Crossing Living", "Mesa Grove House"]);
      let comparison = "";
      for (const toggle of [canyon, riverbend, desert]) {
        comparison = state(await post(server, "/search", { applied, comparison, toggle, intent: "comparison" }));
      }
      const original = [canyon, riverbend, desert].join(",");
      assert.equal(comparison, original);
      const prompt = await post(server, "/search", { applied, comparison, toggle: mesa, intent: "comparison" });
      assert.match(prompt, /Replace a program\?/);
      assert.match(prompt, /replace with <strong>Mesa Grove House/);
      assert.equal(state(prompt), original);
      assert.equal(state(await post(server, "/search", { applied, comparison, intent: "back" })), original);
      const replaced = await post(server, "/search", { applied, comparison, toggle: mesa, replacement: riverbend, intent: "comparison" });
      comparison = [canyon, mesa, desert].join(",");
      assert.equal(state(replaced), comparison);
      const compared = await post(server, "/compare", { applied, comparison });
      assert.match(compared, /3 programs selected/);
      assert.match(compared, /\$210 a week.*billed \$910 per calendar month/s);
      assert.match(compared, /Overnight shifts require staff approval/);
      assert.match(compared, /Not yet confirmed/);
      assert.match(compared, /Reviewed research listing/);
      assert.doesNotMatch(compared, />Riverbend Transition House</);
      const profile = await post(server, "/programs/" + mesa, { applied, comparison, from: "compare" });
      assert.match(profile, /Back to comparison/);
      assert.equal(state(profile), comparison);
      const back = await post(server, "/search", { applied, comparison, intent: "back" });
      assert.equal(state(back), comparison);
      assert.deepEqual(names(back), sorted);
      assert.match(back, /name="maxWeekly"[^>]*value="300"/);
      assert.match(back, /option value="cost" selected/);
      assert.doesNotMatch(capture.lines.join("\n"), /86442|maxWeekly|comparison=/);
    } finally {
      await server.close();
    }
  });

  it("keeps selections through filter changes and profile returns, with removal available outside the current results", async () => {
    const server = await startTestServer();
    try {
      const comparison = [canyon, riverbend].join(",");
      const narrow = "place=86442&radius=25&maxWeekly=150&sort=cost";
      const filtered = await post(server, "/search", { ...Object.fromEntries(new URLSearchParams(narrow)), comparison, intent: "apply" });
      assert.equal(state(filtered), comparison);
      assert.deepEqual(names(filtered), ["Riverbend Transition House"]);
      assert.match(filtered, /Canyon Path Residence\s*<span[^>]*>Outside current filters/);
      assert.match(filtered, /Compare selected/);
      const invalid = await post(server, "/search", { ...Object.fromEntries(new URLSearchParams(narrow)), maxWeekly: "200,0", applied: narrow, comparison });
      assert.equal(state(invalid), comparison);
      assert.deepEqual(names(invalid), names(filtered));
      const profile = await post(server, "/programs/" + riverbend, { applied: narrow, comparison });
      assert.match(profile, /Back to results/);
      assert.equal(state(profile), comparison);
      const removed = await post(server, "/search", { applied: narrow, comparison, remove: canyon, intent: "comparison" });
      assert.equal(state(removed), riverbend);
      assert.doesNotMatch(removed, />Compare selected</);
    } finally {
      await server.close();
    }
  });

  it("requires two current public listings, keeps surviving selections and ignores malformed IDs", async () => {
    const demo = createDemoCatalog();
    const privateName = "Unpublished comparison fixture";
    const catalog = {
      ...demo,
      now: () => DEMO_AS_OF,
      async getProfile(id, options) {
        const profile = await demo.getProfile(id, options);
        if (id === canyon) return { ...profile, listing: { ...profile.listing, status: "DRAFT", programName: privateName } };
        if (id === desert) return { ...profile, listing: { ...profile.listing, lastValidConfirmationAt: new Date("2026-09-25T19:00:00.000Z") } };
        return profile;
      },
    };
    const server = await startTestServer({ catalog });
    try {
      const stale = await post(server, "/compare", { applied, comparison: [canyon, riverbend, desert].join(",") });
      assert.match(stale, /One or more selected programs are no longer available/);
      assert.match(stale, /Choose at least two available programs/);
      assert.match(stale, /Still selected: <strong>Riverbend Transition House/);
      assert.equal(state(stale), riverbend);
      assert.doesNotMatch(stale, /Unpublished comparison fixture|Desert Crossing Living/);
      const tooMany = await post(server, "/compare", { applied, comparison: [canyon, riverbend, desert, mesa].join(",") });
      assert.match(tooMany, /Choose at least two available programs/);
      const two = await post(server, "/compare", { applied, comparison: [riverbend, riverbend, mesa].join(",") });
      assert.match(two, /2 programs selected/);
      assert.equal(state(two), [riverbend, mesa].join(","));
      const direct = await fetch(server.baseUrl + "/compare");
      assert.match(await direct.text(), /Choose at least two available programs/);
    } finally {
      await server.close();
    }
  });
});
