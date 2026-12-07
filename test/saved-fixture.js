// Reading pages the way a browser would, for the saved-programs tests.
import assert from "node:assert/strict";

export const unescape = (value) => value?.replaceAll("&#34;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
export const attr = (html, name) => unescape(new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1]);
export const notices = (html) => [...html.matchAll(/<p class="saved-notice[^"]*"[^>]*role="(status|alert)"[^>]*>([^<]*)</g)].map((m) => ({ role: m[1], text: unescape(m[2]) }));
// The fields a browser would send for the form that has this button (name and value), as written in the page.
export function submit(html, button, value) {
  const forms = [...html.matchAll(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)];
  const found = forms.find(([, , inner]) => inner.includes(`name="${button}" value="${value}"`));
  assert.ok(found, `a form with ${button}=${value}`);
  const fields = {};
  for (const [, name, fieldValue] of found[2].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)) fields[name] = unescape(fieldValue);
  return { action: unescape(found[1]).split("#")[0], fragment: unescape(found[1]).split("#")[1], fields: { ...fields, [button]: value } };
}

