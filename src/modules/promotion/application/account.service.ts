/** Member account: address book (B02) and favourites (B03), doc/modules/promotion/08-customer-account.md. */
import { forbidden } from "../../../shared/application/errors.js";
import type { AuthContext } from "../../../shared/application/auth-context.js";
import type { Principal } from "../../auth-users/index.js";
import { pmError } from "../domain/promotion.js";
import type {
  AccountRepository,
  AddressFields,
  FavoriteRecord,
} from "./ports/account.repository.js";

export interface AccountDeps {
  account: AccountRepository;
  identity: { me(context: AuthContext): Promise<Principal> };
}

export const ADDRESS_LIMIT = 10;
export const FAVORITE_LIMIT = 100;

const addressNotFound = () => pmError(404, "PM_ADDRESS_NOT_FOUND", "Không tìm thấy địa chỉ.");

/** BR-A04: availability of a favourite, at a branch when one is given. */
export function favoriteView(record: FavoriteRecord, branchId: string | null) {
  const availability =
    record.status !== "ACTIVE"
      ? "DISCONTINUED"
      : branchId && record.lockedAtBranch
        ? "UNAVAILABLE_AT_BRANCH"
        : "AVAILABLE";
  return {
    productId: record.productId,
    code: record.code,
    name: record.name,
    imageUrl: record.imageUrl,
    availability,
    addedAt: record.createdAt,
  };
}

export function createAccountService(deps: AccountDeps) {
  const { account } = deps;

  /** BR-A01: a full (not lookup) session of an enrolled member. */
  async function member(context: AuthContext) {
    const principal = await deps.identity.me(context);
    if (principal.kind !== "CUSTOMER") throw forbidden();
    if (!principal.customer.joinedAt)
      throw pmError(403, "PM_NOT_MEMBER", "Tài khoản chưa đăng ký hội viên.");
    return principal.customer;
  }

  return {
    // --- A1–A4 address book ---------------------------------------------------
    async myAddresses(context: AuthContext) {
      return account.addresses((await member(context)).id);
    },
    async addAddress(context: AuthContext, input: AddressFields & { isDefault: boolean }) {
      const customer = await member(context);
      const created = await account.createAddress(customer.id, input, ADDRESS_LIMIT);
      if (created === "LIMIT")
        throw pmError(422, "PM_ADDRESS_LIMIT", `Tối đa ${ADDRESS_LIMIT} địa chỉ.`, {
          limit: ADDRESS_LIMIT,
        });
      return created;
    },
    async updateAddress(
      context: AuthContext,
      addressId: string,
      patch: Partial<AddressFields> & { isDefault?: true },
    ) {
      const customer = await member(context);
      const updated = await account.updateAddress(customer.id, addressId, patch);
      if (!updated) throw addressNotFound();
      return updated;
    },
    async deleteAddress(context: AuthContext, addressId: string) {
      const customer = await member(context);
      if (!(await account.deleteAddress(customer.id, addressId))) throw addressNotFound();
    },

    // --- F1–F3 favourites -----------------------------------------------------
    async myFavorites(context: AuthContext, branchId: string | null) {
      const customer = await member(context);
      if (branchId && !(await account.branchExists(branchId)))
        throw pmError(404, "PM_REFERENCE_NOT_FOUND", "Chi nhánh không tồn tại.", {
          field: "branchId",
        });
      return (await account.favorites(customer.id, branchId)).map((record) =>
        favoriteView(record, branchId),
      );
    },
    async addFavorite(context: AuthContext, productId: string) {
      const customer = await member(context);
      const status = await account.productStatus(productId);
      // A draft is not on any menu; a discontinued product cannot be newly added.
      if (status !== "ACTIVE")
        throw pmError(
          status === null || status === "DRAFT" ? 404 : 422,
          status === null || status === "DRAFT" ? "PM_REFERENCE_NOT_FOUND" : "PM_PRODUCT_INACTIVE",
          status === null || status === "DRAFT"
            ? "Món không tồn tại."
            : "Món đã ngừng bán, không thêm vào yêu thích được.",
          { field: "productId" },
        );
      if (!(await account.addFavorite(customer.id, productId, FAVORITE_LIMIT)))
        throw pmError(422, "PM_FAVORITE_LIMIT", `Tối đa ${FAVORITE_LIMIT} món yêu thích.`, {
          limit: FAVORITE_LIMIT,
        });
    },
    async removeFavorite(context: AuthContext, productId: string) {
      const customer = await member(context);
      await account.removeFavorite(customer.id, productId);
    },
  };
}
