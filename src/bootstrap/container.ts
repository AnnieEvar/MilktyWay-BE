import type { Config } from "../config/env.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { createAuthService, createOperationsService } from "../modules/auth-users/index.js";
import { createPrismaOperationsUnitOfWork } from "../modules/auth-users/staff-operations/infrastructure/prisma-operations.repository.js";
import { createPrismaSalesPolicyReader } from "../modules/auth-users/staff-operations/infrastructure/prisma-sales-policy.js";
import { inventoryAlertCandidates } from "../modules/inventory/infrastructure/prisma-inventory-alerts.js";
import { orderAlertCandidates } from "../modules/order/infrastructure/prisma-order-alerts.js";
import {
  createPrismaAuthRepository,
  createPrismaAuthUnitOfWork,
} from "../modules/auth-users/infrastructure/prisma-auth.repository.js";
import {
  createPasswordHasher,
  createTokenGateway,
} from "../modules/auth-users/infrastructure/security.js";
import { createOtpGateway } from "../modules/auth-users/infrastructure/otp.gateway.js";
import type { OtpGateway } from "../modules/auth-users/application/ports/security.js";
import { createBranchService } from "../modules/branch/index.js";
import {
  createPrismaBranchRepository,
  createPrismaBranchUnitOfWork,
} from "../modules/branch/infrastructure/prisma-branch.repository.js";
import type { ImageStorage } from "../shared/application/image-storage.js";
import { createR2ImageStorage } from "../shared/infrastructure/storage/r2-image-storage.js";
import { createCatalogService } from "../modules/catalog/index.js";
import { createInventoryService } from "../modules/inventory/index.js";
import { createPrismaInventoryUnitOfWork } from "../modules/inventory/infrastructure/prisma-inventory.repository.js";
import {
  createPrismaCatalogRepository,
  createPrismaCatalogUnitOfWork,
} from "../modules/catalog/infrastructure/prisma-catalog.repository.js";
import { createOrderService } from "../modules/order/index.js";
import { createPaymentService } from "../modules/payment/index.js";
import { createPaymentTokens } from "../modules/payment/infrastructure/payment-tokens.js";
import { createPrismaPaymentUnitOfWork } from "../modules/payment/infrastructure/prisma-payment.repository.js";
import { createPromotionService } from "../modules/promotion/index.js";
import { createReportServices } from "../modules/report/index.js";
import {
  createPrismaReportRepository,
  createPrismaReportUnitOfWork,
} from "../modules/report/infrastructure/prisma-report.repository.js";
import {
  createPrismaPromotionRepository,
  createPrismaPromotionUnitOfWork,
} from "../modules/promotion/infrastructure/prisma-promotion.repository.js";
import { createPrismaComplaintRepository } from "../modules/order/infrastructure/prisma-complaint.repository.js";
import { createPrismaInvoiceRepository } from "../modules/order/infrastructure/prisma-invoice.repository.js";
import { createPrismaReturnUnitOfWork } from "../modules/order/infrastructure/prisma-return.repository.js";
import { createPrismaAccountRepository } from "../modules/promotion/infrastructure/prisma-account.repository.js";
import { createPrismaMemberRepository } from "../modules/promotion/infrastructure/prisma-member.repository.js";
import {
  createPrismaOrderRepository,
  createPrismaOrderUnitOfWork,
} from "../modules/order/infrastructure/prisma-order.repository.js";

import { createFiles } from "../modules/files/files.js";

export async function createContainer(
  config: Config,
  prisma: PrismaClient,
  overrides: { clock?: () => Date; otp?: OtpGateway; imageStorage?: ImageStorage | null } = {},
) {
  const passwords = await createPasswordHasher();
  const tokens = createTokenGateway({
    accessSecret: config.ACCESS_TOKEN_SECRET,
    otpSecret: config.OTP_HMAC_SECRET,
    issuer: config.JWT_ISSUER,
    fixedOtpCode: config.OTP_FIXED_ENABLED ? config.OTP_FIXED_CODE : null,
  });
  const repository = createPrismaAuthRepository(prisma);
  const unitOfWork = createPrismaAuthUnitOfWork(prisma);
  const service = createAuthService({
    repository,
    unitOfWork,
    passwords,
    tokens,
    otp: overrides.otp ?? createOtpGateway(config),
    clock: overrides.clock ?? (() => new Date()),
    settings: {
      accessTtlSeconds: config.ACCESS_TOKEN_TTL_SECONDS,
      sessionTtlSeconds: config.SESSION_TTL_SECONDS,
      rememberSessionTtlSeconds: config.REMEMBER_SESSION_TTL_SECONDS,
      idleTtlSeconds: config.SESSION_IDLE_TTL_SECONDS,
      bypassOtpRateLimit: config.ALLOW_OTP_RATE_LIMITER,
    },
  });
  const salesDefaults = { confirmationTimeoutMinutes: config.ORDER_CONFIRM_TIMEOUT_MINUTES };
  const salesPolicies = createPrismaSalesPolicyReader(prisma, salesDefaults);
  const branchService = createBranchService({
    salesPolicies,
    repository: createPrismaBranchRepository(prisma),
    unitOfWork: createPrismaBranchUnitOfWork(prisma),
    identity: service,
    clock: overrides.clock ?? (() => new Date()),
  });
  const imageStorage =
    overrides.imageStorage !== undefined
      ? overrides.imageStorage
      : config.R2_ENABLED
        ? createR2ImageStorage(config)
        : null;
  const catalogService = createCatalogService({
    repository: createPrismaCatalogRepository(prisma),
    unitOfWork: createPrismaCatalogUnitOfWork(prisma),
    identity: service,
    clock: overrides.clock ?? (() => new Date()),
    images: imageStorage,
    settings: {
      requireSeparateApprover: config.CATALOG_REQUIRE_SEPARATE_APPROVER,
      maxImageBytes: config.R2_MAX_IMAGE_BYTES,
    },
  });
  const paymentTokens = createPaymentTokens(config.ACCESS_TOKEN_SECRET);
  const paymentService = createPaymentService({
    salesPolicies,
    unitOfWork: createPrismaPaymentUnitOfWork(prisma, createPrismaOrderRepository),
    identity: service,
    tokens: paymentTokens,
    clock: overrides.clock ?? (() => new Date()),
    settings: {
      publicUrl: config.PAYMENT_PUBLIC_URL,
      mockEnabled: config.PAYMENT_MOCK_ENABLED,
      ttlMinutes: config.PAYMENT_TTL_MINUTES,
      confirmMinutes: config.ORDER_CONFIRM_TIMEOUT_MINUTES,
    },
  });
  const orderService = createOrderService({
    salesPolicies,
    repository: createPrismaOrderRepository(prisma),
    unitOfWork: createPrismaOrderUnitOfWork(prisma),
    invoices: createPrismaInvoiceRepository(prisma),
    complaints: createPrismaComplaintRepository(prisma),
    identity: service,
    clock: overrides.clock ?? (() => new Date()),
    settings: {
      confirmTimeoutMinutes: config.ORDER_CONFIRM_TIMEOUT_MINUTES,
      paymentTimeoutMinutes: config.PAYMENT_TTL_MINUTES,
      paymentMockEnabled: config.PAYMENT_MOCK_ENABLED,
      cogsPercent: config.REPORT_ESTIMATED_COGS_PERCENT,
      shipping: {
        feeVnd: config.ORDER_SHIPPING_FEE_VND,
        freeFromVnd: config.ORDER_FREE_SHIPPING_FROM_VND,
      },
    },
    paymentAccess: paymentTokens,
    returns: {
      unitOfWork: createPrismaReturnUnitOfWork(prisma),
      refunds: paymentService,
    },
  });
  const promotionService = createPromotionService({
    repository: createPrismaPromotionRepository(prisma),
    unitOfWork: createPrismaPromotionUnitOfWork(prisma),
    members: createPrismaMemberRepository(prisma),
    account: createPrismaAccountRepository(prisma),
    identity: service,
    clock: overrides.clock ?? (() => new Date()),
  });
  const reportServices = createReportServices({
    repository: createPrismaReportRepository(prisma),
    unitOfWork: createPrismaReportUnitOfWork(prisma),
    identity: service,
    clock: overrides.clock ?? (() => new Date()),
    settings: {
      cogsPercent: config.REPORT_ESTIMATED_COGS_PERCENT,
      taxPercent: config.REPORT_ESTIMATED_TAX_PERCENT,
      lowMarginMonths: config.REPORT_LOW_MARGIN_MONTHS,
    },
  });
  const inventoryService = createInventoryService({
    identity: service,
    unitOfWork: createPrismaInventoryUnitOfWork(prisma),
    clock: { now: overrides.clock ?? (() => new Date()) },
  });
  const operationsService = createOperationsService({
    identity: service,
    unitOfWork: createPrismaOperationsUnitOfWork(prisma, { sales: salesDefaults }),
    passwords,
    clock: overrides.clock ?? (() => new Date()),
    financialAlerts: () => reportServices.reports.breakEvenAlerts(),
    alertCandidates: async (now) => [
      ...(await inventoryAlertCandidates(prisma, now)),
      ...(await orderAlertCandidates(prisma, now)),
    ],
  });
  return {
    files: createFiles(config, prisma, service),
    operationsService,
    service,
    branchService,
    catalogService,
    orderService,
    promotionService,
    reportServices,
    inventoryService,
    paymentService,
    repository,
    unitOfWork,
    passwords,
    tokens,
    imageStorage,
  };
}
