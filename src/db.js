// Database access. The Prisma client is created lazily and only when
// DATABASE_URL is configured, so the application can start and report its
// health honestly without a database.

const NOT_CONFIGURED = Object.freeze({ status: "skipped", reason: "DATABASE_URL is not configured" });

export async function createPrismaClient(databaseUrl) {
  const [{ PrismaClient }, { PrismaPg }] = await Promise.all([
    import("./generated/prisma/client.ts"),
    import("@prisma/adapter-pg"),
  ]);
  // Prisma 7 uses pg pool defaults (no connection timeout); set one so a
  // missing database fails promptly instead of hanging a request.
  const adapter = new PrismaPg({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  return new PrismaClient({ adapter });
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Timed out"), { code: "ETIMEDOUT" })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function createDatabase(config, logger) {
  if (!config.hasDatabase) {
    return {
      configured: false,
      check: async () => NOT_CONFIGURED,
      getClient: async () => {
        throw new Error("DATABASE_URL is not configured.");
      },
      disconnect: async () => {},
    };
  }

  let clientPromise = null;
  const getClient = () => {
    clientPromise ??= createPrismaClient(config.databaseUrl);
    return clientPromise;
  };

  async function check({ timeoutMs = 3000 } = {}) {
    try {
      const client = await getClient();
      await withTimeout(client.$queryRaw`SELECT 1`, timeoutMs);
      return { status: "pass" };
    } catch (error) {
      // Name and code only: driver messages can include connection details.
      logger.warn("Database health check failed", { errorName: error?.name, errorCode: error?.code });
      return { status: "fail" };
    }
  }

  async function disconnect() {
    if (!clientPromise) return;
    try {
      const client = await clientPromise;
      await client.$disconnect();
    } catch {
      // Nothing to release if the client never connected.
    }
  }

  return { configured: true, check, getClient, disconnect };
}
