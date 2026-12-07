import { readCookie } from "./browser-tokens.js";

// The participant session and sign-in cookies, shared by the participant
// workspace and the pages that offer saved programs (search results and
// program profiles), so every page reads the same session.
//
// The path is "/" in every environment: search and program pages are outside
// /participant. The cookie stays HttpOnly and SameSite=Strict, and the
// session is still checked on the server for every read and change.
export function participantCookies(config) {
  const prefix = config.isProduction ? "__Host-" : "";
  const session = `${prefix}steadroute-participant`;
  return Object.freeze({
    session,
    login: `${prefix}steadroute-participant-login`,
    options: Object.freeze({ httpOnly: true, secure: config.isProduction, sameSite: "strict", path: "/" }),
    sessionToken: (req) => readCookie(req, session),
  });
}
