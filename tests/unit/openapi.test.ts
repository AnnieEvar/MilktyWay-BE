import { describe, expect, it } from "vitest";
import express from "express";
import helmet from "helmet";
import request from "supertest";
import SwaggerParser from "@apidevtools/swagger-parser";
import { createDocsRouter } from "../../src/docs/docs.routes.js";
import { openApiDocument } from "../../src/docs/openapi.js";

const app = express();
app.use(helmet());
app.use(createDocsRouter());
app.get("/api/security-check", (_req, res) => res.json({ status: "ok" }));

describe("Scalar API documentation", () => {
  it("serves a valid OpenAPI 3.1 document with resolvable references", async () => {
    const response = await request(app)
      .get("/openapi.json")
      .expect(200)
      .expect("Content-Type", /json/);
    const document = await SwaggerParser.validate(response.body);
    expect(document.info.title).toBe("MilktyWay API");
    const operationIds = Object.values(openApiDocument.paths).flatMap((path) =>
      Object.values(path).map((operation) => operation.operationId),
    );
    expect(new Set(operationIds).size).toBe(operationIds.length);
  });

  it("documents the 21 order endpoints with idempotency keys on order creation", () => {
    const orderOperations = Object.values(openApiDocument.paths).flatMap((path) =>
      Object.values(path).filter((operation) => operation.tags?.includes("OR - Orders")),
    );
    // 17 order operations + 4 invoice operations (OR-3).
    expect(orderOperations).toHaveLength(21);
    expect(openApiDocument.paths["/api/v1/invoices/{invoiceId}"].get.operationId).toBe(
      "getInvoice",
    );
    expect(openApiDocument.paths["/api/v1/customers/me/loyalty"].get.tags).toEqual([
      "PM - Members",
    ]);
    for (const path of ["/api/v1/orders", "/api/v1/pos/orders"] as const)
      expect(openApiDocument.paths[path].post.parameters).toContainEqual(
        expect.objectContaining({ name: "Idempotency-Key", in: "header", required: true }),
      );
    expect(openApiDocument.paths["/api/v1/orders/quote"].post.security).toEqual([
      {},
      { bearerAuth: [] },
    ]);
  });

  it("documents request inputs before transformations and preserves validation constraints", () => {
    const branchQuery = openApiDocument.paths["/api/v1/branches"].get.parameters;
    expect(branchQuery).toContainEqual(
      expect.objectContaining({
        name: "includeInactive",
        schema: expect.objectContaining({ type: "string", enum: ["true", "false"] }),
      }),
    );
    expect(branchQuery).toContainEqual(
      expect.objectContaining({
        name: "pageSize",
        schema: expect.objectContaining({ type: "integer", minimum: 1, maximum: 100, default: 20 }),
      }),
    );
    const branchPatch = openApiDocument.paths["/api/v1/branches/{id}"].patch;
    expect(branchPatch.requestBody?.content["application/json"].schema).toMatchObject({
      type: "object",
      additionalProperties: false,
      properties: { maxPendingOnline: { minimum: 1, maximum: 10_000 } },
    });
    expect(openApiDocument.paths["/api/v1/pos-terminals"].get.parameters).toContainEqual(
      expect.objectContaining({ name: "branchId", in: "query", required: true }),
    );
    expect(openApiDocument.paths["/api/v1/auth/login"].post.security).toEqual([]);
    expect(openApiDocument.paths["/api/v1/auth/me"].get.security).toEqual([{ bearerAuth: [] }]);
    expect(openApiDocument.paths["/api/v1/auth/logout"].post.responses[204]).not.toHaveProperty(
      "content",
    );
  });

  it("serves Scalar locally with per-request CSP nonces and retains the API security policy", async () => {
    const first = await request(app).get("/docs").expect(200).expect("Content-Type", /html/);
    const second = await request(app).get("/docs/").expect(200);
    expect(first.text).toContain('src="/docs/scalar.js"');
    expect(first.text).toContain('"url": "/openapi.json"');
    expect(first.text).not.toContain("cdn.jsdelivr.net");
    const nonce = /nonce="([^"]+)"/.exec(first.text)?.[1];
    expect(nonce).toBeTruthy();
    expect(first.headers["content-security-policy"]).toContain(
      `script-src 'self' 'nonce-${nonce}'`,
    );
    expect(first.headers["content-security-policy"]).not.toContain("upgrade-insecure-requests");
    expect(second.text).not.toContain(`nonce="${nonce}"`);
    const bundle = await request(app)
      .get("/docs/scalar.js")
      .expect(200)
      .expect("Content-Type", /javascript/);
    expect(bundle.text.length).toBeGreaterThan(100_000);
    const api = await request(app).get("/api/security-check").expect(200);
    expect(api.headers["content-security-policy"]).toContain("script-src 'self'");
    expect(api.headers["content-security-policy"]).not.toContain("'nonce-");
  });
});
