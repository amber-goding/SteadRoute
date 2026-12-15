// The landing page and the layout every page shares (Arizona visual system).
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { startTestServer } from "./helpers.js";
import { ids } from "../prisma/seed-data.js";

const get = async (server, path) => {
  const res = await fetch(`${server.baseUrl}${path}`);
  return { res, html: await res.text() };
};
const post = async (server, path, fields) => {
  const res = await fetch(`${server.baseUrl}${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  return { res, html: await res.text() };
};
const mainText = (html) => (html.match(/<main[\s\S]*?<\/main>/)?.[0] ?? "").replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim();
const cards = (html) => [...html.matchAll(/<h3 class="result-card__title"[^>]*>([^<]+)<\/h3>/g)].map((m) => m[1]);

describe("landing page", () => {
  let server;
  let home;
  before(async () => {
    server = await startTestServer();
    home = (await get(server, "/")).html;
  });
  after(() => server.close());

  it("leads with one headline, and Find housing as the single primary action, wired to the existing search", () => {
    assert.equal((home.match(/<h1[\s>]/g) ?? []).length, 1);
    assert.match(home, /<h1 id="home-heading">A place to land\. <em>A plan to start\.<\/em><\/h1>/);
    assert.match(home, /<form class="search-form search-form--home" action="\/search" method="post"/);
    const primary = [...home.matchAll(/class="button button--primary[^"]*"/g)];
    assert.equal(primary.length, 1, "exactly one primary button on the page");
    assert.match(home, /<button class="button button--primary button--large" type="submit">Find housing<svg/);
    assert.match(home, /<a class="button button--secondary" href="\/search">Browse all programs<\/a>/);
    // The fields keep the order the search has always had, ahead of the button.
    const at = (needle) => home.indexOf(needle);
    const order = ['id="place"', 'id="radius"', 'id="maxWeekly"', 'id="unknownCost"', "Find housing<svg", "Browse all programs"].map(at);
    assert.ok(order.every((n) => n > 0) && order.every((n, i) => i === 0 || n > order[i - 1]), `field order ${order}`);
  });

  it("sends exactly what the form holds to the existing search and lists programs", async () => {
    const form = home.match(/<form class="search-form search-form--home"[\s\S]*?<\/form>/)[0];
    const names = [...form.matchAll(/<(?:input|select)\b[^>]*\bname="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(names, ["place", "radius", "maxWeekly", "unknownCost"]);
    const { res, html } = await post(server, "/search", { place: "86442", radius: "10", maxWeekly: "200" });
    assert.equal(res.status, 200);
    assert.deepEqual(cards(html), ["Canyon Path Residence", "Riverbend Transition House"]);
    const browse = await get(server, "/search");
    assert.equal(cards(browse.html).length, 4, "Browse all programs lists every published program");
  });

  it("names the five planning areas and stays concise", () => {
    const areas = [...home.matchAll(/<li class="area">[\s\S]*?<\/svg>([^<]+)<\/li>/g)].map((m) => m[1]);
    assert.deepEqual(areas, ["Costs", "Work", "Transportation", "Recovery", "Family"]);
    const words = mainText(home).split(" ").length;
    assert.ok(words < 750, `the landing page reads in ${words} words`);
    assert.match(mainText(home), /Where you live shapes what comes next\./);
    assert.match(home, /scattered, incomplete or out of reach/);
  });

  it("promises nothing that is not built", () => {
    const text = mainText(home);
    assert.doesNotMatch(text, /\b(apply now|submit your application|guarantee|placement is)\b/i);
    assert.match(text, /nothing is shared with a program unless you approve it/);
    assert.match(text, /No account is needed/);
  });

  it("does not advertise staff assistance with private drafts", () => {
    const text = mainText(home);
    assert.match(text, /Sign in through your facility to save programs and keep private drafts\. Your information stays private, and nothing is shared with a program unless you approve it\./);
    assert.doesNotMatch(text, /staff[^.]{0,60}(assist|help)|(assist|help)[^.]{0,60}staff/i, "no promise of staff help with drafts");
  });

  it("has no development label, planned-feature list or repeated demonstration wording", async () => {
    for (const path of ["/", "/search", `/programs/${ids.programLocations.riverbend}`, "/no-such-page"]) {
      const { html } = await get(server, path);
      assert.doesNotMatch(html, /Development build|build-label|planned to include/i, path);
      assert.ok((html.match(/Fictional demonstration catalog/g) ?? []).length <= 1, `${path}: the catalog notice appears once`);
    }
    assert.equal((home.match(/<details/g) ?? []).length, 1);
    assert.match(home, /<summary>How distance and cost are calculated<\/summary>/);
    assert.equal((home.match(/Fictional demonstration/g) ?? []).length, 1, "the home page says it once");
  });
});

describe("shared layout", () => {
  let server;
  const PAGES = ["/", "/search", `/programs/${ids.programLocations.riverbend}`, "/no-such-page", "/staff/queue"];
  const pages = {};
  before(async () => {
    server = await startTestServer();
    for (const path of PAGES) pages[path] = await get(server, path);
  });
  after(() => server.close());

  const section = (html, open, close) => html.slice(html.indexOf(open), html.indexOf(close, html.indexOf(open)) + close.length).replace(/ aria-current="page"/g, "");

  it("gives public and error pages one header, one footer and one stylesheet", () => {
    const [first, ...rest] = PAGES.map((p) => pages[p].html);
    const header = section(first, '<header class="site-header">', "</header>");
    const footer = section(first, '<footer class="site-footer">', "</footer>");
    assert.match(header, /<svg class="wordmark__mark"/);
    assert.match(footer, /does not make admission, placement or release decisions\./);
    for (const [i, html] of rest.entries()) {
      assert.equal(section(html, '<header class="site-header">', "</header>"), header, `${PAGES[i + 1]}: header`);
      assert.equal(section(html, '<footer class="site-footer">', "</footer>"), footer, `${PAGES[i + 1]}: footer`);
    }
    for (const path of PAGES) {
      const { html } = pages[path];
      assert.equal((html.match(/<link rel="stylesheet" href="\/assets\/css\/main\.css">/g) ?? []).length, 1, path);
      assert.match(html, /<link rel="preload" href="\/assets\/fonts\/geist-latin\.woff2" as="font" type="font\/woff2" crossorigin>/, path);
      assert.match(html, /<a class="skip-link" href="#main">Skip to main content<\/a>/, path);
      assert.match(html, /<main id="main" class="(?:wrap|main--bleed)" tabindex="-1">/, path);
      assert.match(html, /<meta name="color-scheme" content="light">/, path);
    }
  });

  it("uses nothing the content security policy blocks: no inline style or script, no outside resource", async () => {
    for (const path of PAGES) {
      const { res, html } = pages[path];
      assert.match(res.headers.get("content-security-policy"), /style-src 'self'/, path);
      assert.doesNotMatch(html, /<style[\s>]/i, `${path}: no style block`);
      assert.doesNotMatch(html, /\sstyle=/i, `${path}: no style attribute`);
      assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i, `${path}: no inline script`);
      assert.doesNotMatch(html, /\son[a-z]+=/i, `${path}: no inline event handler`);
      assert.deepEqual([...html.matchAll(/\b(?:src|href)="(https?:)?\/\/[^"]*"/g)].map((m) => m[0]), [], `${path}: no outside resource`);
    }
  });

  it("serves the self-hosted fonts and their license", async () => {
    for (const file of ["geist-latin.woff2", "geist-latin-ext.woff2", "geist-mono-latin.woff2", "geist-mono-latin-ext.woff2"]) {
      const res = await fetch(`${server.baseUrl}/assets/fonts/${file}`);
      assert.equal(res.status, 200, file);
      assert.match(res.headers.get("content-type"), /font\/woff2|application\/font-woff2|application\/octet-stream/, file);
      assert.ok((await res.arrayBuffer()).byteLength > 10_000, `${file} is a real font`);
    }
    for (const file of ["OFL-Geist.txt", "OFL-Geist-Mono.txt"]) {
      const res = await fetch(`${server.baseUrl}/assets/fonts/${file}`);
      assert.equal(res.status, 200, file);
      assert.match(await res.text(), /SIL OPEN FONT LICENSE Version 1\.1/);
    }
    const css = await (await fetch(`${server.baseUrl}/assets/css/main.css`)).text();
    assert.doesNotMatch(css, /url\(["']?(?:https?:)?\/\//, "the stylesheet loads nothing from outside");
    assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic/);
  });
});
