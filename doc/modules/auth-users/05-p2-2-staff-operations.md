# P2.2: staff profiles, shift changes, notifications and settings

Implemented on `feat/inventory`, following the P1 inventory work. This is an AU
sub-capability at `src/modules/auth-users/staff-operations`; the eight existing
business modules remain intact. The composition root injects inventory, order and
financial alert readers. Profiles, credentials, sessions and notification delivery
stay owned by AU.

All paths below start with `/api/v1`. See `/docs` or `/openapi.json` for the full
request/response schemas. Routes and OpenAPI operations share an endpoint registry.
Every route requires a live staff session. Writes require an allowlisted `Origin`
and `X-Requested-With: MilktyWay`. Customers cannot use these endpoints.

## Profiles and sessions

| Method      | Path                      | Behavior                                             |
| ----------- | ------------------------- | ---------------------------------------------------- |
| GET / PATCH | `/users/me/profile`       | Read/update own profile                              |
| GET / PATCH | `/users/{id}/profile`     | Read/update a managed subordinate's profile          |
| POST        | `/users/me/password`      | Change password after verifying the current one      |
| GET         | `/users/me/sessions`      | List up to 100 live sessions, identifying the caller |
| DELETE      | `/users/me/sessions/{id}` | Revoke an own session                                |

Profile PATCH accepts `profileVersion` and at least one of `fullName`, `phone`
(Vietnamese local format, or null) and `address`. The returned version increments
on every successful update. Stale versions return `409 SO_VERSION_CONFLICT`.
Managed updates also require a `reason` of 5–500 characters. A branch manager can
only manage POS/inventory staff in their assigned branches; existing AU access
rules still govern role/status/assignment changes through their original routes.
Email, employee code, role, status and creation date are read-only here.

Password body:

```json
{
  "currentPassword": "the current password",
  "newPassword": "a different password of at least 12 characters"
}
```

The new password must be 12–128 characters and differ from the old one. This action
is limited to five attempts per account per 15 minutes. Success atomically replaces
the password hash, revokes **all** staff sessions including the caller, and audits
the action. The response is `{ "data": { "reauthenticate": true } }`; FE must clear
its cached staff/token state and return to login. Access tokens and refresh cookies
from revoked sessions immediately fail. A failed current-password check changes
nothing. Login rechecks the hash in its own transaction, so an in-flight login with
an obsolete password cannot bypass a concurrent password change.

Session responses contain real creation, expiry and idle-expiry times and a
`current` flag. They contain no CSRF/refresh tokens, password hashes, invented IP
locations or device labels. The system does not yet capture device metadata or
provide employee identity-document/avatar upload through this API.

## Roster and shift-change workflow

| Method     | Path                                    | Behavior                                      |
| ---------- | --------------------------------------- | --------------------------------------------- |
| GET / POST | `/staff/work-shifts`                    | Read roster / schedule a future shift         |
| POST       | `/staff/work-shifts/{id}/cancel`        | Cancel a future scheduled shift               |
| GET        | `/staff/shift-replacements?shiftId=...` | List up to 100 available same-role colleagues |
| GET / POST | `/staff/shift-changes`                  | Read change requests / request a replacement  |
| POST       | `/staff/shift-changes/{id}/decision`    | Accept, decline, approve, reject or cancel    |

Roster queries require `from`/`to` ISO timestamps, spanning at most 93 days, and
support `branchId`, `userId`, `page`, `pageSize`. Managers see their branches; other
staff see only their own roster. Scheduling and cancellation require ADMIN or a
manager assigned to the branch. POST requires `userId`, `branchId`, `startsAt`,
`endsAt` and optional `note`. The branch and employee assignment must be active;
the shift must start in the future, last at most 24 hours, and not overlap another
scheduled shift for that employee. Adjoining shifts are permitted.

Request body:

```json
{
  "clientRequestId": "00000000-0000-4000-8000-000000000001",
  "shiftId": "00000000-0000-4000-8000-000000000002",
  "shiftVersion": 0,
  "replacementId": "00000000-0000-4000-8000-000000000003",
  "reason": "Please cover my scheduled shift"
}
```

Only the scheduled employee may submit the request. The replacement must be a
different active employee of the same role at the same branch, without an
overlapping shift. One open request is allowed per shift, enforced by a partial
unique database index. Replaying the same client request returns the existing
request; reusing its key with different data returns 409.

```text
PENDING_ACCEPTANCE -- replacement ACCEPT --> PENDING_APPROVAL
PENDING_APPROVAL -- independent manager/admin APPROVE --> APPROVED
Either pending state -- requester CANCEL --> CANCELLED
Either pending state -- replacement DECLINE / manager REJECT --> REJECTED
```

Decisions require `lockVersion`, `action`, `reason`. Managers cannot approve a
request in which they are the requester or replacement. Approval rechecks employee
roles, assignments, active branch, shift ownership/version and availability, then
transfers the roster, closes the request, audits and notifies both participants in
one serializable transaction. Concurrent overlapping schedules and duplicate
approvals cannot both succeed. Started/cancelled shifts cannot be transferred.
Pending requests must be resolved before cancelling their roster shift.

These are **personnel roster shifts**. Financial `/cash-shifts` records, their
openers, terminal assignments and reconciliation totals are not reassigned by
this workflow. Operational handover still uses the existing cash/inventory APIs.

## Notification inbox and worker

| Method | Path                   | Behavior                                           |
| ------ | ---------------------- | -------------------------------------------------- |
| GET    | `/notifications`       | Persistent personal inbox and current unread count |
| PATCH  | `/notifications/{id}`  | Set `{ "read": true/false }`                       |
| POST   | `/notifications/inbox` | Bulk `READ` or `ARCHIVE_READ` up to `before`       |

GET accepts `category=inventory|sales|shifts|system`, `unreadOnly=true|false` and
pagination. It returns `{ data: [...], meta: {...}, unreadCount }`. The unread count
covers the visible inbox, independently of the current category/page. Each item
has `title`, `message`, `path`, `tone`, scope IDs, timestamps and read state.

Inbox state is per recipient and survives login/browser changes. Every read and
mutation rechecks current role/branch/warehouse scope. Inventory staff do not get
sales details, POS staff do not get inventory details, and financial alerts remain
ADMIN-only even after an account's role changes. Other users' IDs return 404.
Archiving only affects already-read messages. The cutoff cannot be in the future.

The server runs one alert sweep at startup and once per minute, with no overlapping
sweep in a process. Unique `(userId,eventKey)` records also deduplicate across
server instances. Archiving a message does not recreate it on the next sweep.
No HTTP endpoint accepts arbitrary recipients, messages, links or worker execution.

Sources:

- Scheduled/cancelled shifts and change requests/decisions create messages in the
  same transaction as the action. A replacement gets the request, managers get
  accepted requests awaiting approval, and participants get the decision.
- Lot expiry: one notification per configured warning stage, 48-hour stage and
  expired stage, for lots with positive remaining stock in active locations.
- Safety stock: reuses the inventory balance calculation, including reservation,
  expiry, locks, location thresholds and global/location alert mutes. At most one
  warning per warehouse/item/Vietnam business day.
- Prepared batches: completed, passing PREPARED output with stock remaining;
  warning 15 minutes before, and again at, the configured 4/6-hour limit from
  completion. The warning requests a quality check; it never destroys stock.
  This shared limit currently applies to prepared batches, rather than deriving a
  separate duration for each recipe.
- Online orders still pending after three minutes. The existing order worker
  handles timeout cancellation; notifications do not reroute orders.
- Sustained loss: uses the existing report calculation and
  `REPORT_LOW_MARGIN_MONTHS` complete months (default three), with approved
  expenses and the existing estimated COGS/tax assumptions. ADMIN receives one
  in-app alert per branch/month. This is not a claim of measured recipe-level COGS.

Delivery is persisted **in-app**, consumed by polling. Browser sounds/popups,
email, SMS, push and realtime connections require separate FE/transport work;
this change does not send messages through external providers.

## Settings

GET/PUT `/settings/general`, `/settings/sales`, `/settings/notifications`.
All staff can read general/sales presentation defaults; notification rules and all
writes are ADMIN-only. PUT is a full replacement:

```json
{
  "lockVersion": null,
  "value": {
    "confirmationTimeoutMinutes": 5,
    "onlineAcceptance": "manual",
    "defaultSugarIcePercent": 100,
    "requireCashDeclaration": true,
    "loyaltySpendPerPointVnd": 10000,
    "loyaltyRetention": "12m"
  },
  "reason": "Update chain sales policy"
}
```

Use `null` only before the first save; the first persisted version is `0`, then
increments. Send the complete `value` returned by GET when editing: omitted fields
take schema defaults. Unknown fields are rejected. Every write is audited. Empty
stores return explicit defaults with a null version and timestamp; company legal
details are not populated with demo tax numbers/contact information.

| Group         | Fields and effect                                                                                                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General       | `companyName`, `taxVat`, `supportEmail`, `businessPhone`, `hqAddress`, `baseCurrency`, `dateFormat`, `timezone`, `roundingRule`, `paperSize`, `printMode`, `billFooter`: persisted FE/receipt presentation preferences |
| Sales         | Confirmation timeout (1–120 minutes, FE currently offers 3/5/10), online acceptance, default sugar/ice (50/70/100), opening cash declaration, loyalty spend per point (10000/20000 VND), retention (`12m`/`endyear`)   |
| Notifications | `expiringLots`, `lowStock`, `cookedBatch`, `belowBreakEven`, `pendingOnlineOrders`: enable/disable future generated alerts; existing inbox messages are retained                                                       |

Runtime effects:

- Confirmation deadlines apply to new COD orders and the confirmation window
  opened after a successful prepaid payment. Auto-accept confirms a COD/zero-total
  order immediately, or a prepaid order only after payment. Existing deadlines
  remain unchanged. Unsaved settings use the existing environment timeout.
- `requireCashDeclaration=false` allows opening a cash shift without
  `openingCashVnd`; the recorded opening amount is zero. Closing counts remain
  mandatory for financial reconciliation.
- Completed paid member orders use the current points rate and snapshot the
  expiry onto the new ledger credit. `12m` uses Vietnam calendar months (leap days
  clamp); `endyear` expires at the next Vietnam new year. Existing credits retain
  their expiry, and migrated legacy credits with no expiry remain valid. Full
  refund reversals copy the original credit's expiry to prevent a later negative
  balance after expiration. Member lookup and report point totals exclude expired
  credits. No destructive annual point-reset job is needed.
- Printing, receipt layout and sugar/ice initial selections require FE to read
  these settings. Explicit order options and catalog defaults remain authoritative.
  `roundingRule` is a presentation preference; order/payment amounts remain exact
  integer VND. This change does not silently alter prices or tax calculations.
- Inventory/procurement settings continue through `/inventory/settings` and are
  used by the alert readers; no second copy of those policies is introduced.

## Deployment and verification

Update 27/12/2026: Sales settings also expose `manualDiscount: { enabled, maxPercent, maxAmountVnd }`, disabled by default. Enabling requires both positive limits; applying a discount additionally requires `orders.manualDiscount` in the order branch. ADMIN/BRANCH_MANAGER have that permission by default, while a cashier needs an explicit permission-matrix grant. Older Sales forms that omit the new field preserve its saved policy. See [the FE operations handoff](../order/10-fe-operations-handoff.md) for quote, checkout, invoice/report/refund behavior and examples.

Migration: `202612220002_staff_operations`. It adds profile fields, roster/change
tables, persistent notifications, versioned settings and nullable loyalty expiry,
plus foreign keys, state/time checks and the one-pending-request unique index.
Deploy migrations before starting the new server. No migration is executed against
a shared/live database by this implementation task.

The integration suite exercises these APIs with the restricted runtime SQL role
against a disposable PostgreSQL instance, including concurrent scheduling/approval,
session and refresh revocation, scope changes, settings conflicts, COD/prepaid
acceptance, loyalty completion/refund/expiry, and real alert generation/deduplication.

The FE repositories are unchanged. Replace their profile/shift-request toasts,
header notification fixtures and local settings storage with the endpoints above.
