// The hosted fictional demonstration's simulated outbox (deployment plan H5, D4). Professional enrollment and recovery
// messages are stored in the shared database instead of being emailed: no email provider exists, nothing is sent, and
// every recipient is an invented address at the reserved fictional-demo.example domain. Both hosted addresses store
// messages here (an invitation issued at the DOC address included); only the presenter console on the web address
// reads them (src/hosted/presenter.js).
//
// Delivery is honest: `deliver` stores the message or throws, and the enrollment service then cancels the case's link
// (src/auth/professional-enrollment.js `send`). The link is stored as a path on the web address with the code in its
// fragment, so following it never sends the code to the server in a URL or a log line. Expired messages are deleted at
// the next delivery, mailbox list or message read, and are never shown even before that. Nothing here logs a recipient, link or code.
import { demoEmail } from "../auth/professional-enrollment.js";
import { isToken } from "../auth/secrets.js";

export const OUTBOX_DOMAIN = "fictional-demo.example";
export const REDEEM_PATH = "/professional/access/redeem";
export const MAILBOX_LIMIT = 100;
// What each kind of message is, for the presenter console.
export const MESSAGE_KINDS = Object.freeze({
  INVITE: "Invitation",
  REGISTER: "Provider access request",
  RESET: "Password reset",
  EMAIL: "Verified email change",
  FACTOR: "Verified authenticator recovery",
});
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export class OutboxRefusal extends Error {
  constructor(message) {
    super(message);
    this.name = "OutboxRefusal";
  }
}

const usable = (accessCase, now) => accessCase.status === "ISSUED" && accessCase.tokenHash !== null && accessCase.expiresAt > now;

export function createDemoOutbox({ db, logger, clock = () => new Date() }) {
  if (!db || !logger) throw new Error("The outbox needs the database and a logger.");
  const purge = (now) => db.demoOutboxMessage.deleteMany({ where: { expiresAt: { lte: now } } });

  return {
    // The enrollment service's delivery hook. Refuses anything but a fictional recipient, a known purpose, a well-formed
    // single-use code and a future expiry; the database repeats the recipient, purpose, code and lifetime rules.
    async deliver({ id, recipient, purpose, token, createdAt, expiresAt } = {}) {
      if (typeof recipient !== "string" || demoEmail(recipient) !== recipient) {
        throw new OutboxRefusal(`The presenter mailbox stores messages for ${OUTBOX_DOMAIN} recipients only.`);
      }
      const now = clock();
      if (typeof id !== "string" || !idPattern.test(id) || !Object.hasOwn(MESSAGE_KINDS, purpose) || !isToken(token) ||
        !(createdAt instanceof Date) || !(expiresAt instanceof Date) || +expiresAt <= +createdAt || +expiresAt <= +now) {
        throw new OutboxRefusal("The presenter mailbox refused a malformed or expired message.");
      }
      await db.$transaction([
        purge(now),
        db.demoOutboxMessage.create({ data: { accessCaseId: id, recipient, purpose, link: `${REDEEM_PATH}#${token}`, manualCode: token, createdAt, expiresAt } }),
      ]);
      logger.info("Simulated message stored in the presenter mailbox", { purpose });
    },

    // Unexpired messages, newest first, without their links or codes.
    async list() {
      const now = clock();
      await purge(now);
      const rows = await db.demoOutboxMessage.findMany({
        where: { expiresAt: { gt: now } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: MAILBOX_LIMIT,
        select: { id: true, recipient: true, purpose: true, createdAt: true, expiresAt: true, accessCase: { select: { status: true, tokenHash: true, expiresAt: true } } },
      });
      return rows.map(({ accessCase, ...row }) => ({ ...row, kind: MESSAGE_KINDS[row.purpose], usable: usable(accessCase, now) }));
    },

    // One unexpired message with its link and code, or null. The link and code are returned only while they still work.
    // Opening a message directly also deletes every expired message, so an expired code is never kept after a read.
    async read(id) {
      if (typeof id !== "string" || !idPattern.test(id)) return null;
      const now = clock();
      await purge(now);
      const row = await db.demoOutboxMessage.findFirst({
        where: { id, expiresAt: { gt: now } },
        select: { id: true, recipient: true, purpose: true, link: true, manualCode: true, createdAt: true, expiresAt: true,
          accessCase: { select: { status: true, tokenHash: true, expiresAt: true } } },
      });
      if (!row) return null;
      const { accessCase, link, manualCode, ...message } = row;
      const works = usable(accessCase, now);
      return { ...message, kind: MESSAGE_KINDS[row.purpose], usable: works, ...(works && { link, manualCode }) };
    },
  };
}
