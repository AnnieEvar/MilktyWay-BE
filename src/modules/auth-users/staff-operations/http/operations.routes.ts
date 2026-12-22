import { Router, type RequestHandler } from "express";
import type { Config } from "../../../../config/env.js";
import { forbidden, unauthorized } from "../../../../shared/application/errors.js";
import type { AuthService } from "../../index.js";
import type { OperationsService } from "../application/operations.service.js";
import { operationsEndpoints } from "./operations.endpoints.js";

export function createOperationsRouter(
  service: OperationsService,
  auth: AuthService,
  config: Pick<Config, "origins">,
) {
  const router = Router();
  const protect: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization");
    if (!header?.startsWith("Bearer ") || header.length > 4096) throw unauthorized();
    res.locals.auth = await auth.authenticate(header.slice(7));
    res.set("Cache-Control", "no-store");
    next();
  };
  const browser: RequestHandler = (req, _res, next) => {
    const origin = req.get("origin");
    if (!origin || !config.origins.includes(origin) || req.get("x-requested-with") !== "MilktyWay")
      throw forbidden();
    next();
  };
  for (const endpoint of operationsEndpoints) {
    const handler: RequestHandler = async (req, res) => {
      if (!res.locals.auth) throw unauthorized();
      res.status(endpoint.status ?? 200).json(await endpoint.run(service, res.locals.auth, req));
    };
    router[endpoint.method](
      endpoint.path,
      ...(endpoint.method === "get" ? [protect] : [browser, protect]),
      handler,
    );
  }
  return router;
}
