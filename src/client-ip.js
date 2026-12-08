// The one place that decides which network address a rate limit counts against: the socket address, in every
// profile. Forwarding headers (X-Real-IP, X-Forwarded-For, Forwarded) are client-controlled until a trusted ingress
// that sets them has been explicitly established and verified, so none is read, and Express `trust proxy` stays off.
//
// Consequence behind a hosting proxy (deployment plan G7): every visitor shares the proxy's network allowance, so heavy
// traffic from one client can delay sign-in for others. Per-account limits still apply individually. Reading a
// forwarded address needs a later, verified decision (hosted rehearsal, plan H8) and its own tests.
export function clientIp(req) {
  return req.socket?.remoteAddress ?? "unknown";
}
