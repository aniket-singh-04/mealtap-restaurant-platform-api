import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import {
  listManagedUsersByRestaurantService,
  updateManagedUserService,
  type UpdateManagedUserPayload,
} from "../services/user.service";

export const getUsersByRestaurant = asyncHandler(
  async (
    req: Request<{}, {}, {}, { restaurantId?: string }>,
    res: Response,
  ) => {
    const restaurantId =
      typeof req.query.restaurantId === "string" ? req.query.restaurantId : "";

    const users = await listManagedUsersByRestaurantService(req, restaurantId);

    res.status(200).json({
      success: true,
      count: users.length,
      data: users,
    });
  },
);

export const updateUserById = asyncHandler(
  async (
    req: Request<{ userId: string }, {}, UpdateManagedUserPayload>,
    res: Response,
  ) => {
    const user = await updateManagedUserService(req, req.params.userId, req.body);

    res.status(200).json({
      success: true,
      data: user,
    });
  },
);
