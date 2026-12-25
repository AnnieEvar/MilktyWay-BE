import { z } from "zod";
import { authOpenApi } from "../modules/auth-users/index.js";
import { branchOpenApi } from "../modules/branch/index.js";
import { catalogOpenApi } from "../modules/catalog/index.js";
import { orderOpenApi } from "../modules/order/index.js";
import { inventoryOpenApi } from "../modules/inventory/index.js";
import { operationsOpenApi } from "../modules/auth-users/index.js";
import { promotionOpenApi } from "../modules/promotion/index.js";
import { reportOpenApi } from "../modules/report/index.js";
import { paymentOpenApi } from "../modules/payment/index.js";
import { jsonSchema, schemaRef } from "../shared/http/openapi.js";

import { fileOpenApi } from "../modules/files/files.js";

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "MilktyWay API",
    version: "0.1.0",
    description: [
      "Implemented AU (authentication/users), BR (branch operations), CA (catalog), OR (orders), PA (simulated payments), PM (promotions), RP (reports) and IN (inventory reference data) APIs.",
      "Responses use a data envelope; paginated lists also include meta. IDs are UUIDs and cash amounts are integer VND.",
      "To test protected endpoints, log in and paste data.accessToken into Bearer authentication.",
      "Writes and GET /auth/csrf require X-Requested-With: MilktyWay and an allowlisted Origin. Add this docs page's origin to CORS_ORIGINS to test writes in the browser. The browser supplies Origin automatically for writes.",
      "Refresh uses the HttpOnly cookie set by login/OTP verification, the matching session kind, and X-CSRF-Token. To recover the token with GET /auth/csrf, use an allowlisted frontend or a non-browser client that supplies Origin; same-origin browser GET requests may omit it.",
    ].join("\n\n"),
  },
  servers: [{ url: "/", description: "Current API server" }],
  tags: [
    { name: "AU - Authentication & users" },
    { name: "BR - Branch operations" },
    { name: "CA - Catalog" },
    { name: "OR - Orders" },
    { name: "PM - Promotions" },
    { name: "PA - Payments (simulated)" },
    { name: "RP - Reports" },
    { name: "IN - Inventory" },
    { name: "AU - Staff operations" },
    { name: "Files" },
    { name: "Health" },
  ],
  paths: {
    ...authOpenApi.paths,
    ...fileOpenApi,
    ...branchOpenApi.paths,
    ...catalogOpenApi.paths,
    ...orderOpenApi.paths,
    ...promotionOpenApi.paths,
    ...reportOpenApi.paths,
    ...paymentOpenApi.paths,
    ...inventoryOpenApi.paths,
    ...operationsOpenApi.paths,
    "/health/live": {
      get: {
        tags: ["Health"],
        operationId: "getLiveness",
        summary: "Check process liveness",
        security: [],
        responses: {
          "200": {
            description: "Process is alive.",
            content: {
              "application/json": { schema: jsonSchema(z.object({ status: z.literal("ok") })) },
            },
          },
        },
      },
    },
    "/health/ready": {
      get: {
        tags: ["Health"],
        operationId: "getReadiness",
        summary: "Check database readiness",
        security: [],
        responses: {
          "200": {
            description: "Database is ready.",
            content: {
              "application/json": { schema: jsonSchema(z.object({ status: z.literal("ready") })) },
            },
          },
          "503": {
            description: "Database is unavailable.",
            content: {
              "application/json": {
                schema: jsonSchema(z.object({ status: z.literal("unavailable") })),
              },
            },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      staffRefresh: { type: "apiKey", in: "cookie", name: "milktyway_staff_refresh" },
      customerRefresh: { type: "apiKey", in: "cookie", name: "milktyway_customer_refresh" },
    },
    parameters: {
      RequestedWith: {
        name: "X-Requested-With",
        in: "header",
        required: true,
        schema: { type: "string", const: "MilktyWay", default: "MilktyWay" },
      },
    },
    schemas: {
      ...authOpenApi.schemas,
      ...branchOpenApi.schemas,
      ...catalogOpenApi.schemas,
      ...orderOpenApi.schemas,
      ...promotionOpenApi.schemas,
      ...reportOpenApi.schemas,
      ...paymentOpenApi.schemas,
      ...inventoryOpenApi.schemas,
      Pagination: jsonSchema(
        z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }),
      ),
      ApiError: jsonSchema(
        z.object({
          error: z.object({
            code: z.string(),
            message: z.string(),
            details: z.unknown().optional(),
            requestId: z.uuid(),
          }),
        }),
      ),
    },
    responses: {
      ApiError: {
        description:
          "400 malformed JSON; 401 invalid session; 403 denied origin/role/scope; 404 missing resource; 409 conflict; 413 oversized body; 422 validation error; 429 rate limited; 500 unexpected failure.",
        content: { "application/json": { schema: schemaRef("ApiError") } },
      },
    },
  },
};
