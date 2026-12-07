import { createServer } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { createEnrollmentDemo } from "./lib/professional-demo.js";
import { createApp } from "../src/app.js";
import { createDemoCatalog } from "../src/catalog/demo-catalog.js";
import { loadConfig, privateStorageProblem } from "../src/config.js";
import { createLogger } from "../src/logger.js";

if (process.env.NODE_ENV === "production") throw new Error("The professional enrollment demo runs only in development.");
const config = loadConfig({ NODE_ENV: "development", HOST: "127.0.0.1", PORT: process.env.DEMO_ENROLLMENT_PORT || "3002",
  PRIVATE_STORAGE_DIR: process.env.PRIVATE_STORAGE_DIR });
await mkdir(config.privateStorageDir, { recursive: true });
if (privateStorageProblem(config.privateStorageDir)) throw new Error("Private storage is unavailable.");
const mailbox = await mkdtemp(path.join(config.privateStorageDir, "professional-mail-"));
let base;
const demo = await createEnrollmentDemo({
  adminPassword: process.env.DEMO_PROFESSIONAL_ADMIN_PASSWORD,
  operatorPassword: process.env.DEMO_RECOVERY_OPERATOR_PASSWORD,
  async deliver({ recipient, purpose, token, id }) {
    // A new private run directory contains only fictional recipients. No mail provider is contacted.
    const message = [`Fictional local message for ${recipient}`, purpose, `${base}/professional/access/redeem#${token}`, `Manual entry: ${token}`].join("\n");
    await writeFile(path.join(mailbox, recipient + "-" + id + ".txt"), message, { flag: "wx", mode: 0o600 });
  },
});
const app = createApp({ config, logger: createLogger(), checkDatabase: async () => ({ status: "pass" }), catalog: createDemoCatalog(),
  professionalAuth: demo.professionalAuth, professionalEnrollment: demo.professionalEnrollment, staffWorkspaces: demo.staffWorkspaces, providerWorkspaces: demo.providerWorkspaces, approvedDemoWorkstation: true });
const server = createServer(app);
server.on("error", async (error) => {
  console.error("Could not start the fictional workstation.", error.code);
  await demo.close();
  process.exitCode = 1;
});
server.listen(config.port, "127.0.0.1", () => {
  base = "http://127.0.0.1:" + server.address().port;
  console.log("Fictional enrollment workstation:", base + "/professional/sign-in");
  console.log("Fictional local mail previews:", mailbox);
});
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close(() => demo.close()));
