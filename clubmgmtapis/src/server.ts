import { buildApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createLogger } from "./lib/logger.js";
import { expireDueLots } from "./modules/membership/minutes-ledger.js";

function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const logger = createLogger(config.LOG_LEVEL, config.NODE_ENV === "development");
  const { db, pool } = createDb(config.DB_URL, config.DB_POOL_MAX);
  pool.on("error", (err) => logger.error({ err }, "postgres pool error"));

  const app = buildApp({ config, db, logger });
  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, env: config.NODE_ENV }, "API listening");
  });

  // Free-minute expiry entries: hourly, so ledgers and reports show expiry clearly. Billing never
  // relies on this (it checks expiry at the moment of use), so a missed run changes no bill.
  const expiry = setInterval(() => {
    expireDueLots(db, new Date())
      .then((r) => r.lots && logger.info(r, "free minutes expired"))
      .catch((err) => logger.error({ err }, "free-minute expiry failed"));
  }, 60 * 60_000);
  expiry.unref();

  const shutdown = (signal: string) => {
    logger.info({ signal }, "shutting down");
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main();
