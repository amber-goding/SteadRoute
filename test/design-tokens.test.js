// The visual system's contrast guarantees (docs/DECISIONS.md, "Midnight Violet visual system").
// Reads the real stylesheet, so changing a token that breaks a text or outline pairing fails here.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PUBLIC_DIR } from "../src/config.js";

const css = readFileSync(path.join(PUBLIC_DIR, "css", "main.css"), "utf8");
const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const tokens = Object.fromEntries([...rootBlock.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));

const channel = (value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const contrast = (fg, bg) => ratio(tokens[fg], tokens[bg]);

const GROUNDS = ["bg", "panel", "surface", "raised", "notice-bg"];

describe("design tokens", () => {
  it("defines every color the components use", () => {
    for (const name of ["bg", "panel", "surface", "raised", "text", "muted", "link", "link-hover", "accent", "accent-hover", "on-accent", "on-accent-hover", "focus", "border", "border-strong", "go", "go-text", "error", "flag-bg", "flag-border", "flag-text", "notice-bg"]) {
      assert.ok(tokens[name], `--color-${name} is defined`);
    }
    // Components take colors from the tokens, never raw values.
    const outsideRoot = css.replace(rootBlock, "");
    assert.deepEqual([...outsideRoot.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0]), [], "no raw hex colors outside the tokens");
  });

  it("keeps all body text at 4.5:1 or better on every ground", () => {
    for (const fg of ["text", "muted", "link", "error"]) {
      for (const bg of GROUNDS) assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg} is ${contrast(fg, bg).toFixed(2)}`);
    }
    assert.ok(contrast("link-hover", "bg") >= 4.5 && contrast("link-hover", "surface") >= 4.5);
    assert.ok(contrast("go-text", "bg") >= 4.5 && contrast("go-text", "surface") >= 4.5);
  });

  it("keeps the light band readable and its focus ring visible", () => {
    for (const fg of ["paper-text", "paper-muted", "paper-link"]) assert.ok(contrast(fg, "paper") >= 4.5 && contrast(fg, "paper-card") >= 4.5, `${fg} on the light band and its cards`);
    assert.ok(contrast("paper-link", "paper") >= 3, "the focus ring on the light band");
  });

  it("keeps button text and flag text readable", () => {
    assert.ok(contrast("on-accent", "accent") >= 4.5, "primary button text");
    assert.ok(contrast("on-accent", "accent-hover") >= 4.5, "primary button hover text");
    assert.ok(contrast("accent", "on-accent") >= 4.5, "inverse button text on the dark button");
    assert.ok(contrast("accent-hover", "on-accent-hover") >= 4.5, "inverse button hover text");
    assert.ok(contrast("flag-text", "flag-bg") >= 4.5, "unknown and unconfirmed flags");
    assert.ok(contrast("text", "flag-bg") >= 4.5);
  });

  it("keeps control outlines, the focus ring and marks at 3:1 against what surrounds them", () => {
    for (const bg of ["bg", "panel", "surface", "raised"]) assert.ok(contrast("border-strong", bg) >= 3, `control outline on ${bg} is ${contrast("border-strong", bg).toFixed(2)}`);
    for (const bg of ["bg", "panel", "surface"]) assert.ok(contrast("focus", bg) >= 3, `focus ring on ${bg}`);
    assert.ok(contrast("accent", "bg") >= 3 && contrast("accent", "surface") >= 3, "the primary button stands out from the page and from cards");
    assert.ok(contrast("go", "bg") >= 3, "route and confirmed marks");
    assert.ok(contrast("flag-border", "bg") >= 3, "flag outlines");
    // The mint focus ring would not show on the violet band, which uses the dark ink instead.
    assert.ok(contrast("on-accent", "accent") >= 3, "the dark focus ring on the violet band");
    assert.match(css, /\.cta-band :focus-visible\s*\{\s*outline-color: var\(--color-on-accent\)/);
  });

  it("keeps targets and body text large enough", () => {
    assert.match(css, /--target-min: 44px/);
    assert.match(css, /font-size: clamp\(1rem, 0\.95rem \+ 0\.25vw, 1\.125rem\)/, "body text starts at 16px");
  });
});
