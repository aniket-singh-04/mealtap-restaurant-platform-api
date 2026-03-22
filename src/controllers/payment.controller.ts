import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { PaymentAttemptModel } from "../model/paymentAttempt.model";
import {
  capturePaymentAttemptService,
  capturePaymentAttemptByProviderRefService,
  initiatePaymentService,
  listPaymentsForOrderService,
  markPaymentFailedService,
  refundPaymentService,
  verifyRazorpayWebhookSignature,
} from "../services/payment-core.service";
import { PaymentPurpose } from "../types/paymentTypes";

export const createPayment = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const idempotencyKey =
      (req.headers["idempotency-key"] as string | undefined) ??
      req.body?.idempotencyKey;

    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "Idempotency-Key is required",
      });
    }

    const payment = await initiatePaymentService({
      actor: req.user,
      orderId: req.params.orderId,
      purpose: req.body?.purpose ?? PaymentPurpose.ADVANCE,
      idempotencyKey,
    });

    res.status(201).json({
      success: true,
      data: payment,
    });
  },
);

export const confirmPayment = asyncHandler(
  async (req: Request<{ paymentId: string }>, res: Response) => {
    const payment = await capturePaymentAttemptService({
      paymentAttemptId: req.params.paymentId,
      providerPaymentId: req.body?.providerPaymentId,
      amount: req.body?.amount,
    });

    res.status(200).json({
      success: true,
      message: "Payment confirmed",
      data: payment,
    });
  },
);

export const failPayment = asyncHandler(
  async (req: Request<{ paymentId: string }>, res: Response) => {
    const payment = await markPaymentFailedService({
      paymentAttemptId: req.params.paymentId,
      code: req.body?.code,
      message: req.body?.message,
      retryable: req.body?.retryable,
    });

    res.status(200).json({
      success: true,
      message: "Payment marked failed",
      data: payment,
    });
  },
);

export const refundPayment = asyncHandler(
  async (req: Request<{ paymentId: string }>, res: Response) => {
    const payment = await refundPaymentService(req.params.paymentId);

    res.status(200).json({
      success: true,
      message: "Payment refunded",
      data: payment,
    });
  },
);

export const listOrderPayments = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const payments = await listPaymentsForOrderService(req.user, req.params.orderId);

    res.status(200).json({
      success: true,
      count: payments.length,
      data: payments,
    });
  },
);

export const razorpayWebhook = asyncHandler(
  async (req: Request, res: Response) => {
    const signature = req.headers["x-razorpay-signature"];
    const rawBody = JSON.stringify(req.body);

    if (!verifyRazorpayWebhookSignature(rawBody, typeof signature === "string" ? signature : undefined)) {
      return res.status(401).json({
        success: false,
        message: "Invalid Razorpay signature",
      });
    }

    const event = req.body?.event;
    const paymentEntity = req.body?.payload?.payment?.entity;
    const orderEntity = req.body?.payload?.order?.entity;

    if (event === "payment.captured" && paymentEntity) {
      await capturePaymentAttemptByProviderRefService({
        providerRefId: orderEntity?.id,
        providerPaymentId: paymentEntity.id,
        amount: paymentEntity.amount,
      });
    }

    if (event === "payment.failed" && paymentEntity) {
      const matchingAttempt = await PaymentAttemptModel.findOne({
        providerRefId: paymentEntity.order_id,
      });

      if (matchingAttempt?._id) {
        await markPaymentFailedService({
          paymentAttemptId: matchingAttempt._id.toString(),
          code: paymentEntity.error_code,
          message: paymentEntity.error_description,
          retryable: true,
        });
      }
    }

    return res.status(200).json({ success: true });
  },
);
