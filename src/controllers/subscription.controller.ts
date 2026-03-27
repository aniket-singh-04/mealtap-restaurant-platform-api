import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  getCurrentRestaurantSubscriptionService,
  handleSubscriptionWebhookService,
  initiateRestaurantSubscriptionService,
  listRestaurantSubscriptionHistoryService,
  listSubscriptionPlansService,
  startRestaurantTrialSubscriptionService,
  verifyRestaurantSubscriptionService,
} from "../services/subscription.service";

export const listSubscriptionPlans = asyncHandler(async (_req: Request, res: Response) => {
  const plans = await listSubscriptionPlansService();

  res.status(200).json({
    success: true,
    count: plans.length,
    data: plans,
  });
});

export const initiateSubscription = asyncHandler(async (req: Request, res: Response) => {
  const result = await initiateRestaurantSubscriptionService(req.user, req.body?.planId);

  res.status(201).json({
    success: true,
    data: result,
  });
});

export const startTrialSubscription = asyncHandler(async (req: Request, res: Response) => {
  const subscription = await startRestaurantTrialSubscriptionService(req.user);

  res.status(201).json({
    success: true,
    message: "Free trial activated",
    data: subscription,
  });
});

export const verifySubscription = asyncHandler(async (req: Request, res: Response) => {
  const subscription = await verifyRestaurantSubscriptionService({
    actor: req.user,
    recordId: req.body?.recordId,
    subscriptionId: req.body?.razorpay_subscription_id,
    paymentId: req.body?.razorpay_payment_id,
    signature: req.body?.razorpay_signature,
  });

  res.status(200).json({
    success: true,
    data: subscription,
  });
});

export const getCurrentSubscription = asyncHandler(async (req: Request, res: Response) => {
  const subscription = await getCurrentRestaurantSubscriptionService(req.user);

  res.status(200).json({
    success: true,
    data: subscription,
  });
});

export const getSubscriptionHistory = asyncHandler(async (req: Request, res: Response) => {
  const history = await listRestaurantSubscriptionHistoryService(req.user);

  res.status(200).json({
    success: true,
    count: history.length,
    data: history,
  });
});

export const subscriptionWebhook = asyncHandler(async (req: Request, res: Response) => {
  await handleSubscriptionWebhookService({
    rawBody: req.rawBody ?? JSON.stringify(req.body),
    signature:
      typeof req.headers["x-razorpay-signature"] === "string"
        ? req.headers["x-razorpay-signature"]
        : undefined,
    eventId:
      typeof req.headers["x-razorpay-event-id"] === "string"
        ? req.headers["x-razorpay-event-id"]
        : undefined,
    payload: req.body,
  });

  res.status(200).json({ success: true });
});
