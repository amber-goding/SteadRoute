import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Secret, TOTP } from "otpauth";

const seconds = 30;

function totp(secret) {
  return new TOTP({ algorithm: "SHA1", digits: 6, period: seconds, secret });
}

export function createAuthenticator(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("Professional MFA encryption key is invalid.");

  function reveal(accountId, sealed) {
    const bytes = Buffer.from(sealed, "base64url");
    if (bytes.length !== 48) throw new Error("Stored authenticator secret is invalid.");
    const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(`steadroute:professional-authenticator:${accountId}`));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const decrypted = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]);
    return new Secret({ buffer: decrypted });
  }

  return {
    create(accountId) {
      const secret = new Secret({ size: 20 });
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(`steadroute:professional-authenticator:${accountId}`));
      const encrypted = Buffer.concat([cipher.update(secret.bytes), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
    },
    setupKey(accountId, sealed) {
      return reveal(accountId, sealed).base32;
    },
    validate(accountId, sealed, code, now) {
      if (!/^\d{6}$/.test(code)) return null;
      const totpConfig = totp(reveal(accountId, sealed));
      const delta = totpConfig.validate({ token: code, window: 1, timestamp: +now });
      return delta === null ? null : Math.floor(+now / (seconds * 1000)) + delta;
    },
  };
}
