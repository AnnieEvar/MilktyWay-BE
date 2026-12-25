export type CustomerReturnStockItems = { lotId: string; quantity: string }[];

export interface CustomerReturnStockInput {
  returnId: string;
  orderId: string;
  branchId: string;
  actorId: string;
  reason: string;
  now: Date;
  items: CustomerReturnStockItems;
}
