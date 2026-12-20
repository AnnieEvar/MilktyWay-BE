import type { Request, Response } from "express";
import QRCode from "qrcode";
import { unauthorized } from "../../../shared/application/errors.js";
import { paError } from "../domain/payment.js";
import type { PaymentService } from "../application/payment.service.js";
import * as schemas from "./payment.schema.js";

const access = (req: Request, res: Response) => ({
  context: res.locals.auth,
  orderToken: req.get("x-order-token"),
});
const id = (req: Request, name = "paymentId") => schemas.paymentId.parse(req.params[name]);
const key = (req: Request) => {
  const parsed = schemas.paymentKey.safeParse(req.get("idempotency-key"));
  if (!parsed.success)
    throw paError("PA_IDEMPOTENCY_KEY_REQUIRED", "Cần header Idempotency-Key dạng UUID.", 400);
  return parsed.data;
};
async function checkout<T extends { qrContent: string | null }>(payment: T) {
  return {
    ...payment,
    qrDataUrl: payment.qrContent
      ? await QRCode.toDataURL(payment.qrContent, { margin: 4, width: 320 })
      : null,
  };
}
export function createPaymentController(service: PaymentService) {
  return {
    async create(req: Request, res: Response) {
      const result = await service.create(
        access(req, res),
        id(req, "orderId"),
        key(req),
        schemas.createPaymentSchema.parse(req.body),
      );
      res.status(result.created ? 201 : 200).json({ data: await checkout(result.payment) });
    },
    async list(req: Request, res: Response) {
      res.json({ data: await service.list(access(req, res), id(req, "orderId")) });
    },
    async get(req: Request, res: Response) {
      res.json({ data: await checkout(await service.get(access(req, res), id(req))) });
    },
    async confirm(req: Request, res: Response) {
      res.json({
        data: await service.confirm(
          access(req, res),
          id(req),
          schemas.confirmPaymentSchema.parse(req.body),
        ),
      });
    },
    async verify(req: Request, res: Response) {
      const input = schemas.confirmPaymentSchema.parse(req.body);
      if (!input.note) throw paError("PA_REASON_REQUIRED", "Cần ghi chú xác minh.", 422);
      res.json({ data: await service.confirm(access(req, res), id(req), input, true) });
    },
    async cancel(req: Request, res: Response) {
      res.json({ data: await service.cancel(access(req, res), id(req)) });
    },
    async mock(req: Request, res: Response) {
      const input = schemas.mockSchema.parse(req.body);
      res.json({ data: await service.mock(id(req), input.token, input.outcome) });
    },
    async refund(req: Request, res: Response) {
      const result = await service.refund(
        access(req, res),
        id(req),
        key(req),
        schemas.refundSchema.parse(req.body),
      );
      res.status(result.created ? 201 : 200).json({ data: result.refund });
    },
    async reconciliation(req: Request, res: Response) {
      if (!res.locals.auth) throw unauthorized();
      res.json({ data: await service.reconciliation(res.locals.auth, id(req, "shiftId")) });
    },
  };
}
