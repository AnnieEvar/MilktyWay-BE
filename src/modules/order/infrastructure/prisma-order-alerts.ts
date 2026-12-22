import type { PrismaClient, Prisma } from "../../../generated/prisma/client.js";
import type { NotificationDraft } from "../../auth-users/index.js";
export async function orderAlertCandidates(
  db: PrismaClient | Prisma.TransactionClient,
  now: Date,
): Promise<NotificationDraft[]> {
  const candidates: NotificationDraft[] = [];
  const orders = await db.order.findMany({
    where: {
      channel: "ONLINE",
      status: "PENDING_CONFIRMATION",
      branch: { isActive: true },
      createdAt: { lte: new Date(now.getTime() - 3 * 60000) },
    },
    select: { id: true, code: true, branchId: true },
  });
  for (const order of orders)
    candidates.push({
      eventKey: `online:${order.id}:unconfirmed`,
      category: "sales",
      title: "Đơn online chờ xác nhận",
      message: `Đơn ${order.code} đã chờ từ 3 phút. Kiểm tra trước hạn tự động hủy.`,
      path: "/sales",
      tone: "warning",
      branchId: order.branchId,
      warehouseId: null,
    });
  return candidates;
}
