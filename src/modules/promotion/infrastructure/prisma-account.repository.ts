import { Prisma, type PrismaClient } from "../../../generated/prisma/client.js";
import type { AccountRepository, AddressRecord } from "../application/ports/account.repository.js";

const address = {
  id: true,
  label: true,
  recipientName: true,
  phone: true,
  address: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerAddressSelect;

const serializable = { isolationLevel: "Serializable" as const };

/** Retries a serializable transaction that lost a race (two tabs editing the address book). */
async function retrying<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const conflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === "P2034" || error.code === "P2002");
      if (!conflict || attempt >= 3) throw error;
    }
  }
}

export function createPrismaAccountRepository(db: PrismaClient): AccountRepository {
  return {
    addresses: (customerId) =>
      db.customerAddress.findMany({
        where: { customerId },
        select: address,
        orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }, { id: "asc" }],
      }),
    findAddress: (customerId, addressId) =>
      db.customerAddress.findFirst({ where: { id: addressId, customerId }, select: address }),

    createAddress: (customerId, { isDefault, ...fields }, limit) =>
      retrying(() =>
        db.$transaction(async (tx): Promise<AddressRecord | "LIMIT"> => {
          const count = await tx.customerAddress.count({ where: { customerId } });
          if (count >= limit) return "LIMIT";
          const makeDefault = isDefault || count === 0;
          if (makeDefault)
            await tx.customerAddress.updateMany({
              where: { customerId, isDefault: true },
              data: { isDefault: false },
            });
          return tx.customerAddress.create({
            data: { customerId, ...fields, isDefault: makeDefault },
            select: address,
          });
        }, serializable),
      ),

    updateAddress: (customerId, addressId, { isDefault, ...fields }) =>
      retrying(() =>
        db.$transaction(async (tx) => {
          const current = await tx.customerAddress.findFirst({
            where: { id: addressId, customerId },
          });
          if (!current) return null;
          if (isDefault && !current.isDefault)
            await tx.customerAddress.updateMany({
              where: { customerId, isDefault: true },
              data: { isDefault: false },
            });
          return tx.customerAddress.update({
            where: { id: addressId },
            data: { ...fields, ...(isDefault ? { isDefault: true } : {}) },
            select: address,
          });
        }, serializable),
      ),

    deleteAddress: (customerId, addressId) =>
      retrying(() =>
        db.$transaction(async (tx) => {
          const current = await tx.customerAddress.findFirst({
            where: { id: addressId, customerId },
          });
          if (!current) return false;
          await tx.customerAddress.delete({ where: { id: addressId } });
          if (current.isDefault) {
            const next = await tx.customerAddress.findFirst({
              where: { customerId },
              orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            });
            if (next)
              await tx.customerAddress.update({
                where: { id: next.id },
                data: { isDefault: true },
              });
          }
          return true;
        }, serializable),
      ),

    async favorites(customerId, branchId) {
      const rows = await db.customerFavorite.findMany({
        where: { customerId },
        orderBy: [{ createdAt: "desc" }, { productId: "asc" }],
        include: {
          product: {
            select: {
              id: true,
              code: true,
              name: true,
              imageUrl: true,
              status: true,
              menuLocks: branchId
                ? { where: { branchId, releasedAt: null, variantId: null, optionValueId: null } }
                : false,
            },
          },
        },
      });
      return rows.map((row) => ({
        productId: row.product.id,
        code: row.product.code,
        name: row.product.name,
        imageUrl: row.product.imageUrl,
        status: row.product.status,
        lockedAtBranch: Array.isArray(row.product.menuLocks) && row.product.menuLocks.length > 0,
        createdAt: row.createdAt,
      }));
    },
    async productStatus(productId) {
      const product = await db.product.findUnique({
        where: { id: productId },
        select: { status: true },
      });
      return product?.status ?? null;
    },
    async branchExists(branchId) {
      return (await db.branch.count({ where: { id: branchId } })) > 0;
    },
    addFavorite: (customerId, productId, limit) =>
      retrying(() =>
        db.$transaction(async (tx) => {
          const key = { customerId_productId: { customerId, productId } };
          if (await tx.customerFavorite.findUnique({ where: key })) return true;
          if ((await tx.customerFavorite.count({ where: { customerId } })) >= limit) return false;
          await tx.customerFavorite.create({ data: { customerId, productId } });
          return true;
        }, serializable),
      ),
    async removeFavorite(customerId, productId) {
      await db.customerFavorite.deleteMany({ where: { customerId, productId } });
    },
  };
}
