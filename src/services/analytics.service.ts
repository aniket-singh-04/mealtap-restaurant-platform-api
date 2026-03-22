import { Types } from "mongoose";
import { OrderModel } from "../model/order.model";
import { AppError } from "../utils/AppError";
import { UserRole } from "../types/userType";

const toObjectId = (value: string, fieldName: string) => {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400);
  }
  return new Types.ObjectId(value);
};

const assertAnalyticsScope = (
  actor: Express.AuthUser | undefined,
  target: { restaurantId?: string; branchId?: string },
) => {
  if (!actor) {
    throw new AppError("Unauthorized", 401);
  }

  if (actor.role === UserRole.ADMIN) {
    return;
  }

  if (target.restaurantId && actor.restroId?.toString() === target.restaurantId) {
    return;
  }

  if (
    target.branchId &&
    (actor.branchIds ?? []).some((id) => id.toString() === target.branchId)
  ) {
    return;
  }

  throw new AppError("Forbidden", 403);
};

export const getRestaurantOverviewService = async (
  actor: Express.AuthUser | undefined,
  restaurantId: string,
) => {
  assertAnalyticsScope(actor, { restaurantId });
  const restaurantObjectId = toObjectId(restaurantId, "restaurantId");

  const [summary] = await OrderModel.aggregate([
    { $match: { restaurantId: restaurantObjectId } },
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        revenueMinor: { $sum: "$totalsSnapshot.grandTotal" },
        avgOrderValueMinor: { $avg: "$totalsSnapshot.grandTotal" },
      },
    },
  ]);

  return {
    orders: summary?.orders ?? 0,
    revenueMinor: Math.round(summary?.revenueMinor ?? 0),
    avgOrderValueMinor: Math.round(summary?.avgOrderValueMinor ?? 0),
  };
};

export const getBranchTrendsService = async (
  actor: Express.AuthUser | undefined,
  branchId: string,
) => {
  assertAnalyticsScope(actor, { branchId });
  const branchObjectId = toObjectId(branchId, "branchId");

  return OrderModel.aggregate([
    { $match: { branchId: branchObjectId } },
    {
      $group: {
        _id: {
          year: { $year: "$createdAt" },
          month: { $month: "$createdAt" },
          day: { $dayOfMonth: "$createdAt" },
        },
        revenueMinor: { $sum: "$totalsSnapshot.grandTotal" },
        orders: { $sum: 1 },
      },
    },
    { $sort: { "_id.year": 1, "_id.month": 1, "_id.day": 1 } },
  ]);
};

export const getPlatformOverviewService = async (actor: Express.AuthUser | undefined) => {
  if (!actor || actor.role !== UserRole.ADMIN) {
    throw new AppError("Forbidden", 403);
  }

  const [summary] = await OrderModel.aggregate([
    {
      $group: {
        _id: null,
        orders: { $sum: 1 },
        revenueMinor: { $sum: "$totalsSnapshot.grandTotal" },
        restaurants: { $addToSet: "$restaurantId" },
      },
    },
  ]);

  return {
    orders: summary?.orders ?? 0,
    revenueMinor: Math.round(summary?.revenueMinor ?? 0),
    restaurants: (summary?.restaurants ?? []).length,
  };
};
