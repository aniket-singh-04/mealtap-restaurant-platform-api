import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  getAdminPaymentByIdService,
  listAdminPaymentsService,
  refundAdminPaymentService,
} from "../../services/admin/payments.service";

export const listAdminPayments = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminPaymentsService(req.query as Record<string, string>);

  res.status(200).json({
    success: true,
    data,
  });
});

export const getAdminPaymentById = asyncHandler(
  async (req: Request<{ paymentAttemptId: string }>, res: Response) => {
    const data = await getAdminPaymentByIdService(req.params.paymentAttemptId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const refundAdminPayment = asyncHandler(
  async (req: Request<{ paymentAttemptId: string }>, res: Response) => {
    const rawIdempotencyKey =
      (req.headers["idempotency-key"] as string | undefined) ??
      req.body?.idempotencyKey;
    const idempotencyKey =
      typeof rawIdempotencyKey === "string" ? rawIdempotencyKey.trim() : "";

    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "Idempotency-Key is required",
      });
    }

    const data = await refundAdminPaymentService(req, req.params.paymentAttemptId, {
      reason: req.body.reason,
      idempotencyKey,
    });

    res.status(200).json({
      success: true,
      message: "Refund initiated",
      data,
    });
  },
);
