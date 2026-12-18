/**
 * Seeds demo data into a development database: `npm run db:seed`.
 * Uses DIRECT_URL (migration credentials) because seeding writes reference data.
 */
import "dotenv/config";
import { createPrismaClient } from "../src/shared/infrastructure/database/prisma-client.js";
import { seedCatalog } from "./seed/catalog.seed.js";
import { seedOrders } from "./seed/order.seed.js";
import { seedPromotions } from "./seed/promotion.seed.js";
import { seedReports } from "./seed/report.seed.js";

if (process.env.NODE_ENV === "production")
  throw new Error("Refusing to seed a production environment.");
const url = process.env.DIRECT_URL;
if (!url) throw new Error("DIRECT_URL is required to seed.");

const prisma = createPrismaClient(url);
try {
  await seedCatalog(prisma);
  console.log("Catalog seed completed.");
  await seedOrders(prisma);
  console.log("Order seed completed.");
  await seedPromotions(prisma);
  console.log("Promotion seed completed.");
  await seedReports(prisma);
  console.log("Report seed completed (6 months of demo orders and expenses).");
} finally {
  await prisma.$disconnect();
}
