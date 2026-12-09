// A minimal stand-in for one browser profile on one origin, used by the local rehearsal's offscreen preparation
// (scripts/lib/rehearsal-prepare.js) and the smoke check (scripts/lib/hosted-smoke.js). It keeps the cookies the
// server sets (honoring expiry and clearing) and sends them back, follows no redirects, posts forms exactly as a
// browser would, and returns the status, location, headers and page text. It never logs or prints what it sends.

export function formClient(base) {
  const origin = new URL(base).origin;
  const jar = new Map();
  async function request(path, { method = "GET", body, headers = {} } = {}) {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(origin + path, {
      method, redirect: "manual",
      headers: { ...(cookie && { Cookie: cookie }), ...headers },
      ...(body && { body: new URLSearchParams(body) }),
    });
    const setCookies = response.headers.getSetCookie();
    for (const line of setCookies) {
      const [pair, ...attributes] = line.split(/;\s*/);
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      const expired = attributes.some((a) => /^max-age=(0|-)/i.test(a) || (/^expires=/i.test(a) && Date.parse(a.slice(8)) <= Date.now()));
      if (expired || value === "") jar.delete(name);
      else jar.set(name, value);
    }
    const redirect = response.status >= 300 && response.status < 400;
    return { status: response.status, location: response.headers.get("location"), headers: response.headers, setCookies, html: redirect ? "" : await response.text() };
  }
  return {
    origin,
    get: (path, options) => request(path, options),
    post: (path, body, options) => request(path, { ...options, method: "POST", body }),
    hasCookie: (name) => jar.has(name),
  };
}

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A hidden field of the form posting to `action` (the CSRF token unless named).
export const formValue = (html, action, field = "csrf") =>
  new RegExp(`<form method="post" action="${escape(action)}">[\\s\\S]*?name="${escape(field)}" value="([^"]+)"`).exec(html)?.[1] ?? null;

// The page's visible text: tags removed, common entities decoded, white space collapsed.
export const pageText = (html) => html.replace(/<[^>]+>/g, " ")
  .replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
  .replace(/\s+/g, " ").trim();
