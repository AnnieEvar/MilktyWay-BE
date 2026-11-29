/**
 * Creates or updates one staff account: `npm run provision:staff`.
 * Values come from environment variables so passwords never land in the repository:
 *   STAFF_EMAIL, STAFF_PASSWORD (≥ 12 chars), STAFF_ROLE (ADMIN | BRANCH_MANAGER | POS_STAFF | INVENTORY_STAFF),
 *   STAFF_NAME, STAFF_CODE (employee code), STAFF_BRANCH_CODE (optional, e.g. CN01).
 * Uses DIRECT_URL (migration credentials). Re-running with the same email updates the account.
 */
import "dotenv/config";
import { createPrismaClient } from "../src/shared/infrastructure/database/prisma-client.js";
import { createPasswordHasher } from "../src/modules/auth-users/infrastructure/security.js";
import { staffRoles, type StaffRole } from "../src/modules/auth-users/domain/identity.js";

const env = (name: string, required = true) => {
  const value = process.env[name]?.trim() ?? "";
  if (required && !value) throw new Error(`${name} is required.`);
  return value;
};
const email = env("STAFF_EMAIL").toLowerCase();
const password = process.env.STAFF_PASSWORD ?? "";
const role = env("STAFF_ROLE") as StaffRole;
const fullName = env("STAFF_NAME");
const employeeCode = env("STAFF_CODE").toUpperCase();
const branchCode = env("STAFF_BRANCH_CODE", false).toUpperCase();
if (password.length < 12) throw new Error("STAFF_PASSWORD must have at least 12 characters.");
if (!staffRoles.includes(role))
  throw new Error(`STAFF_ROLE must be one of ${staffRoles.join(", ")}.`);
const url = process.env.DIRECT_URL;
if (!url) throw new Error("DIRECT_URL is required.");

const prisma = createPrismaClient(url);
try {
  const passwordHash = await (await createPasswordHasher()).hash(password);
  const branch = branchCode
    ? await prisma.branch.findUnique({ where: { code: branchCode } })
    : null;
  if (branchCode && !branch) throw new Error(`Branch ${branchCode} does not exist.`);
  const user = await prisma.user.upsert({
    where: { email },
    update: { fullName, role, passwordHash, employeeCode, status: "ACTIVE" },
    create: { email, fullName, role, passwordHash, employeeCode },
  });
  if (branch) {
    const assigned = await prisma.staffAssignment.findFirst({
      where: { userId: user.id, branchId: branch.id, endedAt: null },
    });
    if (!assigned)
      await prisma.staffAssignment.create({ data: { userId: user.id, branchId: branch.id } });
  }
  console.log(`Staff ${employeeCode} (${role}) is ready${branch ? ` at ${branch.code}` : ""}.`);
} finally {
  await prisma.$disconnect();
}
