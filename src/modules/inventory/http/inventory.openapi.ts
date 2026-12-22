import { z } from "zod";
import { dataResponse, jsonSchema, operation, schemaRef } from "../../../shared/http/openapi.js";
import * as schemas from "./inventory.schema.js";
import { endpointOpenApi, stockEndpoints } from "./stock.endpoints.js";
import { workflowEndpoints } from "./workflow.endpoints.js";
import { inventoryP1Endpoints } from "./inventory-p1.endpoints.js";

const unit = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  dimension: z.enum(["MASS", "VOLUME", "COUNT"]),
});
const item = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  group: schemas.groupSchema.nullable(),
  kind: z.enum(["RAW", "PREPARED", "PACKAGING"]),
  baseUnitId: z.uuid(),
  baseUnit: z.string(),
  dimension: z.enum(["MASS", "VOLUME", "COUNT"]),
  minimum: schemas.quantitySchema,
  storage: z.string(),
  shelfLifeDays: z.number().int().nullable(),
  isActive: z.boolean(),
  lockVersion: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const op = operation.bind(undefined, "IN - Inventory");
const itemData = dataResponse(schemaRef("InventoryItem"));
export const inventoryOpenApi = {
  schemas: { InventoryUnit: jsonSchema(unit), InventoryItem: jsonSchema(item) },
  paths: {
    ...endpointOpenApi([...stockEndpoints, ...workflowEndpoints, ...inventoryP1Endpoints]),
    "/api/v1/inventory/units": {
      get: op("listInventoryUnits", "List base units (inventory readers)", {
        response: dataResponse({ type: "array", items: schemaRef("InventoryUnit") }),
      }),
    },
    "/api/v1/inventory/items": {
      get: op("listInventoryItems", "Search inventory definitions (inventory readers)", {
        query: schemas.listItemsSchema,
        response: dataResponse(schemaRef("InventoryItem"), true),
        description:
          "Global reference data only. No stock quantities or warehouse data are returned. Stable code/id order; active items by default.",
      }),
      post: op("createInventoryItem", "Create a chain-wide ingredient (ADMIN)", {
        browser: true,
        body: schemas.createItemSchema,
        status: 201,
        response: itemData,
        description:
          "Group determines kind. Select baseUnitId from inventory/units. minimum is a decimal string and a default threshold, not a stock balance. Creation and audit commit together.",
      }),
    },
    "/api/v1/inventory/items/{id}": {
      get: op("getInventoryItem", "Read an inventory definition (inventory readers)", {
        id: true,
        response: itemData,
      }),
      patch: op("updateInventoryItem", "Update ingredient metadata/default threshold (ADMIN)", {
        id: true,
        browser: true,
        body: schemas.updateItemSchema,
        response: itemData,
        description:
          "Requires current lockVersion. Omitted fields are preserved; shelfLifeDays:null clears it. Code, group/kind, activity and base unit are immutable here to protect existing recipes. No stock changes.",
      }),
    },
  },
};
