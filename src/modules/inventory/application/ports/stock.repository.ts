import type {
  StockScope,
  StockWarehouse,
  StockQuery,
  LotQuery,
  StockLot,
  StockReceipt,
  ReceiptInput,
  UnitConversion,
  CreateConversion,
  UpdateConversion,
  StockCount,
  CountInput,
  StockBalance,
  StockPolicy,
  StockMovement,
  MovementQuery,
  ThresholdMute,
} from "../../domain/stock.js";

export interface StockRepository {
  listThresholdMutes(
    scope: StockScope,
    input: StockQuery,
  ): Promise<{ items: ThresholdMute[]; total: number }>;
  saveThresholdMute(
    input: {
      inventoryItemId: string;
      warehouseId: string | null;
      reason: string;
      isActive: boolean;
      lockVersion: number | null;
    },
    actorId: string,
  ): Promise<ThresholdMute>;
  listWarehouses(scope: StockScope): Promise<StockWarehouse[]>;
  findWarehouse(id: string): Promise<StockWarehouse | null>;
  createWarehouse(input: {
    code: string;
    name: string;
    kind: StockWarehouse["kind"];
    branchId: string | null;
  }): Promise<StockWarehouse>;
  listConversions(): Promise<UnitConversion[]>;
  findConversion(id: string): Promise<UnitConversion | null>;
  createConversion(input: CreateConversion): Promise<UnitConversion>;
  updateConversion(id: string, input: UpdateConversion): Promise<UnitConversion>;
  listLots(
    scope: StockScope,
    input: LotQuery,
    today: string,
  ): Promise<{ items: StockLot[]; total: number }>;
  isIntakeLot(id: string): Promise<boolean>;
  findLot(id: string, scope: StockScope): Promise<StockLot | null>;
  updateLot(
    id: string,
    version: number,
    patch: {
      quantity?: string;
      reservedQuantity?: string;
      quality?: "PASS" | "QUARANTINE";
      isLocked?: boolean;
      certificateFileId?: string | null;
    },
    actorId?: string,
  ): Promise<StockLot>;
  createReceipt(input: ReceiptInput, actorId: string): Promise<StockReceipt>;
  listReceipts(
    scope: StockScope,
    input: StockQuery,
  ): Promise<{ items: StockReceipt[]; total: number }>;
  createCount(
    input: CountInput & { theoretical: string; variance: string; unitCost: string },
    actorId: string,
  ): Promise<StockCount>;
  findCount(id: string, scope: StockScope): Promise<StockCount | null>;
  listCounts(
    scope: StockScope,
    input: StockQuery & { status?: "PENDING" | "APPROVED" | undefined },
  ): Promise<{ items: StockCount[]; total: number }>;
  approveCount(id: string, actorId: string, now: Date): Promise<StockCount>;
  addMovement(input: Omit<StockMovement, "id" | "createdAt">): Promise<StockMovement>;
  listMovements(
    scope: StockScope,
    input: MovementQuery,
  ): Promise<{ items: StockMovement[]; total: number }>;
  balances(
    scope: StockScope,
    input: StockQuery,
    today: string,
  ): Promise<{ items: StockBalance[]; total: number }>;
  summary(
    scope: StockScope,
    warehouseId: string | undefined,
    today: string,
  ): Promise<{
    itemCount: number;
    lowStockItems: number;
    expiringLots: number;
    quarantineLots: number;
    expiredLots: number;
    pendingCounts: number;
  }>;
  findPolicy(warehouseId: string, inventoryItemId: string): Promise<StockPolicy | null>;
  savePolicy(input: {
    warehouseId: string;
    inventoryItemId: string;
    minimum: string;
    lockVersion: number | null;
  }): Promise<StockPolicy>;
  stockAudit(input: {
    actorId: string;
    targetId: string;
    action: string;
    reason: string;
    before?: object | null;
    after: object;
  }): Promise<void>;
}
