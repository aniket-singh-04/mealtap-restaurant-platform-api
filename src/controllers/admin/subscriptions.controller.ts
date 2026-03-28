import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  listAdminSubscriptionsService,
  updateAdminSubscriptionOverrideService,
} from "../../services/admin/subscriptions.service";

export const listAdminSubscriptions = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminSubscriptionsService(req.query as Record<string, string>);

  res.status(200).json({
    success: true,
    data,
  });
});

export const updateAdminSubscriptionOverride = asyncHandler(
  async (req: Request<{ subscriptionId: string }>, res: Response) => {
    const data = await updateAdminSubscriptionOverrideService(
      req,
      req.params.subscriptionId,
      req.body,
    );

    res.status(200).json({
      success: true,
      message: "Subscription override updated",
      data,
    });
  },
);
