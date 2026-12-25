import type { Prisma } from "../../../generated/prisma/client.js";

export async function withStaffNames<T extends object, Name extends string>(
  db: Prisma.TransactionClient,
  rows: T[],
  mapping: Record<Name, keyof T>,
): Promise<Array<T & Record<Name, string | null>>> {
  const fields = Object.entries<keyof T>(mapping);
  const ids = new Set<string>();
  for (const row of rows) {
    for (const [, key] of fields) {
      const id = row[key];
      if (typeof id === "string") ids.add(id);
    }
  }
  if (!rows.length) return [];
  const users = await db.user.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, fullName: true },
  });
  const names = new Map(users.map((user) => [user.id, user.fullName]));
  return rows.map((row) => {
    const values = fields.map(([name, key]) => {
      const id = row[key];
      return [name, typeof id === "string" ? (names.get(id) ?? null) : null];
    });
    return { ...row, ...(Object.fromEntries(values) as Record<Name, string | null>) };
  });
}

export async function withStaffName<T extends object, Name extends string>(
  db: Prisma.TransactionClient,
  row: T,
  mapping: Record<Name, keyof T>,
): Promise<T & Record<Name, string | null>> {
  const [result] = await withStaffNames(db, [row], mapping);
  if (!result) throw new Error("A single staff projection was expected.");
  return result;
}
