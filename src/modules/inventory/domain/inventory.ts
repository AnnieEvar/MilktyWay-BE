export const itemGroups = ["TEA", "DAIRY", "SYRUP", "TOPPING", "PACKAGING", "PREPARED"] as const;
export type ItemGroup = (typeof itemGroups)[number];
export type ItemKind = "RAW" | "PREPARED" | "PACKAGING";
export type Dimension = "MASS" | "VOLUME" | "COUNT";

export const inventoryNameKey = (name: string): string =>
  name.trim().normalize("NFC").toLocaleLowerCase("vi-VN");

export interface InventoryUnit {
  id: string;
  code: string;
  name: string;
  dimension: Dimension;
}

export interface InventoryItem {
  id: string;
  code: string;
  name: string;
  group: ItemGroup | null;
  kind: ItemKind;
  baseUnitId: string;
  baseUnit: string;
  dimension: Dimension;
  minimum: string;
  storage: string;
  shelfLifeDays: number | null;
  isActive: boolean;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateItemInput {
  code: string;
  name: string;
  group: ItemGroup;
  baseUnitId: string;
  minimum: string;
  storage: string;
  shelfLifeDays: number | null;
}

// Unit/kind/code cannot change while catalog recipes refer to them.
export interface UpdateItemInput {
  lockVersion: number;
  name?: string | undefined;
  minimum?: string | undefined;
  storage?: string | undefined;
  shelfLifeDays?: number | null | undefined;
}

export interface ItemListInput {
  page: number;
  pageSize: number;
  q?: string | undefined;
  group?: ItemGroup | undefined;
  kind?: ItemKind | undefined;
  includeInactive: boolean;
}

export function kindForGroup(group: ItemGroup): ItemKind {
  return group === "PREPARED" || group === "PACKAGING" ? group : "RAW";
}
