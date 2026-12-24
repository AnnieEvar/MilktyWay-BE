/** Held POS carts (POS-01–06, doc/modules/order/09-pos-drafts.md). */

export type DraftStatus = "HELD" | "CLAIMED" | "CONVERTED" | "DISCARDED";

/** One line as POST /pos/orders takes it, with the names the BE quoted when it was saved. */
export interface DraftLine {
  variantId: string;
  quantity: number;
  options: { optionValueId: string; quantity?: number }[];
  note: string;
  /** null when the line did not quote (product locked, deleted…). */
  display: {
    productName: string;
    sku: string;
    sizeCode: string;
    options: { optionValueId: string; name: string; quantity: number }[];
  } | null;
}

export interface DraftRecord {
  id: string;
  code: string;
  clientRequestId: string | null;
  branch: { id: string; code: string; name: string };
  terminal: { id: string; code: string };
  shiftId: string | null;
  channel: "COUNTER" | "TAKEAWAY";
  label: string;
  customerPhone: string | null;
  promotionCodes: string[];
  note: string;
  lines: DraftLine[];
  cupCount: number;
  subtotalVnd: number | null;
  /** Stored status; a CLAIMED draft whose claim expired reads as HELD (see effectiveStatus). */
  status: DraftStatus;
  heldBy: { id: string; fullName: string };
  heldAt: Date;
  claimedBy: { id: string; fullName: string } | null;
  claimedTerminalId: string | null;
  claimedShiftId: string | null;
  claimExpiresAt: Date | null;
  convertedOrderId: string | null;
  convertedAt: Date | null;
  discardedAt: Date | null;
  discardReason: string | null;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DraftFields {
  terminalId: string;
  shiftId: string | null;
  channel: "COUNTER" | "TAKEAWAY";
  label: string;
  customerPhone: string | null;
  promotionCodes: string[];
  note: string;
  lines: DraftLine[];
  cupCount: number;
  subtotalVnd: number | null;
  searchText: string;
}

export interface DraftFilter {
  branchIds: string[] | null;
  terminalId?: string | undefined;
  shiftId?: string | undefined;
  /** ACTIVE = HELD or CLAIMED (the POS counter). */
  status: DraftStatus | "ACTIVE";
  q?: string | undefined;
  page: number;
  pageSize: number;
  now: Date;
}

/** A conditional write: applied only while `lockVersion` matches; false otherwise. */
export interface DraftPatch {
  fields?: Partial<DraftFields>;
  status?: DraftStatus;
  heldById?: string;
  heldAt?: Date;
  claim?: {
    claimedById: string;
    claimedTerminalId: string;
    claimedShiftId: string | null;
    claimExpiresAt: Date;
  } | null;
  convertedOrderId?: string;
  convertedAt?: Date;
  discarded?: { discardedById: string; discardedAt: Date; discardReason: string };
}

export interface DraftRepository {
  findDraft(id: string): Promise<DraftRecord | null>;
  findDraftByRequest(clientRequestId: string): Promise<DraftRecord | null>;
  listDrafts(filter: DraftFilter): Promise<{ items: DraftRecord[]; total: number }>;
  createDraft(
    input: DraftFields & {
      branchId: string;
      branchCode: string;
      clientRequestId: string | null;
      heldById: string;
      heldAt: Date;
    },
  ): Promise<DraftRecord>;
  updateDraft(id: string, lockVersion: number, patch: DraftPatch): Promise<boolean>;
}
