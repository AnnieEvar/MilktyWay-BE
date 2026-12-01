import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Router, type RequestHandler } from "express";
import helmet from "helmet";
import { apiReference } from "@scalar/express-api-reference";
import { openApiDocument } from "./openapi.js";

const scalarBundle = fileURLToPath(
  new URL("./browser/standalone.js", import.meta.resolve("@scalar/api-reference")),
);

export function createDocsRouter() {
  const router = Router();
  router.get("/openapi.json", (_req, res) => res.json(openApiDocument));
  router.get("/docs/scalar.js", (_req, res) => res.sendFile(scalarBundle));
  const renderReference: RequestHandler<never, string> = (req, res, next) => {
    const nonce = randomBytes(16).toString("base64");
    res.set("Cache-Control", "no-store");
    // Keep the docs executable under Helmet without relaxing the API's script policy.
    helmet.contentSecurityPolicy({
      directives: {
        scriptSrc: ["'self'", `'nonce-${nonce}'`],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", "blob:"],
        // Local HTTP development must not upgrade the self-hosted bundle to HTTPS.
        upgradeInsecureRequests: null,
      },
    })(req, res, (error?: unknown) => {
      if (error) {
        next(error);
        return;
      }
      apiReference({
        url: "/openapi.json",
        cdn: "/docs/scalar.js",
        pageTitle: "MilktyWay API Reference",
        nonce,
        withDefaultFonts: false,
        agent: { disabled: true },
        persistAuth: false,
      })(req, res, next);
    });
  };
  router.get("/docs", renderReference);
  return router;
}
