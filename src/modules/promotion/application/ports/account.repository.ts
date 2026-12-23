/** Member account data: address book (B02) and favourites (B03). Implemented with Prisma. */

export interface AddressRecord {
  id: string;
  label: string;
  recipientName: string;
  phone: string;
  address: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AddressFields {
  label: string;
  recipientName: string;
  phone: string;
  address: string;
}

export interface FavoriteRecord {
  productId: string;
  code: string;
  name: string;
  imageUrl: string | null;
  status: "DRAFT" | "ACTIVE" | "INACTIVE";
  /** Set when a branch was given: an unreleased product lock at that branch. */
  lockedAtBranch: boolean;
  createdAt: Date;
}

export interface AccountRepository {
  addresses(customerId: string): Promise<AddressRecord[]>;
  findAddress(customerId: string, addressId: string): Promise<AddressRecord | null>;
  /** Atomic: the first address, or `isDefault`, becomes the only default. */
  createAddress(
    customerId: string,
    fields: AddressFields & { isDefault: boolean },
    limit: number,
  ): Promise<AddressRecord | "LIMIT">;
  updateAddress(
    customerId: string,
    addressId: string,
    patch: Partial<AddressFields> & { isDefault?: true },
  ): Promise<AddressRecord | null>;
  /** Removing the default promotes the most recent remaining address. */
  deleteAddress(customerId: string, addressId: string): Promise<boolean>;

  favorites(customerId: string, branchId: string | null): Promise<FavoriteRecord[]>;
  productStatus(productId: string): Promise<FavoriteRecord["status"] | null>;
  branchExists(branchId: string): Promise<boolean>;
  /** Idempotent; false when the limit is reached and the product is not yet a favourite. */
  addFavorite(customerId: string, productId: string, limit: number): Promise<boolean>;
  removeFavorite(customerId: string, productId: string): Promise<void>;
}
