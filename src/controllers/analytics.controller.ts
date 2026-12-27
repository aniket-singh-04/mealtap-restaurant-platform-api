import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  getBranchTrendsService,
  getPlatformOverviewService,
  getRestaurantOverviewService,
} from "../services/analytics.service";

export const getRestaurantOverview = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await getRestaurantOverviewService(req.user, req.params.restaurantId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const getBranchTrends = asyncHandler(
  async (req: Request<{ branchId: string }>, res: Response) => {
    const data = await getBranchTrendsService(req.user, req.params.branchId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const getPlatformOverview = asyncHandler(
  async (req: Request, res: Response) => {
    const data = await getPlatformOverviewService(req.admin ?? req.user);

    res.status(200).json({
      success: true,
      data,
    });
  },
);
