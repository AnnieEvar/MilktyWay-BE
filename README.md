# MilktyWay-BE

## Backend context

Read [doc/backend-standards/README.md](doc/backend-standards/README.md) and documents 01–04 before designing, implementing, or reviewing backend changes. They cover the layered monolith architecture, coding conventions, naming conventions, and Prisma/PostgreSQL/Supabase integration.

Earlier business analysis documents are in `doc/`. Personal notes and progress tracking belong in `doc/.me/`, which is ignored by Git.

## Staff account creation

ADMIN accounts are provisioned internally. ADMIN can create branch managers, and assigned managers can create POS/inventory staff through `POST /api/v1/users`, atomically including their initial assignment. See [the AU creation guide](doc/modules/auth-users/README.md) for the role/scope rules and frontend integration details.

## Staff operations and settings (P2.2)

AU now provides editable staff profiles, password/session management, roster and approved shift replacement, persistent scoped notifications, and versioned general/sales/notification settings. Sales acceptance, loyalty and alert policies use the saved configuration. See [the P2.2 API and integration guide](doc/modules/auth-users/05-p2-2-staff-operations.md) for endpoints, permissions, runtime effects and frontend integration.

## Inventory module

Inventory reference APIs (ingredients, default thresholds, and base-unit lookup) are documented in [doc/modules/inventory](doc/modules/inventory/README.md). The implementation follows the management FE forms; lot balances and stock workflows come in subsequent slices.

## Branch module

The BR module supports branches, delivery zones, POS terminals, and basic cash-shift opening/closing. See [the BR API guide](doc/branch-api.md) for requests and permissions.

After configuring the development database, apply the committed migrations with `npm run db:deploy` and generate the client with `npm run db:generate`. Run `npm run dev` to start the API, or `npm run test:integration` to exercise AU and BR against a disposable local PostgreSQL instance.

## Payment simulation

The PA module supports staff-confirmed cash/COD, simulated QR/online checkout, payment history, refunds, and shift reconciliation. See [the payment guide](doc/modules/payment/README.md) for setup and the FE flow. The backend serves the test checkout page itself; no bank or wallet integration is used.

## Image storage

Cloudflare R2 image-storage preparation is documented in [the R2 guide](doc/r2-image-storage.md). Storage is disabled by default; enabling it requires the R2 variables in `.env.example`. The composition root exposes an optional `imageStorage` adapter for future module upload endpoints.

## API documentation

Run `npm run dev`, then open [Scalar API Reference](http://localhost:3000/docs). The OpenAPI 3.1 document is available at `/openapi.json`. Replace port 3000 with `PORT` when configured differently. Documentation covers the implemented AU/BR endpoints and health checks; request schemas come from the HTTP Zod validators. The Scalar browser bundle is served locally from the installed package, without a CDN dependency.

To test writes or login in Scalar, include the docs origin (for example `http://localhost:3000`) in `CORS_ORIGINS` and restart the server. Requests require `X-Requested-With: MilktyWay`; the documented header defaults to that value. Log in via `/api/v1/auth/login` (staff) or the OTP endpoints (customer), then paste `data.accessToken` into Scalar's Bearer authentication. Refresh cookies are HttpOnly and sent automatically on the same origin; use the returned `data.csrfToken` as `X-CSRF-Token` when refreshing. These routes retain the API's existing role and scope checks.
