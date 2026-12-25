import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Config } from "../../../config/env.js";
import type { Prisma } from "../../../generated/prisma/client.js";
import { AppError } from "../../application/errors.js";

export const filePurposes = [
  "GENERAL",
  "PROFILE",
  "CHAIN_SETTINGS",
  "RECEIPT",
  "LOT_CERTIFICATE",
  "EXPENSE",
] as const;
export type FilePurpose = (typeof filePurposes)[number];

export async function assertFileAttachable(
  db: Prisma.TransactionClient,
  id: string,
  ownerId: string,
  purpose: FilePurpose,
) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM shared_files
    WHERE id = ${id}::uuid AND owner_id = ${ownerId}::uuid AND purpose = ${purpose} AND state = 'READY'
    FOR UPDATE
  `;
  if (!rows.length)
    throw new AppError(
      422,
      "FILE_ATTACHMENT_INVALID",
      "Choose a ready file of the correct purpose that you uploaded.",
    );
}

export function createPrivateFileStorage(config: Config) {
  const client = new S3Client({
    region: "auto",
    endpoint: config.R2_ENDPOINT,
    credentials: {
      accessKeyId: config.R2_ACCESS_KEY_ID,
      secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    maxAttempts: 3,
    requestHandler: { connectionTimeout: 3000, requestTimeout: 10000 },
  });
  const Bucket = config.R2_PRIVATE_BUCKET;
  return {
    async put(id: string, data: Buffer, contentType: string) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: `staff-files/${id}`,
          Body: data,
          ContentType: contentType,
          ContentLength: data.length,
          CacheControl: "private, no-store",
        }),
      );
    },
    async read(id: string) {
      const object = await client.send(new GetObjectCommand({ Bucket, Key: `staff-files/${id}` }));
      if (!object.Body) throw new Error("The private object has no body.");
      return Buffer.from(await object.Body.transformToByteArray());
    },
    async remove(id: string) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: `staff-files/${id}` }));
    },
    close: () => client.destroy(),
  };
}
