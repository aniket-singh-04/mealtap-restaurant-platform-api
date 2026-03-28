import type { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import {
  getAdminRestaurantByIdService,
  getAdminRestaurantMetricsService,
  listAdminRestaurantsService,
  reviewAdminRestaurantService,
  updateAdminRestaurantSuspensionService,
} from "../../services/admin/restaurants.service";

export const listAdminRestaurants = asyncHandler(async (req: Request, res: Response) => {
  const data = await listAdminRestaurantsService(req.query as Record<string, string>);

  res.status(200).json({
    success: true,
    data,
  });
});

export const getAdminRestaurantById = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await getAdminRestaurantByIdService(req.params.restaurantId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);

export const reviewAdminRestaurant = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await reviewAdminRestaurantService(req, req.params.restaurantId, req.body);

    res.status(200).json({
      success: true,
      message: req.body.action === "APPROVE" ? "Restaurant approved" : "Restaurant rejected",
      data,
    });
  },
);

export const updateAdminRestaurantSuspension = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await updateAdminRestaurantSuspensionService(
      req,
      req.params.restaurantId,
      req.body,
    );

    res.status(200).json({
      success: true,
      message: req.body.action === "SUSPEND" ? "Restaurant suspended" : "Restaurant unsuspended",
      data,
    });
  },
);

export const getAdminRestaurantMetrics = asyncHandler(
  async (req: Request<{ restaurantId: string }>, res: Response) => {
    const data = await getAdminRestaurantMetricsService(req.params.restaurantId);

    res.status(200).json({
      success: true,
      data,
    });
  },
);
