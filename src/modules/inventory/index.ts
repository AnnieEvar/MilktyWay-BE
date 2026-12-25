export { createInventoryService, type InventoryService } from "./application/inventory.service.js";
export { createInventoryRouter } from "./http/inventory.routes.js";
export { inventoryOpenApi } from "./http/inventory.openapi.js";
export { inventoryNameKey } from "./domain/inventory.js";

export type {
  CustomerReturnStockInput,
  CustomerReturnStockItems,
} from "./domain/customer-return.js";
