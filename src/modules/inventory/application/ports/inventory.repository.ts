import type { StockRepository } from "./stock.repository.js";
import type { WorkflowRepository } from "../../domain/workflows.js";
import type { P1Repository } from "../../domain/p1.js";
import type {
  CreateItemInput,
  InventoryItem,
  InventoryUnit,
  ItemKind,
  ItemListInput,
  UpdateItemInput,
} from "../../domain/inventory.js";

export interface InventoryRepository extends StockRepository, WorkflowRepository, P1Repository {
  listUnits(): Promise<InventoryUnit[]>;
  findUnit(id: string): Promise<InventoryUnit | null>;
  listItems(input: ItemListInput): Promise<{ items: InventoryItem[]; total: number }>;
  findItem(id: string): Promise<InventoryItem | null>;
  createItem(input: CreateItemInput & { kind: ItemKind }): Promise<InventoryItem>;
  updateItem(id: string, input: UpdateItemInput): Promise<InventoryItem>;
  audit(input: {
    actorId: string;
    action: "IN_ITEM_CREATED" | "IN_ITEM_UPDATED";
    before: InventoryItem | null;
    after: InventoryItem;
  }): Promise<void>;
}

export interface InventoryUnitOfWork {
  run<T>(work: (repository: InventoryRepository) => Promise<T>): Promise<T>;
}
