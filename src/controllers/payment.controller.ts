import type { Request, Response } from "express";
import {
  PaymentFailureSource,
  PaymentPurpose,
} from "../types/paymentTypes";
import { asyncHandler } from "../utils/asyncHandler";
import {
  capturePaymentAttemptService,
  handleRazorpayWebhookEventService,
  initiatePaymentService,
  listPaymentsForOrderService,
  markPaymentFailedService,
  refundPaymentService,
} from "../services/payment-core.service";
import { AppError } from "../utils/AppError";
import { ENV } from "../config/env";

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
      actor: req.user,
      paymentAttemptId: req.params.paymentId,
      providerOrderId: req.body?.razorpay_order_id,
      providerPaymentId: req.body?.razorpay_payment_id,
      providerSignature: req.body?.razorpay_signature,
      providerPayload: req.body?.providerPayload,
    });

    res.status(200).json({
      success: true,
      message: "Payment verified",
      data: payment,
    });
  },
);

export const failPayment = asyncHandler(
  async (req: Request<{ paymentId: string }>, res: Response) => {
    const code = typeof req.body?.code === "string" ? req.body.code.slice(0, 100) : undefined;
    const message = typeof req.body?.message === "string" ? req.body.message.slice(0, 500) : undefined;
    const retryable = typeof req.body?.retryable === "boolean" ? req.body.retryable : undefined;
    const failureSource =
      typeof req.body?.failureSource === "string" &&
      Object.values(PaymentFailureSource).includes(req.body.failureSource as PaymentFailureSource)
        ? (req.body.failureSource as PaymentFailureSource)
        : undefined;

    const payment = await markPaymentFailedService({
      actor: req.user,
      paymentAttemptId: req.params.paymentId,
      code,
      message,
      retryable,
      failureSource,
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
    const idempotencyKey =
      (req.headers["idempotency-key"] as string | undefined) ??
      req.body?.idempotencyKey;

    if (!idempotencyKey) {
      return res.status(400).json({
        success: false,
        message: "Idempotency-Key is required",
      });
    }

    const actorType =
      req.user?.role === "CUSTOMER"
        ? "customer"
        : req.user?.role === "STAFF" || req.user?.role === "BRANCH_OWNER"
          ? "staff"
          : req.user?.role
            ? "admin"
            : "system";

    const reason =
      typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : undefined;

    const payment = await refundPaymentService({
      actor: req.user,
      paymentAttemptId: req.params.paymentId,
      actorType,
      actorId: req.user?._id,
      idempotencyKey,
      reason,
    });

    res.status(200).json({
      success: true,
      message: "Refund initiated",
      data: payment,
    });
  },
);

export const listOrderPayments = asyncHandler(
  async (req: Request<{ orderId: string }>, res: Response) => {
    const paymentListing = await listPaymentsForOrderService(req.user, req.params.orderId);

    res.status(200).json({
      success: true,
      count: paymentListing.payments.length,
      data: paymentListing.payments,
      refundPolicy: paymentListing.refundPolicy,
      refundLogs: paymentListing.refundLogs,
    });
  },
);

export const razorpayWebhook = asyncHandler(
  async (req: Request, res: Response) => {
    const signature = req.headers["x-razorpay-signature"];
    if (ENV.NODE_ENV === "production" && typeof req.rawBody !== "string") {
      throw new AppError("Raw webhook payload is required", 400);
    }
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});

    if (ENV.NODE_ENV === "production" && typeof signature !== "string") {
      throw new AppError("Missing webhook signature", 401);
    }

    await handleRazorpayWebhookEventService({
      rawBody,
      signature: typeof signature === "string" ? signature : undefined,
      eventId:
        typeof req.headers["x-razorpay-event-id"] === "string"
          ? req.headers["x-razorpay-event-id"]
          : undefined,
      payload: req.body,
    });

    return res.status(200).json({ success: true });
  },
);
