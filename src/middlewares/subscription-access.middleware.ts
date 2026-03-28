import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/AppError";
import { assertRestaurantPlatformOperationalService } from "../services/restaurant.service";
import { assertRestaurantOperationalSubscriptionAccessService } from "../services/subscription.service";

export const ensureOperationalRestaurantAccess = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    if (req.user?.role === "ADMIN") {
      return next();
    }

    if (!req.user?.restroId) {
      return next(new AppError("Restaurant context is required", 403));
    }

    await assertRestaurantPlatformOperationalService(req.user.restroId);
    await assertRestaurantOperationalSubscriptionAccessService(req.user.restroId);
    return next();
  } catch (error) {
    return next(error);
  }
};
