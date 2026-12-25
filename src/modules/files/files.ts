import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import type { Config } from "../../config/env.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { AuthService } from "../auth-users/index.js";
import { hasPermission } from "../auth-users/index.js";
import { AppError, forbidden, notFound, unauthorized } from "../../shared/application/errors.js";
import { dataResponse, jsonSchema, operation } from "../../shared/http/openapi.js";
import {
  createPrivateFileStorage,
  filePurposes,
} from "../../shared/infrastructure/storage/private-files.js";

const upload = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\p{Cc}\p{Cf}/\\]+$/u),
    purpose: z.enum(filePurposes).default("GENERAL"),
  })
  .strict();
const fileResponse = z.object({
  id: z.uuid(),
  name: z.string(),
  purpose: z.enum(filePurposes),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  createdAt: z.iso.datetime(),
});
const signatures: Record<string, (bytes: Buffer) => boolean> = {
  "application/pdf": (bytes) => bytes.subarray(0, 5).toString("ascii") === "%PDF-",
  "image/jpeg": (bytes) => bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])),
  "image/png": (bytes) =>
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  "image/webp": (bytes) =>
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP",
};
const fileOperation = operation.bind(undefined, "Files");
const uploadOperation = fileOperation("uploadSharedFile", "Upload private file bytes", {
  browser: true,
  query: upload,
  status: 201,
  response: dataResponse(jsonSchema(fileResponse)),
});
const binaryContent = Object.fromEntries(
  Object.keys(signatures).map((type) => [type, { schema: { type: "string", format: "binary" } }]),
);
export const fileOpenApi = {
  "/api/v1/files": {
    post: { ...uploadOperation, requestBody: { required: true, content: binaryContent } },
  },
  "/api/v1/files/{id}": {
    get: (() => {
      const get = fileOperation("readSharedFile", "Download an authorized private file", {
        id: true,
      });
      return {
        ...get,
        responses: { ...get.responses, 200: { description: "File bytes", content: binaryContent } },
      };
    })(),
    delete: fileOperation("deleteSharedFile", "Delete an unattached private file", {
      id: true,
      browser: true,
      status: 204,
    }),
  },
};

export function createFiles(
  config: Config,
  prisma: PrismaClient,
  auth: AuthService,
  storage = config.R2_PRIVATE_BUCKET ? createPrivateFileStorage(config) : null,
) {
  const router = express.Router();
  const browserBoundary: express.RequestHandler = (req, _res, next) => {
    if (
      !config.origins.includes(req.get("origin") ?? "") ||
      req.get("x-requested-with") !== "MilktyWay"
    )
      throw forbidden();
    next();
  };
  async function staff(req: express.Request) {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
    const principal = await auth.me(await auth.authenticate(header.slice(7)));
    if (principal.kind !== "STAFF" || !hasPermission(principal, "files.use")) throw forbidden();
    return principal;
  }
  function enabled() {
    if (!storage)
      throw new AppError(503, "FILES_UNAVAILABLE", "Private file storage is unavailable.");
    return storage;
  }
  const references = () =>
    ({
      avatars: {
        select: {
          id: true,
          role: true,
          reassignmentBranchId: true,
          assignments: {
            where: { endedAt: null, startedAt: { lte: new Date() }, branch: { isActive: true } },
            select: { branchId: true },
          },
        },
      },
      receipts: { select: { warehouseId: true, warehouse: { select: { branchId: true } } } },
      certificates: { select: { warehouseId: true, warehouse: { select: { branchId: true } } } },
      expenses: { select: { branchId: true } },
    }) as const;
  const linkedSetting = (fileId: string) =>
    prisma.operationSettings.count({
      where: { id: "general", value: { path: ["logoFileId"], equals: fileId } },
    });
  router.post(
    "/files",
    browserBoundary,
    async (req, res, next) => {
      res.locals.filePrincipal = await staff(req);
      next();
    },
    express.raw({ type: () => true, limit: config.R2_MAX_IMAGE_BYTES }),
    async (req, res) => {
      const principal: Awaited<ReturnType<typeof staff>> = res.locals.filePrincipal;
      const adapter = enabled();
      const input = upload.parse(req.query);
      const type = req.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
      const bytes: unknown = req.body;
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.length ||
        !Object.hasOwn(signatures, type) ||
        !signatures[type]?.(bytes)
      )
        throw new AppError(
          415,
          "FILE_TYPE_INVALID",
          "Use a PDF, JPEG, PNG, or WebP matching its content type.",
        );
      const id = randomUUID();
      await prisma.sharedFile.create({
        data: {
          id,
          ownerId: principal.user.id,
          ...input,
          contentType: type,
          sizeBytes: bytes.length,
          state: "UPLOADING",
        },
      });
      try {
        await adapter.put(id, bytes, type);
        const { name, purpose, contentType, sizeBytes, createdAt } = await prisma.sharedFile.update(
          {
            where: { id },
            data: { state: "READY" },
          },
        );
        res.status(201).json({ data: { id, name, purpose, contentType, sizeBytes, createdAt } });
      } catch {
        try {
          await adapter.remove(id);
          await prisma.sharedFile.deleteMany({ where: { id, state: "UPLOADING" } });
        } catch {
          await prisma.sharedFile.updateMany({
            where: { id, state: "UPLOADING" },
            data: { state: "DELETING" },
          });
        }
        throw new AppError(502, "FILE_UPLOAD_FAILED", "The file could not be saved.", { id });
      }
    },
  );
  router.get("/files/:id", async (req, res) => {
    const principal = await staff(req);
    const id = z.uuid().parse(req.params.id);
    const file = await prisma.sharedFile.findUnique({
      where: { id, state: "READY" },
      include: references(),
    });
    if (!file) throw notFound();
    const branches = new Set(
      principal.user.assignments.flatMap((row) => (row.branchId ? [row.branchId] : [])),
    );
    const warehouses = new Set(
      principal.user.assignments.flatMap((row) => (row.warehouseId ? [row.warehouseId] : [])),
    );
    const manager = principal.user.role === "BRANCH_MANAGER";
    const isChainLogo = file.purpose === "CHAIN_SETTINGS" && (await linkedSetting(id)) > 0;
    const attached =
      isChainLogo ||
      file.avatars.length > 0 ||
      file.receipts.length > 0 ||
      file.certificates.length > 0 ||
      file.expenses.length > 0;
    const mayRead =
      (!attached && file.ownerId === principal.user.id) ||
      principal.user.role === "ADMIN" ||
      file.avatars.some(
        (row) =>
          row.id === principal.user.id ||
          (manager &&
            (row.role === "POS_STAFF" || row.role === "INVENTORY_STAFF") &&
            (row.assignments.length
              ? row.assignments.every((assignment) => branches.has(assignment.branchId ?? ""))
              : branches.has(row.reassignmentBranchId ?? ""))),
      ) ||
      (hasPermission(principal, "inventory.read") &&
        [...file.receipts, ...file.certificates].some(
          (row) =>
            warehouses.has(row.warehouseId) ||
            (manager && branches.has(row.warehouse.branchId ?? "")),
        )) ||
      (manager && file.expenses.some((row) => branches.has(row.branchId))) ||
      (isChainLogo && hasPermission(principal, "settings.read"));
    if (!mayRead) throw notFound();
    const adapter = enabled();
    let bytes: Buffer;
    try {
      bytes = await adapter.read(id);
    } catch {
      throw new AppError(502, "FILE_READ_FAILED", "The file is temporarily unavailable.");
    }
    res.set("Cache-Control", "private, no-store");
    res.set("X-Content-Type-Options", "nosniff");
    res.attachment(file.name).type(file.contentType).send(bytes);
  });
  router.delete("/files/:id", browserBoundary, async (req, res) => {
    const principal = await staff(req);
    const id = z.uuid().parse(req.params.id);
    const adapter = enabled();
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shared_files WHERE id = ${id}::uuid FOR UPDATE`;
      const file = await tx.sharedFile.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              avatars: true,
              receipts: true,
              certificates: true,
              expenses: true,
            },
          },
        },
      });
      if (!file || (file.ownerId !== principal.user.id && principal.user.role !== "ADMIN"))
        throw notFound();
      if (
        file.state === "UPLOADING" ||
        Object.values(file._count).some(Boolean) ||
        (await tx.operationSettings.count({
          where: { id: "general", value: { path: ["logoFileId"], equals: id } },
        }))
      )
        throw new AppError(
          409,
          "FILE_IN_USE",
          "The file is being uploaded or is attached to a record.",
        );
      await tx.sharedFile.update({ where: { id }, data: { state: "DELETING" } });
    });
    try {
      await adapter.remove(id);
      await prisma.sharedFile.deleteMany({ where: { id, state: "DELETING" } });
    } catch {
      throw new AppError(
        502,
        "FILE_DELETE_FAILED",
        "File deletion is temporarily unavailable. Retry the request.",
      );
    }
    res.status(204).end();
  });
  return { router, close: () => storage?.close() };
}
