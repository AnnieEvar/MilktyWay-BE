import "dotenv/config";
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createContainer } from "./bootstrap/container.js";
import { createPrismaClient } from "./shared/infrastructure/database/prisma-client.js";
import { createLogger } from "./shared/infrastructure/logging/logger.js";

const logger = createLogger();
try {
  const config = loadConfig(process.env);
  const prisma = createPrismaClient(config.DATABASE_URL, config.DB_POOL_MAX);
  await prisma.$connect();
  const {
    service,
    branchService,
    catalogService,
    orderService,
    promotionService,
    reportServices,
    inventoryService,
    operationsService,
    paymentService,
    imageStorage,
    files,
  } = await createContainer(config, prisma);
  const app = createApp({
    files,
    config,
    service,
    branchService,
    catalogService,
    orderService,
    promotionService,
    reportServices,
    inventoryService,
    operationsService,
    paymentService,
    logger,
    ready: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
  });
  const server = app.listen(config.PORT, () =>
    logger.info({ event: "server_started", port: config.PORT }),
  );
  // BR-16: cancel online orders not accepted in time. One sweep at a time per process.
  let sweeping = false;
  const sweeper = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    orderService
      .expireConfirmations()
      .then((cancelled) => {
        if (cancelled > 0) logger.info({ event: "orders_expired", cancelled });
      })
      .catch((error: unknown) =>
        logger.error({
          event: "order_sweep_failed",
          errorType: error instanceof Error ? error.name : "unknown",
        }),
      )
      .finally(() => {
        sweeping = false;
      });
  }, config.ORDER_SWEEP_INTERVAL_SECONDS * 1000);
  sweeper.unref();
  let alertSweep: Promise<unknown> | null = null;
  const generateAlerts = () => {
    if (alertSweep) return;
    alertSweep = operationsService
      .generateAlerts()
      .catch((error: unknown) =>
        logger.error({
          event: "notification_sweep_failed",
          errorType: error instanceof Error ? error.name : "unknown",
        }),
      )
      .finally(() => {
        alertSweep = null;
      });
  };
  generateAlerts();
  const alertTimer = setInterval(generateAlerts, 60000);
  alertTimer.unref();
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(sweeper);
    clearInterval(alertTimer);
    const deadline = setTimeout(() => process.exit(1), 10_000).unref();
    server.close(() => {
      imageStorage?.close();
      files.close();
      void prisma.$disconnect().then(() => {
        clearTimeout(deadline);
      });
    });
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
} catch (error) {
  logger.fatal({
    event: "startup_failed",
    errorType: error instanceof Error ? error.name : "unknown",
  });
  process.exitCode = 1;
}
