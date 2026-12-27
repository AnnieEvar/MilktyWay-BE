# BR API — Branches, POS Terminals, and Cash Shifts

Base URL: `/api/v1`. This is a basic implementation for the project demo. JSON responses use `{ "data": ... }`; lists also return `meta` with `page`, `pageSize`, and `total`. List defaults are page 1 and page size 20, with a maximum page size of 100.

Protected requests require `Authorization: Bearer ACCESS_TOKEN` from AU login. Every write also requires an allowlisted `Origin` and `X-Requested-With: MilktyWay`, matching the AU browser configuration. IDs are UUIDs. Codes are trimmed and converted to uppercase. All cash amounts are integer VND between 0 and 2,000,000,000.

## Branches

- `GET /branches`: public active branches and active delivery zones. Supports `page`, `pageSize`, and `includeInactive=false`. An authenticated ADMIN may pass `includeInactive=true` to see all branches and zones.
- `POST /branches`: ADMIN creates a branch. Required fields: `code`, `name`. Optional fields: `address` (default empty), `phone` (Vietnamese ten-digit number or null), `operatingHours` (free-text schedule), `isActive` (default true), `acceptsOnline` (default true), and `maxPendingOnline` (default 20, range 1–10,000).
- `PATCH /branches/{id}`: ADMIN updates any of those fields. Omitted fields keep their current values. An open cash shift prevents branch deactivation; close its shifts first.
- `PUT /branches/{id}/delivery-zones`: ADMIN replaces the entire zone list. Body: `{ "zones": [{ "name": "Ward 1", "areaCode": "WARD-1", "feeVnd": 15000, "isActive": true }] }`. `feeVnd` defaults to 0 and `isActive` to true. An empty list clears the zones. Area codes must be unique within a branch.

Example create request:

```json
{
  "code": "CN03",
  "name": "MilktyWay District 3",
  "address": "123 Demo Street",
  "operatingHours": "08:00–22:00",
  "acceptsOnline": true
}
```

`acceptsOnline` and `maxPendingOnline` store configuration for later ordering integration; this module does not accept or route orders.

## POS terminals

- `GET /pos-terminals?branchId=UUID`: ADMIN sees a branch's terminals; BRANCH_MANAGER sees assigned branches; POS_STAFF sees assigned terminals. Also supports `page` and `pageSize`.
- `POST /pos-terminals`: BRANCH_MANAGER creates a terminal in an assigned active branch. Body: `{ "branchId": "UUID", "code": "POS-01" }`. Each branch has one current terminal at most. A second create returns `409 BR_TERMINAL_ALREADY_EXISTS`, even if the current terminal is inactive. The terminal list excludes archived terminals.

A POS assignment with a branch but no terminal restriction permits the current terminal in that branch. Migration `202612250004_one_pos_terminal_per_branch` retains the terminal with the open shift, otherwise preferring an active terminal and then Q1. It archives extra terminals and preserves order and shift history. Branches with more than one open shift must close the extra shifts before applying the migration.

- `PATCH /pos-terminals/{id}` accepts `{ "isActive": false, "lockVersion": 0, "reason": "Temporarily suspended" }` with the branch's `terminals.create` permission. Responses and terminal lists include `lockVersion`. Every accepted change increments it and records an audit entry; a stale version returns `409 BR_VERSION_CONFLICT`. Suspension refuses open/pending-handover shifts (`BR_OPEN_SHIFT_EXISTS`), held/claimed carts, unpaid POS orders and pending payments (`BR_TERMINAL_BUSY`, with counts). Reactivation uses the same current terminal in an active branch; an archived terminal cannot be reactivated. Changes and sales/shift creation use serializable transactions.

## Cash shifts

- `GET /cash-shifts?branchId=UUID`: ADMIN, assigned BRANCH_MANAGER, or assigned POS_STAFF. POS terminal restrictions apply to rows and totals. Supports `page`, `pageSize`, and optional `status=OPEN` or `status=CLOSED`.
- `POST /cash-shifts/open`: assigned BRANCH_MANAGER only. Body: `{ "terminalId": "UUID", "openingCashVnd": 500000 }`. The terminal and branch must be active. The database permits only one open shift per terminal.
- `GET /pos-terminals/{id}/status` returns terminal availability and its active shift. `GET /cash-shifts/{id}/handover-preview` returns opening cash, cash payments, cash refunds, expected cash, the pending payment count and `eligibleReviewers` (HANDOVER-01): `{ id, fullName, employeeCode }` of the active branch managers assigned to the shift's branch whose role still has `shifts.verifyHandover` in the permission matrix, other than the caller, sorted by name then code. The caller needs no `users.read`. `[]` means nobody can confirm now.
- `POST /cash-shifts/{id}/handover/request` and the existing `/close` route submit the same request. Send `closingCashVnd`, `reviewerId`, an optional `note` and optional `inventory` rows with `lotId` and decimal `countedQuantity`. A requester other than the opener must include a note. `reviewerId` must be one of the `eligibleReviewers` at request time (`422 BR_INVALID_REVIEWER` otherwise). The handover stores `reviewerEmployeeCode` next to `reviewerName`, also in the shift list. The shift returns `HANDOVER_PENDING` and takes no more POS sales until it is confirmed, withdrawn or rejected.
- `POST /cash-shifts/{id}/handover/confirm` accepts `handoverId`, `confirmCash: true`, `confirmInventory: true` and `confirmRecount`. The designated branch manager signs in separately. The API requires a recount acknowledgment when the cash difference exceeds 20,000 VND. Pending payments or changed cash totals block closure.
- `POST /cash-shifts/{id}/handover/reject` (HANDOVER-02) accepts `handoverId` and `reason` (1–300 characters). Only the designated branch manager may send the count back. The shift returns to `OPEN` with `lastRejection` (`reason`, `reviewerName`, `rejectedAt`), the requester receives a `shifts` notification and an audit row `CASH_HANDOVER_REJECTED` is written. The requester counts again and sends a new handover, which clears `lastRejection`. A handover already confirmed, withdrawn or rejected answers `409`.
- `POST /cash-shifts/{id}/handover/withdraw` accepts `handoverId` and lets the requester reopen the handover for editing. `GET /cash-shifts/{id}/summary` includes the opener's name and the recorded handover.

- Handover preview includes `eligibleReviewers[]` with `id`, `fullName` and `employeeCode`, without requiring `users.read`. Only active, assigned managers with `shifts.verifyHandover` are included; an empty list is returned when none qualify. Request and confirmation recheck access. The handover snapshots `reviewerName` and `reviewerEmployeeCode`; shift history retains them after confirmation. Rejections also include `reviewerEmployeeCode`. Migration `202612270002_terminal_version_and_handover_identity` backfills known employee codes on existing stored handovers/rejections.
- Send `expectedShiftId` from terminal status with `POST /pos/orders`. A closed, replaced or pending-handover shift returns `409 OR_SHIFT_NOT_OPEN` before any order, payment, promotion use or draft conversion is written. Retrying the exact same body/key/actor returns the original sale even after a new shift opens. Omitting the field preserves existing POS clients; FE should send it for all new sales, including held carts.

See [FE operations handoff, 27/12/2026](modules/order/10-fe-operations-handoff.md) for POS payment permissions, manual discounts and line-item returns.

## Errors and setup

Common statuses: 401 for missing/invalid sessions, 403 for denied roles/scopes, 404 for missing resources, 409 for duplicate codes/open shifts or invalid state transitions, and 422 for invalid payloads. Errors use the existing `{ "error": { "code", "message", "requestId" } }` format.

The migration `202611280001_add_branch_operations` adds branch settings, delivery zones, cash shifts, and their constraints. Apply it to the development database with `npm run db:deploy`; run `npm run db:generate` after schema changes. Existing branch/terminal IDs and AU assignments remain valid. Provision migration-created tables to the runtime database role using the same grant strategy as AU.

`npm run test:integration` creates a disposable PostgreSQL database, applies migrations, grants a restricted runtime role, and exercises the AU/BR APIs. It does not migrate the configured application database.
