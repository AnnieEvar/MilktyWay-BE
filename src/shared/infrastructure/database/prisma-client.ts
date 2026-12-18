import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client.js";

export function createPrismaClient(databaseUrl: string, poolMax = 5) {
  return new PrismaClient({
    // Sessions run in UTC (as on Supabase) so timestamps never depend on the server's TimeZone.
    adapter: new PrismaPg({ connectionString: databaseUrl, max: poolMax, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000, options: "-c TimeZone=UTC" }),
  });
}
